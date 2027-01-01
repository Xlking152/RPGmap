import './desktop-setup.css';
import { mcpEndpoint, mcpProfiles } from '../ui/mcp-endpoint.js';
import { createElement, Layers, BookOpen, Check, Copy, Download, ExternalLink, FolderOpen, Globe, History, Map as MapIcon, Pencil, Play, Plus, RefreshCw, Search, Settings, ShieldCheck, Trash2, Upload, X } from 'lucide';

const displayName = item => item?.name || item?.title || item?.manifest?.name || item?.id || '未命名';
const bundledShortName = item => String(displayName(item)).replace(/（[^（）]*）$/, '');
const referenceLabel = item => item ? `${item.id}@${item.version}` : '未指定';
const reference = item => ({ id: item.id, version: item.version });
const matches = (item, target) => Boolean(item && target && item.id === target.id && item.version === target.version);
const dependencyList = items => (items || []).map(item => referenceLabel(item) + (item.fingerprint ? ` · ${item.fingerprint}` : '')).join('、');
const problemLabel = item => referenceLabel(item) + (item.code ? `（${item.code}）` : '');
const referenceLocation = item => item.rulesetId && !item.worldId
  ? `规则包 ${item.rulesetId}@${item.rulesetVersion}`
  : [item.worldId, item.sceneId || item.name, item.backupId ? `恢复点 ${item.backupId}` : null].filter(Boolean).join(' / ');
const worldId = world => world.id || world.worldId;
const views = [['worlds', '世界', () => Globe], ['maps', '地图', () => MapIcon], ['rulesets', '规则', () => BookOpen], ['backups', '恢复点', () => History], ['settings', '设置', () => Settings]];
const managementError = (result, status) => {
  if (result.error === 'world_status_definition_conflict' && Array.isArray(result.details)) {
    const changes = result.details.slice(0,5).map(row=>row.id+'（本团 '+row.custom+' / 内置 '+row.builtin+'）');
    return '有 '+result.details.length+' 个自定义状态与内置编号冲突。请先在原版本的副本中核对定义和引用。'+changes.join('、');
  }
  const message = result.message || result.error || `请求失败：${status}`;
  const references = result.references || (Array.isArray(result.details) ? result.details : result.details?.references);
  if (!Array.isArray(references) || !references.length) return String(message);
  return `${message} · 引用位置：${references.map(referenceLocation).join('；')}`;
};

function rulesetPreview(preview, repair) {
  const state = preview.installedStatus;
  if (preview.code === 'ruleset_version_history_invalid') throw new Error('版本登记文件损坏，请从备份恢复登记文件后再安装。');
  if (state === 'builtin') throw new Error('该版本随程序预置，不能用外部规则包覆盖。');
  if (state === 'conflict') throw new Error(`${referenceLabel(preview)} 已有不同内容，请改用原包或使用新版本。`);
  if (preview.missingDependencies?.length) throw new Error('请先补齐依赖：' + preview.missingDependencies.map(problemLabel).join('、'));
  if (repair && (state !== 'repair' || !matches(preview, repair) || preview.fingerprint !== repair.fingerprint)) {
    throw new Error(`修复需要 ${referenceLabel(repair)} 的同指纹原包，未安装所选文件。`);
  }
  return [
    '仅导入信任作者提供的规则包。安装后会执行规则代码，不提供第三方代码沙箱。',
    state === 'repair' ? '将用同指纹原包修复此版本。' : state === 'reuse' ? '已安装相同版本和内容，将复用原包。' : '',
    preview.fingerprint && '指纹：' + preview.fingerprint,
    '依赖：' + (dependencyList(preview.dependencies) || '无'),
    `资源：${Object.keys(preview.resources || {}).length} 项 · 迁移声明：${preview.migrations?.length || 0} 项`,
    preview.ui && '界面配置：' + preview.ui,
  ].filter(Boolean).join('\n');
}

function element(tag, options = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value !== undefined) node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}

function icon(getIcon) {
  if (typeof createElement !== 'function' || !document.createElementNS) return element('span', { 'aria-hidden': true });
  return createElement(getIcon(), { width: 18, height: 18, 'stroke-width': 1.7, 'aria-hidden': 'true', focusable: 'false' });
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}

const field = (label, control) => element('label', { className: 'setup-field' }, [element('span', { text: label }), control]);
const facts = items => element('dl', { className: 'setup-facts' }, items.flatMap(([label, value]) => [element('dt', { text: label }), element('dd', { text: String(value ?? '—') })]));

