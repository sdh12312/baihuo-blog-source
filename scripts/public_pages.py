"""Public permalinks and indexing metadata using the existing reading styles."""
import html
import re
from hashlib import sha256
from pathlib import Path
from unicodedata import normalize
from urllib.parse import urlsplit
from xml.sax.saxutils import escape as xml_escape

from flask import Response, abort
from article_notes import RELATED_READING, SUBHEADINGS
from markdown_body import render_markdown

SITE_NAME = 'd2b on AIR'
DESCRIPTION = 'd2b on AIR，收录文章、随笔和小说。'
CONTENT_ID = re.compile(r'[a-f0-9]{24}\Z')
ROBOTS_META = '<meta name="robots" content="noindex,nofollow">'
STANDALONE_URL = re.compile(r'https?://[^\s<>"\'\\]+\Z', re.IGNORECASE)
BANGUMI_SOURCE = re.compile(r'\n\s*\n原载于 Bangumi\n(https://bgm\.tv/blog/(\d+))\s*\Z')
IMPORTED_HEADING = re.compile(
    r'(?:前言|引言|写在前面|后记|结语|[0-9]{1,2}[.．]?|'
    r'(?:[〇零一二三四五六七八九十]+、|[0-9]{1,2}[.．]\s*|Part\.\d+\s+).{1,54})\Z', re.IGNORECASE
)
ARTICLE_QUOTE_END = {'「': '」', '『': '』', '“': '”'}
SEPARATE_LINE = re.compile(r'(?:[-*•]\s|\d+[.)]\s|[—]{2}|〖|https?://)')


def render_paragraph(line, *, quoted=False):
    url = line.strip()
    standalone = bool(SEPARATE_LINE.match(url))
    text = html.escape(line if quoted or standalone else line.lstrip())
    if STANDALONE_URL.fullmatch(url):
        try:
            target = urlsplit(url)
        except ValueError:
            pass
        else:
            if target.hostname and not target.username and not target.password:
                text = f'<a href="{html.escape(url, quote=True)}">{text}</a>'
    element = '<p class="entry-line">' if standalone and not quoted else '<p>'
    return f'{element}{text}</p>'


def render_entry_body(body):
    """Keep original text and paragraph breaks, with structure for the imported logs."""
    source = BANGUMI_SOURCE.search(body)
    source_id = source.group(2) if source else None
    subheadings = SUBHEADINGS.get(source_id, ())
    if source:
        body = body[:source.start()]
    lines = body.splitlines()
    markup = []
    headings = []
    quote_end = None
    part = subsection = 0
    for index, line in enumerate(lines):
        clean = line.strip()
        if not clean:
            if quote_end:
                markup.append('</blockquote>')
                quote_end = None
            if not markup or markup[-1] != '<div class="entry-break" aria-hidden="true"></div>':
                markup.append('<div class="entry-break" aria-hidden="true"></div>')
            continue
        if source and not quote_end and (clean in subheadings or IMPORTED_HEADING.fullmatch(clean)):
            if part and clean in subheadings:
                subsection += 1
                anchor = f'part-{part}-{subsection}'
                level = 3
            else:
                part += 1
                subsection = 0
                anchor = f'part-{part}'
                level = 2
            headings.append((anchor, clean, level))
            markup.append(f'<h{level} id="{anchor}">{html.escape(clean)}</h{level}>')
            continue
        if source and not quote_end and clean[0] in ARTICLE_QUOTE_END:
            end = ARTICLE_QUOTE_END[clean[0]]
            for excerpt_line in lines[index:index + 12]:
                if not excerpt_line.strip():
                    break
                if excerpt_line.rstrip().endswith(end):
                    quote_end = end
                    markup.append('<blockquote>')
                    break
        markup.append(render_paragraph(line, quoted=bool(quote_end)))
        if quote_end and clean.endswith(quote_end):
            markup.append('</blockquote>')
            quote_end = None
    if quote_end:
        markup.append('</blockquote>')
    if source:
        url = html.escape(source.group(1), quote=True)
        markup.append(f'<footer class="entry-source"><a href="{url}">Bangumi 原文 ↗</a></footer>')
    return ''.join(markup), headings, source_id


def render_body(body, body_format):
    return render_markdown(body) if body_format == 'markdown' else render_entry_body(body)


