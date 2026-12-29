import { resolveTokenActor } from '../token/actor.js';
import { canObserveCast } from '../vision/audience.js';
import { inspectTurnAction, spendTurnAction } from '../combat/action-budget.js';
import { isAlly } from './targeting.js';
import { validAttackResourceCost } from './attack-temporary-cost.js';
import { canReactToAttack, applyReactionDefense } from './reaction-defense.js';
import { inspectReactionOption, payReactionOption, rollReactionCheck } from './reaction-options.js';
import { applyActionResolutionToState, closeReactionWindow, formatActionSummaryText } from './resolution.js';

function fail(message, code = 'reaction_invalid') { throw Object.assign(new Error(message), { code }); }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (value, size = 160) => typeof value === 'string' && value && value.trim() === value && value.length <= size;
const validDC = value => Number.isSafeInteger(value) && value >= 0 && value <= 999;

// Replace just this actor's rules. A stale form must never overwrite another GM's edit.
export function replaceReactionCards(state, change, ctx) {
  const { ruleset, source } = ctx;
  if (!['gm', 'offline'].includes(source?.role)) fail('仅 GM 可配置反应卡', 'permission_denied');
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const { actorId, tokenId, before, cards } = change || {};
  const token = scene.tokens.find(t => t.id === tokenId && t.actorId === actorId);
  if (!token || change.sceneId !== scene.id || (token.actorLink !== false) !== change.actorLink ||
      !Array.isArray(cards) || cards.length > 64) fail('请核对当前场景、角色和反应卡数量');
  const saved = world.settings?.reactionCards || [];
  const prior = saved.filter(c => c.actorId === actorId);
  if (!same(before, prior)) fail('反应卡已变化，请重新打开设置');
  const next = saved.filter(c => c.actorId !== actorId);
  for (const item of cards) {
    const { id, trigger, sourceKey, acBonus, resourceCost, identifyDC, counterDC } = item || {};
    if (!key(id) || !key(sourceKey, 1024) || !['attack', 'spell'].includes(trigger) ||
        next.some(c => c.id === id || c.actorId === actorId && c.sourceKey === sourceKey && c.trigger === trigger))
      fail('重复或无效的反应卡');
    const card = { id, actorId, rulesetId: ruleset.id, sourceKey, trigger };
    if (trigger === 'attack') {
      if (!validDC(acBonus) || !acBonus) fail('请选择有效的防御加值');
      card.acBonus = acBonus;
    } else {
      if (!validDC(identifyDC) || !validDC(counterDC)) fail('检定 DC 应在 0 到 999 之间');
      Object.assign(card, { identifyDC, counterDC });
    }
    if (resourceCost != null) {
      if (!validAttackResourceCost(resourceCost) || !key(resourceCost.resourceId, 512)) fail('请检查反应消耗');
      card.resourceCost = structuredClone(resourceCost);
    }
    if (!prior.some(c => same(card, c))) {
      const row = inspectReactionOption(state, tokenId, card, ctx);
      if (!row || row.type === 'spell' && resourceCost) fail('来源已失效，法术反应须使用自己的施法来源');
    }
    next.push(card);
  }
  return next;
}

function candidates(state, data, ctx, trigger) {
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const caster = scene.tokens.find(t => t.id === data.caster?.tokenId);
  if (!caster) return [];
  const cards = world.settings.reactionCards.filter(c => c.trigger === trigger && c.rulesetId === ctx.ruleset?.id);
  if (!cards.length) return [];
  const actor = id => resolveTokenActor(world, id, { ruleset: ctx.ruleset })?.actor;
  const from = actor(caster.id);
  const entries = [];
  const tokens = trigger === 'attack'
    ? data.targets.map(t => scene.tokens.find(x => x.id === (t.tokenId || t.targetId))) : scene.tokens;
  for (const token of tokens) {
    if (token?.placement !== 'map' || token.id === caster.id || entries.some(e => e.tokenId === token.id)) continue;
    const { id: tokenId, actorId } = token;
    const available = cards.filter(c => c.actorId === actorId);
    if (!available.length || isAlly(from, actor(tokenId), caster, token)) continue;
    if (trigger === 'attack' ? !canReactToAttack(data, tokenId) : !canObserveCast(world, scene, token, caster, ctx)) continue;
    if (inspectTurnAction(state, tokenId, 'reaction', ctx)?.warning) continue;
    const options = available.filter(card => {
      const option = inspectReactionOption(state, tokenId, card, ctx);
      return option && !option.blocked;
    });
    if (!options.length) continue;
    const entry = { tokenId, actorId, actorLink: token.actorLink !== false, actorName: token.name || actor(tokenId)?.name || '',
      status: data.followMode && entries.length ? 'queued' : 'waiting',
      cardIds: options.map(c => c.id), cards: structuredClone(options) };
    const basis = trigger === 'attack' && data.targets.find(t => (t.tokenId || t.targetId) === tokenId)?.defenseBasis;
    if (basis) entry.defenseBasis = basis;
    entries.push(entry);
  }
  return entries;
}

