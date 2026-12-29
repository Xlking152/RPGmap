import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { formatDistance, resolveActiveDistanceUnit } from '../measurement/units.js';
import { renderUiIcon } from './icons.js';
import { escapeHtml } from './html.js';

const modes = { once: '全场一次', token: '每枚棋子一次', party: '每支队伍一次', repeat: '每次进入' };
const labels = { handout: '展示讲义', damage: '造成伤害', door: '控制门', reveal: '显现棋子', sound: '播放音效' };
const sounds = { alarm: '警报', chime: '钟声' };
const muteKey = 'rpgmap.scene-trigger-muted';

export function triggerRect(from, to, bounds) {
  const clip = (value, limit) => Math.min(limit, Math.max(0, Math.round(value * 100) / 100));
  const x1 = clip(Math.min(from.x, to.x), bounds.width);
  const y1 = clip(Math.min(from.y, to.y), bounds.height);
  const x2 = clip(Math.max(from.x, to.x), bounds.width);
  const y2 = clip(Math.max(from.y, to.y), bounds.height);
  return x1 < x2 && y1 < y2 ? { x1, y1, x2, y2 } : null;
}

// Imported public hints are inert templates. Pick only text and a rectangle,
// never scene effects, target IDs, roll definitions or already fired state.
export function publicTriggerAreas(map) {
  if (!Array.isArray(map?.publicTriggerAreas)) return [];
  return map.publicTriggerAreas.slice(0,2000).flatMap(item => {
    const r = item?.rect;
    if (typeof item?.name !== 'string' || typeof item.note !== 'string' || !r
        || ![r.x1,r.y1,r.x2,r.y2].every(Number.isFinite)) return [];
    const rect = triggerRect({x:r.x1,y:r.y1},{x:r.x2,y:r.y2},map);
    const name = item.name.trim().slice(0,60), text = item.note.trim().slice(0,96);
    return rect && name && text ? [{name,text,rect}] : [];
  });
}

// An initial snapshot, reconnect or scene switch establishes a baseline.
// Subsequent document patches can retain earlier notices or change their projection.
export function createTriggerNoticeReader() {
  const seen = new Set();
  let lastScene;
  return (scope, notices = [], reset = false) => {
    const fresh = [];
    const baseline = scope !== lastScene || reset;
    if (scope !== lastScene) seen.clear();
    lastScene = scope;
    for (const notice of notices) {
      if (!notice?.id || seen.has(notice.id)) continue;
      seen.add(notice.id);
      if (!baseline) fresh.push(notice);
    }
    while (seen.size > 512) seen.delete(seen.values().next().value);
    return fresh;
  };
}

