const reader = document.querySelector('.publication-reader');
const stage = reader.querySelector('.publication-stage');
const nav = reader.querySelector('.reader-controls');
const previous = document.querySelector('#reader-prev');
const next = document.querySelector('#reader-next');
const jump = document.querySelector('#reader-jump');
const field = document.querySelector('#reader-page');
const zoom = document.querySelector('#reader-zoom');
const status = document.querySelector('#reader-status');
const retry = document.querySelector('#reader-retry');
const progress = reader.querySelector('.reader-progress i');
const contents = reader.querySelector('.reader-contents');
const toggleContents = contents.querySelector('button');
const chapterList = contents.querySelector('ul');
const chapters = [...contents.querySelectorAll('a')];
const assetRoot = new URL(reader.dataset.pages, location.href);

const allowMotion = () => document.documentElement.dataset.motion === 'full' && !document.hidden;
let pages = [];
let current = 1;
let requested = 1;
let serial = 0;
let gesture = null;
let touchAfterTurn = false;
let controlTap = null;
let handledTap = null;
let activeTurn = null;
let sheet = stage.firstElementChild;
let prefetchTimer;
let retryAction;
let entryTransition;
const prepared = new Map();

window.addEventListener('pagereveal', ({viewTransition}) => {
  if (!viewTransition) return;
  entryTransition = viewTransition;
  const forget = () => { if (entryTransition === viewTransition) entryTransition = null; };
  viewTransition.finished.then(forget, forget);
});

function finishEntering() {
  (document.activeViewTransition ?? entryTransition)?.skipTransition();
}

reader.addEventListener('pointerdown', finishEntering, {capture:true});

