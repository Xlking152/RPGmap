// Canonical CRB spell lists in the bundled PF1e reference. An action's
// editable cost and an arbitrary compendium import cannot grant a lower rank.
export const starterSpellLevels = new Map();
const W = '法师 术士', C = '牧师 先知';
function entry(name, alias, level, classes, extra = {}) {
  const levels = Object.fromEntries(classes.split(' ').map(key => [key, level]));
  Object.assign(levels, extra);
  if (alias) starterSpellLevels.set('pf1e-' + alias, levels);
  if (name) starterSpellLevels.set('chm-spell-' + name, levels);
}
entry(null, 'acid-splash', 0, W + ' 审判者 魔战士 召唤师');
entry(null, 'ray-of-frost', 0, W + ' 魔战士');
entry(null, 'daze', 0, W + ' 吟游诗人 审判者 魔战士 召唤师 女巫');
entry(null, 'magic-missile', 1, W + ' 魔战士');
entry(null, 'burning-hands', 1, W + ' 魔战士 女巫');
entry(null, 'grease', 1, W + ' 吟游诗人 魔战士 召唤师');
entry(null, 'mage-armor', 1, W + ' 召唤师 女巫');
entry(null, 'shield', 1, W + ' 炼金术师 魔战士 召唤师');
for (const name of ['侦测魔法', '光亮术']) entry(name, null, 0, W + ' ' + C + ' 吟游诗人 德鲁伊 审判者 魔战士 召唤师 女巫');
entry('稳定伤势', null, 0, C + ' 德鲁伊 审判者 女巫');
entry('治疗轻伤', 'cure-light-wounds', 1, C + ' 炼金术师 吟游诗人 德鲁伊 审判者 圣武士 女巫', { 游侠: 2 });
// These two legacy preset aliases can be prepared before the packaged index loads.
// The authoritative index supplies the complete class tables and the actual effects.
entry(null, 'cure-moderate-wounds', 2, C);
entry(null, 'hold-person', 2, C);
entry('祝福术', 'bless', 1, C + ' 审判者 圣武士');
entry('防护邪恶', 'protection-from-evil', 1, W + ' ' + C + ' 审判者 圣武士 召唤师');
entry('灼热射线', 'scorching-ray', 2, W + ' 魔战士');
entry('隐形术', null, 2, W + ' 炼金术师 反圣武士 吟游诗人 审判者 魔战士 召唤师');
entry('镜影术', null, 2, W + ' 吟游诗人 魔战士');
entry('蛛网术', 'web', 2, W + ' 魔战士 女巫');
entry('树肤术', 'barkskin', 2, '炼金术师 德鲁伊 游侠 召唤师');
entry('火球术', 'fireball', 3, W + ' 魔战士');
entry('闪电束', 'lightning-bolt', 3, W + ' 魔战士 女巫');
entry('加速术', 'haste', 3, W + ' 炼金术师 吟游诗人 魔战士', { 召唤师: 2 });
entry('飞行术', null, 3, W + ' 炼金术师 魔战士 召唤师 女巫');
entry('解除魔法', null, 3, W + ' ' + C + ' 反圣武士 吟游诗人 审判者 魔战士 圣武士 召唤师 女巫', { 德鲁伊: 4 });
entry('任意门', null, 4, W + ' 吟游诗人 魔战士 女巫', { 召唤师: 3 });
entry('高等隐形术', null, 4, W + ' 炼金术师 反圣武士 吟游诗人 审判者 魔战士', { 召唤师: 3 });
entry('石肤术', null, 4, W + ' 炼金术师 审判者 魔战士', { 德鲁伊: 5, 召唤师: 3 });
entry('传送术', null, 5, W + ' 魔战士 女巫', { 召唤师: 4 });
entry('寒冰锥', 'cone-of-cold', 5, W + ' 魔战士', { 女巫: 6 });
entry('解离术', null, 6, W + ' 魔战士');
entry('高等传送术', null, 7, W + ' 女巫', { 召唤师: 5 });
entry('虹光喷射', null, 7, W);
entry('阳炎爆', null, 8, W + ' 德鲁伊');
entry('心灵屏障', null, 8, W + ' 女巫');
entry('真言术-死', null, 9, W + ' 女巫');
