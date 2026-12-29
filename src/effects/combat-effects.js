import { attackAreaToPolygon, worldToLatLng } from '../engine/geometry.js';
import { primaryFloorId, resolveTokenFloorId } from '../engine/floors.js';
import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { inViewport } from '../render/viewport.js';
import { createPainter } from './paint.js';

const storageKey = 'rpgmap.combatEffects.v1';
// Maximum simultaneous impacts, sparks per impact and frame rate.
const levels = new Map([
  ['off', [0, 0, 0]], ['low', [4, 5, 20]], ['medium', [8, 10, 30]], ['high', [12, 16, 60]],
]);

function element(name, fallback) {
  if (/火|焰|灼|fire|flame|burn/i.test(name)) return 'fire';
  if (/寒|冰|霜|cold|ice|frost/i.test(name)) return 'ice';
  if (/雷|电|lightning|electric|shock/i.test(name)) return 'bolt';
  if (/奥术|力场|魔法|arcane|force/i.test(name)) return 'arcane';
  return fallback;
}

// Use only the current audience projection. Never draw paths to coordinates,
// hidden targets or terrain previews supplied by the action or its direct ACK.
export function actionEffects(data, visible) {
  const result = [];
  const casterId = data.caster?.tokenId;
  const origin = casterId && visible(casterId);
  if ((casterId && !origin) || !Array.isArray(data.targets)) return result;
  for (const target of data.targets) {
    if (!target || target.skipped || (target.check?.hit === false && !(target.appliedDamage > 0 || target.appliedHealing > 0))) continue;
    const point = visible(target.tokenId || target.targetId);
    if (!point) continue;
    const action = data.action;
    const spell = action?.category === 'spell';
    const melee = target.check?.attackType === 'melee' || target.check?.attackType === 'touch';
    const kind = target.appliedHealing > 0 ? 'heal'
      : element(target.damageSegments?.[0]?.damageType, element(action?.name, spell ? 'arcane' : melee ? 'slash' : 'impact'));
    result.push({ kind, point, from: !melee && origin && origin.id !== point.id ? origin : null,
      crit: target.check?.isCrit === true });
    if (result.length === 12) break;
  }
  return result;
}

export function terrainEffect(event, floorId, defaultFloor = 'L4-1') {
  const area = event?.areaSnapshot;
  const floor = event?.sourceFloorId || area?.sourceFloorId || defaultFloor;
  if (event?.type !== 'damage' || !area || (floorId && floor !== floorId)) return null;
  try {
    const ring = attackAreaToPolygon(area, { segments:48 }).map(([x,y]) => ({ x,y }));
    return { kind:element(event.damageType || area.damageType, 'impact'), point:area.origin, ring };
  } catch { return null; }
}