function syncControls() {
  previous.disabled = requested <= 1;
  next.disabled = requested >= pages.length;
  field.value = current;
  let section = chapters[0];
  for (const link of chapters) {
    if (Number(link.hash.slice(6)) > current) break;
    section = link;
  }
  for (const link of chapters) {
    if (link === section) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}

function announce(message, action) {
  status.textContent = message;
  status.dataset.error = String(Boolean(action));
  retryAction = action;
  const restoreFocus = !action && document.activeElement === retry;
  retry.hidden = !action;
  retry.disabled = false;
  if (restoreFocus) (next.disabled ? previous : next).focus({preventScroll:true});
}

retry.addEventListener('click', () => {
  retry.disabled = true;
  retryAction?.();
});

function preparePage(number, priority = 'auto') {
  if (prepared.has(number)) return prepared.get(number);
  const {file, width, height} = pages[number - 1];
  const image = new Image(width, height);
  image.alt = '《Citrullus》第 ' + number + ' 页';
  image.draggable = false;
  image.fetchPriority = priority;
  image.src = new URL(file, assetRoot);
  const result = {image, ready:image.decode()};
  prepared.set(number, result);
  result.ready.catch(() => {
    if (prepared.get(number) === result) prepared.delete(number);
  });
  return result;
}

function prefetchAdjacent() {
  clearTimeout(prefetchTimer);
  for (const number of prepared.keys()) {
    if (number === current || Math.abs(number - current) > 1) prepared.delete(number);
  }
  prefetchTimer = setTimeout(() => {
    if (document.hidden || navigator.connection?.saveData) return;
    if (current < pages.length) preparePage(current + 1, 'low');
  }, 180);
}

function makeSheet(image) {
  const fresh = document.createElement('figure');
  fresh.className = 'publication-sheet';
  if (image) fresh.append(image);
  return fresh;
}

function addFoldPrint(back, image) {
  const print = image.cloneNode();
  print.alt = '';
  print.removeAttribute('fetchpriority');
  back.prepend(print);
  return print;
}

function fillTurnPage(turn, image) {
  if (turn.fresh.firstElementChild) return;
  turn.fresh.append(image);
  if (turn.moving === turn.fresh) turn.print = addFoldPrint(turn.back, image);
}

// Split the plane at its crease. The same line reflects the underside and positions the shadow.
function paintTurn(turn, progress) {
  turn.progress = progress;
  const {width, height, grip, direction} = turn;
  const folded = direction > 0 ? progress : 1 - progress;
  const bend = Math.sin(Math.PI * folded);
  const slope = (0.23 - grip * 0.55) * bend;
  const origin = width * (1 - folded) - slope * height * grip;
  const normal = 1 + slope * slope;
  const corners = [[0,0],[width,0],[width,height],[0,height]];
  const front = [];
  const flap = [];
  for (const [index, point] of corners.entries()) {
    const neighbour = corners[(index + 1) % corners.length];
    const a = point[0] - slope * point[1] - origin;
    const b = neighbour[0] - slope * neighbour[1] - origin;
    (a <= 0 ? front : flap).push(point);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const t = a / (a - b);
      const cross = [point[0] + (neighbour[0] - point[0]) * t, point[1] + (neighbour[1] - point[1]) * t];
      front.push(cross);
      flap.push(cross);
    } else if (a === 0) {
      flap.push(point);
    }
  }
  const polygon = points => points.length > 2 ? 'polygon(' + points.map(([x,y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`).join(',') + ')' : 'polygon(0 0,0 0,0 0)';
  turn.moving.style.clipPath = polygon(front);
  turn.back.style.clipPath = polygon(flap.map(([x,y]) => {
    const reflection = 2 * (x - slope * y - origin) / normal;
    return [x - reflection, y + slope * reflection];
  }));
  const reflect = 2 / normal;
  if (turn.print) {
    turn.print.style.transform = `matrix(${1-reflect},${slope*reflect},${slope*reflect},${1-slope*slope*reflect},${origin*reflect},${-slope*origin*reflect})`;
  }
  const glow = 0.045 + 0.17 * bend;
  const axis = `translate3d(${origin-slope*height*0.12}px,0,0) rotate(${-Math.atan(slope)}rad)`;
  turn.shadow.style.transform = `${axis} scaleX(${glow})`;
  turn.shadow.style.opacity = String(bend * 0.82);
  turn.light.style.transform = `${axis} scaleX(${glow}) translateX(-100%)`;
}

function beginTurn(fresh, direction, grip = 0.72) {
  const moving = direction > 0 ? sheet : fresh;
  const back = document.createElement('div');
  const shadow = document.createElement('div');
  const light = document.createElement('span');
  back.className = 'publication-fold';
  shadow.className = 'publication-fold-shadow';
  light.className = 'publication-fold-light';
  back.setAttribute('aria-hidden', 'true');
  shadow.setAttribute('aria-hidden', 'true');
  back.append(light);
  const image = moving.querySelector('img');
  const print = image ? addFoldPrint(back, image) : null;
  fresh.setAttribute('aria-hidden', 'true');
  const turn = {old:sheet, fresh, moving, back, print, light, shadow, direction, grip,
                width:stage.clientWidth, height:stage.clientHeight, progress:0, committed:false, frame:0};
  stage.append(fresh, shadow, back);
  moving.setAttribute('data-turning', '');
  activeTurn = turn;
  paintTurn(turn, 0);
  return turn;
}

function finishTurn() {
  if (!activeTurn) return;
  const {old, fresh, moving, back, shadow, committed, frame, resolve} = activeTurn;
  activeTurn = null;
  cancelAnimationFrame(frame);
  moving.removeAttribute('data-turning');
  moving.style.removeProperty('clip-path');
  (committed ? old : fresh).remove();
  back.remove();
  shadow.remove();
  resolve?.();
}

function settleTurn(turn, committed) {
  const start = turn.progress;
  const end = committed ? 1 : 0;
  const distance = Math.abs(end - start);
  if (!allowMotion() || distance < 0.01) {
    finishTurn();
    return;
  }
  const duration = committed ? Math.max(160, 460 * Math.sqrt(distance)) : 180 + start * 90;
  const began = performance.now();
  turn.done = new Promise(resolve => { turn.resolve = resolve; });
  function frame(time) {
    const fraction = Math.min(1, (time - began) / duration);
    const eased = committed && start === 0 ? (1 - Math.cos(fraction * Math.PI)) / 2 : 1 - (1 - fraction) ** 3;
    paintTurn(turn, start + (end - start) * eased);
    if (fraction === 1) finishTurn();
    else turn.frame = requestAnimationFrame(frame);
  }
  turn.frame = requestAnimationFrame(frame);
}

new ResizeObserver(() => {
  if (!activeTurn) return;
  activeTurn.width = stage.clientWidth;
  activeTurn.height = stage.clientHeight;
  paintTurn(activeTurn, activeTurn.progress);
}).observe(stage);

async function display(number, {animate = true, syncHash = true, dragTurn} = {}) {
  if (!Number.isInteger(number) || number < 1 || number > pages.length || number === requested) return;
  if (animate) finishEntering();
  if (gesture) releaseGesture();
  if (activeTurn && activeTurn !== dragTurn && !activeTurn.committed && !activeTurn.done) {
    settleTurn(activeTurn, false);
  }
  const ticket = ++serial;
  requested = number;
  syncControls();
  if (number === current) {
    stage.removeAttribute('aria-busy');
    return;
  }
  const {image, ready} = preparePage(number);
  stage.setAttribute('aria-busy', 'true');
  try {
    await ready;
    if (serial === ticket && activeTurn !== dragTurn && activeTurn?.done) await activeTurn.done;
    if (serial !== ticket) return;
    let turn = activeTurn === dragTurn ? dragTurn : null;
    if (activeTurn && !turn) finishTurn();
    if (turn) fillTurnPage(turn, image);
    const fresh = turn?.fresh || makeSheet(image);
    if (animate && allowMotion()) {
      turn ??= beginTurn(fresh, number - current);
      turn.committed = true;
      turn.old.setAttribute('aria-hidden', 'true');
      fresh.removeAttribute('aria-hidden');
      settleTurn(turn, true);
    } else {
      if (turn) finishTurn();
      sheet.replaceWith(fresh);
    }
    sheet = fresh;
    current = number;
    stage.dataset.page = current;
    progress.style.transform = 'scaleX(' + (current / pages.length) + ')';
    announce('第 ' + current + ' 页，共 ' + pages.length + ' 页');
    if (syncHash) history.replaceState(history.state, '', location.pathname + location.search + (current === 1 ? '' : '#page-' + current));
    prefetchAdjacent();
  } catch {
    if (serial !== ticket) return;
    requested = current;
    if (dragTurn && activeTurn === dragTurn) settleTurn(dragTurn, false);
    announce('第 ' + number + ' 页暂时无法载入。', () => void display(number, {animate,syncHash}));
  } finally {
    if (serial === ticket) {
      stage.removeAttribute('aria-busy');
      syncControls();
    }
  }
}

function move(step, dragTurn) {
  void display(requested + step, {dragTurn});
  if (reader.dataset.zoom === 'true' && stage.getBoundingClientRect().top < nav.offsetHeight) {
    stage.scrollIntoView({block:'start', behavior:'instant'});
  }
}
previous.addEventListener('click', () => move(-1));
next.addEventListener('click', () => move(1));
jump.addEventListener('submit', event => {
  event.preventDefault();
  const number = Number(field.value);
  if (number === requested) { syncControls(); return; }
  void display(number);
});
zoom.addEventListener('click', () => {
  releaseGesture();
  const enlarged = reader.dataset.zoom !== 'true';
  reader.dataset.zoom = String(enlarged);
  zoom.setAttribute('aria-pressed', String(enlarged));
  zoom.textContent = enlarged ? '适页' : '放大';
  if (!enlarged) stage.scrollIntoView({block:'nearest', behavior:'instant'});
});
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      event.target.closest('input,textarea,select,[contenteditable]')) return;
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  move(event.key === 'ArrowLeft' ? -1 : 1);
});

function paintDrag(drag) {
  if (!drag.turn || drag.turn !== activeTurn) return;
  const limit = drag.turn.fresh.firstElementChild ? 0.95 : 0.24;
  paintTurn(drag.turn, Math.min(limit, Math.max(0, -drag.direction * drag.dx / (drag.width * 1.48))));
}

function releaseGesture() {
  const drag = gesture;
  if (!drag) return;
  gesture = null;
  cancelAnimationFrame(drag.frame);
  if (drag.turn && drag.turn === activeTurn) settleTurn(drag.turn, false);
}

function updateGesture(event, drag) {
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (dx !== drag.dx) {
    drag.velocity = (dx - drag.dx) / Math.max(1, event.timeStamp - drag.time);
    drag.time = event.timeStamp;
  }
  drag.dx = dx;
  drag.dy = dy;
}

stage.addEventListener('pointerdown', event => {
  if (gesture || !pages.length || !event.isPrimary || event.button !== 0 ||
      (event.pointerType === 'touch' && reader.dataset.zoom === 'true')) return;
  const bounds = stage.getBoundingClientRect();
  gesture = {pointer:event.pointerId, x:event.clientX, y:event.clientY, dx:0, dy:0,
             grip:Math.min(0.9, Math.max(0.1, (event.clientY - bounds.top) / bounds.height)),
             width:bounds.width, time:event.timeStamp, velocity:0, frame:0};
  // Touch already has implicit pointer capture.
  if (event.pointerType !== 'touch') stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointermove', event => {
  const drag = gesture;
  if (drag?.pointer !== event.pointerId) return;
  updateGesture(event, drag);
  if (!allowMotion() || requested !== current) return;
  const direction = drag.dx < 0 ? 1 : -1;
  if (Math.abs(drag.dx) >= 9 && Math.abs(drag.dx) > Math.abs(drag.dy) * 1.22 &&
      direction !== drag.direction && (!activeTurn || activeTurn === drag.turn)) {
    if (drag.turn === activeTurn) finishTurn();
    drag.turn = null;
    drag.direction = direction;
    const number = current + direction;
    if (number >= 1 && number <= pages.length) {
      const {image, ready} = preparePage(number);
      // The paper follows the first movement, even when the next page is still loading.
      const turn = beginTurn(makeSheet(), direction, drag.grip);
      drag.turn = turn;
      ready.then(() => {
        if (activeTurn !== turn) return;
        fillTurnPage(turn, image);
        if (gesture === drag) paintDrag(drag);
      }).catch(() => {});
    }
  }
  if (drag.turn && !drag.frame) drag.frame = requestAnimationFrame(() => {
    drag.frame = 0;
    paintDrag(drag);
  });
}, {passive:true});

stage.addEventListener('pointerup', event => {
  const drag = gesture;
  if (drag?.pointer !== event.pointerId) return;
  updateGesture(event, drag);
  const {dx, dy, time, velocity} = drag;
  const distance = Math.abs(dx);
  const flick = event.timeStamp - time < 90 && Math.abs(velocity) > .36;
  const step = dx < 0 ? 1 : -1;
  const number = requested + step;
  if ((distance >= 46 || (distance >= 27 && flick)) && distance > Math.abs(dy) * 1.25 &&
      number >= 1 && number <= pages.length) {
    gesture = null;
    cancelAnimationFrame(drag.frame);
    const turn = drag.direction === step ? drag.turn : null;
    if (turn) paintDrag(drag);
    if (event.pointerType === 'touch') touchAfterTurn = true;
    move(step, turn);
  } else {
    releaseGesture();
  }
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  stage.addEventListener(event, pointer => {
    if (gesture?.pointer === pointer.pointerId) releaseGesture();
  });
}

// A browser may discard the first compatibility click after a touch swipe.
// Activate that toolbar tap on pointer release and discard its duplicate click, if sent.
nav.addEventListener('pointerdown', event => {
  handledTap = null;
  controlTap = null;
  const control = event.target.closest('button:not(:disabled), a');
  if (touchAfterTurn && control && event.isPrimary && event.pointerType === 'touch') {
    controlTap = {control, pointer:event.pointerId, x:event.clientX, y:event.clientY};
  }
});
nav.addEventListener('pointerup', event => {
  if (controlTap?.pointer !== event.pointerId) return;
  const {control,x,y} = controlTap;
  controlTap = null;
  if (!control.contains(event.target) || Math.hypot(event.clientX-x,event.clientY-y) > 10) return;
  touchAfterTurn = false;
  handledTap = {control,time:performance.now()};
  control.click();
});
nav.addEventListener('pointercancel', () => { controlTap = null; });
nav.addEventListener('click', event => {
  if (event.isTrusted && event.detail && handledTap?.control.contains(event.target) &&
      performance.now() - handledTap.time < 500) {
    event.preventDefault();
    event.stopImmediatePropagation();
    handledTap = null;
  }
}, true);

for (const event of ['site:motion', 'visibilitychange']) {
  document.addEventListener(event, () => {
    if (!allowMotion()) {
      releaseGesture();
      finishTurn();
    }
  });
}
function setContents(open) {
  chapterList.hidden = !open;
  chapterList.inert = !open;
  toggleContents.setAttribute('aria-expanded', String(open));
}
toggleContents.addEventListener('click', () => setContents(chapterList.hidden));
document.addEventListener('click', event => {
  if (!chapterList.hidden && !contents.contains(event.target)) setContents(false);
});
contents.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || chapterList.hidden) return;
  setContents(false);
  toggleContents.focus({preventScroll:true});
});
contents.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || !pages.length || event.button !== 0 || event.ctrlKey ||
      event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  setContents(false);
  toggleContents.focus({preventScroll:true});
  void display(Number(link.hash.slice(6)));
});

function requestedPage() {
  const match = /^#page-(\d+)$/.exec(location.hash);
  const number = match ? Number(match[1]) : 1;
  return number >= 1 && number <= pages.length ? number : 1;
}
addEventListener('hashchange', () => void display(requestedPage(), {syncHash:false}));

async function start() {
  try {
    const response = await fetch(assetRoot);
    if (!response.ok) throw new Error('刊物目录暂时无法载入');
    pages = (await response.json()).pages;
    if (!pages.length) throw new Error('没有可预览的页面');
    field.max = pages.length;
    field.disabled = false;
    jump.querySelector('button').disabled = false;
    reader.querySelector('.reader-count').textContent = '/ ' + pages.length;
    syncControls();
    const number = requestedPage();
    if (number !== 1) await display(number, {animate:false,syncHash:false});
    else {
      progress.style.transform = 'scaleX(' + (1 / pages.length) + ')';
      announce('第 1 页，共 ' + pages.length + ' 页');
      prefetchAdjacent();
    }
  } catch {
    announce('暂时无法读取刊物目录。', () => void start());
  }
}
void start();
