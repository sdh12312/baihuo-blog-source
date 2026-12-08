"""Capture corresponding routes and local performance timings with Chrome."""
import argparse
import json
import logging
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import sync_playwright

from server_app import create_server
from manage import backup_database


def capture(browser, base, output, article):
    profiles = {
        'desktop': {'viewport': {'width': 1440, 'height': 1000}},
        'mobile': {'viewport': {'width': 390, 'height': 844}, 'has_touch': True, 'is_mobile': True},
    }
    routes = {
        'home': '/?view=public&preview=1#home',
        'articles': '/?view=public&preview=1#reader',
        'thoughts': '/?view=public&preview=1#thoughts',
        'novels': '/?view=public&preview=1#novels',
        'club': '/?view=public&preview=1#club',
        'contact': '/?view=public&preview=1#about',
        'reading': '/posts/' + article,
        'search': '/search?q=龙与虎',
        'admin-login': '/admin',
    }
    report = {}
    for device, profile in profiles.items():
        context = browser.new_context(**profile, reduced_motion='reduce')
        for name, route in routes.items():
            page = context.new_page()
            errors = []
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.add_init_script("""(() => {
                const metrics = window.__localCaptureMetrics = {lcp: null, cls: 0};
                new PerformanceObserver(list => {
                    const latest = list.getEntries().at(-1);
                    if (latest) metrics.lcp = Math.round(latest.startTime);
                }).observe({type: 'largest-contentful-paint', buffered: true});
                let session = {first: 0, last: 0, value: 0};
                new PerformanceObserver(list => {
                    for (const entry of list.getEntries()) {
                        if (entry.hadRecentInput) continue;
                        if (entry.startTime - session.last > 1000 || entry.startTime - session.first > 5000)
                            session = {first: entry.startTime, last: entry.startTime, value: 0};
                        session.last = entry.startTime;
                        session.value += entry.value;
                        metrics.cls = Math.max(metrics.cls, session.value);
                    }
                }).observe({type: 'layout-shift', buffered: true});
            })()""")
            response = page.goto(base + route, wait_until='load')
            if name in ('home', 'articles', 'thoughts', 'novels'):
                page.locator('[data-content-list]:visible').first.locator(':scope > *').first.wait_for()
            page.evaluate('document.fonts.ready')
            page.wait_for_timeout(250)
            page.evaluate("window.scrollTo({top:0, behavior:'instant'})")
            page.screenshot(path=output / f'{device}-{name}.jpg', quality=85, animations='disabled')
            report[f'{device}-{name}'] = page.evaluate("""() => {
                const [nav] = performance.getEntriesByType('navigation');
                const resources = performance.getEntriesByType('resource');
                return {...window.__localCaptureMetrics,
                    fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
                    domReady: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd),
                    resources: resources.length, bytes: nav.transferSize + resources.reduce((n,r) => n+r.transferSize,0),
                    overflow: document.documentElement.scrollWidth > window.innerWidth};
            }""")
            report[f'{device}-{name}'].update(status=response.status, errors=errors)
            if name == 'home':
                page.locator('#writing').scroll_into_view_if_needed()
                page.screenshot(path=output / f'{device}-home-index.jpg', quality=85, animations='disabled')
            print(device, name, report[f'{device}-{name}'], flush=True)
            page.close()
        context.close()
    (output / 'measurements.json').write_text(json.dumps(report, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--design', type=Path, required=True)
    parser.add_argument('--database', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(args.database) as db:
        entry = db.execute('SELECT id FROM content WHERE published=1 ORDER BY created DESC,id LIMIT 1').fetchone()[0]
    logging.getLogger('werkzeug').setLevel(logging.ERROR)
    with TemporaryDirectory() as tmp:
        database = Path(tmp) / 'capture.sqlite3'
        backup_database(args.database, database)
        with create_server(0, database, args.design) as server, sync_playwright() as runner:
            thread = Thread(target=server.serve_forever)
            thread.start()
            try:
                browser = runner.chromium.launch(channel='chrome', args=['--enable-unsafe-swiftshader'])
                capture(browser, f'http://127.0.0.1:{server.server_port}', args.output, entry)
                browser.close()
            finally:
                server.shutdown()
                thread.join()