function installFeedback(api, commands, doc) {
  const win = doc.defaultView;
  const row = doc.createElement('label');
  row.className = 'field';
  row.innerHTML = '<span>场景音效静音</span><input type="checkbox" data-trigger-muted>';
  const mute = row.querySelector('input');
  try { mute.checked = win.localStorage.getItem(muteKey) === '1'; } catch {}
  commands.append(row);
  const notice = doc.createElement('aside');
  notice.className = 'scene-handout';
  notice.hidden = true;
  notice.dataset.triggerNotice = '';
  notice.setAttribute('aria-live', 'polite');
  notice.innerHTML = `<header>${renderUiIcon('book-open')}<strong>场景讲义</strong><button aria-label="关闭讲义" type="button">${renderUiIcon('x')}</button></header><div></div>`;
  doc.body.append(notice);
  const content = notice.querySelector('div');
  const clear = () => { notice.hidden = true; content.replaceChildren(); };
  notice.querySelector('button').onclick = clear;
  let context;
  const silence = () => { void context?.close().catch(() => {}); context = null; };
  mute.onchange = () => {
    if (mute.checked) silence();
    try { win.localStorage.setItem(muteKey, mute.checked ? '1' : '0'); } catch {}
  };
  function play(cue) {
    const volume = api.audioEngine?.getState?.()?.volume ?? 0.5;
    if (mute.checked || !volume || !Object.hasOwn(sounds, cue) || !win.AudioContext || win.navigator?.userActivation?.hasBeenActive === false) return;
    try {
      context ||= new win.AudioContext();
      if (context.state !== 'running') void context.resume().catch(() => {});
      const alarm = cue === 'alarm';
      (alarm ? [540, 810, 540] : [660, 990]).forEach((hz, i) => {
        const wave = context.createOscillator(), gain = context.createGain();
        const at = context.currentTime + i * 0.14;
        wave.type = alarm ? 'triangle' : 'sine';
        wave.frequency.value = hz;
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.15 * volume, at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + (alarm ? 0.14 : 0.65));
        wave.connect(gain).connect(context.destination);
        wave.start(at);
        wave.stop(at + 0.7);
      });
    } catch { /* Audio output may be unavailable. Handouts still work. */ }
  }
  return {
    clear, play,
    show(items) {
      let cue;
      for (const item of items) {
        if (item.text) {
          const paragraph = doc.createElement('p');
          paragraph.textContent = item.text;
          content.append(paragraph);
          notice.hidden = false;
          content.scrollTop = content.scrollHeight;
        }
        if (item.cue && cue !== 'alarm') cue = item.cue;
      }
      if (cue) play(cue);
    },
    destroy() { silence(); row.remove(); notice.remove(); },
  };
}

