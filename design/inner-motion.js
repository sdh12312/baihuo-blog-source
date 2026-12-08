const body = document.body;
const ease = 'cubic-bezier(.22,1,.36,1)';
const active = new Set();
const panels = {
  reader: ['.collection-heading', '.collection-index-heading'],
  thoughts: ['.collection-heading', '.collection-list'],
  novels: ['.collection-heading', '.collection-list'],
  club: ['.club-heading > div', '.club-publication'],
  about: ['.personal-header h1', '.social-grid'],
  entry: ['.entry-prose h1'],
};
const canMove = () => document.documentElement.dataset.motion === 'full' && !document.hidden;
let frame, geometry, passed = 0;

const timeline = document.querySelector('.club-timeline');
const timelineRows = [...timeline.children];
const timelineHeading = document.querySelector('.club-history-heading');
const yearLinks = [...timelineHeading.querySelectorAll('a')].map(link => ({
  link, target: document.getElementById(link.hash.slice(1)),
}));
let currentYear;

function play(node, frames, options) {
  if (!node || !canMove()) return;
  const animation = node.animate(frames, {easing:ease, fill:'both', ...options});
  active.add(animation);
  animation.finished.catch(() => {}).finally(() => {
    active.delete(animation);
    animation.cancel();
  });
}

function revealView(view) {
  const section = document.getElementById(view);
  for (const [index, selector] of (panels[view] ?? []).entries()) {
    play(section.querySelector(selector), [
      {opacity:index ? .8 : .62, translate:`0 ${index ? 6 : 10}px`},
      {opacity:1, translate:'none'},
    ], {duration:index ? 260 : 320, delay:index * 42});
  }
}

function updateTimeline() {
  if (body.dataset.view !== 'club') return;
  const top = timeline.getBoundingClientRect().top;
  if (!geometry) {
    const rows = timelineRows.map(row => row.offsetTop);
    const offset = parseFloat(getComputedStyle(timeline).getPropertyValue('--timeline-node-top'));
    const length = rows.at(-1) - rows[0];
    const years = yearLinks.map(year => year.target.offsetTop);
    geometry = {rows, years, length, start:rows[0] + offset};
    timeline.style.setProperty('--spine-length', `${length}px`);
  }
  const {rows, years, length, start} = geometry;
  const probe = Math.max(timelineHeading.getBoundingClientRect().bottom + 20,
                         Math.min(155, Math.max(120, innerHeight * .16)));
  let covered = probe - top - start;
  // The footer can clamp a late-year jump before the selected node crosses the reading line.
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  if (atEnd) {
    const anchor = yearLinks.findIndex(year => year.link.hash === location.hash);
    covered = Math.max(covered, anchor < 0 ? length : years[anchor] - rows[0]);
  }
  const ratio = length ? Math.max(0,Math.min(1,covered / length)) : 0;
  timeline.style.setProperty('--spine-progress', ratio);
  while (passed < rows.length && rows[passed] - rows[0] <= covered) timelineRows[passed++].setAttribute('data-passed','');
  while (passed > 0 && rows[passed - 1] - rows[0] > covered) timelineRows[--passed].removeAttribute('data-passed');
  let next = yearLinks[0];
  for (const [index, year] of yearLinks.entries()) {
    if (years[index] - rows[0] > covered) break;
    next = year;
  }
  if (next !== currentYear) {
    currentYear?.link.removeAttribute('aria-current');
    next.link.setAttribute('aria-current','location');
    currentYear = next;
  }
}

function queueTimeline() {
  if (frame || body.dataset.view !== 'club') return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    updateTimeline();
  });
}

function cancelViewMotion() {
  for (const animation of active) animation.cancel();
}

document.addEventListener('site:route', ({detail}) => {
  cancelViewMotion();
  if (!detail.initial && !detail.transitioning && !detail.portal && !detail.hash.startsWith('#club-')) revealView(detail.view);
  queueTimeline();
});
for (const event of ['site:motion', 'visibilitychange']) {
  document.addEventListener(event, () => { if (!canMove()) cancelViewMotion(); });
}
const timelineSize = new ResizeObserver(() => {
  geometry = null;
  queueTimeline();
});
timelineRows.forEach(row => timelineSize.observe(row));
addEventListener('scroll', queueTimeline, {passive:true});
addEventListener('resize', queueTimeline, {passive:true});
queueTimeline();
