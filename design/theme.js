(function () {
  const key = 'd2b-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const motionKey = 'azgz-motion-paused';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  let choice;
  let paused = read(motionKey) === '1';

  function read(name) {
    try { return localStorage.getItem(name); } catch { return null; }
  }

  function save(name, value) {
    try { localStorage.setItem(name, value); } catch { /* Keep the preference for this page. */ }
  }

  function readChoice() {
    const stored = read(key);
    return stored === 'dark' || stored === 'light' ? stored : undefined;
  }

  function apply() {
    const dark = (choice ?? (system.matches ? 'dark' : 'light')) === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.setAttribute('aria-pressed', String(dark));
    }
  }

  const motionButtons = '#motion-toggle, #reader-motion';
  function applyMotion() {
    const still = paused || reduced.matches;
    const state = still ? 'still' : 'full';
    const changed = root.dataset.motion !== state;
    root.dataset.motion = state;
    for (const button of document.querySelectorAll(motionButtons)) {
      button.setAttribute('aria-pressed', String(still));
      button.textContent = reduced.matches ? '已减少动态' : paused ? '继续动态' : '暂停动态';
      button.disabled = reduced.matches;
    }
    if (changed) document.dispatchEvent(new Event('site:motion'));
  }

  function restorePreferences() {
    choice = readChoice() ?? choice;
    const stored = read(motionKey);
    if (stored !== null) paused = stored === '1';
    apply();
    applyMotion();
  }

  function keepHeaderClear() {
    const header = document.querySelector('.masthead, .publication-header');
    const dockedHome = document.body.dataset.view === 'home' && document.body.classList.contains('nav-at-side');
    const bottom = header && !dockedHome ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
    root.style.setProperty('--transition-top', `${bottom}px`);
    const dock = dockedHome && matchMedia('(max-width: 700px)').matches && header?.querySelector('nav');
    root.style.setProperty('--transition-bottom', `${dock ? Math.max(0, innerHeight - dock.getBoundingClientRect().top) : 0}px`);
  }

  const notices = { club: '被封印了......', society: '施工中......' };
  let notice;
  function openNotice(section) {
    if (!Object.hasOwn(notices, section)) return;
    if (!notice) {
      notice = document.createElement('dialog');
      notice.className = 'section-notice';
      notice.setAttribute('aria-labelledby', 'section-notice-message');
      notice.innerHTML = '<p id="section-notice-message"></p><form method="dialog"><button autofocus>关闭</button></form>';
      document.body.append(notice);
      notice.addEventListener('click', (event) => {
        if (event.target !== notice) return;
        const {left, right, top, bottom} = notice.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) notice.close();
      });
    }
    notice.querySelector('p').textContent = notices[section];
    if (!notice.open) notice.showModal();
  }

  function openNoticeFromHash() {
    if (!['/', '/index.html'].includes(location.pathname)) return;
    const section = location.hash.slice(1).split('/')[0];
    openNotice(/^club-\d{4}$/.test(section) ? 'club' : section);
  }
  window.addEventListener('hashchange', openNoticeFromHash);
  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-section-notice]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openNotice(link.dataset.sectionNotice);
  });

  choice = readChoice();
  apply();
  applyMotion();
  system.addEventListener('change', apply);
  reduced.addEventListener('change', applyMotion);
  for (const eventName of ['pageswap', 'pagereveal']) {
    window.addEventListener(eventName, (event) => {
      if (eventName === 'pagereveal') restorePreferences();
      if (root.dataset.motion === 'still') event.viewTransition?.skipTransition();
      else if (eventName === 'pagereveal' && event.viewTransition) {
        const {from, entry} = event.activation ?? {};
        const fromArticle = from?.url && new URL(from.url).pathname.startsWith('/posts/');
        const toArticle = location.pathname.startsWith('/posts/');
        const back = from && entry && entry.index < from.index;
        root.dataset.routeFlow = toArticle || (!fromArticle && back) ? 'back' : 'forward';
        keepHeaderClear();
      }
    });
  }
  document.addEventListener('site:route', ({detail}) => {
    if (detail.transitioning) keepHeaderClear();
  });
  window.addEventListener('pageshow', ({persisted}) => { if (persisted) restorePreferences(); });
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) {
      choice = readChoice();
      apply();
    }
    if (event.key === motionKey || event.key === null) {
      paused = read(motionKey) === '1';
      applyMotion();
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    openNoticeFromHash();
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.hidden = false;
      button.addEventListener('click', () => {
        choice = root.dataset.theme === 'dark' ? 'light' : 'dark';
        save(key, choice);
        apply();
      });
    }
    for (const button of document.querySelectorAll(motionButtons)) {
      button.addEventListener('click', () => {
        paused = !paused;
        save(motionKey, paused ? '1' : '0');
        applyMotion();
      });
    }
    apply();
    applyMotion();
  });
}());
