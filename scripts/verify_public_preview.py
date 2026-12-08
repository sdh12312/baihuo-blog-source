"""Verify the guest tunnel in Chrome without using an author session."""
import argparse
import hashlib
import json
from pathlib import Path
from statistics import median
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
VIEWPORTS = {'desktop': (1440, 1000), 'mobile': (390, 844)}
PRIVATE = ('/admin', '/admin/', '/admin.html', '/admin.js', '/inline-editor.js', '/api/session',
           '/api/login', '/api/setup', '/api/logout', '/api/admin/content', '/api/admin/import',
           '/api/admin/preview', '/api/admin/recommendation', '/tools/design-review/.env',
           '/tools/agent-bridge/server.py', '/data/blog.sqlite3', '/.git/config', '/AGENTS.md')
PERFORMANCE_INIT = '''() => {
    window.previewVitals = {lcp:0, cls:0, longTasks:0};
    for (const type of ['largest-contentful-paint','layout-shift','longtask']) {
      if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (type === 'largest-contentful-paint') previewVitals.lcp=entry.startTime;
          if (type === 'layout-shift' && !entry.hadRecentInput) previewVitals.cls+=entry.value;
          if (type === 'longtask') previewVitals.longTasks++;
        }
      }).observe({type,buffered:true});
    }
}'''
PERFORMANCE_READ = '''() => {
    const nav=performance.getEntriesByType('navigation')[0];
    const resources=performance.getEntriesByType('resource');
    return {ttfb_ms:Math.round(nav.responseStart), load_ms:Math.round(nav.loadEventEnd),
      lcp_ms:previewVitals.lcp ? Math.round(previewVitals.lcp) : null, cls:+previewVitals.cls.toFixed(3),
      long_tasks:previewVitals.longTasks, transfer_kb:Math.round((nav.transferSize +
        resources.reduce((total, item) => total+item.transferSize,0))/1024),
      js_kb:Math.round(resources.filter(item => new URL(item.name).pathname.endsWith('.js')).
        reduce((total,item) => total+item.transferSize,0)/1024)};
}'''


def check_http(playwright, base):
    api = playwright.request.new_context(base_url=base, timeout=15000, max_redirects=0)
    try:
        for path in PRIVATE:
            assert api.get(path).status == 404, path
        for method, path, status in [
            ('POST', '/api/admin/content', 404), ('POST', '/api/login', 404),
            ('POST', '/api/content', 405), ('DELETE', '/api/content', 405),
        ]:
            assert api.fetch(path, method=method).status == status, (method, path)
        root = api.get('/?view=admin', headers={'Cookie': 'blog_session=preview-check'})
        assert root.ok and 'set-cookie' not in root.headers and 'no-store' in root.headers.get('cache-control', '')
        assert 'content-security-policy' in root.headers and 'noindex' in root.headers.get('x-robots-tag', '')
        assert 'inline-editor-template' not in root.text() and 'href="/admin"' not in root.text()
        robots = api.get('/robots.txt')
        assert robots.ok and ('User-agent: ChatGPT-User\nUser-agent: Claude-User\n'
                              'User-agent: Google-Agent\nAllow: /\n') in robots.text(), 'visitor robots policy missing'
        items = api.get('/api/content?compact=1').json()['items']
        assert items and all(row['published'] == 1 for row in items)
        assert all(len(row['body']) <= 160 for row in items)
        assert api.get('/posts/' + '0' * 24).status == 404
        for row in items:
            article = api.get('/posts/' + row['id'])
            assert article.ok and 'entry-body' in article.text()
        assets = ('styles.css', 'literary.css', 'vendor/three.module.js', 'vendor/three.core.js',
                  'fonts/serif-53695554b6.woff2', 'publications/citrullus/cover.webp', 'publications/citrullus/pages.json')
        for path in assets:
            response = api.get('/' + path)
            assert response.ok and hashlib.sha256(response.body()).digest() == hashlib.sha256((ROOT/'design'/path).read_bytes()).digest(), path
        pdf = api.get('/publications/citrullus/citrullus.pdf', headers={'Range': 'bytes=0-15'})
        assert pdf.status == 206 and pdf.body().startswith(b'%PDF-') and len(pdf.body()) == 16
        return {'published_entries': len(items), 'private_get_denied': len(PRIVATE) + 1,
                'write_denied': 4, 'matching_public_assets': len(assets), 'pdf_range': 206}
    finally:
        api.dispose()


def make_context(browser, device, base):
    width, height = VIEWPORTS[device]
    mobile = device == 'mobile'
    return browser.new_context(base_url=base, viewport={'width': width, 'height': height},
                               is_mobile=mobile, has_touch=mobile, device_scale_factor=2, locale='zh-CN',
                               service_workers='block')


def measure(browser, device, base):
    rows = []
    for _ in range(3):
        with make_context(browser, device, base) as context:
            page = context.new_page()
            page.bring_to_front()
            page.add_init_script('(' + PERFORMANCE_INIT + ')()')
            page.goto('/#home', wait_until='load', timeout=45000)
            expect(page.locator('.archive-background')).to_have_attribute('data-renderer', 'webgl', timeout=18000)
            expect(page.locator('.journal-articles .content-row').first).to_be_attached(timeout=18000)
            page.evaluate('''async () => {
                await document.fonts.ready;
                await new Promise(done => setTimeout(done,300));
            }''')
            rows.append(page.evaluate(PERFORMANCE_READ))
    medians = {}
    for key in rows[0]:
        observed = [row[key] for row in rows if row[key] is not None]
        medians[key] = median(observed) if observed else None
    return {'samples': rows, 'median': medians}


