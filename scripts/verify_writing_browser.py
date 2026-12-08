"""Run the writing, reading and publication flows in isolated Chrome sessions."""
import argparse
import io
import logging
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

from server_app import connection, create_server, store_content

ROOT = Path(__file__).resolve().parents[1]
PASSWORD = 'browser-test-password'
ARCHIVED = 'a' * 24


def word_fixture():
    word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    document = f'''<w:document xmlns:w="{word}" xmlns:r="{rel}"><w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word 小节</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>加粗内容</w:t></w:r>
        <w:r><w:rPr><w:i/></w:rPr><w:t>斜体文字</w:t></w:r>
        <w:hyperlink r:id="rId1"><w:r><w:t>参考来源</w:t></w:r></w:hyperlink></w:p>
        <w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:t>一段引文</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr>
        <w:r><w:t>列表一</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr>
        <w:r><w:t>列表二</w:t></w:r></w:p></w:body></w:document>'''
    numbering = f'''<w:numbering xmlns:w="{word}">
        <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum>
        <w:num w:numId="3"><w:abstractNumId w:val="1"/></w:num></w:numbering>'''
    links = f'''<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="{rel}/hyperlink" TargetMode="External" Target="https://example.com/"/></Relationships>'''
    stream = io.BytesIO()
    with ZipFile(stream, 'w') as archive:
        archive.writestr('word/document.xml', document)
        archive.writestr('word/numbering.xml', numbering)
        archive.writestr('word/_rels/document.xml.rels', links)
    return stream.getvalue()


def capture(page, output, name):
    if output:
        page.evaluate('document.fonts.ready')
        page.screenshot(path=output / f'{name}.jpg', quality=84, animations='disabled')


