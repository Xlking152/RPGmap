// The host has already rolled the attack. A reaction can take an existing hit
// away, but cannot create a hit out of a miss caused by concealment or a ward.
const ordinaryAc = new Set(['ac', 'meleeAc', 'rangedAc', 'flatFootedAc']);
const d20 = (check, confirm = false) => confirm
  ? check.confirmNatural ?? check.confirmRoll?.rolls?.[0]
  : check.natural ?? check.roll?.rolls?.[0];

function acAttack(check) {
  if (check?.kind !== 'attack' || !ordinaryAc.has(check.defenseStat) ||
      ['touch', 'ranged_touch'].includes(check.attackType)) return false;
  const die = d20(check);
  return Number.isFinite(check.targetValue) && Number.isFinite(check.total) &&
    Number.isInteger(die) && die >= 1 && die <= 20;
}

function checksFor(target) {
  return target.attackChecks?.length ? target.attackChecks : [target.check];
}

function reactionTarget(data, tokenId) {
  if (!tokenId || data?.kind !== 'action-resolution' || !Array.isArray(data.targets)) return;
  return data.targets.find(target => (target?.tokenId || target?.targetId) === tokenId &&
    !target.skipped && !target.immune && !target.maneuver && checksFor(target).some(acAttack));
}

// Eligibility is based on the type of attack, never on its hidden result.
export function canReactToAttack(data, tokenId) {
  return Boolean(reactionTarget(data, tokenId));
}

function meetsAc(die, total, ac) {
  return die !== 1 && (die === 20 || total >= ac);
}

function defendCheck(check, bonus) {
  if (!acAttack(check)) return check;
  const natural = d20(check);
  const targetValue = check.targetValue + bonus;
  const onTarget = meetsAc(natural, check.total, targetValue);
  const hit = check.hit && onTarget;
  const confirmation = d20(check, true);
  // Some effects confirm automatically. Compact records may have a zero
  // confirmTotal even though no confirmation die was ever rolled.
  const isCrit = Boolean(hit && check.isCrit && (confirmation == null ||
    meetsAc(confirmation, check.confirmTotal ?? check.confirmRoll?.total, targetValue)));
  const result = {
    ...check, targetValue, hit, isCrit, critConfirmed: isCrit,
    critMultiplier: isCrit ? check.critMultiplier : 1,
    damageMultiplier: hit ? 1 : 0,
    outcome: hit ? (isCrit ? 'critical_hit' : 'hit') : (natural === 1 ? 'critical_miss' : 'miss'),
  };
  if (!isCrit) delete result.criticalEffects;
  if (!hit) {
    delete result.riderSaves;
    delete result.manyshot;
  }
  if (!onTarget) {
    delete result.ride;
    delete result.concealment;
    if (natural === 1 || check.total < targetValue - 5) delete result.image;
    else if (result.image) result.image = { ...result.image, choice: 0 };
  }
  const versus = `${check.total} vs ${check.defenseLabel || 'AC'} ${targetValue}`;
  if (result.image) result.label = (onTarget ? '击中镜像' : '近失击破镜像') + ` · 剩余 ${result.image.before - 1}`;
  else if (!hit && onTarget) result.label = check.label;
  else if (!hit) result.label = natural === 1 ? '自然 1 · 未命中' : `未命中（${versus}）`;
  else if (isCrit) {
    const suffix = check.label?.match(/）( · .*)$/)?.[1] ?? '';
    result.label = `重击命中 ×${result.critMultiplier}（${versus}）${suffix}`;
  } else result.label = `命中（${check.critThreat ? '重击未确认 · ' : ''}${versus}）`;
  return result;
}

const triggered = (op, check) => op.trigger === 'always' ||
  (op.trigger === 'onCrit' ? check.isCrit : op.trigger !== 'onSaveFail' && check.hit);
const sum = rows => rows.reduce((n, row) => n + row.amount, 0);

function uncritical(segment) {
  segment.amount = segment.rawTotal;
  segment.critMultiplier = 1;
  delete segment.criticalDice;
  delete segment.criticalTotals;
  delete segment.criticalExtra;
  return segment;
}

