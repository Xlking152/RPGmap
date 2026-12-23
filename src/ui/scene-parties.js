import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { canPermission } from '../permissions/model.js';
import { escapeHtml as esc } from './html.js';
import { renderUiIcon } from './icons.js';

export function partyTokenChoices(world, sourceId, users, currentId) {
  const source = world?.scenes?.find(s => s.id === sourceId);
  const other = world?.sceneRouting?.groups?.filter(g => g.id !== currentId && g.sceneId === sourceId) || [];
  const reserved = new Set(other.flatMap(g => g.tokenIds));
  const actors = new Map(world?.actors?.map(a => [a.id, a]));
  return (source?.tokens || []).filter(t => t.placement === 'map' && !reserved.has(t.id)).flatMap(token => {
    const actor = actors.get(token.actorId);
    const owners = users.filter(user => canPermission('token.control', {
      userId: user.id, role: 'player', token, actor,
      actorAccess: user.ownership?.[token.actorId], ownerActorAccess: user.ownership?.[token.ownerActorId],
    }));
    return owners.length ? [{ id: token.id, name: token.name || actor?.name || token.id,
      locked: Boolean(token.locked), owners: owners.map(u => u.name).join('、') }] : [];
  });
}

const option = (id, name) => `<option value="${esc(id)}">${esc(name || id)}</option>`;
const choice = (type, entry, checked, disabled, hint) =>
  `<label><input type="checkbox" name="${type}" value="${esc(entry.id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
    <span>${esc(entry.name || entry.id)}</span><small>${esc(hint)}</small></label>`;

