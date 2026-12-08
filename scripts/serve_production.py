"""Run the production WSGI application behind a local HTTPS reverse proxy."""
import logging

from waitress import serve

from server_app import MAX_BODY
from wsgi import application


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO)
    serve(application, host='127.0.0.1', port=4174, threads=4,
          trusted_proxy='127.0.0.1', trusted_proxy_count=1,
          trusted_proxy_headers={'x-forwarded-for', 'x-forwarded-proto'},
          clear_untrusted_proxy_headers=True, max_request_body_size=MAX_BODY,
          max_request_header_size=16_384, channel_timeout=30)
