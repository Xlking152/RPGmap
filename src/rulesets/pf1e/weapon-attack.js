import { rollDice } from '../../dice/evaluator.js';
import { sequenceAttacks } from './attack-series.js';
import { availableOffhands } from './attack-options.js';
import { normalizeActionDefinition } from '../../actions/model.js';

function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

// The desktop and MCP both use the actor's saved action and the same check and damage stages.
// Previews must not roll, spend ammunition or apply effects.
export function planWeapon(state, payload, context, host) {
  const { sceneFor, resolveTokenFloorId, resolveTokenActor, resolvePrimaryWeaponAction,
    isWeaponAction, derive, inspectActionResourceCost, executeActionPipeline } = host;
  const { ruleset, mapPackage } = context;
  const { world, scene } = sceneFor(state, payload, context);
  const {
    casterTokenId,
    targetTokenId,
    actionId,
    fullAttack = false,
    hand,
    targetInMelee = false,
    flanking = false,
  } = payload;
  if (
    typeof fullAttack !== 'boolean' ||
    typeof targetInMelee !== 'boolean' ||
    typeof flanking !== 'boolean' ||
    [
      'flurry',
      'opportunity',
      'duel',
      'surprise',
      'vitalStrike',
      'lethalUnarmed',
      'nonlethal',
      'singleAdjacent',
      'movingOpportunity',
    ].some((k) => payload[k] !== undefined && typeof payload[k] !== 'boolean') ||
    (hand !== undefined && !['main', 'two', 'off'].includes(hand))
  )
    fail('invalid_weapon_options', '无效的武器选项');
  const casterToken = scene.tokens.find((t) => t.id === casterTokenId);
  const targetToken = scene.tokens.find((t) => t.id === targetTokenId);
  if (
    !mapPackage ||
    !casterToken ||
    !targetToken ||
    casterToken === targetToken ||
    casterToken.placement !== 'map' ||
    targetToken.placement !== 'map' ||
    !world.actors.some(actor => actor.id === casterToken.actorId) ||
    !world.actors.some(actor => actor.id === targetToken.actorId) ||
    resolveTokenFloorId(casterToken, mapPackage) !== resolveTokenFloorId(targetToken, mapPackage)
  ) {
    fail('invalid_weapon_target', '选择当前场景、同一楼层的两个不同棋子');
  }
  const casterActor = resolveTokenActor(world, casterTokenId, { ruleset }).actor;
  const targetActor = resolveTokenActor(world, targetTokenId, { ruleset }).actor;
  const options = { ruleset, worldSettings: world.settings };
  const selected = payload.weaponRef !== undefined;
  let saved;
  if (selected) {
    // Resolve by inventory identity before the catalogue action ID. Two bows
    // can share training bonuses but draw from different quivers.
    saved = host.resolveAttackWeapon?.(casterActor, payload.weaponRef, options)?.action;
    if (!saved || saved.id !== actionId) fail('unknown_weapon', '本次武器已失效，请重新选择');
  } else if (context.validatedOffhand) {
    saved = availableOffhands(context.validatedOffhand, casterActor).find(entry => entry.id === actionId);
    if (!saved) fail('invalid_weapon_options', '请为副手选择唯一可用、无独立消耗的已学武器动作');
  } else {
    // Legacy requests prefer the equipped weapon to the learned action.
    const primary = resolvePrimaryWeaponAction(casterActor, options);
    saved = primary.id === actionId ? primary : casterActor?.system?.actions?.find((a) => a.id === actionId);
  }
  if (!saved) fail('unknown_weapon', '没有匹配的已学或主武器动作，请重新读取角色卡');
  if (
    !isWeaponAction(saved) ||
    ruleset.actions.maneuverProfile?.(saved, casterActor) ||
    ruleset.actor.ruleCards?.pack?.active.fromAction(saved)?.type === 'ability'
  ) {
    fail('unsupported_weapon', '请选择已学单体近战或远程伤害动作，混合状态、法术、地形与战技须走相应入口');
  }
  const action = normalizeActionDefinition(saved);
  if (hand && action.check.attackType !== 'melee') fail('invalid_weapon_options', '持用方式只适用于近战');
  if (flanking && action.check.attackType !== 'melee') fail('invalid_weapon_options', '夹击只适用于近战');
  if (
    payload.movementSquare !== undefined &&
    (!payload.movingOpportunity || !Number.isSafeInteger(payload.movementSquare) || payload.movementSquare < 1)
  )
    fail('invalid_weapon_options', '移动格数只用于移动引发的借机，请填正整数');
  if (
    payload.mounted !== undefined &&
    (action.check.attackType !== 'ranged' || !['double', 'run'].includes(payload.mounted))
  )
    fail('invalid_weapon_options', '骑乘射击须选择远程武器和对应的移动方式');
  if (payload.nonlethal && (payload.lethalUnarmed || action.check.attackType !== 'melee'))
    fail('invalid_weapon_options', '非致命攻击须使用近战武器且不能与致命徒手并用');
  if (targetInMelee && action.check.attackType !== 'ranged') fail('invalid_weapon_options', '射入近战只适用于远程');
  const { powerAttack, deadlyAim } = payload;
  if (
    powerAttack !== undefined &&
    (typeof powerAttack !== 'boolean' ||
      action.check.attackType !== 'melee' ||
      (powerAttack === false && actionId === 'pf1e-power-attack'))
  ) {
    fail('invalid_weapon_options', '猛力攻击仅适用于近战。关闭时请选择普通武器动作');
  }
  if (deadlyAim !== undefined && (typeof deadlyAim !== 'boolean' || action.check.attackType !== 'ranged')) {
    fail('invalid_weapon_options', '致命瞄准仅适用于远程武器攻击');
  }
  const derived = derive(world, casterToken, casterActor, ruleset);
  const { combat, abilities } = derived;
  const { defense, health } = derive(world, targetToken, targetActor, ruleset);
  if (fullAttack && combat.limitedActions) fail('limited_actions', '缓慢或恍惚中，不能进行全回合攻击');
  if (fullAttack && payload.opportunity) fail('invalid_weapon_options', '借机攻击不能与全回合攻击同时使用');
  let off;
  if (payload.offhandActionId !== undefined) {
    if (!fullAttack || typeof payload.offhandActionId !== 'string' || !payload.offhandActionId.trim())
      fail('invalid_weapon_options', '请为双持全回合攻击选择副手武器');
    off = planWeapon(
      state,
      {
        action: payload.action,
        sceneId: payload.sceneId,
        casterTokenId,
        targetTokenId,
        actionId: payload.offhandActionId,
        criticalFeats: payload.criticalFeats,
        hand: 'off',
        powerAttack,
        flanking,
        nonlethal: payload.nonlethal,
        singleAdjacent: payload.singleAdjacent,
        duel: payload.duel,
        surprise: payload.surprise,
      },
      selected ? { ...context, validatedOffhand: action } : context, host
    );
    if (off.preview.resource || !['action', 'none'].includes(off.input.action.cost.type))
      fail('invalid_weapon_options', '副手需使用无独立消耗的近战武器');
  }
  if (selected) {
    const { action: request, sceneId, casterTokenId, targetTokenId, actionId, weaponRef,
      resolutionId, previewRevision, followMode, followTargets, fullAttack = false, ...modifiers } = payload;
    const reason = ruleset.combat.validateAttackOptions({
      action, actor: casterActor, derived, modifiers, fullAttack, secondary: off?.input.action,
    });
    if (reason) fail('invalid_weapon_options', reason);
  }
  const {
    offsets,
    secondary,
    canRend,
    manyshot,
    notes = [],
  } = ruleset.actions.weaponSeries(action, casterActor, combat, { ...payload, secondary: off?.input.action });
  const battle = state.preferences.combatSystem?.combat;
  const round = battle?.state === 'active' ? battle.id + ':' + battle.round : null;
  const used =
    round &&
    state.preferences.chatSystem?.messages?.some(
      (m) =>
        m.data?.rendRound === round &&
        m.data.sceneId === scene.id &&
        m.data.caster?.tokenId === casterTokenId &&
        ['applied', 'pending'].includes(m.data.status)
    );
  const rend = canRend && !used ? { bonus: Math.floor(abilities.str.mod * 1.5), round } : null;
  if (canRend) notes.push(used ? '双武器撕裂 · 本轮已用' : '双武器撕裂 · 两手均命中时触发');
  const attacks = offsets.length + Number(!!manyshot);
  if (fullAttack && (hand === 'off' || action.cost?.type === 'resource')) {
    fail('unsupported_full_attack', '副手连击和带独立资源消耗的全回合攻击需 GM 裁定');
  }
  const single = inspectActionResourceCost(action, casterActor, { ruleset, worldSettings: world.settings });
  const perShotOverride = single?.type === 'ammo' ? single.amount * attacks : null;
  const resource = inspectActionResourceCost(action, casterActor, {
    ruleset,
    worldSettings: world.settings,
    perShotOverride,
  });
  const input = {
    action,
    casterActor,
    casterToken,
    origin: casterToken,
    explicitTargetIds: [targetTokenId],
    scene,
    mapPackage,
    actorsById: new Map(world.actors.map((actor) => [actor.id, actor])),
    statusDefinitions: world.statusDefinitions,
    ruleset,
    terrainEnabled: false,
    situationalModifiers: {
      hand,
      powerAttack,
      deadlyAim,
      targetInMelee,
      flanking,
      nonlethal: payload.nonlethal,
      singleAdjacent: payload.singleAdjacent,
      mounted: payload.mounted,
      movementSquare: payload.movementSquare,
      criticalFeats: payload.criticalFeats,
      vitalStrike: payload.vitalStrike,
      lethalUnarmed: payload.lethalUnarmed,
      movingOpportunity: payload.movingOpportunity,
      opportunity: payload.opportunity,
      duel: payload.duel,
      surprise: payload.surprise,
      weaponDamageType: payload.weaponDamageType,
    },
  };
  const preview = executeActionPipeline({
    ...input,
    context: { previewAttack: true, fullAttack, protectionLedger: new Map() },
  }).targets[0];
  if (preview?.tokenId !== targetTokenId) fail('invalid_weapon_target', '目标超出动作范围或被友方过滤');
  const errors = [];
  if (resource?.blocked) errors.push(resource.label);
  else if (resource?.sufficient === false)
    errors.push(`${resource.label}不足，需 ${resource.amount}，现有 ${resource.current}`);
  const { dr, resistances } = defense;
  const choices = ruleset.actions.weaponDamageTypes?.(action) || [];
  const { series, attackBonuses } = sequenceAttacks({ offsets, secondary }, preview, off?.preview);
  return {
    input,
    series,
    off,
    rend,
    manyshot,
    perShotOverride,
    health,
    targetToken,
    follow: planFollow({ host, state, context, payload, action, casterActor, scene, round, targetToken }),
    preview: {
      ...(off && {
        offhand: { actionId: off.input.action.id, name: off.input.action.name, damage: off.preview.damage },
        attackHands: series.map((s) => (s.off ? 'off' : 'main')),
      }),
      ...(manyshot && { manyshot: true, projectiles: attacks }),
      ...(payload.flurry && { flurry: true }),
      sceneId: scene.id,
      casterTokenId,
      targetTokenId,
      actionId,
      actionName: action.name,
      fullAttack,
      ...(choices.length ? { weaponDamageTypes: choices, weaponDamageType: preview.damage[0].damageType } : {}),
      ...(saved._weaponItemId ? { weaponItemId: saved._weaponItemId } : {}),
      targetName: preview.targetName,
      meters: preview.meters,
      rangeMeters: ruleset.actions.weaponRange?.(action, casterActor) ?? action.rangeMeters,
      check: preview.check,
      attackBonuses,
      damage: preview.damage,
      tacticalSources: preview.tacticalSources,
      tacticalNotes: [...preview.tacticalNotes, ...notes],
      defense: { dr, resistances },
      resource,
      errors,
    },
  };
}