def check_browser(browser, device, base, output):
    problems = []
    with make_context(browser, device, base) as context:
        page = context.new_page()
        page.bring_to_front()
        page.set_default_timeout(12000)
        origin = urlsplit(base).netloc
        page.on('pageerror', lambda error: problems.append(str(error)))
        page.on('response', lambda response: problems.append(f'{response.status} {response.url}')
                if response.status >= 400 and urlsplit(response.url).netloc == origin
                and urlsplit(response.url).path != '/favicon.ico' else None)

        def screenshot(label):
            if output:
                output.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=output/f'{device}-{label}.png', animations='disabled')
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), label

        page.goto('/#home', wait_until='networkidle', timeout=45000)
        scene = page.locator('.archive-background')
        expect(scene).to_have_attribute('data-renderer', 'webgl')
        expect(page.locator('#random-portal')).to_be_visible()
        screenshot('home')
        page.locator('#archive-draw').click()
        dialog = page.locator('.archive-dialog')
        expect(dialog).to_have_attribute('data-phase', 'open')
        title = dialog.locator('h2').inner_text()
        dialog.get_by_role('button', name='下一份').click()
        expect(dialog.locator('h2')).not_to_have_text(title)
        screenshot('archive')
        dialog.get_by_role('button', name='关闭档案').click()
        expect(dialog).to_be_hidden()
        page.locator('#random-portal').click()
        page.wait_for_url(lambda url: urlsplit(url).path.startswith('/posts/') or
                          urlsplit(url).fragment.split('/')[0] in {'reader', 'thoughts', 'novels', 'about'})

        for section, title in [('reader', '文章'), ('thoughts', '随笔'), ('novels', '小说'), ('about', '联系方式')]:
            page.goto('/#' + section, wait_until='domcontentloaded')
            expect(page.locator(f'#{section} h1')).to_have_text(title)
            expect(page.locator(f'#{section} h1')).to_be_visible()
            if section in ('reader', 'thoughts', 'novels'):
                expect(page.locator(f'#{section} .content-row, #{section} .content-empty').first).to_be_visible()
            if section == 'about':
                expect(page.locator('#about .social-link').first).to_be_visible()
            screenshot(section)

        page.goto('/#reader')
        link = page.locator('#reader a.content-row').first
        expect(link).to_be_visible()
        article_path = link.get_attribute('href')
        term = link.locator('h3').inner_text()[:8]
        link.click()
        page.wait_for_load_state('networkidle')
        expect(page.locator('.entry-body')).to_be_visible()
        expect(page.locator('.entry-body p').first).to_be_visible()
        if page.locator('.entry-toc').count():
            if page.locator('.entry-toc').get_attribute('open') is None:
                page.locator('.entry-toc summary').click()
            expect(page.locator('.entry-toc nav a').first).to_be_visible()
        screenshot('article')
        page.goto('/search')
        page.locator('#search-query').fill(term)
        page.locator('#search-query').press('Enter')
        expect(page.locator(f'.search-results a[href="{article_path}"]')).to_be_visible()
        screenshot('search')

        page.goto('/#home')
        nav = page.get_by_role('navigation', name='栏目')
        expect(nav.locator('a').nth(1)).to_have_attribute('href', '#society')
        expect(nav.locator('a').nth(2)).to_have_attribute('href', '#reader')
        for section, message in [('society', '施工中......'), ('club', '被封印了......')]:
            nav.locator(f'[data-section-notice="{section}"]').click()
            notice = page.get_by_role('dialog', name=message)
            expect(notice).to_be_visible()
            screenshot(section + '-notice')
            notice.get_by_role('button', name='关闭').click()
            expect(notice).to_be_hidden()
        page.goto('/publications/citrullus')
        expect(page.locator('#reader-next')).to_be_enabled()
        page.locator('#reader-next').click()
        expect(page.locator('.publication-stage')).to_have_attribute('data-page', '2')
        page.locator('#reader-contents-toggle').click()
        page.locator('#reader-chapters a[href="#page-4"]').click()
        expect(page.locator('.publication-stage')).to_have_attribute('data-page', '4')
        assert page.locator('.publication-stage img').last.evaluate('async img => { await img.decode(); return img.naturalWidth > 0; }')
        screenshot('publication')
    assert not problems, problems
    return {'webgl': True, 'article': article_path, 'console_errors': 0, 'horizontal_overflow': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--output', type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--measure-only', action='store_true')
    mode.add_argument('--checks-only', action='store_true')
    args = parser.parse_args()
    base = args.url.rstrip('/')
    report = {'url': base}
    with sync_playwright() as playwright:
        if not args.measure_only:
            report['http'] = check_http(playwright, base)
        browser = playwright.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
        try:
            report['chrome'] = browser.version
            for device in VIEWPORTS:
                report[device] = {}
                if not args.checks_only:
                    report[device]['performance'] = measure(browser, device, base)
                if not args.measure_only:
                    report[device]['browser'] = check_browser(browser, device, base, args.output)
        finally:
            browser.close()
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
