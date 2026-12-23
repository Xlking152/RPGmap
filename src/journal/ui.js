import { renderJournalMarkdown } from './markdown.js';

export function groupJournalEntries(entries, filter = '') {
  const query = filter.trim().toLocaleLowerCase();
  const groups = new Map();
  for (const entry of entries) {
    if (query && ![entry.title, entry.folder].some(value => String(value || '').toLocaleLowerCase().includes(query))) continue;
    const folder = entry.folder || '';
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(entry);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'));
}

export function createJournalView(api) {
  const doc = api.map.getContainer().ownerDocument;
  const node = (tag, attributes = {}, text = null) => {
    const value = doc.createElement(tag);
    for (const [name, entry] of Object.entries(attributes)) {
      if (name === 'class') value.className = entry;
      else if (entry != null) value.setAttribute(name, String(entry));
    }
    if (text != null) value.textContent = text;
    return value;
  };
  const dialog = node('dialog', { class: 'journal-dialog', 'aria-label': '世界资料页' });
  dialog.innerHTML = '<header class="journal-toolbar"><h2>资料页</h2><button type="button" data-journal-close aria-label="关闭资料页">× 关闭</button></header><div class="journal-shell"><aside class="journal-index"><header><h2>页面目录</h2><button type="button" data-add>新建</button></header><input type="search" aria-label="搜索资料" placeholder="搜索标题或文件夹" data-journal-search><div class="journal-list"></div></aside><main class="journal-main"></main></div>';
  doc.body.append(dialog);
  const add = dialog.querySelector('[data-add]');
  const list = dialog.querySelector('.journal-list');
  const main = dialog.querySelector('.journal-main');
  const search = dialog.querySelector('[data-journal-search]');
  let selectedId = null, generation = 0, lastIndex = '', reading = null;
  const close = () => { generation++; dialog.close(); };
  dialog.querySelector('[data-journal-close]').onclick = close;
  dialog.addEventListener('close', () => { generation++; });
  const entries = () => api.journals.list().sort((left, right) => left.title.localeCompare(right.title, 'zh-CN'));
  const welcome = () => {
    generation++;
    reading = null;
    main.replaceChildren(node('p', {}, api.journals.canEdit() ? '暂无打开的资料页' : '暂无打开的共享资料'));
  };

  function renderIndex() {
    const values = entries();
    add.hidden = !api.journals.canEdit();
    if (selectedId && !values.some(entry => entry.id === selectedId)) { selectedId = null; welcome(); }
    const next = JSON.stringify([selectedId, search.value, values.map(entry => [entry.id, entry.title, entry.folder])]);
    if (next !== lastIndex) {
      lastIndex = next;
      const rows = [];
      for (const [folder, links] of groupJournalEntries(values, search.value)) {
        rows.push(node('h3', {}, (folder || '未分组') + ' · ' + links.length));
        for (const entry of links) {
          const button = node('button', { type: 'button', 'aria-current': entry.id === selectedId }, entry.title);
          button.onclick = () => { const latest = entries().find(item => item.id === entry.id); if (!latest) return; selectedId = entry.id; reading = null; renderIndex(); show(latest); };
          rows.push(button);
        }
      }
      list.replaceChildren(...rows);
      if (!rows.length) list.append(node('p', {}, search.value ? '没有匹配的资料' : '暂无资料页'));
    }
    const current = values.find(entry => entry.id === selectedId);
    if (reading && current && JSON.stringify(current) !== reading) show(current);
  }
  search.oninput = renderIndex;

  async function show(entry) {
    const current = ++generation;
    reading = JSON.stringify(entry);
    main.replaceChildren(node('p', {}, '正在读取正文...'));
    try {
      const loaded = await api.journals.read(entry);
      if (current !== generation || !dialog.open) return;
      const header = node('header', { class: 'journal-head' });
      header.append(node('h2', {}, loaded.entry.title));
      const access = { gm: '仅主持人', public: '公开', party: '队伍可见', users: '指定玩家可见' };
      if (api.journals.canEdit()) header.append(node('small', {}, access[loaded.entry.visibility?.mode] || '仅主持人'));
      const command = (label, action) => {
        const button = node('button', { type: 'button' }, label);
        button.onclick = action; header.append(button);
      };
      if (api.journals.canEdit()) command('编辑', () => edit(loaded.entry, loaded.body));
      const bodyNode = node('article', { class: 'journal-article' });
      bodyNode.innerHTML = renderJournalMarkdown(loaded.body.markdown);
      for (const reference of loaded.body.images || []) bodyNode.append(node('img', { 'data-content-ref': reference, alt: '' }));
      main.replaceChildren(header, bodyNode);
    } catch (error) {
      if (current === generation && dialog.open) main.replaceChildren(node('p', { class: 'journal-message' }, error.message));
    }
  }

  function edit(entry = null, body = { markdown: '', images: [] }) {
    generation++;
    reading = null;
    const expected = entry ? structuredClone(entry) : null;
    const form = node('form', { class: 'journal-form' });
    const input = (tag, attributes, value = '') => {
      const control = node(tag, attributes); control.value = value || ''; return control;
    };
    const title = input('input', { maxlength: 240, required: '' }, entry?.title);
    const folder = input('input', { maxlength: 160 }, entry?.folder);
    const visibility = input('select', {}, entry?.visibility?.mode || 'gm');
    for (const [value, label] of [['gm', '仅主持人'], ['public', '公开'], ['party', '指定队伍'], ['users', '指定玩家']]) {
      visibility.append(node('option', { value }, label));
    }
    visibility.value = entry?.visibility?.mode || 'gm';
    const party = input('input', { maxlength: 160, placeholder: 'party-default' }, entry?.partyId);
    const users = node('fieldset');
    users.append(node('legend', {}, '允许阅读的玩家'));
    const allowed = new Set(entry?.visibility?.userIds || []);
    const names = new Map((api.multiplayer?.getStatus?.()?.access?.users || []).map(user => [user.id, user.name]));
    for (const id of allowed) if (!names.has(id)) names.set(id, '不在当前名单 · ' + id);
    for (const [id, name] of names) {
      const label = node('label'), box = node('input', { type: 'checkbox', value: id });
      box.checked = allowed.has(id);
      box.onchange = () => box.checked ? allowed.add(id) : allowed.delete(id);
      label.append(box, node('span', {}, name));
      users.append(label);
    }
    if (!names.size) users.append(node('p', {}, '当前世界还没有玩家'));
    const markdown = input('textarea', { maxlength: 262144, placeholder: 'Markdown 正文（不支持原始 HTML 或内嵌图片语法）' }, body.markdown);
    const upload = input('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: '' });
    const images = [...(body.images || [])];
    const message = node('div', { class: 'journal-message', role: 'status' });
    const actions = node('div', { class: 'journal-actions' });
    const action = (label, type, handler) => {
      const button = node('button', { type }, label); if (handler) button.onclick = handler; actions.append(button); return button;
    };
    const save = action('保存', 'submit');
    action('取消', 'button', () => entry ? show(entry) : welcome());
    if (entry) action('删除', 'button', async () => {
      if (!doc.defaultView.confirm(`删除资料页“${entry.title}”？`)) return;
      try { await api.journals.remove(expected); selectedId = null; renderIndex(); welcome(); }
      catch (error) { message.textContent = error.message; }
    });
    const field = (label, control) => { const value = node('label'); value.append(node('span', {}, label), control); return value; };
    const scopeField = node('div', {'data-journal-scope':''});
    const partyField = field('队伍 ID', party);
    const scopeChanged = () => {
      const target = visibility.value === 'party' ? partyField : visibility.value === 'users' ? users : null;
      scopeField.replaceChildren(...target ? [target] : []);
      scopeField.hidden = !target;
      party.required = target === partyField;
    };
    visibility.onchange = scopeChanged; scopeChanged();
    form.append(field('标题', title), field('文件夹', folder), field('可见范围', visibility), scopeField,
      field('正文', markdown), field('添加图片', upload), message, actions);
    form.onsubmit = async event => {
      event.preventDefault();
      if (visibility.value === 'users' && !allowed.size) { message.textContent = '请至少选择一位玩家'; return; }
      save.disabled = true; message.textContent = '正在保存...';
      try {
        for (const file of upload.files || []) {
          const { reference } = await api.content.putImage(file);
          if (!images.includes(reference)) images.push(reference);
        }
        const journal = { ...(entry || {}), id: entry?.id || `journal-${crypto.randomUUID()}`, title: title.value,
          folder: folder.value, visibility: { mode: visibility.value, userIds: visibility.value === 'users' ? [...allowed] : [] },
          partyId: party.value.trim() || null };
        const saved = await api.journals.save({ entry: journal, markdown: markdown.value, images, expected });
        selectedId = saved.id; search.value = ''; renderIndex(); await show(saved);
        api.showToast?.('资料页已保存', 'success');
      } catch (error) { message.textContent = error.message; save.disabled = false; }
    };
    main.replaceChildren(form); title.focus();
  }

  add.onclick = () => edit();
  const unsubscribe = api.on('state:commit', () => { if (dialog.open) renderIndex(); });
  return {
    open(id) {
      if (id) { selectedId = id; search.value = ''; }
      if (!dialog.open) dialog.showModal();
      renderIndex();
      const available = entries();
      const selected = available.find(entry => entry.id === selectedId) || available[0];
      if (selected) { selectedId = selected.id; reading = null; renderIndex(); }
      selected ? show(selected) : welcome();
    },
    destroy() { unsubscribe?.(); dialog.remove(); },
  };
}
