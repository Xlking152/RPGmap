import { resolveActorEffects } from '../status/model.js';
import { resolveTokenActor } from '../token/actor.js';
import { energyOption } from '../rulesets/pf1e/metamagic.js';
import { rollDice } from '../dice/evaluator.js';
import { continuation, ongoingDefinition } from '../rulesets/pf1e/ongoing.js';
import { spellTags } from '../rulesets/pf1e/casting-benefits.js';
import { rollSpell } from './spell-cast.js';
import { buildActionResolutionData, applyActionResolutionToState, formatActionSummaryText } from './resolution.js';

// Read the *old* clocks, then apply results after normal expiration. A
// one-round condition inflicted by this tick must survive the new round.
export function dueSpellEffects(world, scene, combat, ruleset) {
  if (world.ruleset?.id !== 'pf1e' || ruleset?.id !== 'pf1e') return [];
  const participants = new Set(combat.combatants.map((t) => t.tokenId));
  const actors = new Map(world.actors.map((a) => [a.id, a]));
  const seen = new Set();
  const result = [];
  for (const token of scene.tokens) {
    if (!participants.has(token.id) || token.placement !== 'map') continue;
    const base = actors.get(token.actorId);
    if (!base || (token.actorLink !== false && seen.has(base.id))) continue;
    if (token.actorLink !== false) seen.add(base.id);
    const candidates = token.actorLink === false ? (token.actorDelta?.effects ?? base.effects) : base.effects;
    if (
      !candidates?.some((e) => e?.source?.pulse || ['pf1e-bleed', 'pf1e-bleeding-critical'].includes(e?.definitionId))
    )
      continue;
    const actor = resolveTokenActor(world, token.id, { ruleset })?.actor;
    for (const fx of actor?.effects || []) {
      if (fx.enabled === false || fx.duration?.remaining === 0) continue;
      if (['pf1e-bleed', 'pf1e-bleeding-critical'].includes(fx.definitionId)) {
        result.push({
          tokenId: token.id,
          actionId: fx.definitionId,
          resolutionId: fx.source?.resolutionId,
          profile: {
            formula: fx.definitionId === 'pf1e-bleed' ? String(fx.stacks) : 2 * fx.stacks + 'd6',
            damageType: '出血',
          },
          pulse: {},
          statusId: fx.definitionId,
          name: fx.definitionId === 'pf1e-bleed' ? '出血' : '流血重击',
        });
        continue;
      }
      if (!fx.source?.pulse) continue;
      const { pulse, actionId, resolutionId } = fx.source;
      if (
        typeof actionId !== 'string' ||
        !resolutionId ||
        !Number.isInteger(pulse.dc) ||
        pulse.dc < 0 ||
        pulse.dc > 1000
      )
        continue;
      const step = fx.duration ? 1 + Math.max(0, fx.duration.initial - fx.duration.remaining) : 1;
      const burning =
        ['fire', 'acid'].includes(pulse.burn) &&
        Number.isInteger(pulse.baseLevel) &&
        pulse.baseLevel > 0 &&
        pulse.baseLevel <= 9 &&
        fx.definitionId === 'pf1e-burn-' + pulse.burn;
      const profile = burning
        ? { formula: String(2 * pulse.baseLevel), damageType: pulse.burn === 'fire' ? '火焰' : '强酸' }
        : continuation(actionId, pulse.cl, step, pulse.choice);
      if (!profile || (!burning && ongoingDefinition(actionId, '', profile).id !== fx.definitionId)) continue;
      const name = world.statusDefinitions.find((d) => d.id === fx.definitionId)?.name;
      if (name)
        result.push({ tokenId: token.id, actionId, resolutionId, profile, pulse, statusId: fx.definitionId, name });
    }
  }
  return result;
}

