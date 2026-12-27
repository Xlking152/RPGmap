import { steppedResourceValue } from '../actor/resource-step.js';
import { previewActorOperation } from '../actor/model.js';
import { missingOperationCapability } from '../ruleset/context.js';

export const MAX_TEMPORARY_COST = 1_000_000;

// A bar is a display preference. Only the active actor's real resource pools
// can be debited. The scope guards a selection against a stale form or a
// replaced pool with the same id. It never supplies a label or a balance.
function pools(actor, { ruleset, derived, token } = {}) {
  if (!actor?.system || actor.audienceRestricted || !ruleset?.actor?.applyRuntimeOperation ||
      missingOperationCapability(ruleset, 'resource')) return [];
  const sheet = derived ?? ruleset.actor.derive(actor, { effects: actor.effects || [] });
  if (!Array.isArray(sheet?.resources)) return [];
  const rows = new Map();
  for (const pool of sheet.resources) {
    const id = pool?.id;
    if (typeof id !== 'string' || !id || id !== id.trim() || id === 'hp') continue;
    if (rows.has(id) || !Number.isFinite(pool.current) || !Number.isFinite(pool.max) || pool.max < 0) {
      rows.set(id, null);
      continue;
    }
    const name = typeof pool.name === 'string' && pool.name.trim() || id;
    const identity = [actor.id, sheet.currentVariantId ?? sheet.form?.id, id, name, !!pool.custom];
    const ledgerScope = JSON.stringify(identity);
    const scope = token?.id ? JSON.stringify([...identity, token.id, token.actorLink !== false]) : ledgerScope;
    rows.set(id, { id, name, current: Math.max(0, pool.current), max: pool.max, scope, ledgerScope, pool });
  }
  return [...rows.values()].filter(Boolean);
}

export function listAttackResources(actor, options) {
  return pools(actor, options).map(({ pool, ledgerScope, ...row }) => row);
}

// Some actors retain excess points after their maximum is lowered. Normal
// positive steps stop at the cap. Only an unchanged, recorded over-cap debit
// may restore the raw balance, and only when the adapter proves it can.
export function overCapRefundOperation(actor, pool, amount, { ruleset, token, effects }) {
  const context = { ruleset, token, effects };
  const resourceId = pool.id;
  const value = (pool.calculations?.current?.baseValue ?? pool.current) + amount;
  for (const operation of [{ type: 'resource.step', resourceId, amount },
    { type: 'resource.set-current', resourceId, value }]) {
    try {
      const { preview } = previewActorOperation(actor, operation, context);
      if (!preview) continue;
      const restored = ruleset.actor.derive(preview, { effects: effects ?? preview.effects ?? [] })
        ?.resources?.find(r => r.id === resourceId);
      if (restored?.current === pool.current + amount && restored.max === pool.max) return operation;
    } catch { continue; }
  }
  return null;
}

function reversible(actor, row, due, options) {
  if (!row.max || row.current <= row.max || !due) return true;
  const { ruleset, token, effects } = options;
  const amount = Math.min(row.current, due);
  try {
    const { preview } = previewActorOperation(actor,
      { type: 'resource.step', resourceId: row.id, amount: -amount }, { ruleset, token, effects });
    if (!preview) return false;
    const paid = ruleset.actor.derive(preview, { effects: effects ?? preview.effects ?? [] })
      ?.resources?.find(r => r.id === row.id);
    return paid?.current === row.current - amount && paid.max === row.max &&
      !!overCapRefundOperation(preview, paid, amount, options);
  } catch { return false; }
}

export function validAttackResourceCost(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => ['resourceId', 'amount', 'scope'].includes(key)) &&
    typeof value.resourceId === 'string' && value.resourceId.length && value.resourceId === value.resourceId.trim() &&
    Number.isSafeInteger(value.amount) && value.amount > 0 && value.amount <= MAX_TEMPORARY_COST &&
    (value.scope === undefined || typeof value.scope === 'string');
}

export function inspectAttackTemporaryCost(cost, actor, options = {}) {
  if (cost == null) return null;
  const invalid = blocked => ({ type: 'resource', sufficient: false, blocked, code: 'invalid_attack_resource' });
  if (!validAttackResourceCost(cost)) return invalid(`请选择资源并填写 1 至 ${MAX_TEMPORARY_COST} 的整数消耗`);
  const rows = pools(actor, options);
  const row = rows.find(entry => entry.id === cost.resourceId);
  if (!row || cost.scope !== undefined && cost.scope !== row.scope && cost.scope !== row.ledgerScope) {
    return invalid('资源、棋子或角色形态已变化，请重新选择消耗');
  }

  const { amount, resourceId } = cost;
  const { current, max, scope, pool } = row;
  const { baseCost, consumeResource, forceConsume } = options;
  const baseAmount = baseCost?.type === 'resource' && baseCost.resourceId === resourceId ? baseCost.amount : 0;
  const totalAmount = baseAmount + amount;
  const free = consumeResource === false;
  const sufficient = free || current >= totalAmount || forceConsume === true;
  const afterCurrent = free ? current : Math.max(0, current - totalAmount);
  const deducted = free ? 0 : Math.min(amount, Math.max(0, current - baseAmount));
  const details = { type: 'resource', resourceId, scope, label: row.name, amount, totalAmount,
    current, max, afterCurrent, deducted, free, sufficient, blocked: '' };
  if (!sufficient) return { ...details, code: 'insufficient_resource',
    blocked: `${row.name}不足 · 需要 ${totalAmount}，剩余 ${current}` };
  if (!free) {
    const other = baseCost?.type === 'resource' && !baseAmount;
    const baseRow = other && rows.find(entry => entry.id === baseCost.resourceId);
    if (other && !baseRow) return { ...details, ...invalid('武器所需的资源已变化，请重新选择') };
    if (!reversible(actor, row, totalAmount, options) || other && !reversible(actor, baseRow, baseCost.amount, options)) {
      return { ...details, ...invalid('资源超过上限，当前规则无法原样退还，请先调整余额或上限') };
    }
  }
  // A temporary modifier must not silently spend a bonus that cannot be
  // removed from the persisted balance, e.g. a fixed or doubled current value.
  const raw = pool.calculations?.current?.baseValue;
  const delta = afterCurrent - current;
  if (delta && Number.isFinite(raw) && steppedResourceValue(raw, pool, delta) !== raw + delta) {
    return { ...details, ...invalid('当前效果限制了资源扣除，请更换消耗') };
  }
  return details;
}
