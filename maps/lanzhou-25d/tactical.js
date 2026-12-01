import { attackAreaToPolygon } from '../../src/engine/geometry.js';
import { renderUiIcon } from '../../src/ui/icons.js';

const NS = 'http://www.w3.org/2000/svg';
const uid = () => 'marker-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
const KINDS = { note: '注释', target: '目标点', area: '区域', trap: '陷阱' };
const KIND_ICONS = { note: 'info', target: 'map-pin', area: 'circle', trap: 'shield' };
const number = (el, name) => el.elements[name].valueAsNumber;

export function createTacticalTable({ api, panel, isGM, canRead, fog, sceneId, center, project, redraw }) {
  const doc = panel.ownerDocument;
  const svg = doc.createElementNS(NS, 'svg');
  svg.classList.add('map-25d-draw');
  svg.setAttribute('aria-hidden', 'true');
  const pins = doc.createElement('div');
  pins.className = 'map-25d-pins';
  const form = doc.createElement('form');
  form.className = 'map-25d-editor';
  form.hidden = true;
  form.setAttribute('aria-label', '地图工具');
  panel.append(svg, pins, form);
  const nav = panel.querySelector('.map-25d-controls');
  function command(title, icon, run) {
    const button = doc.createElement('button');
    button.type = 'button'; button.title = title; button.setAttribute('aria-label', title);
    button.className = 'tool-button'; button.innerHTML = renderUiIcon(icon);
    button.addEventListener('click', run);
    nav.append(button);
    return button;
  }
  const markerButton = command('放置指示物', 'map-pin', () => { api.setTool('pan'); openMarker(); });
  const attackButton = command('画攻击范围', 'circle', () => { api.setTool('pan'); openAttack('circle'); });
  const undoButton = command('撤销上一步地物破坏或恢复', 'undo-2', async () => {
    if (!usable() || !isGM() || undoButton.disabled) return;
    undoButton.disabled = true;
    try {
      cancel();
      const changed = await api.sceneAreas.undoSceneEvent(sceneId());
      api.showToast?.(changed ? '已撤销上一步地物记录' : '没有可以撤销的地物记录', 'info');
    } catch (error) { api.showToast?.(error.message, 'error'); }
    finally { undoButton.disabled = false; }
  });
  let live = null, saved = [], markers = [];
  const nodes = new Map();
  const capabilities = () => api.multiplayer?.getCapabilities?.();
  const allowedKinds = () => {
    if (isGM()) return Object.keys(KINDS);
    const caps = capabilities();
    return caps?.role === 'player' ? Object.keys(KINDS).filter(kind => caps.canPlaceMarker?.(kind) === true) : [];
  };
  const canControl = marker => isGM() || (capabilities()?.role === 'player' && api.markers.canControl(marker));
  const usable = () => canRead() && !api.world.isSceneTransitionPending?.();
  const isCurrent = () => live && usable() && live.scene === sceneId();
  const editMarker = () => markers.find(marker => marker.id === live?.id);
  const actionButtons = '<footer><button type="button" class="small-button" data-cancel-edit>取消</button><button class="small-button primary" data-submit-edit type="submit">确认</button></footer>';
  const coords = '<div class="map-25d-aim"><output data-coords>点选地图位置</output><button type="button" class="small-button" data-center-edit>取镜头中心</button></div>';

  function reset() {
    live = null;
    delete panel.dataset.tactical;
    pins.inert = false;
    panel.querySelector('.map-25d-token-layer').inert = false;
    form.hidden = true;
    form.replaceChildren();
    api.markers?.cancelPlacement?.();
    api.sceneAreas?.cancelPlacement?.();
    redraw();
  }
  function editing(mode) {
    panel.dataset.tactical = mode;
    pins.inert = true;
    panel.querySelector('.map-25d-token-layer').inert = true;
  }
  function openMarker(marker = null, pending = null) {
    if (!usable() || (!marker && !allowedKinds().length)) return;
    const source = marker || pending;
    live = { mode: 'marker', scene: sceneId(), id: source?.id || uid(), existing: Boolean(marker), point: marker ? { x: marker.x, y: marker.y } : null };
    editing('marker');
    const canMove = !marker || canControl(marker);
    const canEdit = !marker || isGM();
    const kinds = marker ? [marker.kind] : allowedKinds();
    form.innerHTML = '<strong data-title></strong><label>名称<input name="name" required maxlength="80"></label><label>内容<input name="note" maxlength="400"></label>'
      + '<label data-kind-label>类别<select name="kind"></select></label><label data-visibility-label>可见性<select name="visibility"><option value="public">公开</option><option value="party">队伍</option></select></label>'
      + (canMove ? coords : '') + '<button type="button" class="small-button danger" data-delete-edit>删除指示物</button>' + actionButtons;
    form.querySelector('[data-title]').textContent = marker ? '指示物' : '放置指示物';
    for (const kind of kinds) form.elements.kind.add(new Option(KINDS[kind], kind));
    form.elements.kind.value = source?.kind || kinds[0];
    if (isGM()) form.elements.visibility.add(new Option('仅主持人', 'gm'));
    form.elements.visibility.value = source?.visibility?.mode || (form.elements.kind.value === 'trap' && isGM() ? 'gm' : 'public');
    form.elements.name.value = source?.name || '集合点';
    form.elements.note.value = source?.note || '';
    form.elements.name.readOnly = form.elements.note.readOnly = !canEdit;
    form.querySelector('[data-kind-label]').hidden = form.querySelector('[data-visibility-label]').hidden = Boolean(marker || pending);
    form.querySelector('[data-delete-edit]').hidden = !marker || !canMove;
    form.querySelector('[data-submit-edit]').hidden = !canMove;
    live.source = source;
    form.hidden = false;
    update();
  }
  function openAttack(shape) {
    if (!usable() || !isGM() || !api.sceneAreas) return;
    live = { mode: 'area', scene: sceneId(), point: null };
    editing('area');
    form.innerHTML = '<strong>范围攻击</strong><label>形状<select name="shape"><option value="circle">圆形</option><option value="sector">扇形</option><option value="rectangle">矩形</option></select></label>'
      + '<label>距离（米）<input type="number" name="distance" min="1" max="3000" value="24" required></label>'
      + '<label data-sector>夹角（度）<input type="number" name="angle" min="1" max="359" value="60" required></label>'
      + '<label data-heading>朝向（度）<input type="number" name="heading" min="0" max="359" value="0" required></label>'
      + '<label data-width>宽度（米）<input type="number" name="width" min="1" max="3000" value="12" required></label>'
      + '<label class="map-25d-check"><input type="checkbox" name="severe">严重破坏</label><label class="map-25d-check"><input type="checkbox" name="crater">形成弹坑</label>'
      + coords + '<output aria-live="polite" data-hits></output><div class="map-25d-hit-list" data-hit-list></div>' + actionButtons;
    form.elements.shape.value = shape;
    form.querySelector('[data-submit-edit]').textContent = '确认攻击';
    form.hidden = false;
    update();
  }
  function update() {
    if (!isCurrent()) return;
    const { point, mode } = live;
    const output = form.querySelector('[data-coords]');
    if (output) output.textContent = point ? Math.round(point.x) + ', ' + Math.round(point.y) : '点选地图位置';
    const submit = form.querySelector('[data-submit-edit]');
    submit.disabled = !point || live.busy;
    if (mode === 'area') {
      const shape = form.elements.shape.value;
      form.querySelector('[data-sector]').hidden = shape !== 'sector';
      form.querySelector('[data-heading]').hidden = shape === 'circle';
      form.querySelector('[data-width]').hidden = shape !== 'rectangle';
      live.draft = null;
      const hits = form.querySelector('[data-hits]');
      const list = form.querySelector('[data-hit-list]');
      list.replaceChildren();
      hits.textContent = '';
      if (point && form.checkValidity()) {
        try {
          const base = api.sceneAreas.newDraft(shape, point);
          base.length = number(form, 'distance') / api.mapPackage.metersPerUnit;
          base.width = number(form, 'width') / api.mapPackage.metersPerUnit;
          live.draft = api.sceneAreas.previewDraft(base, {
            distanceMeters: number(form, 'distance'), headingDeg: number(form, 'heading'), angleDeg: number(form, 'angle'),
            craterEnabled: form.elements.crater.checked, severeDamage: form.elements.severe.checked,
          });
          const ids = new Set(live.draft.preview.featureIds);
          const features = api.mapPackage.features.filter(f => ids.has(f.id));
          live.hits = features;
          if (!ids.has(live.highlight)) live.highlight = null;
          hits.textContent = '预计命中 ' + ids.size + ' 处地物';
          for (const feature of features) {
            const button = doc.createElement('button');
            button.type = 'button';
            button.className = 'small-button';
            button.dataset.hit = feature.id;
            button.textContent = feature.name || feature.id;
            button.setAttribute('aria-pressed', String(feature.id === live.highlight));
            list.append(button);
          }
          submit.disabled ||= !ids.size && !form.elements.crater.checked;
        } catch (error) { hits.textContent = error.message; }
      }
      submit.disabled ||= !live.draft;
    }
    redraw();
  }
  function pick(point) {
    if (!usable()) return false;
    const pending = api.markers?.getPlacement?.();
    if (!live && pending) {
      const marker = pending.type === 'move' ? markers.find(m => m.id === pending.id) : null;
      if (pending.type === 'move' && !marker) { reset(); return true; }
      openMarker(marker, pending);
    }
    if (!live && api.getTool() === 'aoe') openAttack(api.sceneAreas.pendingShape() || 'circle');
    if (!live) return false;
    if (!isCurrent()) { reset(); return true; }
    if (live.busy || (live.existing && !canControl(editMarker() || {}))) return true;
    if (point.x < 0 || point.y < 0 || point.x > api.mapPackage.width || point.y > api.mapPackage.height
        || !fog.precise(point.x, point.y)) return true;
    live.point = { x: point.x, y: point.y };
    update();
    return true;
  }
  form.addEventListener('input', e => {
    if (e.target.name === 'severe' && e.target.checked) form.elements.crater.checked = true;
    if (e.target.name === 'kind' && isGM()) form.elements.visibility.value = e.target.value === 'trap' ? 'gm' : 'public';
    update();
  });
  form.addEventListener('click', e => {
    const hit = e.target.closest('[data-hit]');
    if (hit && isCurrent() && isGM()) {
      live.highlight = hit.getAttribute('aria-pressed') === 'true' ? null : hit.dataset.hit;
      for (const other of form.querySelectorAll('[data-hit]')) other.setAttribute('aria-pressed', String(other.dataset.hit === live.highlight));
      redraw();
      return;
    }
    if (e.target.closest('[data-center-edit]')) pick(center());
    if (e.target.closest('[data-delete-edit]') && isCurrent() && !live.busy) {
      live.removing = !live.removing;
      form.querySelector('[data-submit-edit]').textContent = live.removing ? '确认删除' : '确认';
      update();
    }
    if (e.target.closest('[data-cancel-edit]')) cancel();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!isCurrent() || !live.point || live.busy) return;
    if (!isGM() && !fog.precise(live.point.x, live.point.y)) { reset(); return; }
    const editing = live;
    const marker = editMarker();
    if (live.existing && (!marker || !canControl(marker))) { reset(); return; }
    if (live.mode === 'marker' && !live.existing && !allowedKinds().includes(form.elements.kind.value)) { reset(); return; }
    live.busy = true;
    form.querySelector('[data-submit-edit]').disabled = true;
    try {
      if (live.mode === 'area') {
        if (!isGM() || !live.draft) throw new Error('当前无法提交范围');
        await api.sceneAreas.commitDraft(live.scene, live.draft);
      } else if (live.removing) await api.markers.remove(marker.id);
      else if (marker && (!isGM() || (marker.name === form.elements.name.value && (marker.note || '') === form.elements.note.value))) {
        if (marker.x !== live.point.x || marker.y !== live.point.y) await api.markers.move(marker.id, live.point);
      } else {
        const { type: _action, ...source } = marker || live.source || {};
        const kind = form.elements.kind.value;
        await api.markers.upsert({ id: live.id, color: '#18717a', kind,
          controllerUserIds: [], partyId: form.elements.visibility.value === 'party' ? 'party-default' : null,
          visibility: { mode: form.elements.visibility.value, userIds: [] }, ...source,
          name: form.elements.name.value.trim(), note: form.elements.note.value.trim(), ...live.point });
      }
      if (editing === live) cancel();
    } catch (error) {
      if (editing === live) { reset(); api.showToast?.(error.message, 'error'); }
    }
  });
  function cancel() {
    reset();
    if (api.getTool() === 'aoe') api.setTool('pan');
  }
  function refresh() {
    const access = usable();
    undoButton.hidden = attackButton.hidden = !access || !isGM();
    markerButton.hidden = !access || !allowedKinds().length;
    markers = access ? api.markers?.list() || [] : [];
    const audience = access && !isGM() && capabilities()?.role !== 'player' ? api.vision.readMapAudience() : null;
    if (audience) markers = markers.filter(marker => marker.visibility?.mode === 'public'
      || (marker.visibility?.mode === 'party' && audience.partyIds?.includes(marker.partyId)));
    saved = access && isGM() && !api.vision.readMapAudience() ? (api.sceneAreas?.resolvedList() || []).map(a => attackAreaToPolygon(a)) : [];
    if (live && (!access || !isCurrent() || (live.existing && !editMarker()) || (live.mode === 'area' && !isGM()))) reset();
    if (!access) { pins.replaceChildren(); nodes.clear(); svg.replaceChildren(); }
    redraw();
  }
  function paint() {
    svg.replaceChildren();
    if (!usable()) return;
    if (live?.existing && !isGM()) {
      const original = editMarker();
      if (!original || !fog.precise(original.x, original.y)) reset();
    }
    function outline(ring, kind) {
      const polygon = doc.createElementNS(NS, 'polygon');
      polygon.setAttribute('points', ring.map(([x,y]) => project(x,y).join(',')).join(' '));
      polygon.setAttribute('class', kind);
      svg.append(polygon);
    }
    for (const ring of saved) outline(ring, 'saved');
    if (live?.draft && isGM()) {
      outline(live.draft.polygon, 'draft');
      const feature = live.hits?.find(entry => entry.id === live.highlight);
      if (feature?.geometry?.points?.length) outline(feature.geometry.points, 'hit');
    }
    if (live?.point && fog.precise(live.point.x, live.point.y)) {
      const [x,y] = project(live.point.x, live.point.y);
      const cursor = doc.createElementNS(NS, 'circle');
      cursor.setAttribute('cx',x); cursor.setAttribute('cy',y); cursor.setAttribute('r','6');
      svg.append(cursor);
    }
    const visible = new Set();
    for (const marker of markers) {
      if (!fog.precise(marker.x, marker.y)) continue;
      visible.add(marker.id);
      let button = nodes.get(marker.id);
      if (!button) {
        button = doc.createElement('button'); button.type = 'button'; button.className = 'map-25d-pin';
        button.dataset.markerId = marker.id;
        button.addEventListener('click', () => {
          const current = markers.find(m => m.id === marker.id);
          if (current && !live?.busy && fog.precise(current.x, current.y)) { cancel(); openMarker(current); }
        });
        nodes.set(marker.id,button); pins.append(button);
      }
      if (button.dataset.kind !== marker.kind) {
        button.dataset.kind = marker.kind;
        button.innerHTML = renderUiIcon(KIND_ICONS[marker.kind] || 'map-pin');
      }
      button.title = marker.name + ' · ' + (KINDS[marker.kind] || '指示物');
      button.setAttribute('aria-label', marker.name);
      const [x,y] = project(marker.x,marker.y);
      button.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-95%)';
    }
    for (const [id,node] of nodes) if (!visible.has(id)) { node.remove(); nodes.delete(id); }
  }
  return { pick, refresh, paint, reset, cancel, editingPoint: () => live?.point,
    markerPlacement() {
      const pending = api.markers.getPlacement();
      if (!pending) return;
      const marker = pending.type === 'move' ? markers.find(m => m.id === pending.id) : null;
      if (pending.type !== 'move' || marker) openMarker(marker, pending);
    } };
}
