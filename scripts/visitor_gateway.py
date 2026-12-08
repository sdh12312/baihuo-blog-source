"""Loopback-only, read-only gateway for sharing the 4173 visitor pages."""
import argparse
import http.client
import re
from urllib.parse import urlencode

from flask import Flask, Response, request

PUBLIC_ASSETS = frozenset({
    '/app.js', '/archive-background.js', '/archive-data.js', '/archive-portal.js',
    '/content.js', '/editorial-motion.js', '/favicon.ico', '/fonts.css', '/greetings.js',
    '/inner-motion.js', '/literary.css', '/portal-motion.js', '/publication.css', '/publication.js',
    '/reading-progress.js', '/spatial.js', '/styles.css', '/theme.css', '/theme.js', '/writing-editor.js',
    '/fonts/display-102ae1e28b.woff2', '/fonts/sans-753e0a1521.woff2',
    '/fonts/serif-53695554b6.woff2', '/vendor/three.core.js', '/vendor/three.module.js',
    '/publications/citrullus/cover.webp', '/publications/citrullus/pages.json',
    '/publications/citrullus/citrullus.pdf',
})
PUBLIC_BOOK = '/publications/citrullus'
PUBLIC_PATH = re.compile(r'/(?:posts/[a-f0-9]{24}|publications/citrullus/page-[0-9]{3}\.webp)\Z')
SINGLE_RANGE = re.compile(r'bytes=(?:[0-9]{1,12}-[0-9]{0,12}|-[0-9]{1,12})\Z')
PUBLIC_HEADERS = ('Content-Type', 'Content-Length', 'Content-Range', 'Accept-Ranges', 'Content-Disposition')
OWNER_TEMPLATE = re.compile(rb'<template id="inline-editor-template">.*?</template>', re.DOTALL)
MANAGEMENT_LINK = re.compile(rb'<a href="/admin(?:/|\.html)?">[^<]*</a>')
VISITOR_ROBOTS = (
    'User-agent: *\n'
    'User-agent: ChatGPT-User\nUser-agent: Claude-User\nUser-agent: Google-Agent\n'
    'Allow: /\n'
    'Disallow: /admin\nDisallow: /api/admin/\nDisallow: /api/session\n'
    'Disallow: /api/login\nDisallow: /api/setup\nDisallow: /api/logout\n'
    'Disallow: /tools/\nDisallow: /data/\nDisallow: /.git/\n'
)


def public_target(path, args):
    if path in ('/', '/index.html'):
        return '/?view=public&preview=1'
    if path == '/search':
        return '/search?' + urlencode({'q': args.get('q', '')[:100]})
    if path == '/api/content':
        return '/api/content?compact=1' if args.get('compact') == '1' else '/api/content'
    if path in (PUBLIC_BOOK, PUBLIC_BOOK + '/') or path in PUBLIC_ASSETS or PUBLIC_PATH.fullmatch(path):
        return path
    return None


def visitor_html(body):
    body = OWNER_TEMPLATE.sub(b'', body, count=1)
    body = MANAGEMENT_LINK.sub(b'', body)
    return body.replace(b'<link rel="stylesheet" href="/writing-editor.css">', b'')


def create_gateway(upstream_port=4173):
    app = Flask(__name__, static_folder=None)

    @app.after_request
    def protect(response):
        response.headers.update({
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'same-origin',
            'Content-Security-Policy': (
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
            ),
        })
        return response

    @app.before_request
    def forward():
        if request.path == '/robots.txt' and request.method in ('GET', 'HEAD'):
            return Response(VISITOR_ROBOTS, mimetype='text/plain')
        target = public_target(request.path, request.args)
        if not target:
            return Response('Not found\n', status=404, mimetype='text/plain')
        if request.method not in ('GET', 'HEAD'):
            return Response('Method not allowed\n', status=405, headers={'Allow': 'GET, HEAD'}, mimetype='text/plain')

        headers = {'Accept-Encoding': 'identity'}
        requested_range = request.headers.get('Range', '')
        if target == PUBLIC_BOOK + '/citrullus.pdf' and SINGLE_RANGE.fullmatch(requested_range):
            headers['Range'] = requested_range
        connection = http.client.HTTPConnection('127.0.0.1', upstream_port, timeout=20)
        try:
            # Build a fresh request so visitor cookies, authorization and forwarded
            # headers never reach the local author service.
            connection.request(request.method, target, headers=headers)
            upstream = connection.getresponse()
            copied = {key: value for key in PUBLIC_HEADERS if (value := upstream.getheader(key)) is not None}
            if upstream.status == 404:
                connection.close()
                return Response('Not found\n', status=404, mimetype='text/plain')
            if upstream.status not in (200, 206, 416):
                connection.close()
                return Response('Preview unavailable\n', status=502, mimetype='text/plain')
            if request.method == 'HEAD':
                connection.close()
                return Response(status=upstream.status, headers=copied)
            if copied.get('Content-Type', '').startswith('text/html'):
                body = visitor_html(upstream.read())
                connection.close()
                copied.pop('Content-Length', None)
                return Response(body, status=upstream.status, headers=copied)
        except (OSError, http.client.HTTPException):
            connection.close()
            return Response('Preview unavailable\n', status=502, mimetype='text/plain')

        def stream():
            try:
                while chunk := upstream.read(128 * 1024):
                    yield chunk
            finally:
                connection.close()

        response = Response(stream(), status=upstream.status, headers=copied)
        response.call_on_close(connection.close)
        return response

    return app


if __name__ == '__main__':
    from waitress import serve

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4181)
    parser.add_argument('--upstream-port', type=int, default=4173)
    args = parser.parse_args()
    serve(create_gateway(args.upstream_port), host='127.0.0.1', port=args.port,
          threads=8, max_request_body_size=2048, max_request_header_size=16384, ident='visitor-preview')
