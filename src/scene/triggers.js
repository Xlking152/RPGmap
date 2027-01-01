import { resolveActorEffects } from '../status/model.js';
import { actorChecks } from '../dice/group-check.js';
import { rollWithRules } from '../dice/index.js';
import { normalizeActorDocument, performActorOperation } from '../actor/model.js';
import { createActorDelta, mergeActorDelta, normalizeActorDelta } from '../token/actor.js';

function reject(message, code = 'invalid_scene_trigger') {
  throw Object.assign(new Error(message), { code });
}
function safeId(id) {
  if (typeof id !== 'string' || !id.trim() || id.length > 160 || ['__proto__', 'constructor', 'prototype'].includes(id)) reject('标识无效');
  return id;
}
const validNumber = (v, limit) => Number.isInteger(v) && v > 0 && v <= limit;
const validDoor = f => f?.type === 'door' || f?.capabilities?.openable || f?.capabilities?.actions?.open;
function normalizeEffect(e, scene, map) {
  if (e?.type === 'handout' && typeof e.text === 'string' && e.text.trim() && e.text.length <= 1000)
    return { type: e.type, text: e.text.trim() };
  if (e?.type === 'damage' && validNumber(e.amount, 999)) {
    if (!e.save) return { type: e.type, amount: e.amount };
    if (typeof e.save === 'string' && e.save.trim() && e.save.length <= 60 && validNumber(e.dc, 99))
      return { type: e.type, amount: e.amount, save: e.save.trim(), dc: e.dc };
  }
  if (e?.type === 'sound' && ['alarm', 'chime'].includes(e.cue)) return { type: e.type, cue: e.cue };
  if (e?.type === 'reveal' && (!scene || scene.tokens.some(t => t.id === e.tokenId)))
    return { type: e.type, tokenId: safeId(e.tokenId) };
  if (e?.type === 'door' && (!map || map.features?.some(f => f.id === e.featureId && validDoor(f)))) {
    if (typeof e.open !== 'boolean' && typeof e.locked !== 'boolean') reject('请选择门的动作');
    return { type: e.type, featureId: safeId(e.featureId), ...typeof e.open === 'boolean' && { open: e.open },
      ...typeof e.locked === 'boolean' && { locked: e.locked } };
  }
  reject('触发效果无效或目标已移除');
}

function normalizeTrigger(t, scene, map) {
  if (!t || typeof t.name !== 'string' || !t.name.trim() || t.name.length > 60) reject('请填写 1 至 60 字的名称');
  const { x1, y1, x2, y2 } = t.rect || {};
  if (![x1,y1,x2,y2].every(Number.isFinite) || x1 < 0 || y1 < 0 || x2 <= x1 || y2 <= y1
    || x2 > map?.width || y2 > map?.height) reject('请在地图范围内绘制有效矩形');
  if (!['once','token','party','repeat'].includes(t.mode)) reject('重复方式无效');
  if (!Array.isArray(t.effects) || !t.effects.length || t.effects.length > 8) reject('请设置 1 至 8 个效果');
  return { id: safeId(t.id), name: t.name.trim(), enabled: t.enabled !== false, mode: t.mode,
    rect: { x1, y1, x2, y2 }, effects: t.effects.map(effect => normalizeEffect(effect, scene, map)) };
}

export function assertSceneTriggers(scene) {
  if (scene.triggers === undefined) return;
  if (!Array.isArray(scene.triggers) || scene.triggers.length > 128) reject('每个场景最多 128 个触发器');
  const ids = new Set();
  for (const trigger of scene.triggers) {
    normalizeTrigger(trigger);
    if (ids.has(trigger.id) || !Array.isArray(trigger.fired) || trigger.fired.some(v => typeof v !== 'string')) reject('重复标识或触发记录无效');
    ids.add(trigger.id);
  }
}

export function changeTrigger(scene, payload, map) {
  const list = scene.triggers ||= [];
  const { action } = payload;
  const id = safeId(action === 'upsert' ? payload.trigger?.id : payload.triggerId);
  const index = list.findIndex(t => t.id === id);
  if (action === 'upsert') {
    const t = normalizeTrigger(payload.trigger, scene, map);
    t.fired = list[index]?.mode === t.mode ? list[index].fired : [];
    if (index >= 0) list[index] = t;
    else if (list.length < 128) list.push(t);
    else reject('每个场景最多 128 个触发器');
  } else if (index < 0) reject('触发器已移除');
  else if (action === 'delete') list.splice(index, 1);
  else if (action === 'reset') list[index].fired = [];
  else reject('未知的触发器操作');
  return { action: 'scene.trigger', sceneId: scene.id, triggerId: id };
}

// Clip the complete segment against the open rectangle. A tangent or a move
// wholly inside cannot trigger a new entry, even when endpoints are waypoints.
function entry(a, b, r) {
  if (a.x > r.x1 && a.x < r.x2 && a.y > r.y1 && a.y < r.y2) return null;
  let start = 0, end = 1;
  for (const [from, to, min, max] of [[a.x,b.x,r.x1,r.x2], [a.y,b.y,r.y1,r.y2]]) {
    const speed = to - from;
    if (speed === 0) {
      if (from <= min || from >= max) return null;
      continue;
    }
    const first = (min - from) / speed, last = (max - from) / speed;
    start = Math.max(start, Math.min(first, last));
    end = Math.min(end, Math.max(first, last));
    if (!(start < end)) return null;
  }
  return start;
}

