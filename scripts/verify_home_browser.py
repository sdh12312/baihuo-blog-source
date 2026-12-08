"""Run the homepage regression checks with Python Playwright and local Chrome."""
import argparse
import logging
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from server_app import connection, create_server


ROOT = Path(__file__).resolve().parents[1]
POST_ID = 'a' * 24


def swipe(session, locator):
    box = locator.bounding_box()
    x = round(box['x'] + box['width'] / 2)
    y = min(700, round(box['y'] + box['height'] / 2))
    for event, points in [
        ('touchStart', [{'x': x, 'y': y}]),
        ('touchMove', [{'x': x, 'y': y - 27}]),
        ('touchMove', [{'x': x, 'y': y - 78}]),
        ('touchEnd', []),
    ]:
        session.send('Input.dispatchTouchEvent', {'type': event, 'touchPoints': points})


def shot(page, output, name):
    if output:
        page.screenshot(path=output / name)


def verify(browser, base, database, output):
    errors = []

    def listen(page):
        page.on('pageerror', lambda error: errors.append(str(error)))
        def console(message):
            if message.type != 'error':
                return
            url = message.location.get('url', '')
            if url != base + '/favicon.ico':
                errors.append((message.text, url))
        page.on('console', console)
        page.on('response', lambda response: errors.append(response.url) if response.status >= 400 else None)

    page = browser.new_page(viewport={'width': 1440, 'height': 900}, timezone_id='Asia/Shanghai')
    listen(page)
    page.goto(base)
    expect(page.locator('body')).to_have_attribute('data-view', 'home')
    expect(page.locator('#welcome')).to_have_count(0)
    expect(page.locator('#random-portal')).to_be_in_viewport()
    page.wait_for_load_state('networkidle')
    scene = page.locator('.archive-background')
    expect(scene).to_have_attribute('data-renderer', 'webgl')
    page.evaluate("document.fonts.ready")
    shot(page, output, 'home-desktop.png')

    # Watch a real frame sequence across the text change. The backing canvas
    # must not resize, the field must keep moving, and at least one row wraps.
    stats = page.evaluate("""() => new Promise((resolve, reject) => {
      const scene = document.querySelector('.archive-background');
      const canvas = scene.querySelector('canvas');
      const message = document.querySelector('#greeting-message');
      const initialText = message.textContent, frames = [];
      let changedAt = -1, resets = 0;
      const observer = new MutationObserver(records => resets += records.length);
      observer.observe(canvas, {attributes:true, attributeFilter:['width','height']});
      const deadline = performance.now() + 16000;
      function sample() {
        frames.push({frame:+scene.dataset.frames, flow:+scene.dataset.flow,
                     recycled:+scene.dataset.recycled});
        if (changedAt < 0 && message.textContent !== initialText) changedAt = frames.length - 1;
        if (changedAt >= 4 && frames.length > changedAt + 6) {
          observer.disconnect();
          resolve({resets, frames, changedAt});
        } else if (performance.now() > deadline) {
          observer.disconnect();
          reject(new Error('Greeting did not rotate during observation'));
        } else requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    })""")
    frames = stats['frames']
    assert stats['resets'] == 0, stats['resets']
    assert frames[-1]['frame'] > frames[0]['frame'] and frames[-1]['recycled'] > frames[0]['recycled']
    assert all(0 <= b['flow'] - a['flow'] <= .05 for a, b in zip(frames, frames[1:])), stats
    shot(page, output, 'home-next-greeting.png')
    page.locator('#motion-toggle').click()
    expect(page.locator('#motion-toggle')).to_have_attribute('aria-pressed', 'true')
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    flow = scene.get_attribute('data-flow')
    page.evaluate('() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
    expect(scene).to_have_attribute('data-flow', flow)
    page.locator('#motion-toggle').click()
    expect(scene).not_to_have_attribute('data-flow', flow)

    page.locator('#archive-draw').click()
    dialog = page.locator('.archive-dialog')
    card = dialog.locator('.archive-detail-card')
    heading = dialog.locator('h2')
    expect(dialog).to_have_attribute('data-phase', 'open')
    title = heading.inner_text()
    card.hover()
    page.mouse.wheel(0, 90)
    expect(heading).not_to_have_text(title)
    changed = heading.inner_text()
    page.keyboard.press('ArrowDown')
    expect(heading).to_have_text(title)
    page.get_by_role('button', name='下一份').click()
    expect(heading).to_have_text(changed)
    shot(page, output, 'archive-detail.png')
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()
    expect(page.locator('#archive-draw')).to_be_focused()

    # Locate an actually hit-tested card to exercise the preview path.
    peek = page.locator('.archive-peek')
    for x, y in [(1000, 500), (1130, 620), (1250, 640), (950, 640), (1200, 380)]:
        page.mouse.move(x, y)
        if peek.is_visible():
            break
    expect(peek).to_be_visible()
    before = peek.locator('strong').inner_text()
    peek.hover()
    page.mouse.wheel(0, 90)
    expect(peek.locator('strong')).not_to_have_text(before)
    expect(dialog).to_be_hidden()
    peek.click()
    expect(dialog).to_be_visible()
    page.keyboard.press('Escape')
    expect(dialog).to_be_hidden()

    page.locator('#random-portal').focus()
    page.keyboard.press('Enter')
    expect(page.locator('body')).not_to_have_attribute('data-view', 'home')
    assert page.url.split('#')[-1] in {'reader', 'thoughts', 'novels', 'about'}
    page.go_back()
    expect(page.locator('#home')).to_be_visible()
    page.goto(base + '/#welcome')
    expect(page.locator('#home')).to_be_visible()
    page.goto(base + '/#novels')
    expect(page.locator('#novels')).to_be_visible()
    page.set_viewport_size({'width': 960, 'height': 760})
    expect(page.locator('#motion-toggle')).to_be_visible()
    page.close()

    with connection(database) as db:
        for identifier, title, published in [(POST_ID, '验收文章', 1), ('b' * 24, '验收草稿', 0)]:
            db.execute('INSERT INTO content(id,kind,title,body,summary,published,created,updated) VALUES (?,?,?,?,?,?,?,?)', (
                identifier, '文章', title, '用于验收的正文', '', published, '2026-11-26', '2026-11-26',
            ))
    # Choose the last destination deterministically and check the real permalink.
    page = browser.new_page(reduced_motion='reduce')
    listen(page)
    page.add_init_script('Math.random = () => 0.999')
    page.goto(base)
    expect(page.locator('#home').get_by_text('验收文章')).to_be_visible()
    page.locator('#random-portal').click()
    expect(page).to_have_url(base + '/posts/' + POST_ID)
    expect(page.locator('body')).to_have_attribute('data-view', 'entry')
    expect(page.locator('#entry h1')).to_have_text('验收文章')
    page.close()

    mobile = browser.new_context(
        viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
        reduced_motion='reduce',
    )
    page = mobile.new_page()
    listen(page)
    page.goto(base)
    page.wait_for_load_state('networkidle')
    expect(page.locator('#random-portal')).to_be_in_viewport()
    expect(page.locator('#motion-toggle')).to_be_disabled()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    shot(page, output, 'home-mobile.png')
    page.set_viewport_size({'width': 320, 'height': 740})
    expect(page.locator('#random-portal')).to_be_in_viewport()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('#archive-draw').tap()
    dialog = page.locator('.archive-dialog')
    card = dialog.locator('.archive-detail-card')
    expect(dialog).to_have_attribute('data-phase', 'open')
    original = dialog.locator('h2').inner_text()
    swipe(mobile.new_cdp_session(page), card)
    expect(dialog.locator('h2')).not_to_have_text(original)
    expect(dialog).to_be_visible()
    shot(page, output, 'archive-mobile.png')
    for _ in range(10):
        if card.get_attribute('target') == '_blank':
            break
        dialog.get_by_role('button', name='下一份').tap()
    expect(card).to_have_attribute('target', '_blank')
    href = card.get_attribute('href')
    # Route the main frame of a new tab at context scope, including noopener tabs.
    mobile.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base + '/') else
                 route.fulfill(body='External destination', content_type='text/html'))
    page.bring_to_front()
    with mobile.expect_page() as opened:
        card.locator('.archive-detail-open').tap()
    expect(opened.value).to_have_url(href)
    opened.value.close()
    expect(dialog).to_be_hidden()
    mobile.close()
    assert not errors, errors
    page = browser.new_page(reduced_motion='reduce')
    page.route('**/vendor/three.module.js', lambda route: route.abort())
    page.goto(base)
    expect(page.locator('.archive-background')).to_have_attribute('data-renderer', 'fallback')
    page.locator('#archive-draw').click()
    expect(page.locator('.archive-dialog')).to_be_visible()
    page.keyboard.press('Escape')
    expect(page.locator('.archive-dialog')).to_be_hidden()
    page.close()
    print(f'PASS: {len(frames)} observed frames, no canvas resize, archive recycling observed')
    print('PASS: desktop and touch gestures, keyboard, random destinations, permalinks, pause and fallback')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, help='Optional directory for QA screenshots')
    output = parser.parse_args().output
    if output:
        output.mkdir(parents=True, exist_ok=True)
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    with TemporaryDirectory() as tmp:
        database = Path(tmp) / 'qa.sqlite3'
        with create_server(0, database, ROOT / 'design') as server, sync_playwright() as runner:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                browser = runner.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
                try:
                    verify(browser, f'http://127.0.0.1:{server.server_port}', database, output)
                finally:
                    browser.close()
            finally:
                server.shutdown()
                thread.join()