function rebuildTriggers(rows, segments, applied, removed, excluded) {
  const labels = new Map();
  for (const segment of segments) {
    if (segment.source !== 'conditional') continue;
    const key = segment.conditionLabel;
    labels.set(key, (labels.get(key) || 0) + segment.amount);
  }
  return rows.filter(row => !excluded.has(row.label) || labels.has(row.label)).map(row => {
    const extraDamage = labels.get(row.label) || 0;
    labels.delete(row.label);
    return {
      ...row, extraDamage,
      appliedStatuses: row.appliedStatuses.filter(id => applied.some(op => op.statusId === id)),
      removedStatuses: row.removedStatuses.filter(id => removed.some(op => op.statusId === id)),
    };
  });
}

// Replay only the deterministic tail of the pipeline. No actor, weapon,
// rule callback or function is stored in a combat message. This transient
// closure is only invoked when a reaction is actually available.
export function attachDefenseReplay(row, {
  rawDamage, criticalOnly, mitigate, context, tactical, sight, statuses, beforeRiders, resolveRiders, defense,
}) {
  if (!acAttack(row.check)) return;
  Object.defineProperty(row, 'replayDefense', { value(bonus, ledger) {
    const check = defendCheck(row.check, bonus);
    const droppedCrit = row.check.isCrit && !check.isCrit;
    const excluded = new Set();
    const segments = [];
    for (let index = 0; index < rawDamage.length; index++) {
      const original = row.damageSegments[index];
      if (droppedCrit && criticalOnly.has(index)) {
        excluded.add(original.conditionLabel);
        continue;
      }
      if (!check.hit) continue;
      const segment = { ...original, ...rawDamage[index], originalIndex: index };
      for (const key of ['reduced', 'resisted', 'minimumDamage', 'protection', 'smite', 'bloodthirsty']) delete segment[key];
      segments.push(droppedCrit ? uncritical(segment) : segment);
    }
    // If the first damaging blow is blocked, its single-use mark belongs
    // to the next hit. The normal damage bonus already applies to both.
    const markKey = 'unspent-mark:' + row.tokenId;
    let tactics = tactical;
    if (!check.hit && row.check.hit && tactical?.smite) {
      const fx = statuses.find(fx => fx.id === tactical.smite.effectId);
      ledger.set(markKey, { mark: tactical.smite, bonus: fx?.source?.pool?.level || 0 });
    } else if (segments.length && ledger.has(markKey)) {
      const deferred = ledger.get(markKey);
      tactics = { ...tactical, smite: deferred.mark };
      const first = segments[0];
      first.statusDamageBonus = (first.statusDamageBonus || 0) + deferred.bonus;
      first.rawTotal += deferred.bonus;
      first.amount += deferred.bonus * first.critMultiplier;
      if (first.criticalTotals) first.criticalTotals = first.criticalTotals.map(n => n + deferred.bonus);
      ledger.delete(markKey);
    }
    if (!context.pairedArrow) replayProtection(check, row.check, sight, ledger);
    let applyStatuses = (droppedCrit && beforeRiders || row.applyStatuses).filter(op => triggered(op, check));
    const removeStatuses = row.removeStatuses.filter(op => triggered(op, check));
    const conditionalTriggers = rebuildTriggers(row.conditionalTriggers, segments, applyStatuses, removeStatuses, excluded);
    const mitigation = mitigate(check, segments, { ...context, protectionLedger: ledger }, tactics);
    const totalDamage = sum(segments);
    if (droppedCrit && check.hit && beforeRiders && resolveRiders) {
      // A rider tagged onHit can also require a confirmed critical. Let the
      // same rule filter it again using its original saving throw, if any.
      const saves = [...(check.riderSaves || [])];
      delete check.riderSaves;
      applyStatuses = structuredClone(applyStatuses);
      resolveRiders({
        effects: tactical.onHit, check, totalDamage, defense, applied: applyStatuses,
        save(ability, dc) {
          const saved = saves.find(s => s.ability === ability && s.dc === dc);
          return { ...saved, saveSucceeded: saved?.passed ?? true };
        },
        rng() { throw new Error('防御反应不能重新掷骰'); },
      });
    }
    return {
      ...row, ...mitigation, check, applyStatuses, removeStatuses, conditionalTriggers,
      damageSegments: segments, totalDamage,
    };
  } });
}