// Called on a private transaction after validation and payment, before any
// HP, terrain or status change. There is only one roll and one combat record.
export function prepareReactions(state, data, ctx) {
  const world = state.preferences.worldV2;
  data.sceneId ||= world.activeSceneId;
  const cost = spendTurnAction(state, data.caster?.tokenId, ctx.turnKind || 'standard', ctx);
  if (cost) data.turnAction = cost;
  if (cost?.parentCast) data.parentCast = cost.parentCast;
  const trigger = data.quickSpell || data.action?.category === 'spell' ? 'spell' : 'attack';
  const entries = world.settings?.reactionCards?.length ? candidates(state, data, ctx, trigger) : [];
  for (const target of data.targets) delete target.defenseBasis;
  const caster = world.scenes.find(s => s.id === data.sceneId)?.tokens.find(t => t.id === data.caster?.tokenId);
  if (caster && data.caster) data.caster.actorLink = caster.actorLink !== false;
  if (!entries.length) return;
  data.status = 'pending';
  data.reactionWindow = { trigger, entries, casterLink: caster?.actorLink !== false };
}

export function applyReaction(original, payload, ctx) {
  const { sceneId, resolutionId, tokenId, decision, cardId } = payload;
  const { ruleset, source } = ctx;
  const world = original.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  if (scene?.id !== sceneId || !key(tokenId) || !key(resolutionId) || !['pass','identify','use'].includes(decision) ||
      !(['gm','offline'].includes(source?.role) || source?.role === 'player' && ctx.authorizedReactor === tokenId))
    fail('无法回应当前角色', 'reaction_forbidden');
  const msg = original.preferences.chatSystem?.messages?.find(m => m.type === 'combat' &&
    m.data?.kind === 'action-resolution' && m.data.sceneId === sceneId && m.data.resolutionId === resolutionId);
  const token = scene.tokens.find(t => t.id === tokenId);
  let data = structuredClone(msg?.data);
  const window = data?.reactionWindow;
  const entry = window?.entries.find(e => e.tokenId === tokenId);
  if (data?.status !== 'pending' || window?.closed || entry?.status !== 'waiting' ||
      !token || token.actorId !== entry.actorId || (token.actorLink !== false) !== entry.actorLink)
    fail('反应已结束或角色已变更', 'reaction_stale');
  if (data.groundIntent && data.mode === 'auto') {
    ctx.checkGroundControl?.(data);
    // A GM can turn on review while a player is deciding how to react.
    // Preserve their decision and keep the cast unpaid for explicit approval.
    if (world.settings?.combatResolutionMode === 'gm-review') {
      data.mode='gm-review';
      data.ground.requiresApproval=true;
    }
  }
  let state = original;
  if (decision === 'pass') entry.status = 'passed';
  else {
    const card = entry.cards?.find(c => c.id === cardId);
    const current = world.settings?.reactionCards?.find(c => c.id === cardId);
    if (!card || !same(card, current)) fail('反应卡已变化，可选其他反应或放弃');
    const row = inspectReactionOption(state, tokenId, card, ctx);
    if (!row || row.blocked) fail(row?.blocked || '反应来源不可用');
    const warning = inspectTurnAction(state, tokenId, 'reaction', ctx)?.warning;
    if (warning) fail(warning);
    if (decision === 'identify') {
      if (entry.identification || row.identifyBlocked) fail(row.identifyBlocked || '本次施法已经辨识过了');
      entry.identification = rollReactionCheck(state, tokenId, card, 'identify', ctx);
      if (entry.identification.success) entry.identifiedSpell = {
        name: data.action.name,
        ...(ruleset.combat?.isSupportedSpell?.(data.action.id, ruleset) && { id: data.action.id }),
        description: ruleset.combat?.recognizedSpellText?.(data.action.id, ruleset) || data.action.description || '',
      };
    } else {
      const paid = payReactionOption(state, tokenId, card, ctx);
      const turnAction = spendTurnAction(paid.state, tokenId, 'reaction', ctx);
      Object.assign(entry, { label: row.name, status: 'used', resourceConsumed: paid.resourceConsumed || null, turnAction });
      if (window.trigger === 'attack') {
        entry.acBonus = card.acBonus;
        data = applyReactionDefense(data, tokenId, card.acBonus);
      } else {
        entry.counterCheck = rollReactionCheck(state, tokenId, card, 'counter', ctx);
        if (entry.counterCheck.success) window.countered = true;
      }
      state = paid.state;
    }
  }
  const active = data.reactionWindow;
  if (data.followMode && decision !== 'identify') {
    for (const e of active.entries.filter(row => row.status === 'queued')) {
      if (canReactToAttack(data, e.tokenId)) { e.status = 'waiting'; break; }
      e.status = 'skipped';
    }
  }
  if (active.countered || !active.entries.some(e => e.status === 'waiting')) {
    closeReactionWindow(data);
    if (data.mode === 'auto') {
      ({ state, resolution: data } = applyActionResolutionToState(state, data, {
        ruleset, mapPackage: ctx.mapPackage, now: ctx.now, rng:ctx.rng, reaction:true,
        source: { ...source, authoritativeAction: true }, resolvedBy: msg.sender,
      }));
    }
  }
  if (state === original) state = structuredClone(state);
  const record = state.preferences.chatSystem.messages.find(m => m.id === msg.id);
  record.data = data;
  record.text = formatActionSummaryText(data);
  return { state, resolution: data, result: { action: 'scene.reaction', sceneId, resolutionId, status: data.status } };
}