function mergeApplications(rows) {
  const merged = new Map();
  for (const op of rows.flatMap((r) => r.applyStatuses || [])) {
    const existing = merged.get(op.statusId);
    if (!existing) merged.set(op.statusId, structuredClone(op));
    else if (op.statusId === 'pf1e-bleeding-critical') existing.stacks += op.stacks;
    else if (!existing.indefinite) {
      if (op.note === '恶心重击' && existing.duration) existing.duration.value += op.duration.value;
      else if (op.indefinite || (op.duration?.value || 0) > (existing.duration?.value || 0)) {
        merged.set(op.statusId, structuredClone(op));
      }
    }
  }
  return [...merged.values()];
}

function combineStrikes(results) {
  const first = results[0];
  if (results.length < 2) return first;
  // Each hit has already applied DR, energy resistance, critical rolls and minimum damage.
  const rows = results.map((p) => p.targets[0]);
  const sum = (key) => rows.reduce((n, row) => n + (row[key] || 0), 0);
  const target = {
    ...rows[0],
    attackChecks: rows.map((row) => row.check),
    applyStatuses: mergeApplications(rows),
    damageSegments: rows.flatMap((t, i) =>
      t.damageSegments.map((seg) => ({ ...seg, label: `第 ${i + 1} 击 · ${seg.label}` }))
    ),
    woundBreakdown: Object.fromEntries(
      ['B', 'L', 'A'].map((k) => [k, rows.reduce((n, t) => n + t.woundBreakdown[k], 0)])
    ),
    conditionalTriggers: rows.flatMap((t) => t.conditionalTriggers),
    totalDamage: sum('totalDamage'),
    nonlethalDamage: sum('nonlethalDamage'),
    unresolvedDR: [...new Set(rows.flatMap((t) => t.unresolvedDR || []))],
  };
  // The compact report merges attack statuses and damage. Retain the
  // original association just until the host prepares a defensive reaction.
  if (rows.every(row => row.replayDefense)) {
    Object.defineProperty(target, 'replayDefense', { value(bonus, ledger) {
      let offset = 0;
      const strikes = rows.map(row => {
        const replay = row.replayDefense(bonus, ledger);
        for (const segment of replay.damageSegments) segment.originalIndex += offset;
        offset += row.damageSegments.length;
        return { targets: [replay] };
      });
      const changed = combineStrikes(strikes).targets[0];
      if (!target.attackChecks) delete changed.attackChecks; // two arrows, one attack roll
      if (target.damageSegments.length > offset &&
          ['main', 'off'].every(hand => changed.attackChecks?.some(check => check.hit && check.hand === hand))) {
        const rend = target.damageSegments[offset];
        changed.damageSegments.push({ ...rend, originalIndex: offset });
        changed.totalDamage += rend.amount;
      }
      changed.removeStatuses = [...new Map(strikes.flatMap(s => s.targets[0].removeStatuses || [])
        .map(op => [op.statusId, op])).values()];
      return changed;
    } });
  }
  const self = results.flatMap((r) => r.targets.slice(1));
  return {
    ...first,
    targets: [target, ...(self.length ? [{ ...self[0], applyStatuses: mergeApplications(self) }] : [])],
  };
}

