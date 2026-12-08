"""Blog application shared by the local preview and the production WSGI entry point."""
import hashlib
import hmac
import json
import logging
import secrets
import sqlite3
import threading
import time
from collections import deque
from contextlib import closing, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from flask import Flask, abort, jsonify, redirect, request, send_from_directory
from werkzeug.exceptions import HTTPException
from werkzeug.serving import make_server

from document_import import read_document
from markdown_body import FORMATS
from public_pages import PublicPages, render_body

KINDS = {'文章', '随笔', '小说', '语录'}
PASSWORD_ITERATIONS = 600_000
SESSION_LIFETIME = 30 * 24 * 60 * 60
MAX_BODY = 2_000_000
CONTENT_FIELDS = 'id,kind,title,body,summary,published,created,updated,format'
LOG = logging.getLogger(__name__)


@contextmanager
def connection(database):
    with closing(sqlite3.connect(database, timeout=5)) as db:
        db.row_factory = sqlite3.Row
        with db:
            yield db


def init_database(database):
    database = Path(database).resolve()
    database.parent.mkdir(parents=True, exist_ok=True)
    with connection(database) as db:
        db.executescript('''
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS content(
                id TEXT PRIMARY KEY,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,
                summary TEXT NOT NULL,published INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS admin_sessions(
                token_hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL
            );
        ''')
        db.execute('BEGIN IMMEDIATE')
        if 'format' not in {column['name'] for column in db.execute('PRAGMA table_info(content)')}:
            db.execute("ALTER TABLE content ADD COLUMN format TEXT NOT NULL DEFAULT 'text'")
    return database


def password_record(db):
    row = db.execute("SELECT value FROM settings WHERE key='password'").fetchone()
    return json.loads(row[0]) if row else None


def password_bytes(password):
    return isinstance(password, str) and len(password) <= 128 and all(not 0xd800 <= ord(c) <= 0xdfff for c in password)


def password_digest(password, salt, iterations):
    return hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), iterations).hex()


def set_password(db, password, replace=False):
    if not password_bytes(password) or len(password) < 9:
        raise ValueError('密码须为 9–128 个字符')
    salt = secrets.token_hex(16)
    value = {'salt': salt, 'iterations': PASSWORD_ITERATIONS,
             'hash': password_digest(password, salt, PASSWORD_ITERATIONS)}
    verb = 'INSERT OR REPLACE' if replace else 'INSERT'
    db.execute(f"{verb} INTO settings VALUES('password',?)", (json.dumps(value),))
    db.execute('DELETE FROM admin_sessions')


def store_content(db, kind, title, body, summary, published, identifier=None, body_format='text'):
    identifier = identifier or secrets.token_hex(12)
    timestamp = time.strftime('%Y-%m-%d %H:%M:%S')
    db.execute(f'''INSERT INTO content({CONTENT_FIELDS}) VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,title=excluded.title,body=excluded.body,
        summary=excluded.summary,published=excluded.published,updated=excluded.updated,format=excluded.format''',
        (identifier, kind, title.strip(), body.strip(), summary.strip(), int(published), timestamp, timestamp, body_format))
    return dict(db.execute(f'SELECT {CONTENT_FIELDS} FROM content WHERE id=?', (identifier,)).fetchone())


def validate_origin(origin):
    url = urlsplit(origin)
    if (url.scheme != 'https' or not url.hostname or url.username or url.password
            or url.path or url.query or url.fragment or origin != f'https://{url.netloc.lower()}'):
        raise ValueError('BLOG_ORIGIN 须为 HTTPS 站点地址，末尾不要带斜杠')
    if url.port == 443 or url.netloc.endswith(':'):
        raise ValueError('BLOG_ORIGIN 请省略默认 HTTPS 端口')
    return url


