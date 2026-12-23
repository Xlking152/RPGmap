import { executeActionPipeline } from './pipeline.js';
import { buildActionResolutionData, applyActionResolutionToState, revertActionResolutionInState,
  formatActionSummaryText } from './resolution.js';
import { resolveTokenActor } from '../token/actor.js';
import { resolveTokenFloorId } from '../engine/floors.js';

function fail(code, message) { throw Object.assign(new Error(message), { code }); }

export function applySceneManeuver(state, payload, context) {
  const world = state.preferences.worldV2;
  const scene = world.scenes.find(s => s.id === world.activeSceneId);
  const { source, ruleset, mapPackage, now = new Date().toISOString() } = context;
  const { action, sceneId, casterTokenId, targetTokenId, maneuver, resolutionId } = payload;
  if (!['gm','offline'].includes(source?.role)) fail('maneuver_gm_only','仅 GM 可直接结算战技');
  if (!scene || scene.id !== sceneId) fail('scene_content_conflict','当前场景已切换');
  if (typeof resolutionId !== 'string' || !resolutionId.trim() || resolutionId.length > 160)
    fail('invalid_resolution_id','请提供结算标识');
  const previous = state.preferences.chatSystem?.messages?.find(m => m.data?.resolutionId === resolutionId)?.data;
  const result = { action:'scene.maneuver', resolutionId, sceneId };
  if (action === 'undo') {
    if (!previous?.directManeuver || previous.sceneId !== sceneId)
      fail('resolution_not_found','当前场景没有该战技记录');
    const reverted = revertActionResolutionInState(state, previous, { ruleset, now, revertedBy:source });
    const record = reverted.state.preferences.chatSystem.messages.find(m => m.data?.resolutionId === resolutionId);
    record.data = reverted.resolution;
    record.text = formatActionSummaryText(record.data);
    return { ...reverted, result: { ...result, status:'reverted' } };
  }
  if (previous) fail('duplicate_resolution','本次战技已经结算');
  if (action !== 'resolve' || typeof maneuver !== 'string') fail('invalid_maneuver','战技无效');
  const casterToken = scene.tokens.find(token => token.id === casterTokenId);
  const targetToken = scene.tokens.find(token => token.id === targetTokenId);
  if (!mapPackage || !casterToken || !targetToken || casterToken === targetToken ||
      casterToken.placement !== 'map' || targetToken.placement !== 'map' ||
      resolveTokenFloorId(casterToken, mapPackage) !== resolveTokenFloorId(targetToken, mapPackage))
    fail('invalid_maneuver_target','请在当前楼层选择两个不同的棋子');
  const casterActor = resolveTokenActor(world, casterTokenId, { ruleset }).actor;
  const profile = ruleset?.actions?.maneuverProfile?.({ id:'chm-combat-' + maneuver }, casterActor);
  if (!profile) fail('invalid_maneuver','当前规则集不支持此战技');
  const pipeline = executeActionPipeline({ action:profile, casterToken, casterActor, origin:casterToken,
    scene, mapPackage, actorsById:new Map(world.actors.map(actor => [actor.id, actor])),
    explicitTargetIds:[targetTokenId], statusDefinitions:world.statusDefinitions, ruleset, rng:context.rng });
  if (pipeline.targets.length !== 1 || pipeline.targets[0].tokenId !== targetTokenId)
    fail('invalid_maneuver_target','战技目标不在触及范围内');
  const data = buildActionResolutionData(pipeline, { resolutionId, mode:'auto', status:'applied' });
  Object.assign(data, { sceneId, directManeuver:true });
  const sender = { id:source.userId || context.userId || 'offline', role:'gm', name:source.label || 'GM' };
  const applied = applyActionResolutionToState(state, data, { ruleset, now, mapPackage,
    source:{ ...source, authoritativeAction:true }, resolvedBy:sender });
  const chat = applied.state.preferences.chatSystem ||= { schemaVersion:1, messages:[] };
  (chat.messages ||= []).push({ id:context.randomId?.() || globalThis.crypto.randomUUID(), type:'combat',
    sceneId: scene.id, channel: 'scene',
    text:formatActionSummaryText(applied.resolution), createdAt:now, sender, data:applied.resolution });
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
  const { check, maneuver:outcome } = applied.resolution.targets[0];
  return { ...applied, result:{ ...result, status:'applied', casterTokenId, targetTokenId, check, outcome } };
}