function options(entries, selected) {
  return entries.map(([id, name]) => `<option value="${escapeHtml(id)}"${id === selected ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
}

function editorEffect(effect, api, scene) {
  const type = effect.type;
  const select = (name, entries, value, label) => `<select aria-label="${label}" name="${name}" required>${entries.length ? options(entries, value) : '<option value="">没有可用目标</option>'}</select>`;
  let controls;
  if (type === 'handout') {
    controls = `<textarea name="text" aria-label="公开讲义" required maxlength="1000" rows="3" placeholder="所有玩家都能看到这段文字">${escapeHtml(effect.text || '')}</textarea>`;
  } else if (type === 'damage') {
    controls = `<label>伤害<input name="amount" type="number" min="1" max="999" value="${Number(effect.amount) || 1}" required></label>
      <label>豁免<input name="save" maxlength="60" placeholder="可选，如反射" value="${escapeHtml(effect.save || '')}"></label>
      <label>难度 DC<input name="dc" type="number" min="1" max="99" value="${Number(effect.dc) || 12}" required></label>`;
  } else if (type === 'door') {
    const doors = (api.mapPackage.features || []).filter(f => f.type === 'door' || f.capabilities?.openable || f.capabilities?.actions?.open || f.id === effect.featureId);
    controls = select('featureId', doors.map(d => [d.id, d.name || d.id]), effect.featureId, '目标门')
      + select('door', [['open', '打开'], ['close', '关闭'], ['lock', '关闭并上锁']], effect.open ? 'open' : effect.locked ? 'lock' : 'close', '门状态');
  } else if (type === 'reveal') {
    const actors = readRuntimeState(api).preferences?.worldV2?.actors || [];
    const hidden = (scene.tokens || []).filter(t => t.hidden || (t.visibility?.mode && t.visibility.mode !== 'public') || t.id === effect.tokenId);
    controls = select('tokenId', hidden.map(t => [t.id, t.name || actors.find(a => a.id === t.actorId)?.name || t.id]), effect.tokenId, '隐藏的棋子');
  } else if (type === 'sound') {
    controls = select('cue', Object.entries(sounds), effect.cue || 'chime', '场景音效')
      + '<button type="button" data-trigger-preview>试听</button>';
  }
  if (!Object.hasOwn(labels, type)) return '';
  return `<fieldset data-trigger-effect="${type}">
    <header><strong>${labels[type]}</strong><button type="button" data-trigger-remove aria-label="移除${labels[type]}">${renderUiIcon('x', {size:15})}</button></header>
    <div>${controls}</div>
  </fieldset>`;
}

function effectData(row) {
  const type = row.dataset.triggerEffect;
  const fields = row.elements;
  if (type === 'damage') {
    const save = fields.save.value.trim();
    return { type, amount: Number(fields.amount.value), ...(save ? { save, dc: Number(fields.dc.value) } : {}) };
  }
  if (type === 'door') return { type, featureId: fields.featureId.value, open: fields.door.value === 'open', locked: fields.door.value === 'lock' };
  if (type === 'reveal') return { type, tokenId: fields.tokenId.value };
  if (type === 'sound') return { type, cue: fields.cue.value };
  return { type, text: fields.text.value.trim() };
}

function dimensions(rect, api) {
  const format = value => formatDistance(value * (api.mapPackage.metersPerUnit || 1), resolveActiveDistanceUnit(api));
  return format(rect.x2 - rect.x1) + ' × ' + format(rect.y2 - rect.y1);
}

// Use a modal surface over the native map rectangle. The map itself does not
// receive pointer events, so its current tool, selection and camera stay intact.
function drawArea(api, doc, existing, selected, onFinish) {
  const map = api.map, bounds = api.mapPackage;
  const overlay = doc.createElement('dialog');
  overlay.dataset.triggerOverlay = '';
  overlay.className = 'scene-area-picker';
  overlay.setAttribute('aria-label', '绘制触发区域');
  overlay.innerHTML = '<header><span>拖动画出触发区域</span><button type="button">取消绘制</button></header>';
  const hint = overlay.querySelector('span');
  doc.body.append(overlay);
  const box = map.getContainer().getBoundingClientRect();
  Object.assign(overlay.style, { top: box.top + 'px', left: box.left + 'px', width: box.width + 'px', height: box.height + 'px' });
  const point = event => latLngToWorld(map.containerPointToLatLng([event.clientX - box.left, event.clientY - box.top]), bounds.height);
  const marker = (name, active) => {
    const area = doc.createElement('div');
    area.className = 'trigger-outline' + (active ? ' is-active' : '');
    area.textContent = name;
    overlay.append(area);
    return area;
  };
  const place = (area, { x1, y1, x2, y2 }) => {
    const a = map.latLngToContainerPoint(worldToLatLng({ x: x1, y: y1 }, bounds.height));
    const b = map.latLngToContainerPoint(worldToLatLng({ x: x2, y: y2 }, bounds.height));
    Object.assign(area.style, { left: a.x + 'px', top: a.y + 'px', width: b.x - a.x + 'px', height: b.y - a.y + 'px' });
  };
  for (const item of existing) if (item.rect) place(marker(item.name, item.id === selected), item.rect);
  const draft = marker('', true);
  draft.hidden = true;
  let start, pointer;
  const stop = () => {
    overlay.close();
    overlay.remove();
    doc.defaultView.removeEventListener('resize', cancel);
  };
  const finish = area => { stop(); onFinish(area); };
  const cancel = () => finish(null);
  overlay.querySelector('button').onclick = cancel;
  overlay.oncancel = event => { event.preventDefault(); cancel(); };
  overlay.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary || event.target !== overlay) return;
    event.preventDefault();
    start = point(event);
    pointer = event.pointerId;
    overlay.setPointerCapture(pointer);
  };
  overlay.onpointermove = event => {
    if (!start || event.pointerId !== pointer) return;
    const rect = triggerRect(start, point(event), bounds);
    draft.hidden = !rect;
    if (rect) { place(draft, rect); hint.textContent = dimensions(rect, api); }
  };
  overlay.onpointerup = event => {
    if (!start || event.pointerId !== pointer) return;
    const rect = triggerRect(start, point(event), bounds);
    start = null;
    if (!rect) { hint.textContent = '请在地图内拖出矩形'; return; }
    finish(rect);
  };
  overlay.onpointercancel = cancel;
  doc.defaultView.addEventListener('resize', cancel);
  overlay.showModal();
  return stop;
}

export function installSceneTriggers(api, shell, commands) {
  if (!commands) return () => {};
  const doc = shell.ownerDocument;
  const node = (tag, className, html) => {
    const el = doc.createElement(tag);
    el.className = className;
    el.innerHTML = html;
    return el;
  };
  const feedback = installFeedback(api, commands, doc);
  const menu = node('button', '', renderUiIcon('map-pin') + '<span class="ui-command-label">场景触发器</span>');
  menu.type = 'button';
  menu.dataset.sceneTriggers = '';
  commands.append(menu);
  const editor = node('dialog', 'scene-trigger-editor', `
    <header>${renderUiIcon('map-pin', {size:20})}<h2 id="trigger-title">场景触发器</h2>
      <small data-trigger-scene></small>
      <button type="button" data-trigger-close aria-label="关闭触发器">${renderUiIcon('x')}</button>
    </header>
    <div class="trigger-columns">
      <nav aria-label="触发器列表">
        <button data-trigger-new type="button">${renderUiIcon('plus', {size:16})}新建触发器</button>
        <div data-trigger-list></div>
      </nav>
      <form>
        <section>
          <div class="trigger-line">
            <label>名称<input name="title" required maxlength="60" placeholder="例如，石桥上的陷阱"></label>
            <label class="trigger-switch"><input name="enabled" type="checkbox">启用</label>
          </div>
          <div class="trigger-line">
            <label>触发频率<select name="mode">${options(Object.entries(modes), 'once')}</select></label>
            <button type="button" data-trigger-draw>${renderUiIcon('mouse-pointer-2', {size:16})}<span>绘制区域</span></button>
          </div>
          <details data-trigger-coordinates>
            <summary>地图范围 <span data-trigger-size></span></summary>
            <div>${['x1','y1','x2','y2'].map(field => `<label>${field.toUpperCase()}<input type="number" step="any" min="0" name="${field}"></label>`).join('')}</div>
          </details>
          <div class="trigger-effects-head">
            <strong>触发效果</strong>
            <select name="type" aria-label="效果类型">${options(Object.entries(labels), 'handout')}</select>
            <button type="button" data-trigger-add>${renderUiIcon('plus', {size:14})}添加</button>
          </div>
          <div data-trigger-effects></div>
        </section>
        <output role="status"></output>
        <footer>
          <button type="button" data-trigger-delete>删除</button>
          <button type="button" data-trigger-reset>重置次数</button>
          <button type="submit" data-trigger-save>保存触发器</button>
        </footer>
      </form>
    </div>`);
  editor.dataset.triggerEditor = '';
  editor.setAttribute('aria-labelledby', 'trigger-title');
  shell.append(editor);
  const field = selector => editor.querySelector(selector);
  const form = field('form'), inputs = form.elements;
  const rows = field('[data-trigger-effects]'), status = field('output');
  const list = field('[data-trigger-list]');
  const currentWorld = () => readRuntimeState(api).preferences?.worldV2 || api.world?.get?.();
  const active = () => {
    const world = currentWorld();
    return world?.scenes?.find(scene => scene.id === world.activeSceneId);
  };
  function allowed() {
    const connection = readConnectionState(api);
    if (connection?.connected) return connection.session?.role === 'gm';
    return !connection?.joining && !connection?.retainsServerState && !readRuntimeState(api).audienceProjection && api.combat?.canManage?.() === true;
  }
  let sceneId, current, stopDrawing, pending = false, confirmAction;
  const coordinates = ['x1', 'y1', 'x2', 'y2'];
  const area = () => triggerRect({ x: inputs.x1.valueAsNumber, y: inputs.y1.valueAsNumber },
    { x: inputs.x2.valueAsNumber, y: inputs.y2.valueAsNumber }, api.mapPackage);
  function showDimensions() {
    const rect = area();
    field('[data-trigger-size]').textContent = rect ? dimensions(rect, api) : '尚未绘制';
    field('[data-trigger-draw] span').textContent = rect ? '重新绘制' : '绘制区域';
  }
  function setArea(rect) {
    for (const key of coordinates) inputs[key].value = rect?.[key] ?? '';
    showDimensions();
  }
  const triggers = () => active()?.triggers || [];
  const controls = () => {
    const existing = current != null;
    field('[data-trigger-delete]').hidden = !existing;
    field('[data-trigger-reset]').hidden = !existing || !current.fired?.length;
    field('[data-trigger-add]').disabled = rows.childElementCount >= 8;
  };
  function renderList() {
    list.innerHTML = triggers().map(t => `<button type="button" data-trigger-edit="${escapeHtml(t.id)}" aria-pressed="${t.id === current?.id}">
      <strong>${escapeHtml(t.name)}</strong>
      <small>${t.enabled ? modes[t.mode] : '已停用'} · 已触发 ${t.fired?.length || 0}</small></button>`).join('')
      || '<small>此场景还没有触发器</small>';
    const areas = publicTriggerAreas(api.mapPackage);
    if (areas.length) list.insertAdjacentHTML('beforeend','<small>地图公开区域 · 选择后可编辑</small>' +
      areas.map((item,i) => `<button type="button" data-trigger-template="${i}"><strong>${escapeHtml(item.name)}</strong>
        <small>${escapeHtml(dimensions(item.rect,api))}</small></button>`).join(''));
  }
  function select(trigger) {
    current = trigger || null;
    confirmAction = null;
    status.textContent = '';
    inputs.title.value = trigger?.name || '';
    inputs.enabled.checked = trigger?.enabled !== false;
    inputs.mode.value = trigger?.mode || 'once';
    field('details').open = false;
    setArea(trigger?.rect);
    const effects = trigger?.effects || [{ type: 'handout' }];
    const scene = active();
    rows.innerHTML = effects.map(effect => editorEffect(effect, api, scene)).join('');
    inputs.type.value = 'damage';
    renderList();
    controls();
    field('section').scrollTop = 0;
  }
  const close = () => {
    stopDrawing?.();
    stopDrawing = null;
    sceneId = null;
    editor.close();
    current = null;
    rows.replaceChildren();
    list.replaceChildren();
    form.reset();
  };
  menu.onclick = () => {
    if (!allowed() || !active() || pending) return;
    commands.closest('details').open = false;
    const scene = active();
    sceneId = scene.id;
    field('[data-trigger-scene]').textContent = scene.name || '';
    select(scene.triggers?.[0]);
    editor.showModal();
    if (!current) inputs.title.focus();
  };

  async function commit(action, trigger) {
    if (pending || !allowed() || !sceneId || active()?.id !== sceneId) return;
    const id = trigger?.id || current?.id;
    if (!id) return;
    if (current && !triggers().some(t => t.id === current.id)) {
      status.textContent = '该触发器已被移除，请重新选择。';
      return;
    }
    if (action !== 'upsert' && confirmAction !== action) {
      confirmAction = action;
      status.textContent = action === 'delete' ? '再次点击删除，永久移除此触发器。' : '再次点击重置，允许已触发的棋子再次触发。';
      return;
    }
    const payload = { sceneId, action, ...(trigger ? { trigger } : { triggerId: id }) };
    pending = true;
    editor.setAttribute('aria-busy', 'true');
    status.textContent = '保存中…';
    confirmAction = null;
    try {
      await api.world.performOperations([{ type: 'scene.trigger', payload }], { source: 'scene.trigger' });
      if (!sceneId || sceneId !== payload.sceneId || !allowed()) return;
      select(action === 'delete' ? triggers()[0] : triggers().find(t => t.id === id) || trigger);
      status.textContent = { upsert: '已保存', reset: '触发次数已重置', delete: '已删除触发器' }[action];
    } catch (error) {
      status.textContent = error.message || '触发器保存失败';
    } finally { pending = false; editor.removeAttribute('aria-busy'); }
  }
  editor.oncancel = event => { event.preventDefault(); close(); };
  editor.oninput = event => {
    confirmAction = null;
    status.textContent = '';
    if (coordinates.includes(event.target.name)) showDimensions();
  };
  editor.onclick = event => {
    const button = event.target.closest('button');
    if (!button || pending) return;
    const data = button.dataset;
    if (!allowed() || data.triggerClose != null) return close();
    if (data.triggerDelete != null) return void commit('delete');
    if (data.triggerReset != null) return void commit('reset');
    confirmAction = null;
    if (data.triggerEdit) return select(triggers().find(t => t.id === data.triggerEdit));
    if (data.triggerTemplate != null) {
      const area = publicTriggerAreas(api.mapPackage)[Number(data.triggerTemplate)];
      if (!area) return;
      select(null);
      inputs.title.value = area.name;
      setArea(area.rect);
      rows.querySelector('textarea[name=text]').value = area.text;
      status.textContent = '已带入地图公开提示，保存后才会在当前场景生效。';
      inputs.title.focus();
      return;
    }
    if (data.triggerNew != null) { select(null); inputs.title.focus(); return; }
    const row = button.closest('fieldset');
    if (data.triggerRemove != null) { row.remove(); controls(); }
    if (data.triggerPreview != null) feedback.play(row.elements.cue.value);
    if (data.triggerAdd != null) {
      rows.insertAdjacentHTML('beforeend', editorEffect({ type: inputs.type.value }, api, active()));
      controls();
      rows.lastElementChild.scrollIntoView({ block: 'nearest' });
      rows.lastElementChild.querySelector('input,select,textarea')?.focus();
    }
    if (data.triggerDraw != null) {
      editor.close();
      stopDrawing = drawArea(api, doc, triggers(), current?.id, rect => {
        stopDrawing = null;
        if (!allowed() || sceneId !== active()?.id) return close();
        if (rect) setArea(rect);
        editor.showModal();
        button.focus();
      });
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    const rect = area();
    const effects = Array.from(rows.children, effectData);
    if (!inputs.title.value.trim()) { inputs.title.focus(); status.textContent = '请填写触发器名称。'; return; }
    if (!rect) { status.textContent = '请在地图上拖出矩形区域，或输入两个角点坐标。'; return; }
    if (!effects.length) { status.textContent = '请至少添加一个效果。'; return; }
    if (effects.some(effect => effect.type === 'handout' && !effect.text)) { status.textContent = '讲义内容不能为空。'; return; }
    void commit('upsert', {
      id: current?.id || 'trigger-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36)),
      name: inputs.title.value.trim(), enabled: inputs.enabled.checked, rect,
      mode: inputs.mode.value, effects,
    });
  };

  const readNotices = createTriggerNoticeReader();
  let scope;
  function update(reset = false) {
    const scene = active();
    const nextScope = JSON.stringify([currentWorld()?.id, scene?.id]);
    menu.hidden = !allowed();
    if (reset || scope !== nextScope) feedback.clear();
    if (sceneId && (scope !== nextScope || menu.hidden)) close();
    if (sceneId && !pending && !stopDrawing) {
      if (current) current = scene?.triggers?.find(t => t.id === current.id) || current;
      renderList();
      controls();
    }
    scope = nextScope;
    feedback.show(readNotices(scope, scene?.triggerNotices, reset));
  }
  const off = [
    ...['world:ready', 'scene:activate', 'state:import'].map(key => api.on?.(key, () => update(true))),
    ...['state:patch', 'state:commit', 'multiplayer:capabilities', 'multiplayer:status'].map(key => api.on?.(key, () => update())),
    api.on?.('scene:switch-starting', close),
  ];
  update(true);
  return () => {
    for (const stop of off) stop?.();
    close();
    editor.remove();
    menu.remove();
    feedback.destroy();
  };
}