def run(browser, base, output):
    owner = browser.new_context(viewport={'width': 1440, 'height': 1000}, reduced_motion='reduce')
    visitor = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True,
                                  has_touch=True, reduced_motion='reduce')
    page, phone = owner.new_page(), visitor.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    phone.on('pageerror', lambda error: errors.append(str(error)))

    page.goto(base + '/admin')
    page.locator('#password').fill(PASSWORD)
    page.get_by_role('button', name='继续', exact=True).click()
    expect(page.locator('#workspace')).to_be_visible()
    # A remembered owner session enters the writing desk through the root URL.
    page.goto(base)
    expect(page).to_have_url(base + '/admin')
    expect(page.locator('#workspace')).to_be_visible()

    source = '# 第一节\n\n一段**加粗**与[文献](https://example.com/)。\n\n> 一句引文\n\n- 列表甲\n- 列表乙\n\n### 分节\n\n结尾。'
    with page.expect_file_chooser() as picker:
        page.locator('#upload-article').click()
    picker.value.set_files({'name': 'Markdown 回归.md', 'mimeType': 'text/markdown',
                            'buffer': source.encode('utf-8')})
    expect(page.locator('#title')).to_have_value('Markdown 回归')
    expect(page.locator('#format')).to_have_value('markdown')
    editor = page.locator('#editor')
    editor.get_by_role('button', name='对照', exact=True).click()
    preview = editor.locator('.writing-preview')
    expect(preview.locator('h2')).to_have_text('第一节')
    expect(preview.locator('strong')).to_have_text('加粗')
    expect(preview.locator('li')).to_have_count(2)
    expect(preview.locator('blockquote')).to_contain_text('一句引文')
    expect(preview.get_by_role('link', name='文献')).to_have_attribute('href', 'https://example.com/')
    capture(page, output, 'desktop-desk-preview')
    uid = editor.locator('#item-id').input_value()
    assert phone.goto(base + '/posts/' + uid).status == 404

    editor.locator('#body').fill(source + '\n\n<script>bad()</script>\n\n[坏链接](javascript:alert(1))')
    expect(preview).to_contain_text('<script>bad()</script>')
    expect(preview.locator('script, a[href^="javascript:"]')).to_have_count(0)
    editor.locator('#published').check()
    editor.get_by_role('button', name='保存', exact=True).click()
    expect(editor.locator('#editor-status')).to_have_text('已发布。')
    assert phone.goto(base + '/posts/' + uid).status == 200
    expect(phone.locator('.entry-body strong')).to_have_text('加粗')
    assert phone.locator('.entry-heading').bounding_box()['width'] > 270
    phone.locator('.entry-toc summary').click()
    expect(phone.locator('.entry-toc a')).to_have_count(2)
    phone.get_by_role('link', name='分节', exact=True).click()
    expect(phone.locator('.entry-toc')).not_to_have_attribute('open', '')
    expect(phone).to_have_url(base + '/posts/' + uid + '#section-2')

    page.select_option('#recommendation-item', uid)
    page.fill('#recommendation-reason', '回归测试中的推荐语')
    page.get_by_role('button', name='保存推荐').click()
    expect(page.locator('#recommendation-status')).to_have_text('首页推荐已保存。')
    phone.goto(base + '/?view=public&preview=1#home')
    expect(phone.locator('.home-recommendation a')).to_have_attribute('href', '/posts/' + uid)
    expect(phone.locator('.home-recommendation p')).to_have_text('回归测试中的推荐语')
    editor.locator('#published').uncheck()
    editor.get_by_role('button', name='保存', exact=True).click()
    expect(editor.locator('#editor-status')).to_have_text('草稿已保存。')
    phone.reload()
    expect(phone.locator('.home-recommendation')).to_be_hidden()

    with page.expect_file_chooser() as picker:
        page.locator('#upload-novel').click()
    picker.value.set_files({'name': 'Word 回归.docx',
                            'mimeType': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            'buffer': word_fixture()})
    expect(page.locator('#title')).to_have_value('Word 回归')
    expect(preview.locator('h2')).to_have_text('Word 小节')
    expect(preview.locator('ol li')).to_have_count(2)
    expect(preview.locator('strong')).to_contain_text('加粗内容')
    expect(preview.locator('em')).to_contain_text('斜体文字')
    expect(preview.locator('blockquote')).to_contain_text('一段引文')
    expect(preview.get_by_role('link', name='参考来源')).to_have_attribute('href', 'https://example.com/')

    page.locator('#essay-body').fill('随笔快捷入口的**正文**。')
    page.locator('#quick-essay').get_by_role('button', name='发布随笔').click()
    expect(page.locator('#essay-status')).to_have_text('随笔已发布。')
    page.goto(base + '/?view=public#thoughts')
    expect(page.locator('#thoughts .content-row h3')).to_have_text('随笔快捷入口的正文。')
    page.get_by_role('button', name='写随笔').click()
    inline = page.locator('#thoughts-inline-editor')
    inline.locator('[name=title]').fill('栏目编辑测试')
    body = inline.locator('[name=body]')
    body.fill('选中加粗')
    body.select_text()
    inline.get_by_role('button', name='加粗').click()
    expect(body).to_have_value('**选中加粗**')
    inline.get_by_role('button', name='对照').click()
    expect(inline.locator('.writing-preview strong')).to_have_text('选中加粗')
    inline.get_by_role('button', name='保存草稿').click()
    expect(page.locator('#thoughts .inline-editor-notice')).to_contain_text('草稿已保存')
    capture(page, output, 'desktop-inline-editor')
    inline.get_by_role('button', name='发布随笔').click()
    expect(page.locator('#thoughts .inline-editor-notice')).to_have_text('已发布。')
    phone.goto(base + '/?view=public#thoughts')
    expect(phone.get_by_role('link', name='栏目编辑测试', exact=False)).to_have_count(1)
    expect(phone.get_by_role('button', name='写随笔')).to_have_count(0)

    phone.goto(base + '/?view=public#reader')
    phone.select_option('#article-year', '2024')
    expect(phone.get_by_role('status')).to_contain_text('已发布 1 篇')
    expect(phone.get_by_role('link', name='存档文章', exact=False)).to_have_count(1)
    phone.goto(base + '/?view=public#club')
    phone.get_by_role('link', name='2025', exact=True).click()
    expect(phone).to_have_url(base + '/?view=public#club-2025')
    expect(phone.locator('#club-2025')).to_be_in_viewport()
    phone.reload()
    expect(phone.locator('#club-2025')).to_be_in_viewport()
    page.goto(base + '/#club-2025')
    expect(page).to_have_url(base + '/?view=public#club-2025')
    expect(page.locator('#club-2025')).to_be_in_viewport()
    phone.set_viewport_size({'width': 320, 'height': 740})
    assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')

    page.goto(base + '/search?q=存档文章')
    page.get_by_role('link', name='存档文章', exact=False).click()
    expect(page).to_have_url(base + '/posts/' + ARCHIVED)
    expect(page.locator('.entry-toc')).to_have_attribute('open', '')
    expect(page.get_by_role('link', name='Bangumi 原文 ↗')).to_have_attribute('href', 'https://bgm.tv/blog/383326')
    page.evaluate("window.scrollTo({top:1300,behavior:'instant'})")
    page.wait_for_function("() => localStorage.getItem('blog:reading:v1:' + location.pathname) !== null")
    page.reload()
    page.get_by_role('button', name='继续上次阅读', exact=False).click()
    assert page.evaluate('scrollY') > 900
    expect(page.locator('.entry-toc a[aria-current=location]')).to_have_count(1)
    capture(page, output, 'desktop-resume')
    motion = browser.new_page(viewport={'width': 1440, 'height': 1000})
    motion.goto(base + '/?view=public&preview=1#club')
    cover = motion.locator('.club-binding i').last
    rest = cover.evaluate("node => getComputedStyle(node).transform")
    capture(motion, output, 'desktop-club-motion-rest')
    motion.get_by_role('link', name='翻阅《Citrullus》', exact=True).hover()
    motion.wait_for_function('rest => getComputedStyle(document.querySelector(".club-binding i:last-child")).transform !== rest',
                             arg=rest)
    if output:
        motion.screenshot(path=output / 'desktop-club-motion-active.jpg', quality=84, animations='allow')
    motion.locator('#motion-toggle').click()
    expect(cover).to_have_css('transition-duration', '0s')
    motion.close()
    assert not errors, errors
    owner.close()
    visitor.close()
    print('PASS: remembered login; Markdown and DOCX import; preview; draft and publish; recommendation and withdrawal; '
          'inline editor; year filters; search, permalink, directory and resume')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    with TemporaryDirectory() as tmp, sync_playwright() as runner:
        db_path = Path(tmp) / 'writing.sqlite3'
        with create_server(0, db_path, ROOT / 'design') as server:
            with connection(db_path) as db:
                long_body = '一、开头\n\n' + ('用于验收续读的正文。' * 14 + '\n\n') * 36
                source = '\n\n二、末尾\n\n测试。\n\n原载于 Bangumi\nhttps://bgm.tv/blog/383326'
                store_content(db, '文章', '存档文章', long_body + source, '存档摘要。', True, ARCHIVED)
                db.execute("UPDATE content SET created='2024-03-01' WHERE id=?", (ARCHIVED,))
                store_content(db, '文章', '日期筛选样本', '只用于验收。', '', True)
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                browser = runner.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
                run(browser, f'http://127.0.0.1:{server.server_port}', args.output)
                browser.close()
            finally:
                server.shutdown()
                thread.join()
