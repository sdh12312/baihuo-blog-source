"""WSGI entry point configured by the hosting environment."""
import os
from pathlib import Path

from flask import request

from server_app import connection, create_app, password_record
from visitor_gateway import visitor_html

def production_application():
    database = Path(os.environ['BLOG_DATABASE'])
    directory = Path(__file__).resolve().parents[1] / 'design'
    if os.environ.get('BLOG_SSH_TUNNEL') == '1':
        if not database.is_file():
            raise RuntimeError('The migrated blog database is missing')
        with connection(database) as db:
            if not password_record(db):
                raise RuntimeError('The migrated blog database has no administrator')
        app = create_app(database, directory, indexable=False)

        @app.after_request
        def hide_owner_controls(response):
            if (request.headers.get('X-Blog-Visitor') == '1' and response.mimetype == 'text/html'
                    and not response.direct_passthrough):
                response.set_data(visitor_html(response.get_data()))
            return response

        return app

    return create_app(
        database,
        directory,
        public_origin=os.environ['BLOG_ORIGIN'],
        indexable=os.environ.get('BLOG_INDEX', '0') == '1',
    )


application = production_application()