def render_directory(headings):
    groups = []
    ancestors = [(0, groups)]
    for anchor, label, level in headings:
        while ancestors[-1][0] >= level:
            ancestors.pop()
        children = []
        ancestors[-1][1].append((anchor, label, children))
        ancestors.append((level, children))

    def render_groups(entries):
        items = [f'<li><a href="#{anchor}">{html.escape(label)}</a>{render_groups(children)}</li>'
                 for anchor, label, children in entries]
        return f'<ul>{"".join(items)}</ul>' if items else ''

    return ('<details class="entry-toc"><summary>目录</summary><nav aria-label="文章目录">'
            + render_groups(groups) + '</nav></details>')


def render_related(db, source_id):
    items = []
    for related_source, reason in RELATED_READING.get(source_id, ()):
        identifier = sha256(f'bangumi:{related_source}'.encode()).hexdigest()[:24]
        row = db.execute('SELECT title FROM content WHERE id=? AND published=1', (identifier,)).fetchone()
        if row:
            items.append(f'<li><a href="/posts/{identifier}">{html.escape(row["title"])}</a><p>{html.escape(reason)}</p></li>')
    if not items:
        return ''
    return '<section class="entry-related" aria-labelledby="related-heading"><h2 id="related-heading">接着读</h2><ul>' + ''.join(items) + '</ul></section>'


def search_text(text):
    return ' '.join(normalize('NFKC', text).casefold().split())


def search_excerpt(text, terms):
    compact = ' '.join(text.split())
    if len(compact) <= 100:
        return compact
    folded = search_text(compact)
    positions = [offset for term in terms if (offset := folded.find(term)) >= 0]
    start = max(0, min(positions, default=0) - 24)
    end = start + 100
    return ('…' if start else '') + compact[start:end].strip() + ('…' if end < len(compact) else '')


def search_posts(db, terms):
    matches = []
    rows = db.execute(
        'SELECT id,kind,title,summary,body,created FROM content WHERE published=1 ORDER BY created DESC,id'
    )
    for item in rows:
        if not CONTENT_ID.fullmatch(item['id']):
            continue
        body = BANGUMI_SOURCE.sub('', item['body'])
        title, summary, prose = map(search_text, (item['title'], item['summary'], body))
        scores = [4 if term in title else 2 if term in summary else 1 if term in prose else 0 for term in terms]
        if not all(scores):
            continue
        context = body if 1 in scores else item['summary'] or body
        excerpt = search_excerpt(context, [term for term, score in zip(terms, scores) if score == 1] or terms)
        matches.append((sum(scores), item, excerpt))
    matches.sort(key=lambda result: result[0], reverse=True)
    return matches