function replayProtection(check, original, sight, ledger) {
  // Near misses can still break one existing image. Respect the finite
  // shared pool across every strike without drawing a new image die.
  if (sight?.images) {
    const { id: effectId, source } = sight.images;
    const key = source.resolutionId + ':' + effectId;
    const before = ledger.get(key) ?? source.pool.remaining;
    const nearMiss = d20(check) !== 1 && d20(check) !== 20 &&
      check.total < check.targetValue && check.total >= check.targetValue - 5;
    if (before && (nearMiss || check.image)) {
      check.image = {
        effectId, resolutionId: source.resolutionId, before, amount: 1,
        choice: nearMiss ? 0 : original.image?.choice,
      };
      ledger.set(key, before - 1);
    } else delete check.image;
  }
}

// A d20 can change outcome at just a few AC thresholds. Keep deltas at
// these boundaries, not a duplicate attack log per bonus or any actor data.
const damageFields = [
  'amount', 'rawTotal', 'woundType', 'criticalTotals', 'criticalDice', 'criticalExtra',
  'critMultiplier', 'statusDamageBonus', 'protection', 'smite', 'resisted', 'reduced', 'minimumDamage',
];
const effects = ['conditionalTriggers', 'applyStatuses', 'removeStatuses', 'unresolvedDR'];

function changes(from, to, fields) {
  const patch = {};
  for (const key of fields) {
    if (from[key] === to[key] || JSON.stringify(from[key]) === JSON.stringify(to[key])) continue;
    patch[key] = to[key] ?? null;
  }
  return Object.keys(patch).length ? patch : null;
}

function buildBasis(row) {
  const limits = new Set();
  const add = n => { if (Number.isSafeInteger(n) && n > 0) limits.add(n); };
  const checks = checksFor(row);
  for (const check of checks) {
    if (!acAttack(check)) continue;
    if (![1, 20].includes(d20(check))) {
      add(check.total - check.targetValue + 1);
      add(check.total - check.targetValue + 6); // outside near-miss range
    }
    if (check.isCrit && d20(check, true) && d20(check, true) !== 20)
      add(check.confirmTotal - check.targetValue + 1);
  }
  const steps = [];
  let previous;
  for (const at of [...limits].sort((a, b) => a - b)) {
    const updated = row.replayDefense(at, new Map());
    const segments = updated.damageSegments.map(segment => {
      const index = segment.originalIndex;
      const patch = changes(row.damageSegments[index], segment, damageFields);
      return patch ? [index, patch] : index;
    });
    const extras = checksFor(updated).map((check, i) =>
      changes(defendCheck(checks[i], at), check, ['image', 'ride', 'riderSaves']));
    const delta = {
      segments,
      ...(extras.some(Boolean) && { extras }),
      ...(changes(row, updated, effects) || {}),
      ...(row.followThreshold && updated.totalDamage - (updated.nonlethalDamage || 0) < row.followThreshold &&
        { stopFollow: true }),
    };
    const key = JSON.stringify(delta);
    if (key !== previous) steps.push({ at, ...delta });
    previous = key;
  }
  return { steps };
}

export function installDefenseBasis(target, row) {
  if (!row.replayDefense) return;
  // Never included in ordinary messages, snapshots or acknowledgements.
  // The reaction coordinator explicitly moves this to its private entry.
  Object.defineProperty(target, 'defenseBasis', {
    configurable: true, enumerable: false, get: () => buildBasis(row),
  });
}

function applyFields(object, fields) {
  for (const [key, value] of Object.entries(fields || {})) {
    if (value === null) delete object[key];
    else object[key] = structuredClone(value);
  }
  return object;
}

function bothHandsHit(checks) {
  return ['main', 'off'].every(hand => checks.some(check => check.hand === hand && check.hit));
}

