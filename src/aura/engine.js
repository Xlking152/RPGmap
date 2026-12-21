/**
 * Pure ruleset-agnostic Aura engine.
 * Calculates authoritative in-range tokens for each active aura and emits
 * add/remove Buff deltas scoped by `aura:<sourceTokenId>:<auraId>` so manual
 * statuses with the same name are never overwritten or deleted.
 */

/**
 * Merges aura definitions for a token with actor-level canonical truth.
 * Linked tokens inherit `actor.prototypeToken.auras` and `actor.auras`,
 * overridden per-id by `token.auras`. Unlinked tokens merge `actorDelta.auras`
 * and `token.auras` without inheriting linked actor auras.
 */
export function collectTokenAuras(token, actorById = null) {
  if (!token || typeof token !== 'object') return [];
  const merged = new Map();
  const pushAll = list => {
    if (!Array.isArray(list)) return;
    for (const aura of list) {
      if (!aura || typeof aura !== 'object' || aura.id == null) continue;
      merged.set(String(aura.id), { ...aura, sourceTokenId: token.id });
    }
  };
  const actor = token.actorId != null && actorById
    ? (typeof actorById.get === 'function' ? actorById.get(String(token.actorId)) : actorById[String(token.actorId)])
    : null;
  if (token.actorLink === false) {
    pushAll(token.actorDelta?.auras);
    pushAll(token.auras);
  } else {
    pushAll(actor?.prototypeToken?.auras);
    pushAll(actor?.auras);
    pushAll(token.auras);
  }
  return [...merged.values()];
}

export function collectSceneAuras(tokens = [], actors = []) {
  const actorById = actors instanceof Map
    ? actors
    : new Map((Array.isArray(actors) ? actors : []).filter(a => a && a.id != null).map(a => [String(a.id), a]));
  return (Array.isArray(tokens) ? tokens : []).flatMap(token => collectTokenAuras(token, actorById));
}

export function hasAuraStatusResidue(tokens = []) {
  for (const token of Array.isArray(tokens) ? tokens : []) {
    if (Array.isArray(token?.statuses) && token.statuses.some(st => String(st?.source || '').startsWith('aura:'))) {
      return true;
    }
  }
  return false;
}

export function buildAuraSourceKey(sourceTokenId, auraId) {
  return `aura:${String(sourceTokenId)}:${String(auraId)}`;
}

export function isSameFaction(sourceToken, targetToken) {
  const sf = sourceToken?.faction ?? sourceToken?.disposition ?? sourceToken?.actorType ?? '';
  const tf = targetToken?.faction ?? targetToken?.disposition ?? targetToken?.actorType ?? '';
  if (!sf || !tf) return String(sourceToken?.ownerId || '') === String(targetToken?.ownerId || '');
  return String(sf) === String(tf);
}

export function matchesAuraFilter(aura, sourceToken, targetToken) {
  const isSelf = String(sourceToken?.id) === String(targetToken?.id);
  if (isSelf) return aura.includeSelf !== false;
  const target = String(aura.targets || 'all');
  if (target === 'all') return true;
  const ally = isSameFaction(sourceToken, targetToken);
  if (target === 'allies') return ally;
  if (target === 'enemies') return !ally;
  return true;
}

export function tokenDistanceMeters(a, b, metersPerUnit = 1) {
  const dx = (Number(b?.x) || 0) - (Number(a?.x) || 0);
  const dy = (Number(b?.y) || 0) - (Number(a?.y) || 0);
  const scale = Number.isFinite(Number(metersPerUnit)) && Number(metersPerUnit) > 0 ? Number(metersPerUnit) : 1;
  return Math.hypot(dx, dy) * scale;
}

/**
 * Computes desired aura buffs for every token and returns diffs against
 * currently attached aura-sourced statuses.
 */
export function evaluateAuraEffects({ tokens = [], auras = [], metersPerUnit = 1 } = {}) {
  const tokenList = Array.isArray(tokens) ? tokens.filter(t => t && t.id != null) : [];
  const tokenById = new Map(tokenList.map(t => [String(t.id), t]));
  const desiredByToken = new Map(tokenList.map(t => [String(t.id), new Map()]));

  for (const aura of Array.isArray(auras) ? auras : []) {
    if (!aura || aura.enabled === false) continue;
    const sourceToken = tokenById.get(String(aura.sourceTokenId));
    if (!sourceToken) continue;
    const radius = Math.max(0, Number(aura.radiusMeters) || 0);
    const sourceKey = buildAuraSourceKey(sourceToken.id, aura.id);
    for (const target of tokenList) {
      if (!matchesAuraFilter(aura, sourceToken, target)) continue;
      const dist = tokenDistanceMeters(sourceToken, target, metersPerUnit);
      if (dist <= radius + 1e-6) {
        desiredByToken.get(String(target.id)).set(sourceKey, {
          source: sourceKey,
          auraId: String(aura.id),
          sourceTokenId: String(sourceToken.id),
          statusId: String(aura.statusId || aura.id),
          name: String(aura.name || aura.statusId || aura.id),
          icon: String(aura.icon || 'sem:spell.aura'),
          color: String(aura.color || '#f59e0b'),
        });
      }
    }
  }

  const toAdd = [];
  const toRemove = [];
  const affectedTokenIds = new Set();

  for (const target of tokenList) {
    const tid = String(target.id);
    const desired = desiredByToken.get(tid);
    const current = Array.isArray(target.statuses) ? target.statuses : [];
    const existingAuraKeys = new Set();

    for (const st of current) {
      const src = String(st?.source || '');
      if (!src.startsWith('aura:')) continue; // Never touch manual buffs
      existingAuraKeys.add(src);
      if (!desired.has(src)) {
        toRemove.push({ tokenId: tid, source: src, statusId: String(st?.id || st?.statusId || '') });
      }
    }

    for (const [srcKey, buff] of desired.entries()) {
      affectedTokenIds.add(tid);
      if (!existingAuraKeys.has(srcKey)) {
        toAdd.push({ tokenId: tid, ...buff });
      }
    }
  }

  return {
    toAdd,
    toRemove,
    affectedTokenIds: [...affectedTokenIds],
  };
}

/**
 * Pure helper applying computed aura diffs onto a cloned token array
 * while leaving all non-aura manual statuses untouched.
 */
export function applyAuraDiffsToTokens(tokens = [], diffs = { toAdd: [], toRemove: [] }) {
  const removeByToken = new Map();
  for (const item of diffs.toRemove || []) {
    if (!removeByToken.has(item.tokenId)) removeByToken.set(item.tokenId, new Set());
    removeByToken.get(item.tokenId).add(item.source);
  }
  const addByToken = new Map();
  for (const item of diffs.toAdd || []) {
    if (!addByToken.has(item.tokenId)) addByToken.set(item.tokenId, []);
    addByToken.get(item.tokenId).push(item);
  }

  return tokens.map(token => {
    const tid = String(token.id);
    const rem = removeByToken.get(tid);
    const add = addByToken.get(tid);
    if (!rem && !add) return token;
    const nextStatuses = (Array.isArray(token.statuses) ? token.statuses : [])
      .filter(st => !(rem && rem.has(String(st?.source || ''))));
    if (add) {
      for (const buff of add) {
        nextStatuses.push({
          id: buff.statusId,
          statusId: buff.statusId,
          name: buff.name,
          source: buff.source,
          icon: buff.icon,
          color: buff.color,
          isAura: true,
        });
      }
    }
    return { ...token, statuses: nextStatuses };
  });
}
