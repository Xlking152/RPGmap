import assert from 'node:assert/strict';
import test from 'node:test';
import { actionEffects, createCombatEffects, terrainEffect } from '../src/effects/combat-effects.js';
import { documentChangeSet } from '../src/documents/changes.js';
import { buildActionResolutionData } from '../src/actions/resolution.js';

const stamp = '2026-02-16T10:20:30.500Z';
function message(id, status='applied') {
  const data = buildActionResolutionData({
    action:{ name:'烈焰', category:'spell', targeting:{ mode:'single' }, check:{ kind:'none' } },
    caster:{ tokenId:'source' },
    targets:[{ targetId:'target', damageSegments:[{ damageType:'fire' }] }],
  }, { resolutionId:id, status, resolvedAt:stamp });
  return { type:'combat', id:'chat-'+id, data };
}
const event = { type:'damage', id:'e1', createdAt:stamp, damageType:'cold',
  areaSnapshot:{ shape:'circle', origin:{ x:25,y:30 }, radius:4 } };

function setup({ prior=[], connected=true, motion=false, level='medium' } = {}) {
  const source = { id:'source', placement:'map', x:1, y:12 };
  const target = { id:'target', placement:'map', x:22, y:48 };
  const scene = { id:'home', tokens:[source,target], sceneEvents:[] };
  const world = { activeSceneId:'home', updatedAt:stamp, scenes:[scene] };
  const messages = [...prior];
  const state = { preferences:{ worldV2:world, chatSystem:{ messages } } };
  const callbacks = new Map(), scheduled = new Map(), positions = [];
  const select = {}, dataset = {};
  const ctx = new Proxy({ createRadialGradient:() => ({ addColorStop() {} }) },
    { get:(obj,k) => obj[k] ?? (() => {}) });
  const doc = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches:motion });
  const pane = { style:{}, append(canvas) { this.canvas = canvas; canvas.parentNode = this; } };
  doc.createElement = () => ({ style:{}, remove() { this.removed = true; }, querySelector:() => select,
    setAttribute() {}, getContext:() => ctx });
  doc.documentElement = { dataset };
  doc.defaultView = {
    performance:{ now:() => 0 }, matchMedia:() => media,
    localStorage:{ getItem:() => level, setItem:(key,value) => { level=value; } },
    requestAnimationFrame(fn) { scheduled.set(fn,fn); return fn; },
    cancelAnimationFrame:fn => scheduled.delete(fn),
  };
  const connection = { connected, role:'player' };
  const api = {
    on(key,fn) { callbacks.set(key,fn); return () => callbacks.delete(key); },
    getState:() => state, mapPackage:{ height:100 },
    multiplayer:{ getConnectionState:() => connection },
    floors:{ getActiveFloorId:() => 'L4-1' },
    renderer:{ hasTokenDetails:id => id !== 'absent' },
    map:{ getPane:() => pane, getBounds:()=>({contains:p=>p.lng>=0&&p.lng<=360&&p.lat>=0&&p.lat<=150}), getSize:() => ({ x:360, y:150 }), containerPointToLayerPoint:() => ({ x:0,y:0 }),
      latLngToContainerPoint(p) { positions.push(p); return { x:p.lng, y:p.lat }; } },
  };
  const controller = createCombatEffects({ api, doc });
  function emit(key, detail={}) { callbacks.get(key)?.({ detail }); }
  function commit(item, type='ChatMessage', source='document.batch') {
    const document = { type, id:item.id, parent:{ id:scene.id } };
    const changeSet = documentChangeSet([{ document, action:type === 'ChatMessage' ? 'update' : 'create' }]);
    emit('state:patch', { source, changeSet });
  }
  function frame(t) {
    const batch = [...scheduled.keys()];
    scheduled.clear();
    for (const fn of batch) fn(t);
  }
  return { source,target,scene,world,messages,callbacks,scheduled,positions,doc,media,pane,select,dataset,controller,
    level:() => level, emit,commit,frame,connection };
}

test('only fresh applied resolutions animate, including the update of a pending review', () => {
  const prior = message('prior');
  const h = setup({ prior:[prior] });
  h.commit(prior);
  const item = message('review','pending');
  h.messages.push(item);
  h.commit(item);
  h.emit('chat:change', { appendedIds:[item.id] });
  assert.equal(h.scheduled.size, 0);
  item.data.status = 'applied';
  h.commit(item);
  h.commit(item);
  assert.equal(h.scheduled.size, 1);
  h.frame(125);
  assert.deepEqual(h.positions, [{ lat:52,lng:22 },{ lat:88,lng:1 }]);
  h.frame(500);
  h.frame(950);
  h.commit(item);
  assert.equal(h.scheduled.size,0);
  assert.ok(h.pane.canvas.hidden);
  h.controller.destroy();
  assert.equal(h.callbacks.size,0);
  assert.ok(h.pane.canvas.removed);
});

test('resume commits consume historical IDs and terrain events before live playback resumes', () => {
  const h = setup();
  h.connection.resuming = true;
  const missed = message('offline');
  h.messages.push(missed);
  h.commit(missed);
  h.scene.sceneEvents.push(event);
  h.commit(event,'SceneEvent');
  assert.equal(h.scheduled.size,0);
  h.connection.resuming = false;
  h.commit(missed);
  h.commit(event,'SceneEvent');
  assert.equal(h.scheduled.size,0);
  const fresh = message('after-sync');
  h.messages.push(fresh);
  h.commit(fresh);
  assert.equal(h.scheduled.size,1);
  h.controller.destroy();
});