def create_app(database, directory, public_origin=None, indexable=False):
    directory = Path(directory).resolve(strict=True)
    secure = public_origin is not None
    origin = validate_origin(public_origin) if secure else None
    candidate = Path(database)
    if secure and not candidate.is_file():
        raise RuntimeError('正式库不存在，请先使用 manage.py 初始化')
    database = init_database(candidate)
    if secure:
        with connection(database) as db:
            if not password_record(db):
                raise RuntimeError('正式库未配置管理密码，请先使用 manage.py 初始化')
    pages = PublicPages(directory, public_origin, indexable)
    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=MAX_BODY, TRUSTED_HOSTS=[origin.hostname] if secure else ['127.0.0.1', 'localhost'])
    cookie_name = '__Host-blog_session' if secure else 'blog_session'
    attempts = deque()
    state_lock = threading.Lock()

    def error(status, message):
        return jsonify(error=message), status

    @app.before_request
    def check_request():
        if secure:
            if request.host.lower() != origin.netloc:
                return error(400, '站点地址不匹配')
            if not request.is_secure:
                if request.method in ('GET', 'HEAD'):
                    suffix = request.full_path if request.query_string else request.path
                    return redirect(public_origin + suffix, code=308)
                return error(403, '请通过 HTTPS 访问')
        if request.path.startswith('/api/') and request.method in ('POST', 'DELETE'):
            expected = public_origin if secure else request.host_url.rstrip('/')
            if request.headers.get('Origin') != expected:
                return error(403, '不接受跨站请求')
            if request.mimetype != 'application/json':
                return error(415, '请使用 JSON 请求')

    @app.after_request
    def headers(response):
        response.headers['Cache-Control'] = 'no-store'
        if request.endpoint == 'publication_asset' and response.status_code in (200, 206, 304):
            response.headers['Cache-Control'] = 'public, max-age=600'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['X-Frame-Options'] = 'DENY'
        response.headers['Content-Security-Policy'] = (
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
        )
        if not pages.indexable or request.path.startswith(('/admin', '/api/')) or response.status_code >= 400:
            response.headers['X-Robots-Tag'] = 'noindex'
        if secure and request.is_secure:
            response.headers['Strict-Transport-Security'] = 'max-age=31536000'
        return response

    @app.errorhandler(HTTPException)
    def handle_http_error(exception):
        if request.path.startswith('/api/'):
            messages = {400: '请求格式错误', 404: '接口不存在', 405: '不支持该操作', 413: '文件过大，最多 2MB'}
            response, status = error(exception.code, messages.get(exception.code, '请求失败'))
            if exception.code == 405:
                response.headers['Allow'] = ', '.join(exception.valid_methods or [])
            return response, status
        return exception

    @app.errorhandler(sqlite3.Error)
    def handle_database_error(exception):
        LOG.exception('SQLite request failed')
        return error(503, '数据暂时无法读取，请稍后重试')

    def cookie_token_hash():
        token = request.cookies.get(cookie_name, '')
        if len(token) != 43:
            return None
        return hashlib.sha256(f'{cookie_name}:{token}'.encode()).hexdigest()

    def session_record():
        token_hash = cookie_token_hash()
        if token_hash is None:
            return None
        with connection(database) as db:
            return db.execute('SELECT csrf FROM admin_sessions WHERE token_hash=? AND expires>?',
                              (token_hash, int(time.time()))).fetchone()

    def session_required(write=False):
        record = session_record()
        if not record:
            return error(401, '请先登录管理页')
        if write and not hmac.compare_digest(request.headers.get('X-CSRF-Token', '').encode(), record[0].encode()):
            return error(403, '会话校验失败，请刷新管理页')
        return None

    def issue_session(db):
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        now = int(time.time())
        db.execute('DELETE FROM admin_sessions WHERE expires<=? OR token_hash=?', (now, cookie_token_hash()))
        token_hash = hashlib.sha256(f'{cookie_name}:{token}'.encode()).hexdigest()
        db.execute('INSERT INTO admin_sessions VALUES(?,?,?)', (token_hash, csrf, now + SESSION_LIFETIME))
        response = jsonify(csrf=csrf)
        response.set_cookie(cookie_name, token, max_age=SESSION_LIFETIME, httponly=True,
                            samesite='Strict', secure=secure)
        return response

    def read_json():
        data = request.get_json()
        if not isinstance(data, dict):
            abort(400)
        return data

    @app.get('/api/session')
    def session_status():
        record = session_record()
        with connection(database) as db:
            setup = not secure and password_record(db) is None
        return jsonify(setup=setup, authenticated=bool(record), csrf=record[0] if record else None)

    @app.post('/api/setup')
    def setup_admin():
        if secure:
            abort(404)
        password = read_json().get('password')
        with connection(database) as db:
            db.execute('BEGIN IMMEDIATE')
            if password_record(db):
                return error(409, '已设置密码，请登录')
            try:
                set_password(db, password)
            except ValueError as exc:
                return error(400, str(exc))
            return issue_session(db)

    @app.post('/api/login')
    def login():
        password = read_json().get('password')
        if not password_bytes(password):
            return error(400, '密码格式错误')
        address = request.remote_addr or ''
        with state_lock:
            now = time.monotonic()
            while attempts and attempts[0][0] <= now - 60:
                attempts.popleft()
            if len(attempts) >= 20 or sum(ip == address for _, ip in attempts) >= 5:
                response, status = error(429, '尝试过多，请一分钟后重试')
                response.headers['Retry-After'] = '60'
                return response, status
            attempts.append((now, address))
        with connection(database) as db:
            db.execute('BEGIN IMMEDIATE')
            record = password_record(db)
            if not record or not hmac.compare_digest(record['hash'], password_digest(
                    password, record['salt'], record.get('iterations', 260_000))):
                return error(401, '密码不正确')
            return issue_session(db)

    @app.post('/api/logout')
    def logout():
        if denial := session_required(write=True):
            return denial
        with connection(database) as db:
            db.execute('DELETE FROM admin_sessions WHERE token_hash=?', (cookie_token_hash(),))
        response = jsonify(ok=True)
        response.delete_cookie(cookie_name, httponly=True, secure=secure, samesite='Strict')
        return response

    @app.get('/api/content')
    @app.get('/api/admin/content')
    def list_content():
        private = request.path == '/api/admin/content'
        if private and (denial := session_required()):
            return denial
        with connection(database) as db:
            condition = '' if private else ' WHERE published=1'
            fields = ('id,kind,title,substr(body,1,160) AS body,summary,published,created,updated,format'
                      if not private and request.args.get('compact') == '1' else CONTENT_FIELDS)
            rows = db.execute(f'SELECT {fields} FROM content{condition} ORDER BY created DESC,id')
            items = [dict(row) for row in rows]
            setting = db.execute("SELECT value FROM settings WHERE key='recommendation'").fetchone()
            recommendation = json.loads(setting[0]) if setting else None
            if recommendation and not any(item['id'] == recommendation['id'] and item['published']
                                          for item in items):
                recommendation = None
            return jsonify(items=items, recommendation=recommendation)

    @app.route('/api/admin/content', methods=['POST', 'DELETE'])
    def change_content():
        if denial := session_required(write=True):
            return denial
        data = read_json()
        identifier = data.get('id')
        with connection(database) as db:
            db.execute('BEGIN IMMEDIATE')
            if request.method == 'DELETE':
                if not isinstance(identifier, str):
                    return error(400, '缺少内容编号')
                removed = db.execute('DELETE FROM content WHERE id=?', (identifier,)).rowcount
                if removed:
                    clear_recommendation(db, identifier)
                return jsonify(ok=bool(removed)), 200 if removed else 404
            kind, title, body = (data.get(key) for key in ('kind', 'title', 'body'))
            body_format = data.get('format')
            summary, published = data.get('summary', ''), data.get('published', False)
            if (not isinstance(kind, str) or kind not in KINDS or not valid_text(title, 200)
                    or not valid_text(body, 500_000) or not valid_text(summary, 1_000, required=False)
                    or type(published) is not bool
                    or (body_format is not None and (not isinstance(body_format, str) or body_format not in FORMATS))):
                return error(400, '请填写分类、标题和正文；标题最多 200 字，正文最多 50 万字')
            old = None
            if identifier is not None:
                if isinstance(identifier, str):
                    old = db.execute('SELECT format FROM content WHERE id=?', (identifier,)).fetchone()
                if not old:
                    return error(404, '内容已不存在')
            item = store_content(db, kind, title, body, summary, published, identifier,
                                 body_format or (old['format'] if old else 'text'))
            if not published or kind == '语录':
                clear_recommendation(db, item['id'])
        return jsonify(id=item['id'], item=item)

    def clear_recommendation(db, identifier):
        row = db.execute("SELECT value FROM settings WHERE key='recommendation'").fetchone()
        if row and json.loads(row[0])['id'] == identifier:
            db.execute("DELETE FROM settings WHERE key='recommendation'")

    @app.post('/api/admin/recommendation')
    def set_recommendation():
        if denial := session_required(write=True):
            return denial
        data = read_json()
        identifier, reason = data.get('id'), data.get('reason', '')
        if not isinstance(identifier, str) or not valid_text(reason, 500, required=False):
            return error(400, '请选择已发布作品，推荐语最多 500 字')
        with connection(database) as db:
            db.execute('BEGIN IMMEDIATE')
            if not identifier:
                db.execute("DELETE FROM settings WHERE key='recommendation'")
                return jsonify(recommendation=None)
            if not db.execute("SELECT 1 FROM content WHERE id=? AND published=1 AND kind<>'语录'",
                              (identifier,)).fetchone():
                return error(400, '请选择已发布的文章、随笔或小说')
            setting = {'id': identifier, 'reason': reason.strip()}
            db.execute("INSERT OR REPLACE INTO settings VALUES('recommendation',?)",
                       (json.dumps(setting, ensure_ascii=False),))
        return jsonify(recommendation=setting)

    @app.post('/api/admin/preview')
    def preview_body():
        if denial := session_required(write=True):
            return denial
        data = read_json()
        body, body_format = data.get('body'), data.get('format')
        if (not valid_text(body, 500_000, required=False) or
                not isinstance(body_format, str) or body_format not in FORMATS):
            return error(400, '无法预览该正文')
        return jsonify(html=render_body(body, body_format)[0])

    @app.post('/api/admin/import')
    def import_document():
        if denial := session_required(write=True):
            return denial
        data = read_json()
        kind = data.get('kind')
        if kind not in ('文章', '小说'):
            return error(400, '请选择上传为文章或小说')
        try:
            title, body, body_format = read_document(data.get('filename'), data.get('file'))
        except ValueError as exc:
            return error(400, str(exc))
        if not valid_text(title, 200) or not valid_text(body, 500_000):
            return error(400, '请检查文件名和正文。标题最多 200 字，正文最多 50 万字')
        with connection(database) as db:
            item = store_content(db, kind, title, body, '', False, body_format=body_format)
        return jsonify(id=item['id'], item=item), 201

    @app.get('/')
    @app.get('/index.html')
    def home():
        if request.args.get('view') != 'public' and session_record():
            response = redirect('/admin')
            response.headers['X-Robots-Tag'] = 'noindex'
            return response
        return pages.home()

    @app.get('/posts/<identifier>')
    def public_entry(identifier):
        with connection(database) as db:
            return pages.entry(db, identifier)

    @app.get('/search')
    def search():
        query = request.args.get('q', '')[:100].strip()
        with connection(database) as db:
            return pages.search(db, query)

    @app.get('/sitemap.xml')
    def sitemap():
        with connection(database) as db:
            return pages.sitemap(db)

    @app.get('/robots.txt')
    def robots():
        return pages.robots()

    @app.get('/healthz')
    def health():
        with connection(database) as db:
            db.execute('SELECT 1 FROM content LIMIT 1').fetchone()
        return jsonify(ok=True)

    @app.get('/publications/citrullus')
    @app.get('/publications/citrullus/')
    def publication():
        return send_from_directory(directory, 'publications/citrullus/index.html')

    @app.get('/publications/citrullus/<filename>')
    def publication_asset(filename):
        known_files = {'cover.webp', 'pages.json', 'citrullus.pdf'}
        if filename not in known_files and not (
                len(filename) == 13 and filename.startswith('page-') and filename.endswith('.webp')
                and filename[5:8].isascii() and filename[5:8].isdigit()):
            abort(404)
        return send_from_directory(directory / 'publications/citrullus', filename)

    @app.get('/admin')
    @app.get('/admin/')
    @app.get('/admin.html')
    def admin():
        return send_from_directory(directory, 'admin.html')

    @app.get('/<path:asset>')
    def assets(asset):
        path = (directory / asset).resolve()
        if not path.is_relative_to(directory) or path.suffix not in {'.css', '.js', '.woff2', '.ico'}:
            abort(404)
        return send_from_directory(directory, asset)

    return app


def valid_text(text, limit, required=True):
    return (isinstance(text, str) and len(text) <= limit and (bool(text.strip()) or not required)
            and all(not 0xd800 <= ord(c) <= 0xdfff for c in text))


def create_server(port, database, directory, host='127.0.0.1'):
    return make_server(host, port, create_app(database, directory), threaded=True)
