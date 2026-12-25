import { renderUiIcon } from './icons.js';
import { actorChecks, groupCheck } from '../dice/group-check.js';

function gm(api) {
  const status = api.multiplayer?.getStatus?.();
  if (status?.connected) return status.session?.role === 'gm';
  return !status?.joining && !api.getState?.()?.audienceProjection && api.combat?.canManage?.() === true;
}

export function currentParticipants(api, selectedOnly = false) {
  const selected = new Set(api.selection?.getSelectedTokenIds?.() || []);
  const linked = new Set();
  const result = [];
  for (const token of api.tokens?.list?.() || []) {
    if (token.placement !== 'map' || (selectedOnly && !selected.has(token.id))) continue;
    if (!gm(api) && !api.multiplayer?.canControlToken?.(token.id)) continue;
    const actor = api.tokens.resolveActor?.(token.id)?.actor;
    if (!actor || (!selectedOnly && actor.type !== 'pc')) continue;
    if (token.actorLink && linked.has(actor.id)) continue;
    if (token.actorLink) linked.add(actor.id);
    const effects = api.status?.resolve?.({ actorId: actor.id, tokenId: token.id })?.statuses;
    result.push({ actor, name: token.name || actor.name, tokenId: token.id, ...(effects ? { effects } : {}) });
  }
  return result;
}

export function tableSearchEntries(api) {
  const items = [];
  const add = (type, name, run) => items.push({ label: type + ' · ' + name, run });
  const manager = gm(api);
  const actors = new Map();
  for (const t of api.tokens?.list?.() || []) {
    if (!manager && !api.multiplayer?.canControlToken?.(t.id)) continue;
    const actor = api.tokens.resolveActor?.(t.id)?.actor;
    if (!actor) continue;
    if (t.placement === 'map') {
      add('棋子', t.name || actor.name, () => {
        api.selection.replace([t.id], t.id);
        api.map.panTo([api.mapPackage.height - t.y, t.x]);
      });
    }
    actors.set(t.actorLink ? actor.id : 'token:' + t.id, { actor, open: tab => api.entities.openToken(t.id, tab) });
  }
  if (manager) {
    const world = api.world.get();
    for (const scene of world.scenes || []) {
      add('场景', scene.name, () => gm(api) && api.scenes.activate(scene.id));
    }
    for (const actor of world.actors || []) {
      actors.set(actor.id, { actor, open: tab => gm(api) && api.entities.openActor(actor.id, tab) });
    }
  }
  for (const { actor, open } of actors.values()) {
    add('角色', actor.name, () => open(null));
    for (const item of actor.system?.inventory || []) add('物品', item.name + ' · ' + actor.name, () => open('inventory'));
    for (const action of actor.system?.actions || []) add('动作与法术', (action.name || action.label || action.id) + ' · ' + actor.name, () => open('actions'));
  }
  for (const entry of api.journals?.list?.() || []) add('资料页', entry.title, () => api.journals.open(entry.id));
  return items;
}