export function installSceneParties(api, shell, commands) {
  const doc = shell.ownerDocument;
  const menu = doc.createElement('button');
  menu.type = 'button';
  menu.dataset.sceneParties = '';
  menu.innerHTML = renderUiIcon('users') + '<span class="ui-command-label">分队与场景</span>';
  commands.append(menu);

  const panel = doc.createElement('dialog');
  panel.className = 'scene-parties';
  panel.setAttribute('aria-labelledby', 'party-title');
  panel.innerHTML = `
    <header>${renderUiIcon('users', {size:20})}<h2 id="party-title">分队与场景</h2>
      <span data-party-home></span>
      <button type="button" data-party-close aria-label="关闭分队管理">${renderUiIcon('x')}</button>
    </header>
    <div class="party-body">
      <nav aria-label="已有分队">
        <button type="button" data-party-new>${renderUiIcon('plus', {size:16})}新建分队</button>
        <div data-party-list></div>
        <button type="button" data-party-disband>结束全部分队</button>
      </nav>
      <form>
        <label>队名<input name="title" required maxlength="60" placeholder="例如，先遣队"></label>
        <div class="party-route">
          <label>来源场景<select name="source" required></select></label>
          <label>目的场景<select name="target" required></select></label>
          <label>出生点<select name="spawn"></select></label>
        </div>
        <section><h3>分队成员 <small>每名玩家只能加入一个分队</small></h3>
          <div data-party-users class="party-options"></div>
        </section>
        <section><h3>随行棋子 <small>留空则只切换玩家场景</small></h3>
          <div data-party-tokens class="party-options"></div>
        </section>
        <output aria-live="polite"></output>
        <footer>
          <button type="button" data-party-return>归队</button>
          <button type="button" data-party-abort hidden>取消</button>
          <button type="button" data-party-confirm hidden>确认</button>
          <button type="submit" data-party-assign>派出分队</button>
        </footer>
      </form>
    </div>`;
  doc.body.append(panel);
  const find = selector => panel.querySelector(selector);
  const button = name => find('[data-party-' + name + ']');
  const form = find('form');
  const { title, source, target, spawn } = form.elements;
  const world = () => readRuntimeState(api)?.preferences?.worldV2;
  const groups = () => world()?.sceneRouting?.groups || [];
  const scenes = () => world()?.scenes || [];
  const sceneName = id => scenes().find(s => s.id === id)?.name || id;
  const activeGroup = () => groups().find(g => g.id === currentId);
  const gm = () => {
    const session = readConnectionState(api);
    return session?.connected ? session.session?.role === 'gm'
      : !session?.joining && !session?.retainsServerState && !readRuntimeState(api)?.audienceProjection && api.combat?.canManage?.() === true;
  };
  const picked = key => [...panel.querySelectorAll('input[name="' + key + '"]:checked:not(:disabled)')].map(i => i.value);
  let currentId, users = [], pending = false, confirmation = '', spawnRequest = 0, lastRouting = '';
  const show = (text, error = false) => {
    find('output').textContent = text;
    find('output').classList.toggle('is-error', error);
  };

  function renderList() {
    const home = world()?.sceneRouting?.homeSceneId || world()?.activeSceneId;
    button('home').textContent = '主队 · ' + sceneName(home);
    button('list').innerHTML = groups().map(g =>
      `<button type="button" data-party-select="${esc(g.id)}" aria-pressed="${g.id === currentId}">
        <strong>${esc(g.name)}</strong><small>${esc(sceneName(g.sceneId))} · ${g.userIds.length} 人</small>
      </button>`).join('') || '<p>暂无分队</p>';
    button('new').setAttribute('aria-pressed', String(!currentId));
    button('disband').hidden = !world()?.sceneRouting;
  }

  function renderUsers(ids) {
    users = (api.multiplayer?.getStatus?.()?.access?.users || []).filter(u => !u.disabled && u.role !== 'gm');
    const busy = new Map(groups().filter(g => g.id !== currentId).flatMap(g => g.userIds.map(id => [id, g.name])));
    button('users').innerHTML = users.map(u =>
      choice('user', u, ids.includes(u.id), busy.has(u.id), busy.get(u.id) || (u.online ? '在线' : '离线'))).join('')
      || '<p>请先在联机面板批准或创建玩家。</p>';
  }

  function renderTokens(ids) {
    const selected = new Set(picked('user'));
    const entries = partyTokenChoices(world(), source.value, users.filter(u => selected.has(u.id)), currentId);
    button('tokens').innerHTML = entries.map(t =>
      choice('token', t, ids.includes(t.id), t.locked, t.locked ? '已锁定' : t.owners)).join('')
      || (selected.size ? '<p>此场景没有成员可控制的棋子。</p>' : '<p>勾选成员后可选择他们控制的棋子。</p>');
  }

  async function loadSpawns() {
    const request = ++spawnRequest;
    const scene = scenes().find(s => s.id === target.value);
    spawn.innerHTML = option('', '默认出生点或中心');
    spawn.disabled = true;
    if (!scene || source.value === target.value) return;
    try {
      const points = await api.scenes.spawnPoints(scene.mapPackage);
      if (request !== spawnRequest || !panel.open) return;
      spawn.innerHTML += points.map(p => option(p.id, p.name || p.id)).join('');
      spawn.disabled = !points.length;
    } catch {
      if (request === spawnRequest) show('无法读取出生点，将使用目的地图的默认位置。', true);
    }
  }

  function controls() {
    const group = activeGroup();
    const members = picked('user').length;
    const units = picked('token').length;
    button('return').hidden = !group || Boolean(confirmation);
    button('abort').hidden = button('confirm').hidden = !confirmation;
    button('assign').hidden = Boolean(confirmation);
    button('assign').disabled = pending || !members || !title.value.trim() || !target.value;
    button('assign').textContent = group ? '更新分队' : '派出分队';
    button('return').disabled = button('confirm').disabled = pending;
    if (!confirmation) show(`${members} 名玩家 · ${units} 枚棋子 → ${sceneName(target.value) || '请选择目的场景'}`);
  }

  function select(id = '') {
    if (pending) return;
    const group = groups().find(g => g.id === id);
    currentId = group?.id || '';
    lastRouting = JSON.stringify(world()?.sceneRouting);
    confirmation = '';
    renderList();
    title.value = group?.name || '分队 ' + (groups().length + 1);
    source.innerHTML = target.innerHTML = scenes().map(s => option(s.id, s.name)).join('');
    source.value = group?.sceneId || world().sceneRouting?.homeSceneId || world().activeSceneId;
    source.disabled = Boolean(group);
    target.value = group?.sceneId || scenes().find(s => s.id !== source.value)?.id || source.value;
    renderUsers(group?.userIds || []);
    renderTokens(group?.tokenIds || []);
    controls();
    void loadSpawns();
  }

  async function apply(action) {
    if (pending || !gm()) return;
    const groupId = currentId || 'party-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36));
    const payload = action === 'disband' ? { action } : { action, groupId };
    if (action === 'assign') {
      if (button('assign').disabled) return;
      const tokens = picked('token');
      const group = activeGroup();
      if (group && group.sceneId !== group.homeSceneId && group.tokenIds.some(id => !tokens.includes(id))) {
        show('请先归队，再移除已转场的棋子。', true);
        return;
      }
      Object.assign(payload, {
        name: title.value.trim(), userIds: picked('user'), tokenIds: tokens,
        sceneId: source.value, targetSceneId: target.value,
        ...(!spawn.disabled && spawn.value && tokens.length ? { spawnPointId: spawn.value } : {}),
      });
    }
    pending = true;
    controls();
    find('.party-body').inert = true;
    try {
      await api.world.performOperations([{ type: 'scene.party', payload }], { source: 'scene:party' });
      pending = false;
      select(action === 'assign' ? groupId : '');
      show(action === 'assign' ? '已保存分队，成员将进入指定场景。' : action === 'return' ? '已归队。' : '已结束全部分队。');
    } catch (error) {
      pending = false;
      confirmation = '';
      controls();
      show(error?.message || '分队操作失败。', true);
    } finally { find('.party-body').inert = false; }
  }

  menu.addEventListener('click', () => {
    if (!gm() || pending) return;
    commands.closest('details').open = false;
    panel.showModal();
    select(groups()[0]?.id);
  });
  form.addEventListener('input', () => {
    confirmation = '';
    controls();
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'user' || event.target === source) renderTokens(picked('token'));
    if ([source, target].includes(event.target)) void loadSpawns();
    controls();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!confirmation) void apply('assign');
  });
  panel.addEventListener('click', event => {
    const el = event.target.closest('button');
    if (!el || pending) return;
    if (el === button('close')) return panel.close();
    if (el === button('new')) return select();
    if (el.hasAttribute('data-party-select')) return select(el.dataset.partySelect);
    if (el === button('confirm') && confirmation) return void apply(confirmation);
    if (el === button('abort')) { confirmation = ''; controls(); return; }
    if (el === button('disband') || el === button('return')) {
      confirmation = el === button('disband') ? 'disband' : 'return';
      controls();
      show(confirmation === 'return'
        ? '将成员和棋子送回「' + sceneName(activeGroup().homeSceneId) + '」并移除该分队？'
        : '结束分队后，所有玩家将跟随主持人所在场景。已转场的棋子须先归队。');
    }
  });

  function sync() {
    menu.hidden = !gm();
    if (!panel.open) return;
    if (menu.hidden) return panel.close();
    if (!pending && lastRouting !== JSON.stringify(world()?.sceneRouting)) select(currentId);
  }
  const unsub = ['state:patch', 'state:import', 'state:commit', 'multiplayer:capabilities', 'scene:activate']
    .map(name => api.on?.(name, sync));
  unsub.push(api.on?.('multiplayer:access', () => {
    if (panel.open && !pending && gm()) {
      renderUsers(picked('user'));
      renderTokens(picked('token'));
      controls();
    }
  }));
  sync();
  return () => {
    for (const fn of unsub) fn?.();
    panel.remove();
    menu.remove();
  };
}