class PublicPages:
    def __init__(self, directory, origin, indexable):
        self.template = (Path(directory) / 'index.html').read_text(encoding='utf-8')
        self.origin = origin
        self.indexable = bool(origin and indexable)

    def metadata(self, path, title, description, entry=False):
        def escape(value):
            return html.escape(value, quote=True)

        tags = [f'<meta name="description" content="{escape(description)}">',
                f'<meta property="og:title" content="{escape(title)}">',
                f'<meta property="og:description" content="{escape(description)}">',
                f'<meta property="og:type" content="{"article" if entry else "website"}">',
                f'<meta property="og:site_name" content="{SITE_NAME}">',
                '<meta property="og:locale" content="zh_CN">']
        if self.origin:
            url = escape(self.origin + path)
            tags.extend([f'<link rel="canonical" href="{url}">', f'<meta property="og:url" content="{url}">'])
        if not self.indexable:
            tags.append(ROBOTS_META)
        return ''.join(tags)

    def home(self):
        return self.template.replace(ROBOTS_META, self.metadata('/', SITE_NAME, DESCRIPTION))

    def standalone_page(self, title, metadata, view, main):
        page = self.template.replace(ROBOTS_META, metadata).replace(
            f'<title>{SITE_NAME}</title>', f'<title>{html.escape(title)}</title>'
        ).replace('data-view="home"', f'data-view="{view}"')
        page = re.sub(r'<script[^>]*></script>', '', page)
        page = page.replace('</head>', '<script src="/theme.js?v=4"></script></head>', 1)
        page = re.sub(r'<button id="motion-toggle"[^>]*>.*?</button>', '', page)
        page = re.sub(r'href="#(?!sample")', 'href="/?view=public#', page)
        page = re.sub(r'<main>.*?</main>', lambda _: '<main>' + main + '</main>', page, count=1, flags=re.S)
        return page.replace('href="fonts.css', 'href="/fonts.css').replace('href="styles.css', 'href="/styles.css')

    def search(self, db, query):
        terms = tuple(dict.fromkeys(search_text(query).split()))
        text = ''
        if terms:
            matches = search_posts(db, terms)
            if matches:
                links = []
                for _, item, excerpt in matches:
                    date = html.escape(item['created'][:10], quote=True)
                    links.append(
                        f'<li><a class="content-row" href="/posts/{item["id"]}">'
                        f'<span class="search-meta">{html.escape(item["kind"])} <time datetime="{date}">{date}</time></span>'
                        f'<h2>{html.escape(item["title"])}</h2><p>{html.escape(excerpt)}</p></a></li>'
                    )
                text = f'<p class="search-status">找到 {len(matches)} 篇</p><ol class="search-results">{"".join(links)}</ol>'
            else:
                text = '<p class="search-status">没有找到匹配内容。可以试试作品名或更短的关键词。</p>'
        main = (
            '<section class="search-page" aria-labelledby="search-title">'
            '<header class="personal-header"><h1 id="search-title">站内搜索</h1></header>'
            '<form class="search-form" action="/search" method="get" role="search">'
            '<label class="sr-only" for="search-query">关键词</label>'
            f'<input id="search-query" type="search" name="q" maxlength="100" value="{html.escape(query, quote=True)}" '
            'placeholder="作品名、标题或正文关键词"><button type="submit">搜索</button></form>'
            f'{text}</section>'
        )
        metadata = self.metadata('/search', '站内搜索', DESCRIPTION)
        if self.indexable:
            metadata += ROBOTS_META
        page = self.standalone_page('站内搜索 · ' + SITE_NAME, metadata, 'search', main)
        response = Response(page, mimetype='text/html')
        response.headers['X-Robots-Tag'] = 'noindex'
        return response

    def entry(self, db, identifier):
        if not CONTENT_ID.fullmatch(identifier):
            abort(404)
        item = db.execute('SELECT kind,title,body,summary,created,format FROM content WHERE id=? AND published=1', (identifier,)).fetchone()
        if not item:
            abort(404)
        title = item['title'] + ' · ' + SITE_NAME
        description = ' '.join((item['summary'] or item['body']).split())[:160]
        metadata = self.metadata('/posts/' + identifier, title, description, entry=True)
        back = {'文章': '#reader', '随笔': '#thoughts', '小说': '#novels', '语录': '#home'}[item['kind']]
        paragraphs, headings, source_id = render_body(item['body'], item['format'])
        date = html.escape(item['created'][:10], quote=True)
        notes = ''
        if item['summary'].strip():
            notes += f'<section class="entry-summary"><h2>摘要</h2><p>{html.escape(item["summary"])}</p></section>'
        if headings:
            notes += render_directory(headings)
        aside = f'<aside class="entry-notes">{notes}</aside>' if notes else ''
        related = render_related(db, source_id)
        article = (
            f'<section id="entry" class="view"><article class="reading-layout">'
            f'<header class="entry-heading"><a href="/?view=public{back}">← 返回{html.escape(item["kind"]) if item["kind"] != "语录" else "首页"}</a>'
            f'<h1>{html.escape(item["title"])}</h1>'
            f'<div class="meta">{html.escape(item["kind"])} <time datetime="{date}">{date}</time></div>'
            '<button class="reading-resume" type="button" hidden>继续上次阅读 <span aria-hidden="true">↓</span></button></header>'
            f'{aside}<div class="prose entry-body" data-format="{html.escape(item["format"], quote=True)}">'
            f'{paragraphs}{related}</div></article>'
            '<div class="reading-progress" aria-hidden="true"><span></span></div></section>'
            '<script type="module" src="/reading-progress.js"></script>'
        )
        return self.standalone_page(title, metadata, 'entry', article)

    def sitemap(self, db):
        urls = []
        if self.origin:
            urls.append(self.origin + '/')
            urls.extend(self.origin + '/posts/' + row['id'] for row in db.execute(
                'SELECT id FROM content WHERE published=1 ORDER BY created DESC,id') if CONTENT_ID.fullmatch(row['id']))
        entries = ''.join(f'<url><loc>{xml_escape(url)}</loc></url>' for url in urls)
        return Response(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{entries}</urlset>',
                        mimetype='application/xml')

    def robots(self):
        text = 'User-agent: *\n'
        if self.indexable:
            text += 'Disallow: /admin\nDisallow: /api/\nDisallow: /healthz\nSitemap: ' + self.origin + '/sitemap.xml\n'
        else:
            text += 'Disallow: /\n'
        return Response(text, mimetype='text/plain')
