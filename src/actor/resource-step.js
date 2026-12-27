import { aggregateTypedBonuses } from '../status/bonus-stacking.js';

// Check the live, effective balance for every step, including consecutive
// clicks before the UI repaints. Apply only the delta to the saved value.
// An explicit override or a previous form may have left a pool over cap.
// It can decrease normally without losing the entire excess in one step.
// A zero maximum denotes an uncapped counter.
export function steppedResourceValue(raw, { current, max, calculations }, amount) {
  const delta = amount < 0 ? -Math.min(-amount, Math.max(0, current), Math.max(0, raw))
    : Math.min(amount, max > 0 ? Math.max(0, max - current) : amount);
  const next = raw + delta;
  // Reapply only the winners of the current rule's stacking policy. A
  // multiplier or override can otherwise hide a debit or double a credit.
  const sources = calculations?.current?.sources;
  if (delta && sources?.some(source => source.applied && source.mode !== 'add')) {
    const { result } = aggregateTypedBonuses(sources.filter(source => source.applied), { baseValue: next });
    if (result !== current + delta) return null;
  }
  return next;
}
