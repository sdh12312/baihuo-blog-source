"""Serve the current prototype without stale HTML, CSS or module caches."""
from pathlib import Path
import argparse
from server_app import create_server


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4173)
    parser.add_argument('--database', type=Path, default=Path(__file__).resolve().parents[1] / 'data' / 'blog.sqlite3')
    args = parser.parse_args()
    directory = Path(__file__).resolve().parents[1] / 'design'
    with create_server(args.port, args.database, directory) as server:
        print(f'Preview: http://127.0.0.1:{args.port}/', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
