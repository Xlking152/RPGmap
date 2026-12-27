import { escapeHtml } from './html.js';
import { latLngToWorld } from '../engine/geometry.js';
import { primaryFloorId, resolveTokenFloorId } from '../engine/floors.js';
import { eligibleControllers, MAX_ENCOUNTER_SIZE, planEncounter } from '../encounters/placement.js';

const option = (id, label) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
export function encounterFiltersHtml() {
  const crs = ['1/8','1/6','1/4','1/3','1/2', ...Array.from({ length:30 }, (_, i) => String(i + 1))];
  return `<div class="rpg-cb-spell-pills" data-encounter-filters hidden>
    <select aria-label="挑战等级" class="rpg-cb-select" data-encounter-filter="cr">
      <option value="">全部 CR</option><option value="unrated">未评级</option>${crs.map(cr => option(cr, 'CR ' + cr)).join('')}
    </select>
    <select aria-label="生物类型" class="rpg-cb-select" data-encounter-filter="creatureType">
      <option value="">全部生物</option>${'动物 植物 虫类 类人生物 构装体 魔法兽 亡灵 不死生物 龙类'.split(' ').map(t => option(t,t)).join('')}
    </select>
    <select aria-label="图鉴分类" class="rpg-cb-select" data-encounter-filter="bestiaryKind">
      <option value="">全部模板</option><option value="creature">生物</option><option value="companion">伙伴</option>
    </select>
  </div>`;
}