export async function startDesktopSetup({ container = document.getElementById('app'), fetchImpl = globalThis.fetch, desktop = globalThis.rpgmapDesktop } = {}) {
  if (!container) throw new Error('缺少管理首页容器。');
  document.title = 'RPGmap · 世界管理';
  let catalog = null, busy = false, selectedWorldId = null, backupWorldId = null, openDialog = null;
  let activeView = 'worlds';
  let mcpProfile = 'all';
  try { activeView = globalThis.localStorage?.getItem('rpgmap:management:view') || activeView; } catch { /* Storage can be disabled. */ }
  if (!views.some(([id]) => id === activeView)) activeView = 'worlds';
  const status = element('p', { className: 'setup-status', role: 'status', 'aria-live': 'polite', text: '正在读取世界与内容包…' });
  const content = element('main', { className: 'setup-content', id: 'setup-main' });
  const nav = element('nav', { className: 'setup-navigation', 'aria-label': '管理导航' });
  const version = element('span', { className: 'setup-version' });
  const activeLabel = element('span', { className: 'setup-active-world' });
  const panels = new Map(), navButtons = new Map();

  async function request(endpoint, { method = 'GET', body, type } = {}) {
    const response = await fetchImpl(`/api/manage/${endpoint}`, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': type || 'application/json' } : undefined,
      body: body === undefined ? undefined : type === 'application/octet-stream' ? body : JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(managementError(result, response.status));
    return result;
  }

  function notify(message, error = false) { status.textContent = message; status.dataset.error = String(error); }

  async function action(work, message = '操作已完成。') {
    if (busy) return false;
    busy = true; container.dataset.busy = 'true'; container.setAttribute('aria-busy', 'true'); notify('正在处理…');
    try {
      const result = await work();
      if (result?.canceled) { notify('已取消。'); return false; }
      await refresh();
      notify(typeof message === 'function' ? message(result) : message);
      return true;
    } catch (error) { notify(error.message || '操作失败。', true); return false; }
    finally { busy = false; container.dataset.busy = 'false'; container.setAttribute('aria-busy', 'false'); }
  }

  function button(text, work, { primary = false, danger = false, disabled = false, symbol, local = false, title, message } = {}) {
    const node = element('button', {
      type: 'button', className: `setup-button${primary ? ' is-primary' : ''}${danger ? ' is-danger' : ''}`, text,
      ...(title ? { title, 'aria-label': title } : {}), onclick: local ? work : () => action(work, message),
    });
    if (symbol) node.prepend?.(icon(symbol));
    node.disabled = disabled;
    return node;
  }

  function switchView(id) {
    if (!views.some(([key]) => key === id)) return;
    activeView = id;
    try { globalThis.localStorage?.setItem('rpgmap:management:view', id); } catch { /* Navigation works without storage. */ }
    for (const [key, panel] of panels) panel.hidden = key !== id;
    for (const [key, node] of navButtons) node.setAttribute('aria-current', key === id ? 'page' : 'false');
  }

  function page(id, title, count, actions = []) {
    const body = element('div', { className: 'setup-view-body' });
    const failed = catalog.unreadableBackups;
    if (failed?.length && (id === 'worlds' || id === 'backups')) body.append(element('p', {
      className: 'setup-warning', text: `${failed.length} 个恢复点未通过校验，恢复和删除已暂停。请用完整备份修复 backups 目录下的 ${failed.join('、')}。`,
    }));
    const node = element('section', { className: `setup-view setup-view-${id}`, 'aria-labelledby': `setup-title-${id}`, dataset: { view: id } }, [
      element('div', { className: 'setup-view-heading' }, [
        element('div', { className: 'setup-title-group' }, [element('h1', { id: `setup-title-${id}`, text: title }), ...(count === undefined ? [] : [element('span', { className: 'setup-count', text: count })])]),
        element('div', { className: 'setup-actions' }, actions),
      ]), body,
    ]);
    panels.set(id, node); content.append(node); return body;
  }

  function empty(title, detail, symbol = () => Layers) {
    return element('div', { className: 'setup-empty' }, [icon(symbol), element('h3', { text: title }), ...(detail ? [element('p', { text: detail })] : [])]);
  }

  function search(label, onChange) {
    const input = element('input', { type: 'search', placeholder: label, 'aria-label': label, oninput: () => onChange(input.value.trim().toLocaleLowerCase()) });
    return element('label', { className: 'setup-search' }, [icon(() => Search), input]);
  }

  function optionSelect(items, { placeholder = '请选择', required = true } = {}) {
    const select = element('select', { ...(required ? { required: true } : {}) });
    select.append(element('option', { value: '', text: placeholder }));
    items.forEach((item, index) => select.append(element('option', { value: index, dataset: { reference: referenceLabel(item) }, text: `${displayName(item)}${item.version ? ` · ${item.version}` : ''}` })));
    return select;
  }

  async function importFile(kind, repair) {
    if (desktop) return kind === 'world' ? desktop.importWorld() : desktop.importPackage(kind, repair);
    const spec = { map: { accept: '.rpgmap', endpoint: 'maps' }, ruleset: { accept: '.rpgrules', endpoint: 'rulesets' }, world: { accept: '.json,.zip', endpoint: 'worlds/import' } }[kind];
    return new Promise((resolve, reject) => {
      const input = element('input', { type: 'file', accept: spec.accept });
      input.addEventListener('cancel', () => resolve({ canceled: true }), { once: true });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        if (!file) { resolve({ canceled: true }); return; }
        try {
          if (kind==='world' && /\.zip$/i.test(file.name) && file.size>64*1024*1024)
            throw Error('请使用 64 MiB 以内的完整世界压缩包。');
          if (kind === 'ruleset' && file.size > 256 * 1024 * 1024) throw new Error('浏览器导入的规则包不能超过 256 MiB。');
          const bytes = await file.arrayBuffer();
          if (kind !== 'world') {
            const preview = await request(`${spec.endpoint}/inspect`, { method: 'POST', type: 'application/octet-stream', body: bytes });
            const lines = [preview.title, 'ID：' + preview.id, '版本：' + preview.version,
              '兼容契约：' + JSON.stringify(preview.compatibility || {}).slice(0, 256), '文件数：' + preview.filesCount];
            if (kind === 'ruleset') lines.push(rulesetPreview(preview, repair));
            for (const pack of preview.cardPacks || []) lines.push(pack.summary || `随包规则卡 · ${pack.title} ${pack.revision} · ${pack.count} 张`);
            lines.push(kind === 'ruleset' ? '确认来源可信并导入？' : '确认导入？');
            if (!confirm(lines.join('\n'))) { resolve({ canceled: true }); return; }
          }
          const response = await fetchImpl(`/api/manage/${spec.endpoint}`, {
            method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': kind === 'world' ? (/\.zip$/i.test(file.name)?'application/zip':'application/json') : 'application/octet-stream' }, body: bytes,
          });
          const result = await response.json();
          if (!response.ok) throw new Error(managementError(result, response.status));
          resolve(result);
        } catch (error) { reject(error); }
      }, { once: true });
      input.click();
    });
  }

  async function launch(id) {
    if (desktop) return desktop.launchWorld(id);
    const result = await request('worlds/activate', { method: 'POST', body: { worldId: id } });
    if (result.restartRequired) {
      // The outgoing process can still answer /catalog after activation.
      // Wait for a running world, then use the new process's connection details.
      notify('正在等待目标世界启动…');
      const expected = catalog.worlds.find(w => worldId(w) === id)?.ruleset;
      const deadline = Date.now() + 30000;
      while (true) {
        if (Date.now() >= deadline) throw new Error('尚未连接到目标世界。请确认服务已重新启动，然后刷新列表。');
        await new Promise(resolve => setTimeout(resolve, 400));
        try {
          const response = await fetchImpl('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
          const world = response.ok && (await response.json()).world;
          if (world?.initialized && world.worldId === id && (!expected || (matches(world.ruleset, expected)
            && (!expected.fingerprint || world.ruleset.fingerprint === expected.fingerprint)))) break;
        } catch { /* The old server releases its port before the new one starts. */ }
      }
    }
    const updated = await request('catalog');
    if (updated.activeWorldId !== id) throw new Error('运行中的世界已变更，请刷新列表后重试。');
    const connection = updated.connection || result.connection;
    const target = connection?.hostUrl || connection?.localUrl || '/';
    const url = new URL(target, location.origin);
    if (url.origin !== location.origin) throw new Error('服务器返回了不同来源的游戏地址。');
    location.assign(url.href); return result;
  }

  async function deleteWorld(world) {
    const id = worldId(world);
    const activeWarning = catalog.activeWorldId === id ? '\n该世界当前正在运行，删除后服务将自动重启。' : '';
    if (!confirm(`删除世界“${displayName(world)}”？\n此操作将同时清理该世界的所有恢复点，且不可撤销。${activeWarning}`)) {
      return { canceled: true };
    }
    const result = await request(`worlds?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (selectedWorldId === id) selectedWorldId = null;
    if (backupWorldId === id) backupWorldId = null;
    return result;
  }

  function createWorldDialog() {
    if (openDialog) return;
    // Only retire the exact parent in new worlds. Existing saves, custom
    // versions and the package manager still use the complete catalogue.
    const maps = (catalog.maps || []).filter(m => !m.compatibilityOnly && m.id!=='lanzhou-region' && !(catalog.bundledMaps || []).some(b =>
      b.installed && b.id === m.id && b.replaces && b.replaces === m.fingerprint));
    const rulesets = catalog.rulesets || [], priorFocus = document.activeElement;
    const name = element('input', { type: 'text', maxlength: 80, required: true, placeholder: '世界名称', 'aria-label': 'World 名称', autocomplete: 'off' });
    const ruleSelect = optionSelect(rulesets, { placeholder: '选择规则' }), mapSelect = optionSelect(maps, { placeholder: '选择起始地图' });
    ruleSelect.setAttribute('aria-label', 'World 规则'); mapSelect.setAttribute('aria-label', '起始地图');
    if (rulesets.length === 1) ruleSelect.value = '0';
    if (maps.length === 1) mapSelect.value = '0';
    const close = () => { dialog.close?.(); dialog.remove?.(); openDialog = null; priorFocus?.focus?.(); };
    const create = element('button', { type: 'submit', className: 'setup-button is-primary', text: '创建世界' });
    create.disabled = !maps.length || !rulesets.length;
    const errorMessage = element('p', { className: 'setup-warning', role: 'alert' });
    errorMessage.hidden = true;
    const missingBundled = (catalog.bundledMaps || []).filter(item => !item.installed && !item.conflict);
    const form = element('form', { className: 'setup-create-world', onsubmit: async event => {
      event.preventDefault();
      errorMessage.hidden = true;
      const succeeded = await action(async () => {
        const selectedRule = ruleSelect.value !== '' && rulesets[Number(ruleSelect.value)];
        const selectedMap = mapSelect.value !== '' && maps[Number(mapSelect.value)];
        if (!selectedRule || !selectedMap || !name.value.trim()) throw new Error('请填写名称，并选择规则与地图。');
        const created = await request('worlds', { method: 'POST', body: { name: name.value.trim(), ruleset: reference(selectedRule), mapPackage: reference(selectedMap) } });
        selectedWorldId = created.id || created.worldId || selectedWorldId;
        return created;
      }, '世界已创建，可以开始游戏。');
      if (succeeded) close();
      else { errorMessage.textContent = status.textContent; errorMessage.hidden = false; }
    } }, [field('世界名称', name), field('规则包', ruleSelect), field('起始地图', mapSelect),
      ...(!maps.length || !rulesets.length ? [element('p', { className: 'setup-warning', text: !maps.length ? (missingBundled.length ? '尚未安装地图包，可在「地图」页一键重装内置地图。' : '尚未安装地图包。') : '尚未安装规则包。' })] : []),
      errorMessage,
      element('div', { className: 'setup-dialog-actions' }, [button('取消', close, { local: true }), create]),
    ]);
    const dialog = element('dialog', { className: 'setup-dialog', 'aria-labelledby': 'setup-create-title', oncancel: close }, [
      element('header', { className: 'setup-dialog-heading' }, [element('h2', { id: 'setup-create-title', text: '新建世界' }), button('', close, { local: true, symbol: () => X, title: '关闭新建世界' })]), form,
    ]);
    openDialog = dialog; container.append(dialog);
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    name.focus?.();
  }

  function backupsFor(world) { return world.backups || (catalog.backups || []).filter(item => item.worldId === worldId(world)); }
  function previewFor(world) {
    if (world.previewUrl) return world.previewUrl;
    const mapRef = world.mapPackage || world.scenes?.find(scene => scene.id === world.activeSceneId)?.mapPackage || world.scenes?.[0]?.mapPackage;
    return mapRef && (catalog.maps || []).find(item => item.id === mapRef.id && item.version === mapRef.version)?.previewUrl;
  }
  function worldState(world) {
    if (world.unavailable || world.missingDependencies?.length) return ['缺少依赖', 'warning'];
    return catalog.activeWorldId === worldId(world) ? ['运行中', 'active'] : ['未运行', 'idle'];
  }
  const stateBadge = (text, state = 'idle') => element('span', { className: 'setup-state', dataset: { state }, text });
  let showRules;

  function renderWorlds() {
    const worlds = [...(catalog.worlds || [])].sort((a, b) =>
      Number(worldId(b) === catalog.activeWorldId) - Number(worldId(a) === catalog.activeWorldId)
      || (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
    if (!worlds.some(world => worldId(world) === selectedWorldId)) selectedWorldId = catalog.activeWorldId || (worlds[0] && worldId(worlds[0]));
    const body = page('worlds', '我的世界', worlds.length, [button('导入存档', () => importFile('world'), { symbol: () => Upload }), button('新建世界', createWorldDialog, { primary: true, symbol: () => Plus, local: true })]);
    if (catalog.activeWorldId === null && worlds.length) body.append(element('p', { className: 'setup-warning', text:
      '当前处于管理模式，尚未启动世界。请启动可用世界，或先修复原世界的依赖。' }));
    const list = element('div', { className: 'setup-world-list' }), detail = element('aside', { className: 'setup-detail', 'aria-label': '世界详情' }), rows = [];
    const noResults = empty('没有匹配的世界', null, () => Search); noResults.hidden = true;
    function select(world) {
      selectedWorldId = worldId(world);
      for (const row of rows) { row.node.dataset.selected = String(row.id === selectedWorldId); row.select.setAttribute('aria-pressed', String(row.id === selectedWorldId)); }
      const state = worldState(world), imageUrl = previewFor(world), backups = backupsFor(world);
      const rule = (catalog.rulesets || []).find(item => matches(item, world.ruleset));
      detail.replaceChildren(
        element('div', { className: 'setup-detail-title' }, [element('h2', { text: displayName(world) }), stateBadge(...state)]),
        imageUrl ? element('img', { className: 'setup-detail-preview', src: imageUrl, alt: displayName(world), loading: 'lazy' }) : element('div', { className: 'setup-world-emblem' }, [icon(() => Globe)]),
        facts([['规则', rule ? displayName(rule) : referenceLabel(world.ruleset)], ['规则版本', world.ruleset?.version], ['场景', world.sceneCount ?? world.scenes?.length ?? 0], ['更新于', formatDate(world.updatedAt)], ['恢复点', backups.length]]),
        button(state[1] === 'active' ? '进入游戏' : '启动世界', () => launch(worldId(world)), { primary: true, symbol: () => Play, disabled: state[1] === 'warning' }),
        button('建立恢复点', () => request('worlds/backup', { method: 'POST', body: { worldId: worldId(world) } }), { symbol: () => History }),
        ...(backups.length ? [button('查看恢复点', () => { backupWorldId = worldId(world); render(); switchView('backups'); }, { local: true, symbol: () => History })] : []),
        button('删除世界', () => deleteWorld(world), { danger: true, symbol: () => Trash2, message: result => result?.restartRequired ? (desktop ? '世界已删除，服务正在重启。' : '世界已删除，服务已停止，请重新启动服务器。') : '世界已删除。' }),
        ...(world.missingDependencies?.length ? [element('p', { className: 'setup-warning', text: '内容不可用：' + world.missingDependencies.map(problemLabel).join('、') })] : []),
        ...(!rule && world.ruleset && state[1] === 'warning' ? [button('查看规则包', () => showRules(world.ruleset), { local: true, symbol: () => BookOpen })] : []),
        element('details', { className: 'setup-technical' }, [element('summary', { text: '技术信息' }), facts([['世界编号', worldId(world)], ['规则引用', referenceLabel(world.ruleset)]])]),
      );
      if (state[1] === 'active') appendConnection(detail, true);
    }
    for (const world of worlds) {
      const state = worldState(world), imageUrl = previewFor(world);
      const ruleLabel = (catalog.rulesets || []).find(item => item.id === world.ruleset?.id && item.version === world.ruleset?.version);
      const selectButton = element('button', { type: 'button', className: 'setup-world-select', 'aria-label': `查看 ${displayName(world)}`, onclick: () => select(world) }, [
        imageUrl ? element('img', { className: 'setup-world-thumb', src: imageUrl, alt: '', loading: 'lazy' }) : element('span', { className: 'setup-world-thumb is-placeholder' }, [icon(() => Globe)]),
        element('div', { className: 'setup-row-copy' }, [element('h3', { text: displayName(world) }), element('p', { text: `${ruleLabel ? displayName(ruleLabel) : referenceLabel(world.ruleset)} · ${world.sceneCount ?? world.scenes?.length ?? 0} 个场景` }), element('small', { text: `更新于 ${formatDate(world.updatedAt)}` })]),
      ]);
      const rowActions = element('div', { className: 'setup-world-row-actions' }, [
        button(state[1] === 'active' ? '进入游戏' : '启动', () => launch(worldId(world)), { primary: state[1] === 'active', disabled: state[1] === 'warning', symbol: () => Play }),
        button('', () => deleteWorld(world), { danger: true, symbol: () => Trash2, title: `删除世界 ${displayName(world)}`, message: result => result?.restartRequired ? (desktop ? '世界已删除，服务正在重启。' : '世界已删除，服务已停止，请重新启动服务器。') : '世界已删除。' }),
      ]);
      const node = element('article', { className: 'setup-world-row' }, [selectButton, stateBadge(...state), rowActions]);
      rows.push({ world, node, id: worldId(world), select: selectButton, text: `${displayName(world)} ${ruleLabel ? displayName(ruleLabel) : ''} ${referenceLabel(world.ruleset)}`.toLocaleLowerCase() }); list.append(node);
    }
    const query = search('搜索世界名称或规则', value => {
      for (const row of rows) row.node.hidden = !row.text.includes(value);
      const first = rows.find(row => !row.node.hidden);
      detail.hidden = !first;
      noResults.hidden = Boolean(first) || worlds.length === 0;
      if (first && !rows.some(row => !row.node.hidden && row.id === selectedWorldId)) select(first.world);
    });
    const main = element('div', { className: 'setup-list-column' }, [query, list, noResults]);
    if (!worlds.length) main.append(empty('还没有世界', (catalog.maps || []).length ? '尚未创建游戏存档。' : '尚未安装地图包。', () => Globe));
    body.append(element('div', { className: 'setup-master-detail' }, [main, detail]));
    if (worlds.length) select(worlds.find(world => worldId(world) === selectedWorldId) || worlds[0]); else detail.hidden = true;
  }

  async function editMap(event) {
    if (openDialog || busy) return;
    const previous = event.currentTarget;
    previous.disabled = true;
    try {
      const { openMapEditor } = await import('../map-editor/editor.js');
      if (openDialog || !previous.isConnected) return;
      openDialog = openMapEditor({ container, fetchImpl, element, button, field, icon,
        onClose() { openDialog = null; previous.focus(); } });
    } catch (error) {
      notify('地图编辑器打开失败。' + error.message, true);
    } finally { previous.disabled = false; }
  }

  function renderMaps() {
    const maps = catalog.maps || [];
    const bundledMaps = catalog.bundledMaps || [];
    const missingBundled = bundledMaps.filter(item => !item.installed && !item.conflict);
    const conflictingBundled = bundledMaps.filter(item => item.conflict);
    const body = page('maps', '地图库', maps.length, [
      button('地图编辑', editMap, { local: true, symbol: () => Pencil }),
      button('导入地图', () => importFile('map'), { primary: !missingBundled.length, symbol: () => Upload }),
    ]);
    for (const item of catalog.unavailableMaps || []) {
      const step = item.fingerprint ? '请重新导入同指纹的原地图包，修复时会保留损坏目录。'
        : '无法确认原地图指纹，请从完整备份恢复。';
      body.append(element('p', { className:'setup-warning', text:`地图 ${referenceLabel(item)} 文件缺失或损坏。${step}` }));
    }
    if (missingBundled.length) {
      const restoreAllButtons = missingBundled.length >= 2
        ? [button('重装全部缺失内置地图', () => request('maps/restore-bundled', { method: 'POST', body: {} }),
          { primary: true, symbol: () => Download, message: `已重装全部缺失内置地图（${missingBundled.length} 张）。` })]
        : [];
      const restoreButtons = [
        ...restoreAllButtons,
        ...missingBundled.map(item => {
          const label = `${bundledShortName(item)} ${item.version}`;
          return button(`重装内置地图（${label}）`, () => request('maps/restore-bundled', { method: 'POST', body: { id: item.id, version: item.version } }),
            { primary: missingBundled.length < 2, symbol: () => Download, message: `已重装内置地图：${label}。` });
        }),
      ];
      body.append(element('div', { className: 'setup-bundled-banner' }, [
        element('div', { className: 'setup-row-copy' }, [
          element('h3', { text: '检测到尚未安装的内置地图' }),
          element('p', { text: '内置参考地图随程序提供，卸载后不会自动恢复，点击即可一键重新安装。' }),
        ]),
        element('div', { className: 'setup-actions' }, restoreButtons),
      ]));
    }
    for (const item of conflictingBundled) {
      body.append(element('p', { className: 'setup-warning', text: `内置地图 ${bundledShortName(item)} ${item.version} 与本地已安装的同版本地图内容不同，未自动覆盖。` }));
    }
    const grid = element('div', { className: 'setup-map-grid' }), rows = [];
    for (const item of maps) {
      const worlds = (catalog.worlds || []).filter(world =>
        [world.mapPackage, ...(world.scenes || []).map(scene => scene.mapPackage)].some(ref =>
          ref?.version === item.version && (ref.id === item.id || item.scenes?.some(scene => scene.id === ref.id))));
      const media = item.previewUrl ? element('img', { className: 'setup-map-preview', src: item.previewUrl, alt: displayName(item), loading: 'lazy' }) : element('div', { className: 'setup-map-placeholder' }, [icon(() => MapIcon), element('span', { text: '暂无预览' })]);
      const removeButton = button('删除地图', async () => {
        if (!confirm(`删除地图“${displayName(item)} ${item.version}”？引用中的内容不能删除。`)) return { canceled: true };
        return request(`maps?id=${encodeURIComponent(item.id)}&version=${encodeURIComponent(item.version)}`, { method: 'DELETE' });
      }, { danger: true, disabled: worlds.length > 0, symbol: () => Trash2, message: '地图已删除。' });
      if (worlds.length > 0) removeButton.setAttribute('title', '仍有世界正在使用此地图，请先在「世界」页删除对应世界');
      const row = element('article', { className: 'setup-map-card' }, [media, element('div', { className: 'setup-map-copy' }, [
        element('h3', { text: displayName(item) }), element('div', { className: 'setup-map-meta' }, [element('span', { text: item.version }), stateBadge('已安装', 'active')]),
        ...(worlds.length ? [element('small', { text: '使用中：' + worlds.map(displayName).join('、') })] : []),
        element('div', { className: 'setup-map-footer' }, [element('code', { text: item.id }), removeButton]),
      ])]);
      rows.push({ node: row, text: `${displayName(item)} ${referenceLabel(item)}`.toLocaleLowerCase() }); grid.append(row);
    }
    const noResults = empty('没有匹配的地图'); noResults.hidden = true;
    body.append(search('搜索地图名称或版本', value => {
      let found = 0; rows.forEach(row => { row.node.hidden = !row.text.includes(value); if (!row.node.hidden) found++; }); noResults.hidden = found !== 0 || !maps.length;
    }), grid, noResults);
    if (!maps.length) body.append(empty('尚未安装地图', '.rpgmap', () => MapIcon));
  }

  function renderRules() {
    const blocked = new Set(catalog.unavailableRulesets || []);
    const rulesets = [...blocked, ...(catalog.rulesets || [])];
    const body = page('rulesets', '规则包', rulesets.length, [button('导入规则', () => importFile('ruleset'), { primary: true, symbol: () => Upload })]);
    const list = element('div', { className: 'setup-package-list' }), rows = [];
    const requiredBy = new Map();
    for (const source of rulesets) for (const dependency of source.dependencies || []) {
      const key = referenceLabel(dependency);
      if (!requiredBy.has(key)) requiredBy.set(key, []);
      requiredBy.get(key).push('规则包 ' + referenceLabel(source));
    }
    for (const item of rulesets) {
      const unavailable = blocked.has(item);
      const worlds = (catalog.worlds || []).filter(world => matches(world.ruleset, item));
      const refs = item.references || [];
      const uses = [...new Set([
        ...worlds.filter(w => !refs.some(ref => ref.worldId === worldId(w) && !ref.backupId)).map(displayName),
        ...(requiredBy.get(referenceLabel(item)) || []), ...refs.map(referenceLocation),
      ])];
      const dependencies = dependencyList(item.dependencies);
      const resources = Object.entries(item.resources || {});
      const details = [
        ['错误代码', item.code], ['内容指纹', item.fingerprint], ['依赖', dependencies], ['界面配置', item.ui],
        ['迁移声明', item.migrations?.map(m => `${m.from} → ${m.to}`).join('、')],
        ['引用位置', uses.join('、')],
        ...resources.map(([name, path]) => [name, path]),
      ].filter(([, value]) => value);
      const repairable = unavailable && item.repairable && item.fingerprint;
      const copy = element('div', { className: 'setup-row-copy' }, [
        element('h3', { text: displayName(item) }), element('p', { text: referenceLabel(item) }),
      ]);
      if (unavailable) {
        const issue = item.missingDependencies?.length
          ? '请检查依赖：' + item.missingDependencies.map(problemLabel).join('、')
          : item.message || '请核对包版本和内容指纹。';
        copy.append(element('p', { className: 'setup-warning', text: issue }));
        if (repairable) copy.append(element('small', { text: '请选择原始 .rpgrules 文件。修复后可回到「世界」重新启动。' }));
      }
      if (uses.length && !item.builtIn) copy.append(element('small', { text: '受引用保护，暂不能卸载。' }));
      if (details.length) copy.append(element('details', { className: 'setup-technical' }, [
        element('summary', { text: `依赖 ${item.dependencies?.length || 0} · 资源 ${resources.length} · 查看详情` }),
        facts(details),
      ]));
      const row = element('article', { className: 'setup-package-row' }, [
        element('span', { className: 'setup-package-icon' }, [icon(() => BookOpen)]),
        copy, element('span', { className: 'setup-package-usage', text: `${worlds.length} 个世界使用` }),
        unavailable ? stateBadge('不可用', 'warning') : stateBadge(item.builtIn ? '随程序预置' : '本地安装', item.builtIn ? 'active' : 'idle'),
        ...(repairable ? [button('用原包修复', () => importFile('ruleset', { ...reference(item), fingerprint: item.fingerprint }),
          { symbol: () => Upload, message: '原包已修复。请回到「世界」启动原世界。' })] : []),
        ...(item.builtIn || unavailable ? [] : [button('卸载', async () => {
          if (!confirm(`卸载规则“${displayName(item)} ${item.version}”？${item.fingerprint ? '\n内容指纹：' + item.fingerprint : ''}\n被世界、恢复点、合集扩展或其他规则包引用的版本不能卸载。`)) return { canceled: true };
          const pin = item.fingerprint ? '&fingerprint=' + encodeURIComponent(item.fingerprint) : '';
          return request(`rulesets?id=${encodeURIComponent(item.id)}&version=${encodeURIComponent(item.version)}${pin}`, { method: 'DELETE' });
        }, { danger: true, disabled: uses.length > 0, symbol: () => Trash2, title: uses.length ? '引用位置：' + uses.join('、') : undefined })]),
      ]);
      rows.push({ node: row, text: [displayName(item), referenceLabel(item), item.fingerprint, item.code, dependencies].join(' ').toLocaleLowerCase() }); list.append(row);
    }
    const noResults = empty('没有匹配的规则包'); noResults.hidden = true;
    const filter = value => {
      let found = 0; rows.forEach(row => { row.node.hidden = !row.text.includes(value); if (!row.node.hidden) found++; }); noResults.hidden = found !== 0 || !rulesets.length;
    };
    const searchBox = search('搜索规则包名称或版本', filter);
    showRules = target => {
      switchView('rulesets');
      const input = searchBox.children[1];
      input.value = rulesets.some(item => matches(item, target)) ? referenceLabel(target) : '';
      filter(input.value.toLocaleLowerCase()); input.focus();
    };
    body.append(searchBox, list, noResults, element('div', { className: 'setup-security-notice' }, [icon(() => ShieldCheck),
      element('p', { text: `规则包包含可执行代码，仅安装可信来源。当前导入上限为 ${desktop ? 64 : 256} MiB。` })]));
    if (!rulesets.length) body.append(empty('尚未安装规则包', '.rpgrules', () => BookOpen));
  }

  function renderBackups() {
    const worlds = catalog.worlds || [];
    if (!worlds.some(world => worldId(world) === backupWorldId)) backupWorldId = selectedWorldId || (worlds[0] && worldId(worlds[0]));
    const body = page('backups', '恢复点', undefined, [button('建立恢复点', () => request('worlds/backup', { method: 'POST', body: { worldId: backupWorldId } }), { primary: true, disabled: !worlds.length, symbol: () => Plus })]);
    const worldSelect = element('select', { 'aria-label': '恢复点所属世界', onchange: () => { backupWorldId = worldSelect.value; render(); } });
    worlds.forEach(world => worldSelect.append(element('option', { value: worldId(world), text: displayName(world) })));
    worldSelect.value = backupWorldId || '';
    body.append(element('div', { className: 'setup-filter-bar' }, [field('世界', worldSelect)]));
    const selectedWorld = worlds.find(world => worldId(world) === backupWorldId);
    const backups = selectedWorld ? [...backupsFor(selectedWorld)].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))) : [];
    if (!backups.length) { body.append(empty('暂无恢复点', selectedWorld ? displayName(selectedWorld) : '尚未创建世界', () => History)); return; }
    const detail = element('aside', { className: 'setup-detail', 'aria-label': '恢复点详情' }), list = element('div', { className: 'setup-backup-list' }), rows = [];
    const reasons = { manual: '手动恢复点', import: '导入前备份', restore: '恢复前备份', 'before-restore': '恢复前备份', auto: '自动恢复点' };
    const title = item => item.name || reasons[item.reason] || item.reason || '世界恢复点';
    let selected;
    function select(item) {
      selected = item;
      const id = item.id || item.backupId;
      rows.forEach(row => row.node.setAttribute('aria-pressed', String(row.id === id)));
      const known = Number.isInteger(item.accessCount);
      const note = known ? `将恢复当时的玩家名单（${item.accessCount} 人），名单外的身份将失效。` : '旧恢复点没有玩家名单。请选择如何处理当前玩家。';
      const restore = (label, effect, accessPolicy) => button(label, () => {
        if (!confirm(`将替换“${displayName(selectedWorld)}”的世界状态，恢复前会自动备份。\n${effect}继续恢复？`)) return { canceled: true };
        return request('worlds/restore', { method: 'POST', body: { worldId: worldId(selectedWorld), backupId: id, accessPolicy } });
      }, { primary: known, symbol: () => History });
      detail.replaceChildren(element('h2', { text: title(item) }), facts([['世界', displayName(selectedWorld)], ['创建于', formatDate(item.createdAt)], ['恢复点 ID', id]]),
        element('p', { className: 'setup-restore-notice', text: note }),
        element('div', { className: 'setup-actions' }, known ? [restore('恢复此记录', note)] : [
          restore('恢复并保留当前玩家', '当前玩家仍可登录。', 'keep-current'),
          restore('恢复并清空玩家', '所有玩家身份和认领码将失效，需要重新邀请。', 'reset'),
        ]));
    }
    backups.forEach(item => {
      const node = element('button', { type: 'button', className: 'setup-backup-row', onclick: () => select(item) }, [icon(() => History), element('span', { text: title(item) }), element('time', { text: formatDate(item.createdAt) })]);
      rows.push({ node, id: item.id || item.backupId, item, text: `${title(item)} ${formatDate(item.createdAt)} ${item.createdAt || ''}`.toLocaleLowerCase() }); list.append(node);
    });
    const none = empty('没有匹配的恢复点');
    none.hidden = true;
    const filter = search('搜索恢复点名称或日期', value => {
      for (const row of rows) row.node.hidden = !row.text.includes(value);
      const first = rows.find(row => !row.node.hidden);
      none.hidden = Boolean(first);
      detail.hidden = !first;
      if (first && !rows.some(row => !row.node.hidden && row.item === selected)) select(first.item);
    });
    body.append(element('div', { className: 'setup-master-detail' }, [element('div', { className: 'setup-list-column' }, [filter, list, none]), detail]));
    select(backups[0]);
  }

  function appendConnection(parent, compact = false) {
    if (catalog.activeWorldId === null) return;
    const connection = catalog.connection || {}, urls = connection.playerUrls || connection.networkUrls || connection.lanUrls || [];
    if (!urls.length && !connection.joinCode) return;
    const section = element('section', { className: `setup-connection${compact ? ' is-compact' : ''}` }, [element('h3', { text: '玩家加入' })]);
    const copy = async value => {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('当前环境不支持复制，请选择地址手动复制。');
      await globalThis.navigator.clipboard.writeText(value);
    };
    for (const item of urls) {
      const url = typeof item === 'string' ? item : item.url;
      if (url) section.append(element('div', { className: 'setup-copy-row' }, [element('code', { text: url }), button('', () => copy(url), { symbol: () => Copy, title: '复制玩家加入地址' })]));
    }
    if (connection.joinCode) section.append(element('div', { className: 'setup-copy-row' }, [element('span', { text: `加入码：${connection.joinCode}` }), button('', () => copy(connection.joinCode), { symbol: () => Copy, title: '复制加入码' })]));
    parent.append(section);
  }

  function versionLabel() {
    return [catalog.appVersion, catalog.version, catalog.connection?.version, document.querySelector?.('meta[name="application-version"]')?.content]
      .find(value => value && value !== 'unknown') || '未知';
  }

  function renderSettings() {
    const connection = catalog.connection || {};
    const portNumber = connection.port || location.port || 30000;
    const mcpUrl = connection.mcpUrl || `http://127.0.0.1:${portNumber}/mcp`;
    const mcpAddress = element('code'), mcpCommand = element('code');
    const mcpSelector = element('select', { 'aria-label': 'MCP 工具组' }, Object.entries(mcpProfiles)
      .map(([value, text]) => element('option', { value, text })));
    mcpSelector.value = mcpProfile;
    const showEndpoint = () => {
      mcpProfile = mcpSelector.value;
      mcpAddress.textContent = mcpEndpoint(mcpUrl, mcpProfile);
      const bridge = connection.mcpStdioPath ? `"${connection.mcpStdioPath}"` : 'mcp/src/stdio.mjs';
      mcpCommand.textContent = `node ${bridge} --url "${mcpAddress.textContent}"`;
    };
    showEndpoint();
    mcpSelector.addEventListener('change', showEndpoint);
    const copy = async value => {
      if (!globalThis.navigator?.clipboard?.writeText) throw new Error('当前环境不支持复制，请选择地址手动复制。');
      await globalThis.navigator.clipboard.writeText(value);
    };
    const body = page('settings', '运行设置', undefined, [button('刷新列表', refresh, { symbol: () => RefreshCw })]);
    function group(title, children) { body.append(element('section', { className: 'setup-settings-group' }, [element('h2', { text: title }), element('div', { className: 'setup-settings-body' }, children)])); }
    const network = element('div'); appendConnection(network);
    const portInput = element('input', { type: 'number', min: 1024, max: 65535, value: portNumber, 'aria-label': '服务端口' });
    const portForm = element('form', { className: 'setup-port-form', onsubmit: event => {
      event.preventDefault();
      const port = Number(portInput.value);
      return action(async () => {
        if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('端口必须是 1024–65535 的整数。');
        if (!confirm('修改端口会正常停服并重启服务，已连接的玩家需要使用新地址加入。继续？')) return { canceled: true };
        if (desktop) return desktop.setPort(port);
        return request('settings', { method: 'POST', body: { port } });
      }, result => result?.restartRequired ? '端口已保存。请重新启动服务器，并使用新的加入地址。' : '端口已保存。');
    } }, [field('服务端口', portInput), element('button', { type: 'submit', className: 'setup-button', text: '保存端口并重启' })]);
    group('网络与连接', [network, portForm]);
    const mcpEnabled = connection.mcpEnabled !== false;
    const mcpReadOnly = connection.mcpReadOnly === true;
    const mcpSection = mcpEnabled
      ? element('div', { className: 'setup-connection' }, [
        ...(mcpReadOnly ? [element('p', { className: 'setup-warning', text: '当前为只读模式（RPGMAP_MCP_READONLY=1），仅开放查询、预览与纯掷骰工具。' })] : []),
        field('工具组（仅改变列表，权限不变）', mcpSelector),
        element('h3', { text: '原生 MCP 端点（Streamable HTTP）' }),
        element('div', { className: 'setup-copy-row' }, [mcpAddress, button('', () => copy(mcpAddress.textContent), { symbol: () => Copy, title: '复制 MCP 地址', message: '已复制 MCP 地址。' })]),
        element('h3', { text: '本地 Stdio 启动命令' }),
        element('div', { className: 'setup-copy-row' }, [mcpCommand, button('', () => copy(mcpCommand.textContent), { symbol: () => Copy, title: '复制 MCP Stdio 命令', message: '已复制 MCP Stdio 命令。' })]),
      ])
      : element('p', { className: 'setup-warning', text: '原生 MCP 服务已禁用（RPGMAP_MCP_ENABLED=0）。' });
    group('AI MCP 接入', [mcpSection]);
    const dataPath = catalog.dataDirectory || connection.dataDirectory;
    group('用户数据', [...(dataPath ? [facts([['数据目录', dataPath]])] : []), element('div', { className: 'setup-actions' }, [
      button('导入旧版存档', () => importFile('world'), { symbol: () => Upload }),
      ...(desktop ? [button('打开用户数据目录', () => desktop.openDataDirectory(), { symbol: () => FolderOpen }), button('导入旧版数据目录', () => desktop.importLegacyDirectory(), { symbol: () => Upload })] : []),
      ...(desktop?.pf1eBook ? [
        button('导入或更新 PF1e 规则书', () => desktop.pf1eBook('import'), { symbol: () => Upload, message: () => '已启用本地规则书。' }),
        button('回退规则书', () => desktop.pf1eBook('rollback'), { symbol: () => History, message: () => '已回退本地规则书。' }),
      ] : []),
    ])]);
    group('程序', [facts([['版本', versionLabel()]]), ...(desktop ? [element('div', { className: 'setup-actions' }, [
      button('在浏览器打开游戏', () => desktop.openGameInBrowser(), { disabled: !catalog.activeWorldId, symbol: () => ExternalLink }),
      button('运行新版安装器', () => desktop.installUpdate(), { symbol: () => Download }), button('保存并退出', () => desktop.exit(), { symbol: () => Check }),
    ])] : [])]);
  }

  function render() {
    content.replaceChildren(); panels.clear();
    renderWorlds(); renderMaps(); renderRules(); renderBackups(); renderSettings();
    version.textContent = `v${versionLabel()}`.replace(/^vv/, 'v');
    const activeWorld = (catalog.worlds || []).find(world => worldId(world) === catalog.activeWorldId);
    activeLabel.textContent = activeWorld ? displayName(activeWorld) : '世界管理'; switchView(activeView);
  }
  async function refresh() { catalog = await request('catalog'); render(); return catalog; }

  for (const [id, label, symbol] of views) {
    const node = element('button', { type: 'button', className: 'setup-nav-item', onclick: () => switchView(id) }, [icon(symbol), element('span', { text: label })]);
    navButtons.set(id, node); nav.append(node);
  }
  container.className = 'rpgmap-setup';
  container.replaceChildren(
    element('header', { className: 'setup-header' }, [element('div', { className: 'setup-brand' }, [icon(() => Layers), element('strong', { text: 'RPGmap' })]), activeLabel, element('span', { className: 'setup-host-label', text: desktop ? '桌面管理' : '主持人管理' })]),
    element('div', { className: 'setup-workspace setup-page' }, [element('aside', { className: 'setup-sidebar' }, [nav]), content]),
    element('footer', { className: 'setup-footer' }, [status, version]),
  );
  try { await refresh(); notify('服务已连接'); }
  catch (error) { notify(`${error.message} 请从桌面启动器进入管理首页，或使用 GM 身份。`, true); }
  return { refresh };
}