export function rollWeapon({ input, series, off, rend, manyshot, preview, follow, health },
  { rng }, { executeActionPipeline }) {
  const protectionLedger = new Map();
  const strikes = [];
  for (const { penalty: iterativePenalty, off: second } of series) {
    const current = second ? off.input : input;
    const attackContext = { iterativePenalty, fullAttack: preview.fullAttack, protectionLedger };
    const run = (extra) =>
      executeActionPipeline({ ...current, context: { ...attackContext, ...extra }, rng });
    const strike = run();
    const first = strike.targets[0];
    if (off) {
      first.check.hand = second ? 'off' : 'main';
      first.check.weaponName = current.action.name;
      for (const seg of first.damageSegments) seg.label = (second ? '副手' : '主手') + ' · ' + seg.label;
    }
    if (manyshot && !strikes.length && first.check.hit) {
      const arrow = run({ pairedArrow: first.check }).targets[0];
      const both = combineStrikes([strike, { targets: [arrow] }]).targets[0];
      delete both.attackChecks;
      both.damageSegments.forEach((seg) => {
        seg.label = seg.label.replace(/^第 (\d+) 击/, '第 $1 箭');
      });
      both.check.manyshot = true;
      strike.targets[0] = both;
    }
    strikes.push(strike);
  }
  const pipeline = combineStrikes(strikes);
  if (follow) applyFollow(pipeline, follow, input, health, rng, protectionLedger, executeActionPipeline);
  const target = pipeline.targets[0];
  const rending = rend && ['main', 'off'].every((hand) => target.attackChecks.some((c) => c.hit && c.hand === hand));
  if (rending) {
    const formula = '1d10' + (rend.bonus < 0 ? '' : '+') + rend.bonus;
    const roll = rollDice(formula, { rng });
    const amount = Math.max(0, roll.total);
    target.damageSegments.push({
      label: '双武器撕裂',
      formula,
      roll,
      damageType: '撕裂',
      woundType: 'L',
      amount,
      source: 'conditional',
    });
    target.totalDamage += amount;
    target.woundBreakdown.L += amount;
  }
  return { pipeline, protectionLedger, rending };
}

