import {loadContent} from './archive-data.js?v=12';
import {prepareWritingEditor,titleFromBody} from './writing-editor.js';

const template = document.querySelector('#inline-editor-template');
const editors = new Map();
const fields = ['title', 'body', 'summary', 'format'];
const valueFor = (item, field) => item?.[field] ?? (field === 'format' ? 'markdown' : '');
let csrf = '';
let accessRequest;

function dirty(editor) {
  return fields.some(field => editor.form.elements[field].value !== valueFor(editor.item, field));
}

function canReplace(editor) {
  return !dirty(editor) || window.confirm('这里还有未保存的文字。要切换到另一篇吗？');
}

function setFormVisible(editor, visible) {
  editor.form.hidden = !visible;
  editor.create.setAttribute('aria-expanded', String(visible));
  editor.refreshPreview();
}

function openEditor(editor, item = null) {
  editor.item = item;
  for (const field of fields) editor.form.elements[field].value = valueFor(item, field);
  editor.form.querySelector('legend').textContent = item ? `编辑${editor.kind}` : `写${editor.kind}`;
  editor.draft.hidden = Boolean(item?.published);
  editor.publish.textContent = item?.published ? '保存修改' : `发布${editor.kind}`;
  editor.picker.hidden = true;
  setFormVisible(editor, true);
  if (!editor.form.matches(':focus-within')) {
    editor.form.elements[editor.kind === '随笔' ? 'body' : 'title'].focus();
  }
}

async function getJSON(path, options = {}) {
  const response = await fetch(path, {signal: AbortSignal.timeout(7000), ...options});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '暂时无法连接写作服务');
  return data;
}

function createEditor(section) {
  const tools = section.querySelector('.collection-tools');
  tools.append(template.content.cloneNode(true));
  const form = tools.querySelector('form');
  const picker = tools.querySelector('.inline-draft-picker');
  const select = picker.querySelector('select');
  const status = tools.querySelector('.inline-editor-notice');
  const create = tools.querySelector('.inline-editor-open');
  const drafts = tools.querySelector('.inline-drafts-open');
  const editor = {
    form, picker, create, kind: section.dataset.collection, item: null, busy: false,
    draft: form.querySelector('.inline-draft'), publish: form.querySelector('.inline-publish'),
  };
  editor.refreshPreview = prepareWritingEditor(form.querySelector('.writing-editor'), async (payload, signal) => {
    const data = await getJSON('/api/admin/preview', {
      method: 'POST',
      signal,
      headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
      body: JSON.stringify(payload),
    });
    return data.html;
  });
  const title = form.elements.title;
  form.id = section.id + '-inline-editor';
  create.setAttribute('aria-controls', form.id);
  create.setAttribute('aria-expanded', 'false');
  create.textContent = `写${editor.kind}`;
  title.required = editor.kind !== '随笔';
  if (!title.required) {
    title.parentNode.firstChild.textContent = '标题（可留空） ';
    form.elements.body.rows = 5;
  }
  tools.querySelector('.inline-preview').href = '/?view=public&preview=1#' + section.id;

  create.addEventListener('click', () => {
    if (editor.busy) return;
    if (form.hidden && dirty(editor)) {
      setFormVisible(editor, true);
      form.elements.body.focus();
    } else if (canReplace(editor)) {
      openEditor(editor);
      status.textContent = '';
    }
  });
  form.querySelector('.inline-editor-close').addEventListener('click', () => {
    setFormVisible(editor, false);
    create.focus();
  });

  let availableDrafts = [];
  drafts.addEventListener('click', async () => {
    drafts.disabled = true;
    try {
      const data = await getJSON('/api/admin/content');
      availableDrafts = data.items.filter(item => item.kind === editor.kind && !item.published);
      select.replaceChildren(new Option('选择一篇草稿', ''), ...availableDrafts.map(item => new Option(item.title, item.id)));
      picker.hidden = availableDrafts.length === 0;
      status.textContent = availableDrafts.length ? '' : '本栏还没有草稿。';
      if (availableDrafts.length) select.focus();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      drafts.disabled = false;
    }
  });
  select.addEventListener('change', () => {
    const selected = availableDrafts.find(item => item.id === select.value);
    if (selected && !editor.busy && canReplace(editor)) openEditor(editor, selected);
    else select.value = '';
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (editor.busy) return;
    const body = form.elements.body.value.trim();
    const format = form.elements.format.value;
    const name = title.value.trim() || (!title.required && titleFromBody(body, format));
    if (!body || !name) {
      status.textContent = '请填写正文和所需的标题。';
      return;
    }
    const previous = editor.item;
    const published = Boolean(previous?.published) || event.submitter.value === 'publish';
    const payload = {
      id: previous?.id, kind: editor.kind, body, published,
      title: name,
      summary: form.elements.summary.value,
      format,
    };
    editor.busy = true;
    form.querySelector('fieldset').disabled = true;
    status.textContent = '正在保存…';
    try {
      const {item} = await getJSON('/api/admin/content', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': csrf},
        body: JSON.stringify(payload),
      });
      form.querySelector('fieldset').disabled = false;
      openEditor(editor, item);
      status.textContent = published
        ? (previous?.published ? '修改已保存。' : '已发布。')
        : '草稿已保存，仅管理员可见。';
      if (published && !await loadContent()) status.textContent += ' 列表可稍后刷新。';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      editor.busy = false;
      form.querySelector('fieldset').disabled = false;
    }
  });
  return editor;
}

export function inlineEditButton(section, item) {
  const editor = editors.get(section);
  if (!csrf || !editor) return null;
  const button = document.createElement('button');
  button.className = 'inline-edit-item';
  button.type = 'button';
  button.textContent = '编辑';
  button.setAttribute('aria-label', `编辑「${item.title}」`);
  button.addEventListener('click', () => {
    if (!editor.busy && (editor.item?.id === item.id || canReplace(editor))) {
      if (editor.item?.id === item.id && dirty(editor)) {
        setFormVisible(editor, true);
      } else {
        openEditor(editor, item);
      }
      editor.form.scrollIntoView({block: 'nearest', behavior: 'instant'});
      editor.form.elements.body.focus({preventScroll: true});
    }
  });
  return button;
}

function refreshAccess() {
  if (accessRequest || new URLSearchParams(location.search).get('preview') === '1') return;
  if (!document.querySelector('[data-collection]:not([hidden])')) return;
  accessRequest = getJSON('/api/session').then(state => {
    const previous = Boolean(csrf);
    csrf = state.authenticated ? state.csrf : '';
    if (Boolean(csrf) === previous) return;
    for (const section of document.querySelectorAll('[data-collection]')) {
      if (csrf && !editors.has(section)) editors.set(section, createEditor(section));
      section.querySelector('.collection-tools').hidden = !csrf;
    }
    document.dispatchEvent(new Event('site:editor-access'));
  }).catch(() => {}).finally(() => { accessRequest = null; });
}

document.addEventListener('site:route', refreshAccess);
window.addEventListener('focus', refreshAccess);
refreshAccess();
