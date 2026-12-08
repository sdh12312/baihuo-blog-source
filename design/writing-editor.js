const previewDelay = 220;

export function markdownText(source) {
  return source.replace(/^\s*(?:#{1,6}|>|[-+*]|\d+[.)])\s+/gm, '')
    .replace(/^\s*(?:[-*_]{3,})\s*$/gm, '')
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*{1,3}|_{1,3})(?=\S)(.+?)\1/g, '$2')
    .replace(/\x60+([^\x60]+)\x60+/g, '$1');
}

export function titleFromBody(body, format) {
  const plain = format === 'markdown' ? markdownText(body) : body;
  const firstLine = plain.split(/\r?\n/).find(line => line.trim());
  return Array.from(firstLine?.trim() || '').slice(0, 32).join('');
}

const actions = {
  heading: selection => '## ' + (selection || '小节标题'),
  quote: selection => (selection || '引文').split('\n').map(line => '> ' + line).join('\n'),
  list: selection => (selection || '列表项').split('\n').map(line => '- ' + line).join('\n'),
  bold: selection => '**' + (selection || '文字') + '**',
  link: selection => '[' + (selection || '链接文字') + '](https://example.com)',
};

export function connectWritingEditor(root, requestPreview) {
  const body = root.querySelector('textarea');
  const format = root.querySelector('select');
  const preview = root.querySelector('.writing-preview');
  const result = root.querySelector('.writing-result');
  const status = root.querySelector('.preview-status');
  const modes = [...root.querySelectorAll('[data-writing-mode]')];
  const toolbar = root.querySelector('.writing-toolbar');
  let timer, active, modeAnimation;
  let lastKey = null;

  async function render() {
    const source = body.value;
    const kind = format.value;
    const key = kind + '\u0000' + source;
    if (key === lastKey) { result.removeAttribute('aria-busy'); return; }
    if (!source.trim()) {
      preview.replaceChildren();
      status.textContent = '输入正文后可预览。';
      lastKey = key;
      result.removeAttribute('aria-busy');
      return;
    }
    const controller = new AbortController();
    active = controller;
    try {
      const markup = await requestPreview({body: source, format: kind}, controller.signal);
      if (active !== controller) return;
      const scroll = result.scrollTop;
      preview.innerHTML = markup;
      for (const node of preview.querySelectorAll('[id]')) node.removeAttribute('id');
      for (const link of preview.querySelectorAll('a[href]')) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }
      status.textContent = '';
      result.scrollTop = scroll;
      lastKey = key;
    } catch (error) {
      if (active === controller) status.textContent = error.message || '预览暂时不可用。';
    } finally {
      if (active === controller) {
        active = null;
        result.removeAttribute('aria-busy');
      }
    }
  }

  function refresh({replace = false} = {}) {
    clearTimeout(timer);
    active?.abort();
    active = null;
    toolbar.hidden = format.value !== 'markdown';
    if (replace) {
      lastKey = null;
      preview.replaceChildren();
      status.textContent = '';
    }
    if (root.dataset.editorView === 'write' || root.closest('[hidden]') ||
        lastKey === format.value + '\u0000' + body.value) {
      result.removeAttribute('aria-busy');
      return;
    }
    result.setAttribute('aria-busy','true');
    timer = setTimeout(render, previewDelay);
  }

  for (const button of modes) button.addEventListener('click', () => {
    const mode = button.dataset.writingMode;
    const previous = root.dataset.editorView;
    if (mode === previous) return;
    modeAnimation?.cancel();
    root.dataset.editorView = mode;
    for (const other of modes) other.setAttribute('aria-pressed', String(other === button));
    refresh();
    const entering = previous === 'write' ? result : previous === 'preview' ? root.querySelector('.writing-source') : null;
    if (entering && document.documentElement.dataset.motion === 'full') {
      modeAnimation = entering.animate([{opacity:.66,translate:'0 4px'},{opacity:1,translate:'none'}],
        {duration:180,easing:'cubic-bezier(.22,1,.36,1)'});
    }
  });
  document.addEventListener('site:motion', () => {
    if (document.documentElement.dataset.motion !== 'full') modeAnimation?.cancel();
  });

  toolbar.addEventListener('click', event => {
    const button = event.target.closest('[data-markdown]');
    if (!button) return;
    const command = button.dataset.markdown;
    let start = body.selectionStart;
    let end = body.selectionEnd;
    if (['heading', 'quote', 'list'].includes(command)) {
      start = start === 0 ? 0 : body.value.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = body.value.indexOf('\n', end);
      if (end === start || body.value[end - 1] !== '\n') end = lineEnd === -1 ? body.value.length : lineEnd;
      else end--;
    }
    const selection = body.value.slice(start, end);
    const replacement = actions[command](selection);
    if (body.value.length - selection.length + replacement.length > body.maxLength) return;
    body.setRangeText(replacement, start, end, 'end');
    body.focus();
    if (command === 'link') {
      body.setSelectionRange(start + replacement.indexOf('https://'), start + replacement.length - 1);
    }
    body.dispatchEvent(new Event('input', {bubbles: true}));
  });
  body.addEventListener('input', refresh);
  body.addEventListener('invalid', () => modes[0].click());
  format.addEventListener('change', refresh);
  const replace = () => refresh({replace:true});
  root.closest('form').addEventListener('reset', () => requestAnimationFrame(replace));
  return replace;
}

export function prepareWritingEditor(root, requestPreview) {
  const tools = document.createElement('div');
  tools.className = 'writing-editor-controls';
  tools.innerHTML = '<div class="writing-modes" role="group" aria-label="编辑器视图">' +
    '<button type="button" data-writing-mode="write" aria-pressed="true">写作</button>' +
    '<button type="button" data-writing-mode="split" aria-pressed="false">对照</button>' +
    '<button type="button" data-writing-mode="preview" aria-pressed="false">预览</button></div>' +
    '<div class="writing-toolbar" role="group" aria-label="Markdown 格式">' +
    '<button type="button" data-markdown="heading">标题</button><button type="button" data-markdown="bold">加粗</button>' +
    '<button type="button" data-markdown="quote">引文</button><button type="button" data-markdown="list">列表</button>' +
    '<button type="button" data-markdown="link">链接</button></div>';
  root.querySelector('.writing-panes').before(tools);
  return connectWritingEditor(root, requestPreview);
}