function planFollow({ host, state, context, payload, action, casterActor, scene, round, targetToken }) {
  const { followMode, followTargets, fullAttack, opportunity, vitalStrike, hand, casterTokenId } = payload;
  if (followMode === undefined && followTargets === undefined) return null;
  const invalid = (message) => fail('invalid_weapon_options', message);
  const choice = context.ruleset.actions.followOptions(casterActor, action).find((o) => o.id === followMode);
  if (!choice || fullAttack || opportunity || vitalStrike || hand === 'off')
    invalid('请选择已启用的连斩专长并使用主手近战攻击');
  if (
    !Array.isArray(followTargets) ||
    !followTargets.length ||
    followTargets.length >= choice.max ||
    followTargets.some((id) => typeof id !== 'string' || !id || id.length > 160) ||
    new Set([casterTokenId, targetToken.id, ...followTargets]).size !== followTargets.length + 2
  )
    invalid(`请按攻击顺序选择 2 至 ${choice.max} 名不同的敌人`);
  if (
    choice.once &&
    round &&
    state.preferences.chatSystem?.messages?.some(
      ({ data }) =>
        data?.followMode === followMode &&
        data.followRound === round &&
        data.sceneId === scene.id &&
        data.caster?.tokenId === casterTokenId &&
        ['applied', 'pending'].includes(data.status)
    )
  )
    invalid(choice.label + ' 本轮已用');
  const identities = new Set();
  function unique(token) {
    if (token.actorLink === false) return;
    if (identities.has(token.actorId)) invalid('连斩中不能重复攻击关联同一角色的棋子');
    identities.add(token.actorId);
  }
  let previous = targetToken;
  unique(scene.tokens.find((t) => t.id === casterTokenId));
  unique(previous);
  const ordered = followTargets.map((targetTokenId) => {
    const next = planWeapon(
      state,
      { ...payload, followMode: undefined, followTargets: undefined, targetTokenId },
      { ...context, validatedFollow: true }, host
    );
    const token = next.targetToken;
    unique(token);
    if (followMode === 'cleave') {
      // Corner-adjacent 5-foot squares count as adjacent. Use the actual
      // footprint for larger combatants and 5 feet for a standard square.
      const gap =
        Math.max(Math.abs(previous.x - token.x), Math.abs(previous.y - token.y)) * context.mapPackage.metersPerUnit;
      const touch =
        (Math.max(1.5, Number(previous.diameterMeters) || 0) + Math.max(1.5, Number(token.diameterMeters) || 0)) / 2;
      if (gap > touch + 1e-6) invalid('顺势斩的后续目标必须与前一目标相邻');
    }
    previous = token;
    return next;
  });
  return { ...choice, ordered, round };
}

