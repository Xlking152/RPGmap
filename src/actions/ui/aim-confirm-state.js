export function buildAimConfirmState({
  action = {},
  mode = 'single',
  locked = false,
  selectedTargets = [],
  hitTokens = [],
  terrainCount = 0,
  targetPointOutOfRange = false,
  rangeText = '',
  sizeText = '',
} = {}) {
  if (mode === 'self') {
    return { canConfirm: true, summary: '目标：施放者自身', confirmLabel: '确认释放（Enter）', invalid: false };
  }
  if (mode === 'single' || mode === 'multi') {
    const outOfRange = selectedTargets.some(t => t.inRange === false);
    if (outOfRange) {
      return { canConfirm: false, summary: '✖ 存在超出射程的无效目标，请重新选择', confirmLabel: '确认释放（Enter）', invalid: true };
    }
    const count = selectedTargets.length;
    const names = selectedTargets.map(t => t.name || t.id).filter(Boolean).slice(0, 3).join('、');
    return {
      canConfirm: count > 0,
      summary: count > 0
        ? `🎯 已锁定：${names}${count > 3 ? ` 等 ${count} 名` : ''}${rangeText ? `（射程 ${rangeText}）` : ''}`
        : `点击高亮棋子选择目标${rangeText ? `（射程 ${rangeText}）` : ''}`,
      confirmLabel: '确认释放（Enter）',
      invalid: false,
    };
  }
  if (targetPointOutOfRange) {
    return { canConfirm: false, summary: '落点超出射程，请重新瞄准', confirmLabel: '确认释放（Enter）', invalid: true };
  }
  const lockText = locked ? (mode === 'circle' ? '已定锚' : '已定锚（可滚轮旋转）') : '移动鼠标瞄准，点击地图定锚';
  const terrainText = action?.terrain?.enabled ? ` · 波及 ${terrainCount} 处地物` : '';
  return {
    canConfirm: Boolean(locked || mode === 'circle'),
    summary: `${lockText}${sizeText ? ` · 范围 ${sizeText}` : ''} · 命中 ${hitTokens.length} 名${terrainText}`,
    confirmLabel: '确认释放（Enter）',
    invalid: false,
  };
}
