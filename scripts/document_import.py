"""Extract editable text and structural formatting from uploaded documents."""
import base64
import io
import re
import zipfile
import zlib
from pathlib import PurePosixPath
from xml.etree import ElementTree
from markdown_body import safe_link

MAX_UPLOAD_BYTES = 1_000_000
MAX_DOCUMENT_XML = 8_000_000
WORD_NAMESPACES = (
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
)


def read_document(filename, encoded):
    if not isinstance(filename, str) or not isinstance(encoded, str):
        raise ValueError('请选择 DOCX、TXT 或 Markdown 文件')
    path = PurePosixPath(filename.replace('\\', '/'))
    extension = path.suffix.lower()
    if extension not in {'.docx', '.txt', '.md', '.markdown'}:
        raise ValueError('请选择 DOCX、TXT 或 Markdown 文件')
    if len(encoded) > 4 * ((MAX_UPLOAD_BYTES + 2) // 3):
        raise ValueError('文件最多 1 MB')
    try:
        content = base64.b64decode(encoded, validate=True)
    except ValueError as exc:
        raise ValueError('文件传输失败，请重新选择') from exc
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError('文件最多 1 MB')
    if extension == '.docx':
        text, body_format = read_word(content)
    else:
        text = read_text(content)
        body_format = 'markdown' if extension in {'.md', '.markdown'} else 'text'
    if not text.strip() or '\x00' in text:
        raise ValueError('文件中没有可读取的正文')
    return path.stem.strip(), text.strip(), body_format


def read_text(content):
    if content.startswith((b'\xff\xfe', b'\xfe\xff')):
        try:
            return content.decode('utf-16')
        except UnicodeDecodeError as exc:
            raise ValueError('TXT 编码无法读取，请另存为 UTF-8') from exc
    for encoding in ('utf-8-sig', 'gb18030'):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError('TXT 编码无法读取，请另存为 UTF-8')


def read_xml(archive, filename, required=False):
    try:
        document = archive.getinfo(filename)
    except KeyError:
        if required:
            raise
        return None
    if document.file_size > MAX_DOCUMENT_XML:
        raise ValueError('Word 文档展开后过大，请拆分文件')
    raw = archive.read(document)
    encoding = 'utf-16' if raw.startswith((b'\xff\xfe', b'\xfe\xff')) else 'utf-8-sig'
    xml = raw.decode(encoding)
    if '<!DOCTYPE' in xml or '<!ENTITY' in xml:
        raise ValueError('Word 文档含有无法导入的声明')
    return ElementTree.fromstring(xml)


def read_word(content):
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            root = read_xml(archive, 'word/document.xml', required=True)
            styles = read_xml(archive, 'word/styles.xml')
            numbering = read_xml(archive, 'word/numbering.xml')
            links = read_xml(archive, 'word/_rels/document.xml.rels')
    except (zipfile.BadZipFile, KeyError, RuntimeError, NotImplementedError,
            UnicodeDecodeError, ElementTree.ParseError, OSError, zlib.error) as exc:
        raise ValueError('无法读取该 DOCX，请用 Word 另存为 DOCX 后重试') from exc

    namespace = next((f'{{{name}}}' for name in WORD_NAMESPACES if root.tag == f'{{{name}}}document'), None)
    body = root.find(namespace + 'body') if namespace else None
    if body is None:
        raise ValueError('该 DOCX 没有可读取的正文')
    return word_paragraphs(body, namespace, styles, numbering, links)


def markdown_literal(value):
    return re.sub(r'([\\\x60*_{}\[\]<>!#+|~&()\-.])', r'\\\1', value).replace('\n', '  \n')


def word_paragraphs(body, ns, styles, numbering, links):
    def value(node, path, attr='val'):
        if node is not None:
            found = node.find('/'.join(ns + part for part in path.split('/')))
            if found is not None:
                return found.get(ns + attr)
        return None

    special = {ns + 'tab': '\t', ns + 'br': '\n', ns + 'cr': '\n'}

    def text_of(node):
        return ''.join((part.text or '') if part.tag == ns + 't' else special.get(part.tag, '')
                       for part in node.iter())

    def enabled(run, prop):
        node = run.find(f'{ns}rPr/{ns}{prop}')
        return node is not None and node.get(ns + 'val') not in ('0', 'false', 'off')

    def inline(container):
        pieces = []
        for child in container:
            if child.tag == ns + 'r':
                marker = ('**' if enabled(child, 'b') else '') + ('*' if enabled(child, 'i') else '')
                text = text_of(child)
                if pieces and pieces[-1][0] == marker:
                    text = pieces.pop()[1] + text
                pieces.append((marker, text))
            elif child.tag == ns + 'hyperlink':
                target = next((targets.get(v) for k, v in child.attrib.items() if k.endswith('}id')), None)
                text = inline(child)
                pieces.append((None, f'[{text}](<{target}>)' if target else text))
            else:
                pieces.append(('', text_of(child)))
        result = []
        for marker, text in pieces:
            if marker is None:
                result.append(text)
                continue
            text = markdown_literal(text)
            if marker and text.strip():
                start = len(text) - len(text.lstrip())
                end = len(text.rstrip())
                text = text[:start] + marker + text[start:end] + marker + text[end:]
            result.append(text)
        return ''.join(result)

    styles_by_id = {node.get(ns + 'styleId'): node for node in (() if styles is None else styles)}
    abstract = {node.get(ns + 'abstractNumId'): node for node in
                (() if numbering is None else numbering.findall(ns + 'abstractNum'))}
    numbering_by_id = {node.get(ns + 'numId'): abstract.get(value(node, 'abstractNumId')) for node in
                       (() if numbering is None else numbering.findall(ns + 'num'))}
    targets = {}
    for relation in (() if links is None else links):
        target = relation.get('Target', '')
        if (relation.get('Type', '').endswith('/hyperlink') and relation.get('TargetMode') == 'External'
                and '<' not in target and '>' not in target and safe_link(target)):
            targets[relation.get('Id')] = target

    plain, blocks = [], []
    previous_list = None
    rich = False
    for para in body.iter(ns + 'p'):
        text = text_of(para)
        plain.append(text)
        if not text.strip():
            previous_list = None
            continue
        formatted = inline(para).strip()
        style_id = value(para, 'pPr/pStyle') or ''
        style = styles_by_id.get(style_id)
        style_name = value(style, 'name') or style_id
        heading = re.fullmatch(r'(?:heading|标题)\s*([1-6])', style_name, re.IGNORECASE)
        outline = value(para, 'pPr/outlineLvl') or value(style, 'pPr/outlineLvl')
        list_id = value(para, 'pPr/numPr/numId') or value(style, 'pPr/numPr/numId')
        list_level = value(para, 'pPr/numPr/ilvl') or '0'
        if list_id and list_id != '0':
            level = min(int(list_level), 8) if re.fullmatch(r'[0-9]{1,2}', list_level) else 0
            definition = numbering_by_id.get(list_id)
            node = next((n for n in definition if n.get(ns + 'ilvl') == list_level), None) if definition is not None else None
            marker = '- ' if value(node, 'numFmt') in (None, 'bullet', 'none') else '1. '
            indent = 4 * level if previous_list == list_id else 0
            formatted = ' ' * indent + marker + formatted.replace('\n', '\n' + ' ' * (indent + len(marker)))
            if previous_list == list_id:
                blocks[-1] += '\n' + formatted
            else:
                blocks.append(formatted)
            previous_list = list_id
            rich = True
            continue
        previous_list = None
        if heading or outline in ('0', '1', '2', '3', '4', '5'):
            level = int(heading.group(1)) if heading else int(outline) + 1
            formatted = '#' * level + ' ' + formatted.replace('\n', ' ')
            rich = True
        elif style_name.lower().replace(' ', '') in ('quote', 'intensequote', '引用', '明显引用'):
            formatted = '> ' + formatted.replace('\n', '\n> ')
            rich = True
        else:
            rich |= formatted != markdown_literal(text.strip())
        blocks.append(formatted)
    return ('\n\n'.join(blocks), 'markdown') if rich else ('\n\n'.join(plain), 'text')
