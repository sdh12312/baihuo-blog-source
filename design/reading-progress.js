const button = document.querySelector('.reading-resume');
const body = document.querySelector('.entry-body');
const blocks = [...body.querySelectorAll(':scope > :is(p, h2, h3, blockquote)')];
if (body.dataset.format === 'markdown') {
  blocks.splice(0, blocks.length, ...body.querySelectorAll(':scope > :is(p,h2,h3,h4,h5,h6,blockquote,ul,ol,pre)'));
}
const toc = document.querySelector('.entry-toc');
const progress = document.querySelector('.reading-progress span');
const sections = [...(toc?.querySelectorAll('a[href^="#"]') || [])].map(link => ({
  link, heading: document.getElementById(link.hash.slice(1)),
})).filter(section => section.heading);
let currentSection;
let paintQueued = false;
const storageKey = 'blog:reading:v1:' + location.pathname;

function fingerprint(block) {
  return block.id || block.textContent.trim().slice(0, 64);
}

function readPosition() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved || !Number.isInteger(saved.index) || typeof saved.fingerprint !== 'string'
        || !Number.isFinite(saved.fraction) || saved.fraction < 0 || saved.fraction >= 1) return null;
    const expected = blocks[saved.index];
    const block = expected && fingerprint(expected) === saved.fingerprint
      ? expected
      : blocks.find(candidate => fingerprint(candidate) === saved.fingerprint);
    return block ? { block, fraction: saved.fraction } : null;
  } catch {
    return null;
  }
}

function readingLine() {
  const tocBox = toc?.getBoundingClientRect();
  const stickyBottom = tocBox && tocBox.top <= 1 ? tocBox.bottom : 0;
  return Math.max(Math.min(innerHeight * .2, 120), stickyBottom + 12);
}

function updateReadingUI() {
  paintQueued = false;
  const rect = body.getBoundingClientRect();
  const distance = Math.max(1, rect.height - innerHeight * .8);
  const ratio = Math.max(0, Math.min(1, (innerHeight * .2 - rect.top) / distance));
  progress.style.transform = `scaleX(${ratio})`;
  const line = readingLine();
  let next = null;
  for (const section of sections) {
    if (section.heading.getBoundingClientRect().top > line + 3) break;
    next = section;
  }
  if (next === currentSection) return;
  currentSection?.link.removeAttribute('aria-current');
  next?.link.setAttribute('aria-current', 'location');
  currentSection = next;
}

function queueReadingUI() {
  if (!paintQueued) {
    paintQueued = true;
    requestAnimationFrame(updateReadingUI);
  }
}
const wide = matchMedia('(min-width: 801px)');
if (toc && wide.matches) toc.open = true;
toc?.querySelector('summary').addEventListener('click', () => toc.setAttribute('data-disclosure',''));
for (const {link,heading} of sections) link.addEventListener('click', event => {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  heading.tabIndex = -1;
  if (!wide.matches) {
    // Layout must settle before native hash navigation measures its target.
    toc.setAttribute('data-toc-jump','');
    toc.open = false;
    requestAnimationFrame(() => {
      heading.focus({preventScroll:true});
      toc.removeAttribute('data-toc-jump');
    });
  }
});
addEventListener('resize', queueReadingUI);
toc?.addEventListener('toggle', queueReadingUI);
queueReadingUI();

let pending = false;
let timer;

function savePosition() {
  if (!pending || !blocks.length) return;
  pending = false;
  const line = readingLine();
  // Briefly revealing the title must not replace a previously saved location.
  if (scrollY <= 0 || line < blocks[0].getBoundingClientRect().top + innerHeight * .4) return;
  try {
    if (blocks.at(-1).getBoundingClientRect().bottom <= innerHeight - 24) {
      localStorage.removeItem(storageKey);
      return;
    }
    const index = blocks.findIndex(block => block.getBoundingClientRect().bottom > line);
    if (index < 0) return;
    const block = blocks[index];
    const rect = block.getBoundingClientRect();
    const fraction = Math.max(0, (line - rect.top) / rect.height);
    localStorage.setItem(storageKey, JSON.stringify({ index, fraction, fingerprint: fingerprint(block) }));
  } catch {
    // Storage may be disabled, including in private or embedded browsing.
  }
}

const saved = !location.hash && readPosition();
if (saved) {
  button.hidden = false;
  button.addEventListener('click', () => {
    button.hidden = true;
    // Measure after hiding the control, so its footprint does not shift the destination.
    const rect = saved.block.getBoundingClientRect();
    saved.block.tabIndex = -1;
    saved.block.focus({ preventScroll: true });
    window.scrollTo({
      top: scrollY + rect.top + rect.height * saved.fraction - readingLine(),
      behavior: 'instant',
    });
  });
}

window.addEventListener('scroll', () => {
  queueReadingUI();
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(savePosition, 220);
}, { passive: true });
window.addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePosition();
});
