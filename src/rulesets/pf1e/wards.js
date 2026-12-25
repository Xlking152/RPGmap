// Amounts live on the status instance, never on the shared definition or the
// base actor. Expiry, disabling and GM removal therefore stop protection at once.
export function availablePools(effects, kind) {
  return (effects || []).filter(
    (fx) =>
      fx.enabled !== false &&
      fx.duration?.remaining !== 0 &&
      fx.source?.pool?.kind === kind &&
      Number.isSafeInteger(fx.source.pool.remaining) &&
      fx.source.pool.remaining > 0
  );
}

export function temporaryHp(effects) {
  return availablePools(effects, 'temp').reduce((n, fx) => n + fx.source.pool.remaining, 0);
}

export function spendTemporaryHp(actor, amount) {
  for (const fx of availablePools(actor.effects, 'temp')) {
    if (!amount) break;
    const spent = Math.min(fx.source.pool.remaining, amount);
    fx.source.pool.remaining -= spent;
    amount -= spent;
  }
  return amount;
}

// One scratch ledger per roll (including all hits of a full attack). Preview
// and pending GM review must not mutate the live actor. On confirmation the
// stored precondition below also prevents spending the same capacity twice.
export function absorbFrom(fx, hit, requested, ledger) {
  if (!fx || !requested) return 0;
  const pool = fx.source.pool;
  const key = fx.source.resolutionId + ':' + fx.id;
  const before = ledger.get(key) ?? pool.remaining;
  const amount = Math.min(before, Math.max(0, requested));
  if (!amount) return 0;
  hit.protection = { effectId: fx.id, resolutionId: fx.source.resolutionId, before, amount };
  hit.amount -= amount;
  ledger.set(key, before - amount);
  return amount;
}

export function spendProtection(actor, hits) {
  let changed = false;
  for (const hit of hits || [])
    for (const key of ['protection', 'smite', 'image', 'aid', 'ride']) {
      const use = hit[key];
      if (!use) continue;
      const fx = actor.effects?.find((e) => e.id === use.effectId && e.source?.resolutionId === use.resolutionId);
      const pool = fx?.source.pool;
      if (
        !pool ||
        fx.enabled === false ||
        !(key === 'ride'
          ? pool.kind === 'ride'
          : key === 'aid'
            ? pool.kind === 'aid-defense'
            : key === 'image'
              ? pool.kind === 'images'
              : key === 'smite'
                ? pool.kind === 'smite'
                : ['stone', 'energy'].includes(pool.kind)) ||
        pool.remaining !== use.before ||
        !Number.isSafeInteger(use.amount) ||
        use.amount <= 0 ||
        use.amount > pool.remaining
      ) {
        throw Object.assign(new Error('防护效果、镜像或首击状态已变化，请重新结算'), { code: 'protection_changed' });
      }
      pool.remaining -= use.amount;
      changed = true;
    }
  return changed;
}

export function poolDeltas(original, actor) {
  return (original.effects || []).flatMap((fx) => {
    if (!fx.source?.pool) return [];
    const before = fx.source.pool.remaining;
    const after = actor.effects.find((e) => e.id === fx.id)?.source?.pool?.remaining;
    return before === after ? [] : [{ id: fx.id, resolutionId: fx.source.resolutionId, before, after }];
  });
}

export function restoreProtection(actor, deltas) {
  for (const item of deltas) {
    const fx = actor.effects?.find((e) => e.id === item.id && e.source?.resolutionId === item.resolutionId);
    if (fx?.source?.pool?.remaining !== item.after) {
      throw Object.assign(new Error('临时生命或防护余量已变化，请先撤销后续操作'), { code: 'protection_changed' });
    }
    fx.source.pool.remaining = item.before;
  }
}
