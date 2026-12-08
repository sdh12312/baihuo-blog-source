"""Check public boundaries with a real isolated blog origin."""
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from threading import Thread
from unittest import TestCase

from server_app import connection, create_server, store_content
from visitor_gateway import create_gateway

ROOT = Path(__file__).resolve().parents[1]


class VisitorGatewayTests(TestCase):
    @classmethod
    def setUpClass(cls):
        cls.work = TemporaryDirectory()
        cls.addClassCleanup(cls.work.cleanup)
        database = Path(cls.work.name) / 'visitor.sqlite3'
        cls.origin = create_server(0, database, ROOT / 'design')
        cls.addClassCleanup(cls.origin.server_close)
        with connection(database) as db:
            store_content(db, '文章', '公开作品', '公开内容', '', True, 'a' * 24)
            store_content(db, '小说', '未公开验收样本', 'draft-only-marker', '', False, 'b' * 24)
        thread = Thread(target=cls.origin.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(cls.origin.shutdown)
        cls.guest = create_gateway(cls.origin.server_port).test_client(use_cookies=False)

    def test_public_assets_and_content(self):
        home = self.guest.get('/?view=admin', headers={'Cookie': 'blog_session=untrusted-test-value'})
        self.assertEqual(home.status_code, 200)
        self.assertNotIn('Set-Cookie', home.headers)
        self.assertNotIn('Location', home.headers)
        self.assertNotIn(b'href="/admin"', home.data)
        self.assertNotIn(b'inline-editor-template', home.data)
        self.assertIn(b'club-timeline', home.data)
        result = self.guest.get('/api/content?compact=1')
        self.assertEqual([item['id'] for item in result.json['items']], ['a' * 24])
        self.assertEqual(self.guest.get('/posts/' + 'a' * 24).status_code, 200)
        self.assertNotIn(b'<ol class="search-results">', self.guest.get('/search?q=draft-only-marker').data)
        self.assertEqual(self.guest.get('/publications/citrullus').status_code, 200)
        pdf = self.guest.get('/publications/citrullus/citrullus.pdf', headers={'Range': 'bytes=0-15'})
        self.assertEqual(pdf.status_code, 206)
        self.assertTrue(pdf.data.startswith(b'%PDF-'))

    def test_private_routes_and_write_methods(self):
        for path in ('/admin', '/admin/', '/admin.html', '/admin.js', '/inline-editor.js', '/api/session',
                     '/api/login', '/api/setup', '/api/logout', '/api/admin/content', '/api/admin/import',
                     '/api/admin/preview', '/api/admin/recommendation', '/api%2fadmin/content',
                     '/data/blog.sqlite3', '/.env', '/AGENTS.md', '/posts/' + 'b' * 24):
            with self.subTest(path=path):
                self.assertEqual(self.guest.get(path).status_code, 404)
        for method in ('POST', 'DELETE', 'PUT', 'OPTIONS'):
            self.assertEqual(self.guest.open('/api/content', method=method).status_code, 405)

    def test_visitor_crawling_keeps_private_routes_denied(self):
        rules = self.guest.get('/robots.txt')
        self.assertEqual(rules.status_code, 200)
        self.assertIn(b'User-agent: ChatGPT-User\nUser-agent: Claude-User\nUser-agent: Google-Agent\nAllow: /\n', rules.data)
        self.assertIn(b'Disallow: /api/admin/\n', rules.data)
        self.assertIn('noindex', self.guest.get('/').headers['X-Robots-Tag'])

    def test_theme_assets_and_controls_are_available_on_visitor_pages(self):
        for path in ('/', '/search', '/posts/' + 'a' * 24, '/publications/citrullus'):
            with self.subTest(path=path):
                page = self.guest.get(path)
                scripts = re.findall(rb'<script src="/theme\.js(?:\?v=\d+)?"></script>', page.data)
                self.assertEqual(len(scripts), 1)
                self.assertRegex(page.data, rb'href="/theme\.css(?:\?v=\d+)?"')
                self.assertIn(b'data-theme-toggle', page.data)
        for path in ('/theme.js', '/theme.css'):
            self.assertEqual(self.guest.get(path).status_code, 200)