test('rejoins, vision snapshots, old projected messages and noncanonical notifications never start a playback', () => {
  const h = setup();
  const old = message('old');
  old.data.resolvedAt = '2025-01-01T00:00:00Z';
  h.messages.push(old);
  h.commit(old);
  const item = message('rejoin');
  h.messages.push(item);
  h.emit('state:import');
  h.commit(item);
  h.messages.push(message('revealed'));
  h.commit(h.messages.at(-1),'ChatMessage','audience.snapshot');
  h.emit('state:commit',{ source:'action:cast' });
  assert.equal(h.scheduled.size,0);
  h.messages.push(message('live'));
  h.commit(h.messages.at(-1));
  assert.equal(h.scheduled.size,1);
  h.messages.at(-1).data.status='reverted';
  h.commit(h.messages.at(-1));
  assert.equal(h.scheduled.size,0);
  h.messages.push({ ...message('other-party'), sceneId:'away' });
  h.commit(h.messages.at(-1));
  assert.equal(h.scheduled.size,0);
  h.messages.push(message('here'));
  h.commit(h.messages.at(-1));
  assert.equal(h.scheduled.size,1);
  h.emit('scene:switch-starting');
  assert.equal(h.scheduled.size,0);
  h.world.activeSceneId='other';
  h.emit('scene:activate');
  h.commit(item);
  assert.equal(h.scheduled.size,0);
});

test('unavailable, restricted, off-floor, hidden or vague participants cannot expose positions', () => {
  for (const denial of [{ placement:'reserve' }, { audienceRestricted:true }, { hidden:true },
    { audienceVisibility:'vague' }, { floorId:'L4-2' }, { visibility:{ mode:'gm' } }, { id:'absent' }]) {
    for (const which of ['source','target']) {
      const h = setup();
      Object.assign(h[which],denial);
      const item = message('private');
      item.data.caster.x = 400;
      item.data.targets[0].y = 200;
      h.messages.push(item);
      h.commit(item);
      assert.equal(h.scheduled.size,0);
    }
  }
});

test('damage polygons play on append, never on preview, removal, duplicate or wrong floor', () => {
  const h = setup();
  h.emit('scene:preview',event);
  h.emit('scene:damage',event);
  assert.equal(h.scheduled.size,0);
  h.scene.sceneEvents.push(event);
  h.commit(event,'SceneEvent');
  h.frame(510);
  assert.equal(h.positions.length,50);
  h.frame(950);
  h.scene.sceneEvents.pop();
  h.commit(event,'SceneEvent');
  h.scene.sceneEvents.push(event);
  h.commit(event,'SceneEvent');
  assert.equal(h.scheduled.size,0);
  assert.equal(terrainEffect(event,'L4-1').kind,'ice');
  assert.equal(terrainEffect(event,'L4-2'),null);
  assert.equal(terrainEffect({ ...event, type:'restore' }),null);
  assert.equal(terrainEffect({ ...event, areaSnapshot:{} }),null);
});

test('per-device choices and both reduced motion flags mute immediately without replay', () => {
  const h = setup({ connected:false, level:'off' });
  const cast = id => {
    h.messages.push(message(id));
    h.emit('state:commit',{ source:'action:cast' });
  };
  cast('off');
  assert.equal(h.scheduled.size,0);
  h.select.value='high';
  h.select.onchange();
  assert.equal(h.level(),'high');
  cast('on');
  assert.equal(h.scheduled.size,1);
  h.dataset.reduceMotion='true';
  h.doc.dispatchEvent(new Event('rpgmap:display-change'));
  cast('muted');
  assert.equal(h.scheduled.size,0);
  h.dataset.reduceMotion='false';
  h.media.matches=true;
  h.media.dispatchEvent(new Event('change'));
  cast('os');
  assert.equal(h.scheduled.size,0);
  h.media.matches=false;
  h.media.dispatchEvent(new Event('change'));
  cast('new');
  h.frame(50);
  assert.equal(h.positions.length,2);
  h.doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.scheduled.size,0);
});

test('damage, melee, ranged and healing profiles distinguish misses and bound mass casts', () => {
  const data = message('profiles').data;
  data.action = { category:'attack' };
  const target = { tokenId:'target' };
  data.targets = [{ ...target, skipped:true }, { ...target, check:{ hit:false } },
    { ...target, appliedHealing:3 }, { ...target, check:{ attackType:'melee' } }, target,
    ...['force','fire','cold','electricity'].map(damageType => ({ ...target, damageSegments:[{ damageType }] }))];
  const visible = id => ({ x:1,y:1,id });
  const effects = actionEffects(data,visible);
  assert.deepEqual(effects.map(e => e.kind),['heal','slash','impact','arcane','fire','ice','bolt']);
  assert.equal(effects[1].from,null);
  data.targets = Array(200).fill(target);
  assert.equal(actionEffects(data,visible).length,12);
  const h = setup({ level:'low' });
  for (let n=0; n<20; n++) {
    h.messages.push(message(String(n)));
    h.commit(h.messages.at(-1));
  }
  h.frame(100);
  assert.equal(h.positions.length,8);
  h.controller.destroy();
  assert.equal(h.scheduled.size,0);
});