function applyFollow(pipeline, follow, input, health, rng, protectionLedger, executeActionPipeline) {
  const cleave = follow.id === 'cleave';
  follow.used = cleave;
  for (const next of follow.ordered) {
    const last = pipeline.targets.at(-1);
    if (!last.check.hit) break;
    if (
      !cleave &&
      !(health.current > 0 && last.totalDamage - (last.nonlethalDamage || 0) >= health.current + (health.temp || 0))
    )
      break;
    if (!cleave) Object.defineProperty(last, 'followThreshold', { value: health.current + (health.temp || 0) });
    follow.used = true;
    const result = executeActionPipeline({ ...next.input, context: { protectionLedger }, rng });
    pipeline.targets.push(result.targets[0]);
    health = next.health;
  }
  pipeline.targeting.targetIds = pipeline.targets.map((t) => t.tokenId);
  if (cleave) {
    const token = input.casterToken;
    const self = pipeline.targets.find((t) => t.tokenId === token.id);
    if (self)
      self.applyStatuses.push({
        statusId: 'pf1e-cleave',
        stacks: 1,
        trigger: 'always',
        duration: { unit: 'rounds', value: 1 },
      });
    else
      pipeline.targets.push({
        tokenId: token.id,
        targetId: token.id,
        actorId: token.actorId,
        actorLink: token.actorLink !== false,
        targetName: token.name || input.casterActor.name,
        check: { kind: 'none', label: follow.label + ' · AC −2' },
        applyStatuses: [
          { statusId: 'pf1e-cleave', stacks: 1, trigger: 'always', duration: { unit: 'rounds', value: 1 } },
        ],
      });
  }
}