// An older rules package can supply the compact check and damage without
// exposing its per-strike replay. Never call it again or roll fresh dice.
function compactFallback(target, checks) {
  const hits = checks.filter(check => check.hit);
  const outcome = { hit: hits.length > 0, isCrit: hits.some(check => check.isCrit) };
  const original = checksFor(target);
  const hitIndices = original.flatMap((check, i) => check.hit ? [i] : []);
  target.damageSegments = (target.damageSegments || []).filter((segment, index, rows) => {
    const prefix = /^第\s*(\d+)\s*击/u.exec(segment.label);
    if (!prefix && original.some(check => check.hand) && segment.source === 'conditional') return bothHandsHit(checks);
    const strike = prefix ? Number(prefix[1]) - 1 : rows.length === hitIndices.length ? hitIndices[index] : 0;
    const check = checks[strike];
    if (!check?.hit) return false;
    if (!check.isCrit && (segment.critMultiplier > 1 || segment.criticalExtra)) {
      const reduction = (segment.reduced || 0) + (segment.resisted || 0) +
        (segment.reduced ? 0 : segment.protection?.amount || 0);
      uncritical(segment);
      segment.amount = Math.max(0, segment.amount - reduction);
      if (segment.reduced) segment.reduced = Math.min(segment.rawTotal, segment.reduced);
      if (segment.resisted) segment.resisted = Math.min(segment.rawTotal, segment.resisted);
      if (segment.protection) segment.protection.amount = Math.min(segment.rawTotal, segment.protection.amount);
    }
    return true;
  });
  for (const key of ['applyStatuses', 'removeStatuses']) target[key] = (target[key] || []).filter(op => triggered(op, outcome));
  target.conditionalTriggers = rebuildTriggers(target.conditionalTriggers || [], target.damageSegments,
    target.applyStatuses, target.removeStatuses, new Set());
}

function pruneFollow(data, target) {
  const index = data.targets.indexOf(target);
  const removed = new Set(data.targets.slice(index + 1)
    .filter(row => row.check?.kind === 'attack').map(row => row.tokenId || row.targetId));
  data.targets = data.targets.filter(row => !removed.has(row.tokenId || row.targetId));
  if (data.targeting?.targetIds) data.targeting.targetIds = data.targeting.targetIds.filter(id => !removed.has(id));
  if (data.followMode === 'finish' && index === 0) delete data.followRound;
}

export function applyReactionDefense(data, tokenId, acBonus) {
  const result = structuredClone(data);
  const target = reactionTarget(result, tokenId);
  if (!target || !Number.isSafeInteger(acBonus) || acBonus <= 0) return result;
  const basis = result.reactionWindow?.entries?.find(entry => entry.tokenId === tokenId)?.defenseBasis ??
    reactionTarget(data, tokenId)?.defenseBasis;
  const step = basis?.steps?.findLast(entry => entry.at <= acBonus);
  const original = checksFor(target);
  const checks = original.map(check => defendCheck(check, acBonus));
  if (step) {
    target.damageSegments = step.segments.map(delta => typeof delta === 'number'
      ? target.damageSegments[delta] : applyFields(target.damageSegments[delta[0]], delta[1]));
    for (const key of effects) if (Object.hasOwn(step, key)) applyFields(target, { [key]: step[key] });
    step.extras?.forEach((fields, index) => {
      const check = applyFields(checks[index], fields);
      if (check.image && !check.image.choice) check.label = '近失击破镜像 · 剩余 ' + (check.image.before - 1);
    });
  } else if (!basis && original.some((check, i) => check.hit !== checks[i].hit || check.isCrit !== checks[i].isCrit)) {
    compactFallback(target, checks);
  }
  if (target.attackChecks?.length) target.attackChecks = checks;
  target.check = checks[0];
  target.totalDamage = sum(target.damageSegments || []);
  target.woundBreakdown = { B: 0, L: 0, A: 0 };
  for (const segment of target.damageSegments || []) target.woundBreakdown[segment.woundType || 'L'] += segment.amount;
  target.primaryWoundType = target.damageSegments?.[0]?.woundType || 'L';
  if (target.woundBreakdown.B) target.nonlethalDamage = target.woundBreakdown.B;
  else delete target.nonlethalDamage;
  if (!checks.some(check => check.hit)) delete target.unresolvedDR;
  if (result.rendRound && !bothHandsHit(checks)) delete result.rendRound;
  if (result.followMode && (!target.check.hit || step?.stopFollow)) pruneFollow(result, target);
  return result;
}
