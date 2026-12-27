// Use the authoritative portion of each debit. A weapon and a one-off
// correction can share a pool, so neither is a substitute for the other.
export function paymentRows(resource) {
  return [resource, resource?.temporaryCost].filter(item => item && typeof item === 'object').map(item => {
    const hasBalance = Number.isFinite(item.beforeCurrent) && Number.isFinite(item.afterCurrent);
    const amount = Number.isFinite(item.deducted) ? item.deducted
      : hasBalance ? Math.max(0,item.beforeCurrent - item.afterCurrent) : item.amount ?? 1;
    const name = item.label || '资源';
    const balance = hasBalance
      ? `${item.beforeCurrent} → ${item.afterCurrent}` : '';
    return { name, amount, balance, temporary: item.temporary === true, forced: !!item.forced };
  });
}
