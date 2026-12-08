"""Fetch OFL Google Fonts as local, prototype-specific text subsets."""
from pathlib import Path
import re, hashlib, urllib.parse, urllib.request

root = Path(__file__).resolve().parents[1] / 'design'
out = root / 'fonts'
out.mkdir(exist_ok=True)
source = '\n'.join(p.read_text(encoding='utf-8') for p in root.glob('*') if p.suffix in ('.html', '.js'))
characters = ''.join(sorted(set(source + '文字的潮汐档案书写随笔小说记忆收藏片段缓慢展开归档未完成页间风起暂停背景继续背景')))
families = [
    ('Noto Serif SC:wght@400;500', 'Archive Serif', 'serif', characters),
    ('Noto Sans SC:wght@400;500', 'Archive Sans', 'sans', characters),
    ('Cormorant Garamond:ital,wght@1,400', 'Archive Display', 'display', ''.join(chr(n) for n in range(32,127))),
]
rules = []
for family, alias, slug, chars in families:
    url = 'https://fonts.googleapis.com/css2?' + urllib.parse.urlencode({'family':family,'display':'swap','text':chars})
    req = urllib.request.Request(url, headers={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'})
    css = urllib.request.urlopen(req, timeout=60).read().decode()
    downloads = {}
    for number, remote in enumerate(dict.fromkeys(re.findall(r'url\((https://[^)]+)\)', css))):
        data = urllib.request.urlopen(remote, timeout=60).read()
        name = f'{slug}-{hashlib.sha256(data).hexdigest()[:10]}.woff2'
        (out/name).write_bytes(data)
        downloads[remote] = name
        print(name, len(data))
    css = re.sub(r"font-family: '[^']+'", f"font-family: '{alias}'", css)
    for remote, name in downloads.items(): css = css.replace(remote, f'./fonts/{name}')
    rules.append(css)
(root/'fonts.css').write_text('\n'.join(rules), encoding='utf-8')
for family, folder in [('notoserifsc','serif'),('notosanssc','sans'),('cormorantgaramond','display')]:
    url = f'https://raw.githubusercontent.com/google/fonts/main/ofl/{family}/OFL.txt'
    (out/f'{folder}-OFL.txt').write_bytes(urllib.request.urlopen(url, timeout=60).read())
