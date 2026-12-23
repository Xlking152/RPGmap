// Canonical CRB spell lists in the bundled PF1e reference. An action's
// editable cost and an arbitrary compendium import cannot grant a lower rank.
const ranks = new Map();
const W = '法师 术士', C = '牧师 先知';
function entry(name, alias, level, classes, extra = {}) {
  const levels = Object.fromEntries(classes.split(' ').map(key => [key, level]));
  Object.assign(levels, extra);
  if (alias) ranks.set('pf1e-' + alias, levels);
  if (name) ranks.set('chm-spell-' + name, levels);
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

export const starterLevels = id => ranks.get(id);

// Old sheets may have only identity.className, e.g. “法师 5 / 战士 2”.
const definitions = new Map();
function define(id, name, ability, type, tradition, spellListKey = name) {
  const def = { id, name, ability, type, tradition, spellListKey };
  definitions.set(id, def);
  definitions.set(name, def);
}
for (const [id, name, ability = 'int', type = 'prepared', list] of [
  ['wizard', '法师'], ['witch', '女巫'], ['magus', '魔战士'], ['alchemist', '炼金术师'],
  ['arcanist', '奥能师', 'int', 'hybrid', '法师'], ['investigator', '调查员', 'int', 'prepared', '炼金术师'],
  ['sorcerer', '术士', 'cha', 'spontaneous', '法师'], ['bard', '吟游诗人', 'cha', 'spontaneous'],
  ['summoner', '召唤师', 'cha', 'spontaneous'], ['skald', '歌者', 'cha', 'spontaneous', '吟游诗人'],
  ['bloodrager', '血脉狂怒者', 'cha', 'spontaneous'], ['unchained-summoner', '解放召唤师', 'cha', 'spontaneous'],
  ['prestige-292', '双刃杀手', 'cha', 'spontaneous'],
  ['prestige-782', '财运先知', 'cha', 'spontaneous'],
]) define(id, name, ability, type, ['investigator','alchemist'].includes(id) ? 'alchemy' : 'arcane', list);
for (const [id, name, ability = 'wis', type = 'prepared', list] of [
  ['cleric', '牧师'], ['druid', '德鲁伊'], ['ranger', '游侠'], ['paladin', '圣武士', 'cha'],
  ['antipaladin', '反圣武士', 'cha'], ['oracle', '先知', 'cha', 'spontaneous', '牧师'],
  ['inquisitor', '审判者', 'wis', 'spontaneous'], ['shaman', '萨满'], ['warpriest', '战斗祭司', 'wis', 'prepared', '牧师'],
  ['hunter', '猎人', 'wis', 'spontaneous'],
  ['vampire-hunter', '吸血鬼猎人', 'wis', 'spontaneous', '审判者'], ['omdura', '导魂者', 'cha', 'spontaneous'],
  ['adept', '导师'],
]) define(id, name, ability, type, 'divine', list);
for (const [id, name, ability] of [['psychic', '异能者', 'int'], ['medium', '通灵者', 'cha'], ['mesmerist', '催眠师', 'cha'],
  ['occultist', '秘学士', 'int'], ['spiritualist', '唤魂师', 'wis']]) define(id, name, ability, 'spontaneous', 'psychic');
definitions.set('圣骑士', definitions.get('paladin'));
definitions.set('红螳螂杀手', definitions.get('prestige-292'));
definitions.set('卡利斯拉德先知', definitions.get('prestige-782'));
definitions.set('奥术师', definitions.get('arcanist'));
export function castingDefinition(item) {
  return definitions.get(item.classPackId) || definitions.get(item.classId) || definitions.get(item.id)
    || definitions.get(String(item.name || '').trim().replace(/\s*\d+级?$/, ''));
}