export function createCombatEffects({ api, doc, commands }) {
  const win = doc.defaultView, map = api.map;
  const motion = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const label = doc.createElement('label');
  label.innerHTML = '战斗特效<select aria-label="战斗特效" name="combatEffects"><option value="off">关</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select>';
  commands?.querySelector('.ui-display')?.append(label);
  const select = label.querySelector('select');
  let preferred;
  try { preferred = win.localStorage.getItem(storageKey); } catch {}
  select.value = levels.has(preferred) ? preferred : 'medium';

  const canvas = doc.createElement('canvas');
  canvas.className = 'rpgmap-combat-effects';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  const paint = createPainter(doc, ctx);
  const queue = [];
  let frame, last, limit, sparks, fps;
  function clear() {
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = null;
    last = 0;
    queue.length = 0;
    canvas.hidden = true;
  }
  function configure() {
    clear();
    const reduced = motion?.matches || doc.documentElement.dataset.reduceMotion === 'true';
    select.disabled = !!reduced;
    select.title = reduced ? '已按减少动态效果设置暂停播放' : '仅在本机生效';
    [limit, sparks, fps] = levels.get(reduced ? 'off' : select.value);
  }
  function applyLevel() {
    configure();
    if (commands) doc.dispatchEvent(new win.Event('rpgmap:effects-level'));
  }
  applyLevel();
  select.onchange = () => {
    applyLevel();
    try { win.localStorage.setItem(storageKey, select.value); } catch {}
  };

  const project = point => map.latLngToContainerPoint(worldToLatLng(point, api.mapPackage.height));
  function draw(now) {
    if (last && now - last < 1000 / fps - 1) {
      frame = win.requestAnimationFrame(draw);
      return;
    }
    last = now;
    const size = map.getSize(), shift = map.containerPointToLayerPoint([0,0]);
    const scale = Math.min(1, 1920 / Math.max(size.x, size.y, 1));
    const width = Math.ceil(size.x * scale), height = Math.ceil(size.y * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = size.x + 'px';
      canvas.style.height = size.y + 'px';
    }
    canvas.style.transform = 'translate3d(' + shift.x + 'px,' + shift.y + 'px,0)';
    ctx.setTransform(scale,0,0,scale,0,0);
    ctx.clearRect(0,0,size.x,size.y);
    for (let i=queue.length-1; i>=0; i--) {
      const effect = queue[i], elapsed = now - effect.start;
      if (elapsed > 920 || !onScreen(effect)) queue.splice(i,1);
      else paint(effect, project, Math.max(0,elapsed), sparks);
    }
    if (!queue.length) return clear();
    canvas.hidden = false;
    frame = win.requestAnimationFrame(draw);
  }
  function onScreen(effect) {
    return inViewport(api,effect.point)||effect.ring?.some(p=>inViewport(api,p));
  }
  function enqueue(effect) {
    if (!effect || !limit || doc.hidden || !ctx || !onScreen(effect)) return;
    if (!canvas.parentNode) {
      const pane = map.getPane('combatEffectsPane') || map.createPane('combatEffectsPane');
      // Fog and tokens stay above the effects, so hits cannot reveal a target.
      Object.assign(pane.style, { zIndex:'505', pointerEvents:'none' });
      pane.append(canvas);
    }
    if (queue.length >= limit) queue.shift();
    queue.push({ ...effect, start:win.performance.now() });
    if (frame == null) frame = win.requestAnimationFrame(draw);
  }

  // Baseline imports, reconnects and scene transitions without replaying their
  // logs. A pending GM review becomes eligible only on the applied transition.
  const seen = new Set();
  let sceneId, lastDamage, lastCommit;
  function scan(play, changedIds) {
    const { worldV2:world, chatSystem } = readRuntimeState(api).preferences || {};
    const previous = lastCommit;
    lastCommit = world?.updatedAt;
    const scene = world?.scenes?.find(item => item.id === world.activeSceneId);
    const connection = readConnectionState(api);
    if (!play || scene?.id !== sceneId) {
      clear();
      seen.clear();
      sceneId = scene?.id;
      play = false;
    }
    if (!scene) return;
    const online = connection?.connected;
    // Replay commits carry the original server timestamp, so the normal
    // freshness test would accept them. Record their IDs without animating.
    if (connection?.resuming || (!online && connection?.retainsServerState)) play = false;
    const gm = online ? (connection.session?.role || connection.role) === 'gm' : !connection?.retainsServerState;
    const floor = api.floors?.getActiveFloorId?.();
    // Labels can be collapsed for an overlapping stack of fully visible tokens.
    let rendered;
    function visible(id) {
      const token = scene.tokens?.find(t => t.id === id);
      if (!token || token.placement !== 'map' || token.hidden || token.audienceRestricted
        || token.audienceVisibility === 'vague' || (!gm && token.visibility?.mode === 'gm')
        || (floor && floor !== resolveTokenFloorId(token, api.mapPackage))
        || !Number.isFinite(token.x) || !Number.isFinite(token.y)) return null;
      if (!api.renderer?.hasTokenDetails?.(id)) {
        rendered ||= new Set(api.renderer?.getVisibleTokenIds?.() || []);
        if (!rendered.has(id)) return null;
      }
      return { x:token.x, y:token.y, id };
    }
    const events = scene.sceneEvents || [];
    const event = events.at(-1);
    const keyOf = entry => entry && entry.id + '/' + entry.createdAt;
    const key = keyOf(event);
    if (play && key !== lastDamage) {
      if (keyOf(events.at(-2)) === lastDamage && !seen.has(key)) {
        enqueue(terrainEffect(event, floor, primaryFloorId(api.mapPackage)));
      } else clear();
    }
    if (key) seen.add(key);
    lastDamage = key;
    for (const message of chatSystem?.messages || []) {
      const data = message?.data;
      if (!message || (message.sceneId && message.sceneId !== scene.id)
        || (data?.sceneId && data.sceneId !== scene.id)
        || (changedIds && !changedIds.has(message.id)) || message.type !== 'combat'
        ) continue;
      if(data?.kind==='field-result'){
        const key='contact/'+message.id;
        if(seen.has(key))continue;
        seen.add(key);
        const age=Date.parse(world.updatedAt)-Date.parse(message.createdAt);
        if(!play||!limit||data.reverted||!data.impact||online&&!(Math.abs(age)<=3000))continue;
        const point=visible(data.tokenId);
        if(point)enqueue({kind:element(data.impact,'impact'),point});
        continue;
      }
      if(data?.kind !== 'action-resolution' || !data.resolutionId) continue;
      if (data.status === 'reverted' && changedIds) { clear(); continue; }
      const id = 'resolution/' + data.resolutionId;
      if (data.status !== 'applied' || !data.resolvedAt || seen.has(id)) continue;
      seen.add(id);
      // MCP stamps the resolution before the document commit. Both timestamps
      // use the server clock. A projection change can reveal older messages.
      const age = Date.parse(world.updatedAt) - Date.parse(data.resolvedAt);
      if (!play || !limit || (!gm && data.visibility === 'gm')
        || (online && (!Number.isFinite(age) || Math.abs(age) > 3000))) continue;
      // Revealing a room can append a previously private ground receipt.
      // Its resolution must postdate the preceding server revision, even
      // when the reveal falls inside the normal three-second freshness window.
      if (online && data.ground && Date.parse(data.resolvedAt) <= Date.parse(previous)) continue;
      for (const effect of actionEffects(data, visible)) enqueue(effect);
    }
    while (seen.size > 1024) seen.delete(seen.values().next().value);
  }
  const baseline = () => scan(false);
  baseline();
  const off = [
    api.on('state:commit', ({ detail }) => {
      if (!readConnectionState(api)?.connected) scan(true);
      if (detail.source === 'action:undo') clear();
    }),
    api.on('state:patch', ({ detail:{ changeSet:set, source='' } }) => {
      if (!set?.chat?.appendedIds?.length && !set?.sceneContent?.some(e => e.types.includes('SceneEvent'))) {
        lastCommit = readRuntimeState(api).preferences?.worldV2?.updatedAt;
        return;
      }
      const committed = source.startsWith('document.') || source === 'world.operation';
      scan(committed, committed ? new Set(set.chat?.appendedIds) : null);
    }),
    ...['state:import','scene:activate','scene:reset','scene:undo','multiplayer:capabilities'].map(type => api.on(type, baseline)),
    ...['scene:switch-starting','scene:reset-starting','vision:source-change','floor:change','token:delete','token:visibility-change'].map(type => api.on(type, clear)),
    api.on('token:property-change', ({ detail }) => {
      if (detail?.fields?.some(k => ['placement','visibility','audienceRestricted','audienceVisibility','floorId'].includes(k))) clear();
    }),
  ];
  motion?.addEventListener('change', configure);
  doc.addEventListener('rpgmap:display-change', configure);
  doc.addEventListener('visibilitychange', clear);
  return {
    destroy() {
      clear();
      for (const remove of off) remove?.();
      motion?.removeEventListener('change', configure);
      doc.removeEventListener('rpgmap:display-change', configure);
      doc.removeEventListener('visibilitychange', clear);
      canvas.remove();
      label.remove();
    },
  };
}