export function applySpellRounds(state, due, context) {
  const { ruleset, rng } = context;
  const receipts = [];
  for (const { tokenId, name, actionId, resolutionId: parentCast, profile, pulse, statusId } of due) {
    const world = state.preferences.worldV2;
    const scene = world.scenes.find((s) => s.id === world.activeSceneId);
    const token = scene.tokens.find((t) => t.id === tokenId);
    const actor = resolveTokenActor(world, tokenId, { ruleset })?.actor;
    if (!actor || !token) continue;
    const casterToken = scene.tokens.find((t) => t.id === pulse.casterId);
    const casterActor = casterToken && resolveTokenActor(world, casterToken.id, { ruleset })?.actor;
    const live = resolveActorEffects(actor, world.statusDefinitions).filter((e) => e.enabled !== false);
    const defense = ruleset.actor.derive(actor, { effects: live }).defense;
    if (['pf1e-bleed', 'pf1e-bleeding-critical'].includes(actionId) && defense.immuneBleed) continue;
    const metamagic = Array.isArray(pulse.metamagic)
      ? pulse.metamagic.filter(
          (k) => energyOption(k) || ['empower', 'maximize', 'persistent', 'merciful'].includes(k)
        )
      : [];
    const action = {
      id: actionId,
      name,
      category: 'spell',
      targeting: { mode: 'single' },
      cost: { type: 'none' },
      check: profile.save
        ? { kind: 'save', saveAbility: profile.save, dc: pulse.dc, saveOutcome: profile.half ? 'half' : 'negates' }
        : { kind: 'none' },
      effects: {
        damage: profile.injury
          ? []
          : [
              {
                formula: profile.formula,
                damageType: profile.damageType,
                woundType: metamagic.includes('merciful') ? 'B' : profile.woundType || 'L',
              },
            ],
      },
    };
    const tags = [...spellTags(actionId)];
    const rolled = rollSpell(
      {
        action,
        casterToken,
        casterActor,
        ruleset,
        rng,
        scene,
        actorsById: new Map(world.actors.map((a) => [a.id, a])),
        statusDefinitions: world.statusDefinitions,
        context: { saveTags: tags, metamagic },
        resolvedTargets: { targets: [token], targetIds: [token.id] },
        defenseFor: () => ({ ...defense, live, active: new Set(live.map((f) => f.definitionId)) }),
      },
      { action, saveTags: tags, metamagic, injury: profile.injury }
    );
    const target = rolled.targets[0];
    if (!target.skipped && profile.endsOnSave && target.check.saveSucceeded) {
      target.removeStatuses.push({ statusId, trigger: 'always' });
    }
    if (!target.skipped && profile.statusId && !target.check.saveSucceeded) {
      const value =
        typeof profile.conditionRounds === 'string'
          ? rollDice(profile.conditionRounds, { rng }).total
          : profile.conditionRounds;
      target.applyStatuses.push({
        statusId: profile.statusId,
        stacks: 1,
        trigger: 'always',
        duration: { unit: 'rounds', value },
      });
    }
    receipts.push(
      commitTick(state, rolled, context, { quickSpell: true, parentCast, dc: pulse.dc, casterLevel: pulse.cl })
    );
  }
  return receipts;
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

// One Constitution check on entering a dying participant's turn. A linked
// actor sharing several tokens gets a single check. The roll is authoritative
// and uses the same approval and undo path as any other combat action.
export function stabilizeParticipant(state, combat, context) {
  const { ruleset, rng } = context;
  const world = state.preferences.worldV2;
  if (ruleset?.id !== 'pf1e' || world.ruleset?.id !== 'pf1e') return;
  const scene = world.scenes.find((s) => s.id === world.activeSceneId);
  const tokenId = combat.combatants[combat.turnIndex]?.tokenId;
  const token = scene.tokens.find((t) => t.id === tokenId);
  if (!token || token.placement !== 'map' || token.hidden) return;
  const linked = token.actorLink !== false;
  if (
    linked &&
    combat.turnIndex &&
    combat.combatants
      .slice(0, combat.turnIndex)
      .some((c) =>
        scene.tokens.some(
          (t) =>
            t.id === c.tokenId &&
            t.placement === 'map' &&
            !t.hidden &&
            t.actorLink !== false &&
            t.actorId === token.actorId
        )
      )
  )
    return;
  const base = world.actors.find((a) => a.id === token.actorId);
  if (!base) return;
  const raw = (!linked && token.actorDelta?.system?.runtime?.health) || base.system.runtime?.health;
  if (raw?.current >= 0 && !(base.effects?.length || token.actorDelta?.effects?.length)) return;
  const actor = resolveTokenActor(world, tokenId, { ruleset })?.actor;
  if (!actor) return;
  const effects = resolveActorEffects(actor, world.statusDefinitions);
  const { health } = ruleset.actor.derive(actor, { effects });
  if (!health.dying || !health.stabilize) return;
  const subject = linked ? 'actor:' + actor.id : 'token:' + token.id;
  if (
    state.preferences.chatSystem?.messages?.some(
      ({ data }) => data?.status === 'pending' && data.stabilization?.subject === subject && data.sceneId === scene.id
    )
  )
    return;
  const { dc, modifier } = health.stabilize;
  const ongoing = effects.some(
    (f) =>
      f.enabled !== false && (['pf1e-bleed', 'pf1e-bleeding-critical'].includes(f.definitionId) || f.source?.pulse)
  );
  const roll = ongoing ? null : rollDice('1d20', { rng });
  const natural = roll?.total;
  const total = roll ? natural + modifier : null;
  const success = !ongoing && (natural === 20 || total >= dc);
  const label =
    (ongoing ? '持续伤害中' : `体质 ${natural}${modifier < 0 ? '' : '+'}${modifier} = ${total} 对 DC ${dc}`) +
    (success ? '，伤势稳定' : '，失去 1 HP');
  const name = token.name || actor.name;
  const target = {
    targetId: tokenId,
    tokenId,
    actorId: actor.id,
    targetName: name,
    actorLink: linked,
    check: {
      kind: 'ability',
      dc,
      modifier,
      total,
      natural,
      roll,
      label,
      hit: success,
      outcome: success ? 'success' : 'failure',
    },
    totalDamage: success ? 0 : 1,
    primaryWoundType: 'L',
    applyStatuses: success ? [{ statusId: 'pf1e-stabilized', trigger: 'always', stacks: 1 }] : [],
  };
  return commitTick(
    state,
    {
      action: {
        id: 'pf1e-stabilize-check',
        name: '稳定伤势检定',
        category: 'ability',
        targeting: { mode: 'self' },
        check: { kind: 'ability' },
      },
      caster: { tokenId, actorId: actor.id, name },
      targets: [target],
      targeting: { mode: 'self', targetIds: [tokenId] },
    },
    context,
    { activeCard: true, stabilization: { subject, current: health.current } }
  );
}