export function mountEncounterEditor({ api, root, getRecord, isGm, setStatus }) {
  const doc = root.ownerDocument;
  const container = api.map.getContainer();
  const panel = root.querySelector('[data-encounter-panel]');
  const add = root.querySelector('[data-encounter-add]');
  panel.innerHTML = `
    <div data-encounter-list></div>
    <div class="rpg-cb-actions-group">
      <select class="rpg-cb-select" data-kind aria-label="放置方式">
        <option value="">敌对怪物</option><option value="companion">伙伴</option><option value="summon">召唤物</option>
      </select>
      <select class="rpg-cb-select" data-owner aria-label="主人棋子"></select>
      <select class="rpg-cb-select" data-controller aria-label="控制者"></select>
      <select class="rpg-cb-select" data-formation aria-label="队形">
        <option value="compact">紧凑</option><option value="spread">分散</option>
      </select>
      <select class="rpg-cb-select" data-visible aria-label="可见性">
        <option value="gm">仅主持人可见</option><option value="public">按视野可见</option>
      </select>
      <button type="button" class="rpg-cb-btn" data-reset>清空</button>
      <button type="button" class="rpg-cb-btn primary" data-place></button>
    </div>`;
  const find = selector => panel.querySelector(selector);
  const kind = find('[data-kind]');
  const owner = find('[data-owner]');
  const controller = find('[data-controller]');
  const visible = find('[data-visible]');
  const place = find('[data-place]');
  const list = find('[data-encounter-list]');
  const groups = [];
  let busy = false;
  let stopPicking = null;
  const count = () => groups.reduce((n, g) => n + g.count, 0);
  const users = () => api.multiplayer?.getStatus?.()?.access?.users || [];
  const floorId = () => api.floors?.getActiveFloorId?.() || primaryFloorId(api.mapPackage);
  const active = () => {
    const world = api.world.get();
    return { world, scene:world.scenes.find(s => s.id === world.activeSceneId) };
  };

  function refreshControllers() {
    const selected = active().scene?.tokens.find(token => token.id === owner.value);
    const controllers = selected ? eligibleControllers(users(), selected.actorId) : [];
    const old = controller.value;
    controller.innerHTML = option('', '主持人控制') + controllers.map(u => option(u.id, u.name || u.id)).join('');
    if (controllers.some(u => u.id === old)) controller.value = old;
    if (controller.value) visible.value = 'public';
    visible.disabled = Boolean(kind.value && controller.value);
  }

  function refreshOwners() {
    controller.hidden = owner.hidden = !kind.value;
    if (!kind.value) { visible.disabled = false; return; }
    const { world, scene } = active();
    const old = owner.value || api.selection?.getPrimaryTokenId?.();
    const pcs = new Map(world.actors.filter(a => a.type === 'pc').map(a => [a.id, a.name]));
    const choices = (scene?.tokens || []).filter(t => t.placement === 'map' && !t.affiliationType
      && pcs.has(t.actorId) && resolveTokenFloorId(t, api.mapPackage) === floorId());
    owner.innerHTML = option('', choices.length ? '选择主人' : '当前楼层没有玩家角色') +
      choices.map(t => option(t.id, t.name || pcs.get(t.actorId))).join('');
    if (choices.some(t => t.id === old)) owner.value = old;
    refreshControllers();
  }

  function render() {
    const gm = isGm();
    add.hidden = !gm || getRecord()?.category !== 'monsters';
    panel.hidden = !gm || !groups.length;
    add.disabled = busy || count() >= MAX_ENCOUNTER_SIZE;
    if (panel.hidden) return;
    list.innerHTML = groups.map(({ item, count }, index) => `<div class="rpg-cb-actions-group">
      <b>${escapeHtml(item.name)}</b>
      <button type="button" class="rpg-cb-btn" data-minus="${index}" aria-label="减少${escapeHtml(item.name)}">−</button>
      <span>${count}</span>
      <button type="button" class="rpg-cb-btn" data-plus="${index}" aria-label="增加${escapeHtml(item.name)}">+</button>
    </div>`).join('');
    refreshOwners();
    place.disabled = busy;
    place.textContent = '点选落点 · ' + count() + ' 枚';
  }
  add.addEventListener('click', () => {
    const row = getRecord();
    if (busy || !isGm() || row?.category !== 'monsters' || count() >= MAX_ENCOUNTER_SIZE) return;
    const key = row.packId + '/' + row.id;
    const found = groups.find(g => g.key === key);
    if (found) found.count++;
    else groups.push({ key, count:1, item:row.item, source:row.source });
    render();
  });
  list.addEventListener('click', event => {
    const { plus, minus } = event.target.dataset;
    const index = Number(plus ?? minus);
    if (busy || !groups[index]) return;
    if (plus != null && count() < MAX_ENCOUNTER_SIZE) groups[index].count++;
    else if (minus != null && --groups[index].count === 0) groups.splice(index, 1);
    render();
  });
  kind.addEventListener('change', refreshOwners);
  owner.addEventListener('change', refreshControllers);
  controller.addEventListener('change', refreshControllers);
  find('[data-reset]').addEventListener('click', () => { if (!busy) { groups.length = 0; render(); } });
  place.addEventListener('click', () => {
    if (busy || !groups.length || !isGm()) return;
    if (kind.value && !owner.value) { setStatus('请选择本层的玩家角色作为主人'); return; }
    const { scene } = active();
    const floor = floorId();
    const originalCursor = container.style.cursor;
    busy = true;
    root.hidden = true;
    container.style.cursor = 'crosshair';
    api.showToast?.('请在地图上单击布置遭遇，Esc 返回图鉴', 'info');
    function stop() {
      container.removeEventListener('click', pick, true);
      doc.removeEventListener('keydown', cancel, true);
      container.style.cursor = originalCursor;
      stopPicking = null;
    }
    function cancel(event) {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      stop(); busy = false; root.hidden = false; render();
    }
    async function pick(event) {
      if (event.target.closest?.('.leaflet-control, button, input, select')) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      stop();
      try {
        if (floor !== floorId()) throw new Error('楼层已切换，请重新选择落点');
        const point = latLngToWorld(api.map.mouseEventToLatLng(event), api.mapPackage.height);
        const { operations } = planEncounter({
          world:api.world.get(), map:api.mapPackage, ruleset:api.ruleset, role:isGm() ? 'gm' : 'player',
          sceneId:scene.id, floorId:floor, ...point, groups,
          formation:find('[data-formation]').value, visibility:visible.value, users:users(),
          ...kind.value && { ownerTokenId:owner.value, affiliationType:kind.value, controllerPlayerId:controller.value },
        });
        await api.world.performOperations(operations, { source:'compendium-browser:encounter' });
        api.showToast?.('已放置 ' + count() + ' 枚独立棋子', 'success');
        groups.length = 0;
      } catch (error) {
        root.hidden = false;
        setStatus(error.message);
      } finally { busy = false; render(); }
    }
    stopPicking = stop;
    container.addEventListener('click', pick, true);
    doc.addEventListener('keydown', cancel, true);
  });
  return { render, destroy:() => stopPicking?.() };
}
