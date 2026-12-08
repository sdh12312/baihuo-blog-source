"""Integration checks on an isolated temporary database; no real content is written."""
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from server_app import create_server


class BlogServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.database = Path(self.temp.name) / 'blog.sqlite3'
        self.cookie = ''; self.csrf = ''
        self.start()

    def start(self):
        self.server = create_server(0, self.database, Path(__file__).resolve().parents[1] / 'design')
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True); self.thread.start()
        self.url = 'http://127.0.0.1:' + str(self.server.server_port)

    def stop(self):
        self.server.shutdown(); self.thread.join(); self.server.server_close()

    def tearDown(self):
        self.stop(); self.temp.cleanup()

    def request(self, path, method='GET', data=None, csrf=True, origin=None):
        headers = {'Cookie': self.cookie, 'Origin': origin or self.url}
        if data is not None: headers['Content-Type'] = 'application/json'
        if csrf: headers['X-CSRF-Token'] = self.csrf
        request = Request(self.url + path, data=json.dumps(data).encode() if data is not None else None, method=method, headers=headers)
        try: response = urlopen(request)
        except HTTPError as error: response = error
        with response:
            cookie = response.headers.get('Set-Cookie')
            if cookie: self.cookie = cookie.split(';')[0]
            body = json.loads(response.read())
            if 'csrf' in body and body['csrf']: self.csrf = body['csrf']
            return response.status, body

    def setup_admin(self):
        self.assertEqual(self.request('/api/setup', 'POST', {'password': 'test-password-123'})[0], 200)

    def test_access_control(self):
        self.assertEqual(self.request('/api/admin/content')[0], 401)
        self.assertEqual(self.request('/api/setup', 'POST', {'password': 'short'})[0], 400)
        self.setup_admin()
        self.assertEqual(self.request('/api/setup', 'POST', {'password': 'test-password-456'})[0], 409)
        payload = {'kind': '文章', 'title': 'test', 'body': 'test', 'published': True}
        self.assertEqual(self.request('/api/admin/content', 'POST', payload, csrf=False)[0], 403)
        self.assertEqual(self.request('/api/admin/content', 'POST', payload, origin='https://example.com')[0], 403)
        self.assertEqual(self.request('/api/logout', 'POST', {})[0], 200)
        self.assertEqual(self.request('/api/admin/content')[0], 401)
        self.assertEqual(self.request('/api/login', 'POST', {'password': 'wrong'})[0], 401)

    def test_publish_update_delete_and_restart(self):
        self.assertEqual(self.request('/api/content')[1]['items'], [])
        self.setup_admin()
        for kind in ['文章', '随笔', '小说', '语录']:
            payload = {'kind': kind, 'title': kind + '测试', 'body': '<script>unsafe</script>\n第二行', 'published': False}
            status, result = self.request('/api/admin/content', 'POST', payload); self.assertEqual(status, 200)
            self.assertEqual(self.request('/api/content')[1]['items'], [])
            payload.update(id=result['id'], published=True)
            self.assertEqual(self.request('/api/admin/content', 'POST', payload)[0], 200)
            self.assertEqual(self.request('/api/content')[1]['items'][0]['body'], payload['body'])
            self.assertEqual(self.request('/api/admin/content', 'DELETE', {'id': result['id']})[0], 200)
        _, result = self.request('/api/admin/content', 'POST', {'kind': '文章', 'title': 'persistent', 'body': 'saved', 'published': True})
        self.stop(); self.cookie = ''; self.start()
        self.assertEqual(self.request('/api/content')[1]['items'][0]['id'], result['id'])
        self.assertFalse(self.request('/api/session')[1]['setup'])
        self.assertEqual(self.request('/api/login', 'POST', {'password': 'test-password-123'})[0], 200)

    def test_invalid_content(self):
        self.setup_admin()
        for payload in [{'kind': []}, {'kind': '其他'}, {'kind': '文章', 'title': '', 'body': 'x'}]:
            self.assertEqual(self.request('/api/admin/content', 'POST', payload)[0], 400)


if __name__ == '__main__': unittest.main()
