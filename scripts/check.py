"""Check local asset references and JavaScript syntax without npm dependencies."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, unquote
import re
import shutil
import subprocess
import sys

root = Path(__file__).resolve().parents[1] / 'design'
errors = []
references = []


class References(HTMLParser):
    def __init__(self, source):
        super().__init__(); self.source = source
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        for name in ('src', 'href'):
            if name in attrs:
                references.append((self.source, attrs[name]))


for source in root.rglob('*.html'):
    References(source).feed(source.read_text(encoding='utf-8-sig'))
for source in root.glob('*.css'):
    references.extend((source, value.strip('"\'')) for value in re.findall(r'url\(([^)]+)\)', source.read_text(encoding='utf-8')))
for source in [*root.glob('*.js'), *root.joinpath('vendor').glob('*.js')]:
    references.extend((source, value) for value in re.findall(r"(?<![\w-])(?:from\s+|import\s*\(\s*|import\s+)['\"]([^'\"]+)['\"]", source.read_text(encoding='utf-8')))
for source, value in references:
    parsed = urlsplit(value)
    if parsed.scheme or parsed.netloc or not parsed.path:
        continue
    if parsed.path in ('/admin', '/admin/', '/search',
                       '/publications/citrullus/citrullus.pdf',
                       '/publications/citrullus/page-001.webp'):
        continue
    target = root / unquote(parsed.path).lstrip('/') if parsed.path.startswith('/') else source.parent / unquote(parsed.path)
    if target.is_dir(): target = target / 'index.html'
    if not target.is_file():
        errors.append(f'{source.name}: missing {value}')

node = shutil.which('node')
if not node:
    errors.append('Node.js is required for the JavaScript syntax check')
else:
    for source in root.glob('*.js'):
        result = subprocess.run([node, '--check', str(source)], capture_output=True, text=True)
        if result.returncode:
            errors.append(result.stderr.strip())
if errors:
    print('\n'.join(errors)); sys.exit(1)
print(f'PASS: {len(references)} asset references; all application JavaScript parses')