export function installTableTools(api, shell, toolbar, doc) {
  const node = (tag, text) => {
    const item = doc.createElement(tag);
    if (text) item.textContent = text;
    return item;
  };
  const bar = node('div');
  bar.className = 'ui-table-tools';
  toolbar.prepend(bar);
  const dialog = node('dialog');
  dialog.className = 'ui-table-dialog';
  dialog.setAttribute('aria-labelledby', 'ui-table-title');
  shell.append(dialog);
  const notice = node('output');
  notice.setAttribute('role', 'status');
  function button(parent, title, callback, icon) {
    const btn = node('button', title);
    btn.type = 'button';
    btn.className = icon ? 'tool-button' : 'small-button';
    if (icon) {
      btn.innerHTML = renderUiIcon(icon);
      btn.title = title;
      btn.setAttribute('aria-label', title);
    }
    btn.onclick = async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await callback(); }
      catch (error) {
        if (dialog.open) notice.textContent = error.message;
        else api.setStatus?.(error.message);
      } finally { btn.disabled = false; refresh(); }
    };
    parent.append(btn);
    return btn;
  }
  function begin(title) {
    const head = node('header');
    const label = node('strong', title);
    label.id = 'ui-table-title';
    head.append(label);
    button(head, '关闭', () => dialog.close(), 'x');
    notice.textContent = '';
    const body = node('div');
    dialog.replaceChildren(head, body, notice);
    if (!dialog.open) dialog.showModal();
    return body;
  }
  function search() {
    const entries = tableSearchEntries(api);
    const body = begin('全局快搜');
    const input = node('input');
    input.type = 'search';
    input.placeholder = '搜索棋子、角色、场景、物品、法术或资料页';
    input.setAttribute('aria-label', '搜索');
    const list = node('div');
    body.append(input, list);
    const show = () => {
      list.replaceChildren();
      const terms = input.value.trim().toLowerCase().split(/\s+/);
      const matches = entries.filter(e => terms.every(term => e.label.toLowerCase().includes(term)));
      for (const { label, run } of matches.slice(0, 60)) {
        button(list, label, () => { dialog.close(); return run(); });
      }
      notice.textContent = matches.length > 60 ? '显示前 60 项，请细化搜索' : '共 ' + matches.length + ' 项';
    };
    input.oninput = show;
    input.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === 'Enter') list.firstChild?.click();
      if (event.key === 'ArrowDown') { event.preventDefault(); list.firstChild?.focus(); }
    };
    list.onkeydown = event => {
      if (event.key === 'ArrowDown') event.target.nextElementSibling?.focus();
      else if (event.key === 'ArrowUp') (event.target.previousElementSibling || input).focus();
      else return;
      event.preventDefault();
    };
    show();
    input.focus();
  }
  let speaker = '';
  const npcs = () => gm(api) ? (api.world.get().actors || []).filter(a => ['npc', 'monster', 'summon'].includes(a.type)) : [];
  const speakerName = () => speaker && npcs().find(actor => actor.id === speaker)?.name;
  function party() {
    if (!gm(api)) return;
    const body = begin('主持人快捷栏');
    const voice = node('select');
    voice.setAttribute('aria-label', '发言身份');
    voice.add(new Option('主持人本人', ''));
    for (const actor of npcs()) voice.add(new Option(actor.name, actor.id));
    voice.value = speaker;
    voice.onchange = () => { speaker = voice.value; dialog.close(); refresh(); api.chat?.activate?.(); };
    const lock = button(body, api.movement?.isPartyLocked?.() ? '解锁全队移动' : '锁定全队移动', async () => {
      if (!gm(api)) return;
      await api.movement.setPartyLocked(!api.movement.isPartyLocked());
      dialog.close();
    });
    lock.dataset.tableLock = 'true';
    body.append(node('label', '发言身份'), voice, node('strong', '团体检定 · 结果发送至聊天'));
    const scope = node('select');
    scope.setAttribute('aria-label', '检定范围');
    scope.add(new Option('当前场景全部玩家角色', 'party'));
    scope.add(new Option('仅选中棋子', 'selected'));
    if (currentParticipants(api, true).length) scope.value = 'selected';
    const names = node('small');
    const spec = node('select');
    spec.setAttribute('aria-label', '检定项目');
    const formula = node('input');
    formula.placeholder = '自定义骰式，例如 1d20+5';
    formula.setAttribute('aria-label', '自定义骰式');
    const difficulty = node('input');
    difficulty.type = 'number';
    difficulty.placeholder = '难度 DC（可选）';
    difficulty.setAttribute('aria-label', '难度 DC');
    body.append(scope, names, spec, formula, difficulty);
    const participants = () => currentParticipants(api, scope.value === 'selected');
    const submit = button(body, '掷骰并发送', async () => {
      if (!gm(api)) return;
      const { text } = groupCheck(participants(), api.ruleset, {
        check: spec.value, formula: spec.value ? '' : formula.value, dc: difficulty.value,
      });
      if (await api.chat.combat(text) === false) throw new Error('检定未发送，请检查连接');
      dialog.close();
      api.chat.activate();
    });
    submit.classList.add('primary');
    spec.onchange = () => { formula.hidden = Boolean(spec.value); };
    scope.onchange = () => {
      const members = participants();
      const checks = members.map(({ actor, effects }) => actorChecks(actor, api.ruleset, { effects }));
      names.textContent = members.map(p => p.name).join('、') || '没有可参与的棋子';
      submit.disabled = !members.length;
      spec.replaceChildren();
      for (const [key, roll] of checks[0] || []) {
        if (checks.every(map => map.has(key))) spec.add(new Option(roll.label, roll.label));
      }
      spec.add(new Option('自定义骰式', ''));
      spec.onchange();
    };
    scope.onchange();
  }
  const finder = button(bar, '全局快搜 (Ctrl+K)', search, 'search');
  finder.dataset.tableSearch = 'true';
  const undo = button(bar, '撤销上次移动', () => api.movement.undoLastMove(), 'undo-2');
  undo.dataset.tableUndo = 'true';
  const team = button(bar, '主持人快捷栏', party, 'users');
  team.dataset.tableParty = 'true';
  const badge = button(bar, '', () => { speaker = ''; refresh(); });
  badge.title = '切换回主持人本人';
  function refresh() {
    team.hidden = !gm(api);
    team.setAttribute('aria-pressed', String(Boolean(api.movement?.isPartyLocked?.())));
    undo.hidden = !api.movement?.getUndoMove?.();
    if (speaker && !speakerName()) speaker = '';
    badge.hidden = !speaker;
    if (speaker) badge.textContent = speakerName() + ' ×';
  }
  function clear() {
    if (dialog.open) dialog.close();
    speaker = '';
    refresh();
  }
  function shortcut(event) {
    if (dialog.open && event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dialog.close();
      return;
    }
    if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) || event.altKey
        || event.key.toLowerCase() !== 'k' || doc.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation();
    search();
  }
  api.tableTools = { formatChat(text) {
    const name = speakerName();
    return name ? '【' + name + '】' + text : text;
  } };
  doc.addEventListener('keydown', shortcut, true);
  const off = [
    ...['movement:history-change', 'state:commit', 'multiplayer:status'].map(key => api.on?.(key, refresh)),
    ...['scene:activate', 'world:ready', 'state:import', 'multiplayer:capabilities'].map(key => api.on?.(key, clear)),
  ];
  refresh();
  return () => {
    for (const stop of off) stop?.();
    doc.removeEventListener('keydown', shortcut, true);
    dialog.remove();
    bar.remove();
    delete api.tableTools;
  };
}
