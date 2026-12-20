const clone = structuredClone;

export const MAX_LEVEL_HISTORY = 40;

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function cleanText(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function nonNegInt(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : fallback;
}

function intOr(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function resolveProgressionAdapter(ruleset) {
  const adapter = ruleset?.progression;
  if (adapter && adapter.supported === true) {
    return adapter;
  }
  return null;
}

function normalizeAuditEntry(raw) {
  const src = plainObject(raw);
  const chosenFeats = Array.isArray(src.chosenFeats)
    ? src.chosenFeats.map(item => (typeof item === 'string' ? item.trim() : cleanText(item?.id || item?.name))).filter(Boolean)
    : [];
  const chosenFeatures = Array.isArray(src.chosenFeatures)
    ? src.chosenFeatures.map(item => (typeof item === 'string' ? item.trim() : cleanText(item?.id || item?.name))).filter(Boolean)
    : [];
  const skillRanksDelta = {};
  for (const [k, v] of Object.entries(plainObject(src.skillRanksDelta))) {
    const delta = intOr(v, 0);
    if (k && delta !== 0) skillRanksDelta[k] = delta;
  }
  const spellSlotsDelta = {};
  for (const [k, v] of Object.entries(plainObject(src.spellSlotsDelta))) {
    const delta = intOr(v, 0);
    if (k && delta !== 0) spellSlotsDelta[k] = delta;
  }
  return {
    id: cleanText(src.id, `lvl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`),
    totalLevel: nonNegInt(src.totalLevel, 1),
    classId: cleanText(src.classId),
    className: cleanText(src.className),
    classLevel: nonNegInt(src.classLevel, 1),
    archetypeId: cleanText(src.archetypeId) || null,
    hpGain: intOr(src.hpGain, 0),
    abilityBump: cleanText(src.abilityBump) || null,
    chosenFeats,
    chosenFeatures,
    skillRanksDelta,
    spellSlotsDelta,
    timestamp: cleanText(src.timestamp, new Date().toISOString()),
    ...(plainObject(src.meta) && Object.keys(plainObject(src.meta)).length ? { meta: clone(plainObject(src.meta)) } : {}),
  };
}

export function normalizeProgressionState(raw, fallbackTrack = 'medium') {
  const src = plainObject(raw);
  const track = cleanText(src.track, fallbackTrack) || fallbackTrack;
  const history = Array.isArray(src.levelHistory)
    ? src.levelHistory.slice(-MAX_LEVEL_HISTORY).map(normalizeAuditEntry)
    : [];
  return {
    xp: nonNegInt(src.xp, 0),
    track,
    ...(nonNegInt(src.milestoneLevels, 0) > 0 ? { milestoneLevels: nonNegInt(src.milestoneLevels, 0) } : {}),
    levelHistory: history,
  };
}

export function getActorProgressionSummary(actor, ruleset) {
  const adapter = resolveProgressionAdapter(ruleset);
  const rawProg = normalizeProgressionState(actor?.system?.progression);
  if (!adapter) {
    return {
      supported: false,
      xp: rawProg.xp,
      currentLevel: nonNegInt(actor?.system?.identity?.level, 0),
      nextLevelXp: null,
      prevLevelXp: 0,
      pendingLevels: 0,
      track: rawProg.track,
      canLevelUp: false,
      canRevert: false,
      historyCount: rawProg.levelHistory.length,
    };
  }
  const status = adapter.resolveXpStatus(actor);
  return {
    supported: true,
    ...status,
    track: cleanText(status?.track, rawProg.track),
    canRevert: rawProg.levelHistory.length > 0,
    historyCount: rawProg.levelHistory.length,
  };
}

export function awardActorXp(actor, payload = {}, ruleset = null) {
  if (!actor || typeof actor !== 'object') {
    return { ok: false, changed: false, blocked: 'invalid_actor', error: '角色对象无效' };
  }
  const adapter = resolveProgressionAdapter(ruleset);
  if (!adapter) {
    return { ok: false, changed: false, blocked: 'progression_not_supported', error: '当前规则集不支持经验与升级系统' };
  }

  const nextActor = clone(actor);
  nextActor.system = plainObject(nextActor.system) ? clone(nextActor.system) : {};
  const current = normalizeProgressionState(nextActor.system.progression);
  const track = cleanText(payload.track, current.track);
  const tracks = plainObject(adapter.tracks);
  if (Object.keys(tracks).length && !Object.prototype.hasOwnProperty.call(tracks, track)) {
    return { ok: false, changed: false, blocked: 'invalid_track', error: `不支持的经验轨：${track}` };
  }

  const mode = cleanText(payload.mode, payload.milestoneLevels !== undefined ? 'milestone' : 'xp');
  const amount = intOr(payload.amount, 0);
  const milestoneLevels = nonNegInt(payload.milestoneLevels, 0);
  const nextProg = { ...current, track };
  let deltaXp = 0;
  let deltaMilestones = 0;

  if (mode === 'milestone' || track === 'milestone') {
    deltaMilestones = milestoneLevels > 0 ? milestoneLevels : (amount > 0 ? amount : 1);
    nextProg.milestoneLevels = nonNegInt(current.milestoneLevels, 0) + deltaMilestones;
    if (amount > 0 && mode === 'xp') {
      deltaXp = amount;
      nextProg.xp = Math.max(0, current.xp + deltaXp);
    }
  } else {
    deltaXp = amount;
    nextProg.xp = Math.max(0, current.xp + deltaXp);
  }

  nextActor.system.progression = nextProg;
  const status = getActorProgressionSummary(nextActor, ruleset);
  return {
    ok: true,
    changed: deltaXp !== 0 || deltaMilestones > 0 || track !== current.track,
    actor: nextActor,
    xpDelta: deltaXp,
    milestoneDelta: deltaMilestones,
    reason: cleanText(payload.reason),
    status,
  };
}

export function previewActorLevelUp(actor, plan = {}, ruleset = null, context = {}) {
  if (!actor || typeof actor !== 'object') {
    return { ok: false, blocked: 'invalid_actor', errors: ['角色对象无效'] };
  }
  const adapter = resolveProgressionAdapter(ruleset);
  if (!adapter) {
    return { ok: false, blocked: 'progression_not_supported', errors: ['当前规则集尚未声明升级成长契约'] };
  }
  const preview = adapter.previewLevelUp(actor, plainObject(plan), context);
  if (!preview || typeof preview !== 'object') {
    return { ok: false, blocked: 'preview_failed', errors: ['无法生成升级预览'] };
  }
  return preview;
}

export function applyActorLevelUp(actor, plan = {}, ruleset = null, context = {}) {
  if (!actor || typeof actor !== 'object') {
    return { ok: false, changed: false, blocked: 'invalid_actor', errors: ['角色对象无效'] };
  }
  const adapter = resolveProgressionAdapter(ruleset);
  if (!adapter) {
    return { ok: false, changed: false, blocked: 'progression_not_supported', errors: ['当前规则集尚未声明升级成长契约'] };
  }
  const result = adapter.applyLevelUp(actor, plainObject(plan), context);
  if (!result || result.ok === false || !result.actor) {
    return {
      ok: false,
      changed: false,
      blocked: result?.blocked || 'level_up_invalid',
      errors: Array.isArray(result?.errors) ? result.errors : ['升级计划校验未通过'],
      preview: result?.preview || null,
    };
  }
  const nextActor = clone(result.actor);
  nextActor.system = plainObject(nextActor.system) ? clone(nextActor.system) : {};
  const prevHistory = normalizeProgressionState(nextActor.system.progression).levelHistory;
  const trimmedHistory = prevHistory.slice(-MAX_LEVEL_HISTORY);
  nextActor.system.progression = {
    ...normalizeProgressionState(nextActor.system.progression),
    levelHistory: trimmedHistory,
  };
  return {
    ok: true,
    changed: true,
    actor: nextActor,
    audit: result.audit || trimmedHistory[trimmedHistory.length - 1] || null,
    preview: result.preview || null,
    status: getActorProgressionSummary(nextActor, ruleset),
  };
}

export function revertActorLastLevelUp(actor, ruleset = null) {
  if (!actor || typeof actor !== 'object') {
    return { ok: false, changed: false, blocked: 'invalid_actor', errors: ['角色对象无效'] };
  }
  const adapter = resolveProgressionAdapter(ruleset);
  if (!adapter) {
    return { ok: false, changed: false, blocked: 'progression_not_supported', errors: ['当前规则集尚未声明升级成长契约'] };
  }
  const history = normalizeProgressionState(actor?.system?.progression).levelHistory;
  if (!history.length) {
    return { ok: false, changed: false, blocked: 'no_level_history', errors: ['没有可撤销的升级记录'] };
  }
  const result = adapter.revertLastLevelUp(actor);
  if (!result || result.ok === false || !result.actor) {
    return {
      ok: false,
      changed: false,
      blocked: result?.blocked || 'revert_failed',
      errors: Array.isArray(result?.errors) ? result.errors : ['撤销上一级失败'],
    };
  }
  return {
    ok: true,
    changed: true,
    actor: clone(result.actor),
    reverted: result.reverted || history[history.length - 1],
    status: getActorProgressionSummary(result.actor, ruleset),
  };
}
