import { starterSpellLevels } from './starter-spells.js';

export const starterLevels = id => starterSpellLevels.get(id);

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
