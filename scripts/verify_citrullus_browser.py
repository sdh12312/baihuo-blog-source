"""Verify the original publication preview and its navigation on desktop and mobile."""
import argparse
import logging
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

from manage import backup_database
from server_app import create_server

ROOT = Path(__file__).resolve().parents[1]
PREVIEW = '/publications/citrullus'


def capture(page, output, name, **options):
    if output:
        page.screenshot(path=output / f'{name}.jpg', quality=87, **options)


def swipe(session, stage):
    rect = stage.bounding_box()
    x = round(rect['x'] + rect['width'] * .73)
    y = round(rect['y'] + rect['height'] * .35)
    for kind, points in [
        ('touchStart', [{'x': x, 'y': y}]),
        ('touchMove', [{'x': x - 30, 'y': y + 3}]),
        ('touchMove', [{'x': x - 94, 'y': y + 4}]),
        ('touchEnd', []),
    ]:
        session.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': points})


def verify(browser, base, output):
    desktop = browser.new_context(viewport={'width': 1440, 'height': 1010})
    page = desktop.new_page()
    errors = []
    observed_images = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('request', lambda req: observed_images.append(req.url) if '/page-' in req.url else None)
    page.goto(base + '/?view=public#club-2024')
    expect(page.get_by_role('dialog', name='被封印了......')).to_be_visible()
    expect(page.locator('#club')).to_be_hidden()
    delayed_page = []
    page.route('**/page-002.webp', lambda route: delayed_page.append(route))
    page.goto(base + PREVIEW)
    expect(page).to_have_url(base + PREVIEW)
    expect(page.locator('#reader-status')).to_have_text('第 1 页，共 116 页')
    assert len(observed_images) <= 2, observed_images
    stage = page.locator('.publication-stage')
    expect(stage.locator('img')).to_have_js_property('complete', True)

    # A short pull reveals the fold during entry and while the next image is still pending.
    box = stage.bounding_box()
    x = box['x'] + .88 * box['width']
    y = box['y'] + .72 * box['height']
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 21, y, steps=3)
    fold = stage.locator('.publication-fold')
    expect(fold).to_be_visible()
    expect(stage.locator('.publication-sheet[aria-hidden=true] img')).to_have_count(0)
    page.mouse.up()
    expect(stage).to_have_attribute('data-page', '1')
    expect(fold).to_have_count(0)
    for route in delayed_page:
        route.continue_()
    page.unroute('**/page-002.webp')

    # The paper follows the pointer without committing until release.
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 86, y, steps=4)
    expect(fold).to_be_visible()
    first_crease = fold.evaluate('node => node.style.clipPath')
    page.mouse.move(x - 188, y, steps=4)
    page.wait_for_function('(old) => document.querySelector(".publication-fold").style.clipPath !== old',
                           arg=first_crease)
    expect(stage).to_have_attribute('data-page', '1')
    capture(page, output, 'desktop-turn-in-progress', animations='allow')
    page.mouse.up()
    expect(stage).to_have_attribute('data-page', '2')
    expect(stage.locator('img')).to_have_count(1)
    page.keyboard.press('ArrowRight')
    expect(stage).to_have_attribute('data-page', '3')
    page.get_by_text('目录', exact=True).click()
    page.get_by_role('link', name='夏日与透明物').click()
    expect(stage).to_have_attribute('data-page', '4')
    expect(stage.locator('img')).to_have_count(1)
    capture(page, output, 'desktop-publication', animations='disabled')
    expect(page).to_have_url(base + PREVIEW + '#page-4')
    page.reload()
    expect(stage).to_have_attribute('data-page', '4')
    page.locator('#reader-page').fill('116')
    page.locator('#reader-page').press('Enter')
    expect(stage).to_have_attribute('data-page', '116')
    expect(page.locator('#reader-next')).to_be_disabled()
    page.locator('#reader-motion').click()
    expect(stage.locator('img')).to_have_count(1)
    page.locator('#reader-prev').click()
    expect(stage).to_have_attribute('data-page', '115')
    expect(stage.locator('.publication-fold')).to_have_count(0)
    response = page.request.get(base + PREVIEW + '/citrullus.pdf', headers={'Range': 'bytes=0-9'})
    assert response.status == 206 and response.headers['content-type'] == 'application/pdf'
    assert response.body().startswith(b'%PDF-')
    assert page.request.get(base + PREVIEW + '/other.pdf').status == 404
    assert not errors, errors
    desktop.close()

    handset = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                                  reduced_motion='reduce')
    phone = handset.new_page()
    phone.on('pageerror', lambda error: errors.append(str(error)))
    phone.goto(base + PREVIEW + '#page-3')
    stage = phone.locator('.publication-stage')
    expect(phone.locator('#reader-motion')).to_be_disabled()
    expect(stage).to_have_attribute('data-page', '3')
    swipe(handset.new_cdp_session(phone), stage)
    expect(stage).to_have_attribute('data-page', '4')
    capture(phone, output, 'mobile-publication', animations='disabled')
    phone.get_by_text('目录', exact=True).tap()
    phone.get_by_role('link', name='梦、现实与自我').tap()
    expect(stage).to_have_attribute('data-page', '26')
    original_width = stage.bounding_box()['width']
    phone.locator('#reader-zoom').tap()
    assert stage.bounding_box()['width'] > original_width * 1.2
    assert phone.locator('.reader-desk').evaluate('node => node.scrollWidth > node.clientWidth')
    assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
    phone.locator('#reader-zoom').tap()
    phone.set_viewport_size({'width': 320, 'height': 720})
    assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
    expect(phone.locator('#reader-next')).to_be_in_viewport()
    phone.set_viewport_size({'width': 390, 'height': 844})
    phone.locator('.publication-back').tap()
    expect(phone.get_by_role('dialog', name='被封印了......')).to_be_visible()
    assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
    phone.set_viewport_size({'width': 320, 'height': 720})
    assert phone.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert not errors, errors
    handset.close()
    print('PASS: PDF Range, on-demand images, page turns, deep links, contents, pause, touch, mobile zoom and club notice')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    with TemporaryDirectory() as temp, sync_playwright() as playwright:
        db = Path(temp) / 'preview.sqlite3'
        backup_database(ROOT / 'data' / 'blog.sqlite3', db)
        with create_server(0, db, ROOT / 'design') as server:
            worker = Thread(target=server.serve_forever)
            worker.start()
            try:
                chrome = playwright.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
                verify(chrome, f'http://127.0.0.1:{server.server_port}', args.output)
                chrome.close()
            finally:
                server.shutdown()
                worker.join()
