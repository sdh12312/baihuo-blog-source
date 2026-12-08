"""CommonMark rendering shared by the writing preview and the public reader."""
from urllib.parse import urlsplit

from markdown_it import MarkdownIt

FORMATS = {'text', 'markdown'}
renderer = MarkdownIt('commonmark', {'html': False}).disable('image')


def safe_link(url):
    if any(char.isspace() or char == '\\' for char in url) or url.startswith('//'):
        return False
    try:
        target = urlsplit(url)
        if target.scheme:
            return (target.scheme in ('http', 'https') and bool(target.hostname)
                    and not target.username and not target.password)
        return not target.netloc
    except ValueError:
        return False


renderer.validateLink = safe_link


def render_markdown(body):
    env = {}
    tokens = renderer.parse(body, env)
    headings = []
    for index, token in enumerate(tokens[:-1]):
        if token.type != 'heading_open':
            continue
        inline = tokens[index + 1]
        label = ''.join((child.content if child.type in ('text', 'code_inline') else
                         ' ' if child.type in ('softbreak', 'hardbreak') else '')
                        for child in inline.children or ()).strip()
        anchor = f'section-{len(headings) + 1}'
        token.attrSet('id', anchor)
        # The post title already occupies h1.
        level = max(2, int(token.tag[1]))
        token.tag = tokens[index + 2].tag = f'h{level}'
        headings.append((anchor, label or '小节', level))
    return renderer.renderer.render(tokens, renderer.options, env), headings, None
