"""Isolated release checks for the shared WSGI application."""
import tempfile
import unittest
from base64 import b64encode
from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
from urllib.parse import urlencode, urljoin
from zipfile import ZipFile

from manage import backup_database
from server_app import connection, create_app, init_database, set_password

ORIGIN = 'https://blog.example.test'
DESIGN = Path(__file__).resolve().parents[1] / 'design'
PASSWORD = 'test-only-release-password'


class AdminAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'script' and 'src' in attrs:
            self.urls.append(attrs['src'])
        if tag == 'link' and attrs.get('rel') == 'stylesheet':
            self.urls.append(attrs['href'])


class ProductionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db = init_database(Path(self.temp.name) / 'blog.sqlite3')
        with connection(self.db) as db:
            set_password(db, PASSWORD)
        self.client = create_app(self.db, DESIGN, ORIGIN, indexable=True).test_client()

    def get(self, path):
        return self.client.get(path, base_url=ORIGIN)

    def post(self, path, payload, **headers):
        return self.client.post(path, base_url=ORIGIN, json=payload, headers={'Origin': ORIGIN, **headers})

    def test_production_authentication(self):
        self.assertEqual(self.get('/healthz').json, {'ok': True})
        self.assertEqual(self.get('/api/admin/content').status_code, 401)
        self.assertEqual(self.post('/api/setup', {'password': PASSWORD}).status_code, 404)
        self.assertEqual(self.post('/api/login', {'password': PASSWORD}, Origin='https://other.example').status_code, 403)
        self.assertEqual(self.client.post('/api/login', base_url=ORIGIN, json={'password': PASSWORD}).status_code, 403)
        self.assertEqual(self.client.post('/api/login', base_url='http://blog.example.test', json={'password': PASSWORD}).status_code, 403)
        self.assertEqual(self.client.get('/', base_url='http://blog.example.test').location, ORIGIN + '/')
        self.assertEqual(self.client.get('/', base_url='https://other.example.test').status_code, 400)
        response = self.post('/api/login', {'password': PASSWORD})
        self.assertEqual(response.status_code, 200)
        cookie = response.headers['Set-Cookie']
        for attribute in ('__Host-blog_session=', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/'):
            self.assertIn(attribute, cookie)
        self.assertIn('max-age', response.headers['Strict-Transport-Security'])
        self.assertEqual(self.post('/api/admin/content', {}).status_code, 403)

    def test_drafts_share_links_and_backup(self):
        csrf = self.post('/api/login', {'password': PASSWORD}).json['csrf']
        headers = {'X-CSRF-Token': csrf}
        payload = {'kind': '文章', 'title': '中文 <测试>',
                   'body': '<script>只是正文</script>\nhttps://bgm.tv/blog/382712?from=blog&lang=zh\njavascript:alert(1)'}
        response = self.post('/api/admin/content', payload, **headers)
        post = '/posts/' + response.json['id']
        self.assertEqual(self.get(post).status_code, 404)
        self.assertNotIn(post, self.get('/sitemap.xml').get_data(as_text=True))
        self.assertEqual(self.get('/api/content').json['items'], [])
        self.assertEqual(self.get('/data/blog.sqlite3').status_code, 404)
        payload.update(id=response.json['id'], published=True)
        self.assertEqual(self.post('/api/admin/content', payload, **headers).status_code, 200)
        page = self.get(post).get_data(as_text=True)
        self.assertIn('og:title', page)
        self.assertIn(ORIGIN + post, page)
        self.assertIn('&lt;script&gt;只是正文&lt;/script&gt;', page)
        self.assertIn('href="https://bgm.tv/blog/382712?from=blog&amp;lang=zh"', page)
        self.assertNotIn('href="javascript:', page)
        self.assertIn('<script type="module" src="/reading-progress.js"></script>', page)
        self.assertNotIn('id="welcome"', page)
        self.assertIn(ORIGIN + post, self.get('/sitemap.xml').get_data(as_text=True))
        self.assertIn('Disallow: /admin', self.get('/robots.txt').get_data(as_text=True))
        with self.get('/admin') as admin:
            self.assertEqual(admin.headers['X-Robots-Tag'], 'noindex')

        restored = self.db.with_name('restore.sqlite3')
        backup_database(self.db, restored)
        with self.assertRaises(FileExistsError):
            backup_database(self.db, restored)
        rebooted = create_app(restored, DESIGN, ORIGIN).test_client()
        cookie = self.client.get_cookie('__Host-blog_session', domain='blog.example.test')
        rebooted.set_cookie(cookie.key, cookie.value, domain=cookie.domain)
        self.assertEqual(rebooted.get(post, base_url=ORIGIN).status_code, 200)
        self.assertFalse(rebooted.get('/api/session', base_url=ORIGIN).json['authenticated'])
        self.assertEqual(rebooted.post('/api/login', base_url=ORIGIN, json={'password': PASSWORD},
                                      headers={'Origin': ORIGIN}).status_code, 200)
        self.assertEqual(rebooted.get(post, base_url=ORIGIN).headers['X-Robots-Tag'], 'noindex')

    def test_owner_defaults_to_editor_until_sign_out_or_password_reset(self):
        self.assertEqual(self.get('/').status_code, 200)
        self.post('/api/login', {'password': PASSWORD})
        self.assertEqual(self.get('/').location, '/admin')
        self.assertEqual(self.get('/?view=public').status_code, 200)
        cookie = self.client.get_cookie('__Host-blog_session', domain='blog.example.test')
        restarted = create_app(self.db, DESIGN, ORIGIN).test_client()
        restarted.set_cookie(cookie.key, cookie.value, domain=cookie.domain)
        self.assertEqual(restarted.get('/', base_url=ORIGIN).location, '/admin')
        with connection(self.db) as db:
            set_password(db, 'different-test-password', replace=True)
        self.assertFalse(restarted.get('/api/session', base_url=ORIGIN).json['authenticated'])
        self.assertEqual(restarted.get('/', base_url=ORIGIN).status_code, 200)

    def test_file_import_creates_editable_drafts_only(self):
        word = BytesIO()
        with ZipFile(word, 'w') as archive:
            archive.writestr('word/document.xml',
                             '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                             '<w:body><w:p><w:r><w:t>长文首段</w:t></w:r></w:p>'
                             '<w:p><w:r><w:t>第二段</w:t><w:br/><w:t>续行</w:t></w:r></w:p></w:body></w:document>')
        docx = {'kind': '文章', 'filename': '长文.docx', 'file': b64encode(word.getvalue()).decode()}
        self.assertEqual(self.post('/api/admin/import', docx).status_code, 401)
        csrf = self.post('/api/login', {'password': PASSWORD}).json['csrf']
        self.assertEqual(self.post('/api/admin/import', docx).status_code, 403)
        headers = {'X-CSRF-Token': csrf}
        response = self.post('/api/admin/import', docx, **headers)
        self.assertEqual(response.status_code, 201)
        item = response.json['item']
        self.assertEqual((item['title'], item['kind'], item['body'], item['published']),
                         ('长文', '文章', '长文首段\n\n第二段\n续行', 0))
        txt = {'kind': '小说', 'filename': '小说.TXT', 'file': b64encode('小说正文'.encode('gb18030')).decode()}
        response = self.post('/api/admin/import', txt, **headers)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json['item']['body'], '小说正文')
        self.assertEqual(response.json['item']['kind'], '小说')
        self.assertEqual(self.get('/api/content').json['items'], [])
        self.assertEqual(self.get('/posts/' + item['id']).status_code, 404)
        self.assertEqual(self.post('/api/admin/import', {**docx, 'file': 'aGVsbG8='}, **headers).status_code, 400)
        self.assertEqual(len(self.get('/api/admin/content').json['items']), 2)

    def test_limits(self):
        for _ in range(5):
            self.assertEqual(self.post('/api/login', {'password': 'wrong'}).status_code, 401)
        self.assertEqual(self.post('/api/login', {'password': 'wrong'}).status_code, 429)
        self.assertEqual(self.post('/api/login', {'password': 'a' * 2_000_001}).status_code, 413)

    def test_search_prefers_titles_and_only_returns_public_matches(self):
        with connection(self.db) as db:
            fixtures = [
                ('a', 'PSYCHE 随想', '', '中文书写', 1),
                ('b', '正文命中', '', '开头。' * 70 + 'PSYCHE 和中文书写。', 1),
                ('c', 'PSYCHE 草稿', '', '中文书写', 0),
                ('d', '摘要命中', 'PSYCHE', '中文书写', 1),
                ('e', '无关内容', '', '天空', 1),
            ]
            for key, title, summary, body, published in fixtures:
                db.execute('INSERT INTO content(id,kind,title,body,summary,published,created,updated) VALUES (?,?,?,?,?,?,?,?)',
                           (key * 24, '文章', title, body, summary, published, '2026-11-26', '2026-11-26'))
        with self.get('/search?' + urlencode({'q': 'Ｐｓｙｃｈｅ 中文书写'})) as response:
            page = response.get_data(as_text=True)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers['X-Robots-Tag'], 'noindex')
            self.assertIn('找到 3 篇', page)
            self.assertLess(page.index('PSYCHE 随想'), page.index('摘要命中'))
            self.assertLess(page.index('摘要命中'), page.index('正文命中'))
            self.assertIn('PSYCHE 和中文书写。', page)
            self.assertNotIn('PSYCHE 草稿', page)
        with self.get('/search?' + urlencode({'q': '<词>'})) as response:
            page = response.get_data(as_text=True)
            self.assertIn('&lt;词&gt;', page)
            self.assertIn('没有找到匹配内容', page)

    def test_imported_article_sections_link_within_permalink(self):
        csrf = self.post('/api/login', {'password': PASSWORD}).json['csrf']
        response = self.post('/api/admin/content', {
            'kind': '文章',
            'title': '长文排版',
            'summary': '独立摘要',
            'body': '一、引言\n\n先说龙儿。\n\n「一段\n引用。」\n\n2.后记\n末段。\n\n原载于 Bangumi\nhttps://bgm.tv/blog/383326',
            'published': True,
        }, **{'X-CSRF-Token': csrf})
        with connection(self.db) as database:
            for source, title, published in [('360657', '公开关联文章', 1), ('372635', '未公开关联文章', 0)]:
                identifier = sha256(f'bangumi:{source}'.encode()).hexdigest()[:24]
                database.execute('INSERT INTO content(id,kind,title,body,summary,published,created,updated) VALUES (?,?,?,?,?,?,?,?)',
                                 (identifier, '文章', title, '正文', '', published, '2026-11-26', '2026-11-26'))
        with self.get('/posts/' + response.json['id']) as page:
            text = page.get_data(as_text=True)
            self.assertIn('<h2 id="part-2">2.后记</h2>', text)
            self.assertIn('<h3 id="part-1-1">先说龙儿。</h3>', text)
            self.assertIn('href="#part-2"', text)
            self.assertNotIn('href="/#part-2"', text)
            self.assertIn('<blockquote><p>「一段</p><p>引用。」</p></blockquote>', text)
            self.assertIn('href="https://bgm.tv/blog/383326"', text)
            self.assertIn('公开关联文章', text)
            self.assertNotIn('未公开关联文章', text)

    def test_admin_assets_load_from_each_entry_point(self):
        for path in ('/admin', '/admin/', '/admin.html'):
            with self.subTest(path=path), self.get(path) as page:
                self.assertEqual(page.status_code, 200)
                assets = AdminAssets()
                assets.feed(page.get_data(as_text=True))
                self.assertTrue(assets.urls)
                for url in assets.urls:
                    with self.get(urljoin(path, url)) as asset:
                        self.assertEqual(asset.status_code, 200, url)

    def test_production_requires_admin_initialization(self):
        with self.assertRaises(RuntimeError):
            create_app(self.db.with_name('missing.sqlite3'), DESIGN, ORIGIN)
        with self.assertRaises(RuntimeError):
            create_app(init_database(self.db.with_name('empty.sqlite3')), DESIGN, ORIGIN)


if __name__ == '__main__':
    unittest.main()
