import { executeActionPipeline } from './pipeline.js';
import { retainChat } from '../chat/model.js';
import { prepareReactions } from './reaction-window.js';
import { buildActionResolutionData, applyActionResolutionToState, revertActionResolutionInState,
  consumeCasterResourceInState, spendAttackCharges, formatActionSummaryText } from './resolution.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveTokenFloorId } from '../engine/floors.js';
import { bindWorldRules } from '../ruleset/context.js';

function fail(code, message) { throw Object.assign(new Error(message), { code }); }

export function previewSceneManeuver(state, payload, context) {
  return resolveSceneManeuver(state, { ...payload, action: 'resolve', resolutionId: 'preview' }, context, true);
}

export function applySceneManeuver(state, payload, context) {
  return resolveSceneManeuver(state, payload, context, false);
}

function resolveSceneManeuver(state, payload, context, preview) {
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const { source, ruleset, mapPackage, now = new Date().toISOString() } = context;
  const { action, sceneId, casterTokenId, targetTokenId, maneuver, resolutionId } = payload;
  if (!['gm','offline'].includes(source?.role)) fail('maneuver_gm_only','仅 GM 可直接结算战技');
  if (world.ruleset) bindWorldRules(world, ruleset);
  if (!scene || scene.id !== sceneId) fail('scene_content_conflict','当前场景已切换');
  if (typeof resolutionId !== 'string' || !resolutionId.trim() || resolutionId.length > 160)
    fail('invalid_resolution_id','请提供结算标识');
  const previous = state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === resolutionId)?.data;
  const result = { action:'scene.maneuver', resolutionId, sceneId };
  if (action === 'undo') {
    if (!previous?.directManeuver || previous.sceneId !== sceneId)
      fail('resolution_not_found','当前场景没有该战技记录');
    const reverted = revertActionResolutionInState(state, previous, { ruleset, now, mapPackage, revertedBy:source });
    const record = reverted.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
    record.data = reverted.resolution;
    record.text = formatActionSummaryText(record.data);
    return { ...reverted, result: { ...result, status:'reverted' } };
  }
  if (!preview && previous) fail('duplicate_resolution','本次战技已经结算');
  if (action !== 'resolve' || typeof maneuver !== 'string') fail('invalid_maneuver','战技无效');
  const casterToken = scene.tokens.find(token => token.id === casterTokenId);
  const targetToken = scene.tokens.find(token => token.id === targetTokenId);
  if (!mapPackage || !casterToken || !targetToken || casterToken === targetToken ||
      casterToken.placement !== 'map' || targetToken.placement !== 'map' ||
      resolveTokenFloorId(casterToken, mapPackage) !== resolveTokenFloorId(targetToken, mapPackage))
    fail('invalid_maneuver_target','请在当前楼层选择两个不同的棋子');
  const casterActor = resolveTokenActor(world, casterTokenId, { ruleset }).actor;
  const profile = ruleset?.combat?.maneuver?.(maneuver, casterActor);
  if (!profile) fail('invalid_maneuver','当前规则集不支持此战技');
  const protectionLedger = new Map();
  const pipeline = executeActionPipeline({ action:profile, casterToken, casterActor, origin:casterToken,
    scene, mapPackage, actorsById:new Map(world.actors.map(actor => [actor.id, actor])),
    explicitTargetIds:[targetTokenId], statusDefinitions:world.statusDefinitions, ruleset, rng:context.rng, context: { previewAttack: preview, protectionLedger } });
  if (pipeline.targets.length !== 1 || pipeline.targets[0].tokenId !== targetTokenId)
    fail('invalid_maneuver_target','战技目标不在触及范围内');
  if (preview) return { check: pipeline.targets[0].check, targetIds: [targetTokenId], gmNotes: [profile.description], errors: [] };
  const pending = world.settings?.combatResolutionMode === 'gm-review';
  const data = buildActionResolutionData(pipeline, { resolutionId, mode:pending ? 'gm-review' : 'auto', status:pending ? 'pending' : 'applied' });
  const paid = consumeCasterResourceInState(state, {casterTokenId,action:profile,ruleset});
  spendAttackCharges(paid, casterTokenId, protectionLedger, ruleset);
  Object.assign(data, { sceneId, directManeuver:true, resourceConsumed:paid.resourceConsumed });
  prepareReactions(paid.state, data, { ...context, force: payload.forceTurnAction === true });
  const sender = { id:source.userId || context.userId || 'offline', role:'gm', name:source.label || 'GM' };
  const applied = data.status === 'pending' ? { state:paid.state, resolution:data } :
    applyActionResolutionToState(paid.state, data, { ruleset, now, mapPackage, rng:context.rng,
    source:{ ...source, authoritativeAction:true }, resolvedBy:sender });
  const chat = applied.state.preferences.chatSystem ||= { schemaVersion:1, messages:[] };
  (chat.messages ||= []).push({ id:context.randomId?.() || globalThis.crypto.randomUUID(), type:'combat',
    sceneId: scene.id, channel: 'scene',
    text:formatActionSummaryText(applied.resolution), createdAt:now, sender, data:applied.resolution });
  retainChat(chat.messages);
  const { check, maneuver:outcome } = applied.resolution.targets[0];
  return { ...applied, result:{ ...result, status:applied.resolution.status, casterTokenId, targetTokenId, check, outcome } };
}
