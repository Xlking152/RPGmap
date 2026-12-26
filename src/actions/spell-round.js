import { resolveActorEffects } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { rollSpell } from './spell-cast.js';
import { buildActionResolutionData, applyActionResolutionToState, formatActionSummaryText } from './resolution.js';
import { bindWorldRules } from '../ruleset/context.js';

const roundServices = Object.freeze({ resolveTokenActor, resolveActorEffects, rollSpell, commitTick });

export function dueSpellEffects(world, scene, combat, ruleset) {
  if (!ruleset?.combat?.dueSpellEffects) return [];
  bindWorldRules(world, ruleset);
  return ruleset.combat.dueSpellEffects(world, scene, combat, ruleset, roundServices);
}

export function applySpellRounds(state, due, context) {
  const { ruleset } = context;
  if (!ruleset?.combat?.applySpellRounds) return [];
  bindWorldRules(state.preferences.worldV2, ruleset);
  return ruleset.combat.applySpellRounds(state, due, context, roundServices);
}

export function stabilizeParticipant(state, combat, context) {
  const { ruleset } = context;
  if (!ruleset?.combat?.stabilizeParticipant) return;
  bindWorldRules(state.preferences.worldV2, ruleset);
  return ruleset.combat.stabilizeParticipant(state, combat, context, roundServices);
}

function commitTick(state, rolled, context, extra) {
  const { source, ruleset } = context;
  const now = String(context.now || new Date().toISOString());
  const world = state.preferences.worldV2;
  const sceneId = world.activeSceneId;
  const resolutionId = 'tick-' + globalThis.crypto.randomUUID();
  const mode = world.settings?.combatResolutionMode === 'gm-review' ? 'gm-review' : 'auto';
  const data = buildActionResolutionData(rolled, {
    resolutionId,
    mode,
    status: mode === 'auto' ? 'applied' : 'pending',
  });
  Object.assign(data, { sceneId, ...extra });
  const sender = { id: 'rules', role: 'gm', name: extra.stabilization ? '稳定检定' : '持续效果' };
  const applied =
    mode === 'auto'
      ? applyActionResolutionToState(state, data, {
          now,
          ruleset,
          source: { ...source, authoritativeAction: true },
          resolvedBy: sender,
        })
      : { state, resolution: data };
  Object.assign(state, applied.state);
  const chat = (state.preferences.chatSystem ||= { schemaVersion: 1, messages: [] });
  (chat.messages ||= []).push({
    id: globalThis.crypto.randomUUID(),
    type: 'combat',
    sceneId,
    channel: 'scene',
    createdAt: now,
    sender,
    text: formatActionSummaryText(applied.resolution),
    data: applied.resolution,
  });
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
  return resolutionId;
}