// Return a common segment and fraction. Use a point just inside the open
// rectangle so the normal entry predicate can apply effects exactly once.
export function firstPartyEntry(world, scene, records) {
  let stop;
  for (const {token, origin, route} of records) {
    const party = world.sceneRouting?.groups?.find(g => g.sceneId === scene.id && g.tokenIds?.includes(token.id));
    const actor = world.actors.find(a => a.id === token.actorId);
    if (!actor) continue;
    let start = origin;
    for (const [index, end] of route.entries()) {
      for (const trigger of scene.triggers || []) {
        if (!trigger.enabled) continue;
        const key = trigger.mode === 'party' ? 'party:' + (party?.id || actor.partyId || token.partyId || 'default')
          : trigger.mode === 'token' ? 'token:' + token.id : 'once';
        if (trigger.mode !== 'repeat' && trigger.fired.includes(key)) continue;
        const t = entry(start, end, trigger.rect);
        if (t == null || (stop && index+t >= stop.index+stop.t)) continue;
        stop = {index,t};
      }
      start = end;
    }
  }
  return stop;
}

function damage(actor, effect, context, notices) {
  let amount = effect.amount;
  const ruleset = context.ruleset;
  if (effect.save) {
    const spec = actorChecks(actor, ruleset, { effects: context.effects }).get(effect.save.replace(/(检定|豁免)$/u, '').toLowerCase());
    if (!spec) {
      notices.push({ text: '缺少' + effect.save + '检定，请主持人裁定' });
      return;
    }
    const roll = rollWithRules(spec.expression, { ...spec, ruleset, target: effect.dc, rng: context.rng });
    const passed = ['success', 'critical_success'].includes(roll.evaluation?.outcome);
    if (passed) amount = Math.floor(amount / 2);
    notices.push({ text: effect.save + (passed ? '成功，伤害减半' : '失败') });
  }
  if (amount) performActorOperation(actor, { type: 'health.damage', amount,
    damageType: ruleset?.health?.presentation?.operations?.damage?.defaultType || 'physical' }, { ruleset, effects: context.effects });
}

export function applyMovementTriggers(world, scene, motion, context) {
  if (!scene.triggers?.some(t => t.enabled)) return false;
  let hits = 0;
  for (const { tokenId, from, waypoints } of motion) {
    const token = scene.tokens.find(t => t.id === tokenId);
    const base = world.actors.find(a => a.id === token.actorId);
    if (!base) continue;
    const delta = token.actorLink === false ? normalizeActorDelta(base, token.actorDelta, { ruleset: context.ruleset }) : null;
    const actor = token.actorLink === false
      ? normalizeActorDocument(mergeActorDelta(base, delta), { ruleset: context.ruleset }) : base;
    let changed = false;
    let start = from;
    const seen = new Set();
    for (const point of waypoints) {
      const entries = [];
      for (const trigger of scene.triggers) {
        if (!trigger.enabled || seen.has(trigger.id)) continue;
        const t = entry(start, point, trigger.rect);
        if (t !== null) entries.push({ t, trigger });
      }
      start = point;
      entries.sort((a, b) => a.t - b.t);
      for (const { trigger } of entries) {
        seen.add(trigger.id);
        const group = world.sceneRouting?.groups?.find(g => g.sceneId === scene.id && g.tokenIds?.includes(tokenId));
        const key = trigger.mode === 'party' ? 'party:' + (group?.id || actor.partyId || token.partyId || 'default')
          : trigger.mode === 'token' ? 'token:' + tokenId : 'once';
        if (trigger.mode !== 'repeat') {
          if (trigger.fired.includes(key)) continue;
          trigger.fired.push(key);
        }
        hits++;
        const notices = [];
        for (const effect of trigger.effects) {
          if (effect.type === 'damage') {
            damage(actor, effect, { ...context, effects: resolveActorEffects(actor, world.statusDefinitions) }, notices);
            changed = true;
          } else if (effect.type === 'reveal') {
            const target = scene.tokens.find(t => t.id === effect.tokenId);
            if (target) {
              delete target.hidden;
              target.visibility = { mode: 'public', userIds: [] };
            }
          } else if (effect.type === 'door') {
            const state = (scene.featureStates ||= {})[safeId(effect.featureId)] ||= {};
            if (typeof effect.open === 'boolean') state.open = effect.open;
            if (typeof effect.locked === 'boolean') state.locked = effect.locked;
          } else if (effect.type === 'handout') notices.push({ text: effect.text });
          else if (effect.type === 'sound') notices.push({ cue: effect.cue });
        }
        if (notices.length) {
          const queue = scene.triggerNotices ||= [];
          for (const notice of notices) queue.push({ id: globalThis.crypto.randomUUID(), tokenId, ...notice });
          if (queue.length > 32) queue.splice(0, queue.length - 32);
        }
      }
    }
    if (changed && token.actorLink === false)
      token.actorDelta = createActorDelta(base, actor, { ruleset: context.ruleset, currentDelta: delta });
  }
  return hits > 0;
}
