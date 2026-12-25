// Catalog IDs only. Never infer weapon groups from user text or attack descriptions.
// A weapon may be in several groups. Only the best applicable training applies.
const groups = new Map();
const group = (index, names, presets = []) => {
  for (const id of [...names.split(' ').map((name) => 'chm-weapon-' + name), ...presets]) {
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push('fighter-fighter-' + index);
  }
};
// IDs 1-13 are already stored in character progression. Append only.
// Source for expanded groups: legacy.aonprd.com/ultimateCombat/classArchetypes/fighter.html
// Names here are components of the bundled catalog IDs, never player-facing matches.
group(1, '战斧 巨斧 手斧 飞斧 重型镐 轻型镐 新月战斧 登舰斧 鹤嘴锄');
group(2, '短弓 复合长弓 复合短弓', ['pf1e-longbow']);
group(3, '黄铜指虎 拳套 铁手套 拳刃 带刺铁手套 甲刺 木桩 刺刀 闷棍 旋棍 短棒 峨眉刺 铁骨扇 拳剑 手甲钩', [
  'pf1e-unarmed-strike',
]);
group(4, '重弩 轻弩 手弩 连发手弩 连发轻弩 连发重弩 双发弩');
group(5, '木棍 双头链枷 双刃剑 禅杖 长棒 手杖刀 双镰 锁镰');
group(6, '轻型链枷 重型链枷 双头链枷 九节鞭 双节棍 刺链 长鞭 钉头锤 三节棍 软剑 双镰 锁镰 流星锤 飞爪');
group(7, '弯刀 九环大刀 斩马刀 野太刀 重剑 反曲剑 武士刀 双刃剑 巨镰 飞轮 水兵刀 钩剑 手杖刀', [
  'pf1e-longsword',
  'pf1e-greatsword',
  'pf1e-power-attack',
]);
group(8, '短剑 细剑 反曲刀 镰刀 拳剑 折剑匕首 胁差 杖剑 刺刀 蝴蝶双刀 飞轮 宽短剑 单镰 钩刀', ['pf1e-dagger']);
group(9, '爪抓 啮咬', ['pf1e-unarmed-strike']);
group(10, 'halberd-戟 钩镰枪 薙刀 刺叉 斩矛 新月战斧 禅杖 野太刀 三股叉');
group(11, '短矛 长矛 spear-矛 三叉戟 长枪 标枪 倒钩矛 猎猪矛 三股叉 重标枪 鱼叉');
group(12, '标枪 飞斧 吹箭 飞镖 投石索 轻锤 飞轮 回力镖 短矛 三叉戟 鱼叉 木棒 spear-矛 绳镖 倒钩矛', ['pf1e-dagger']);
group(13, '轻型硬头锤 重型硬头锤 木棒 巨木棒 轻锤 战锤');
group(
  14,
  '黄铜指虎 拳套 蝴蝶双刀 双钩 旋棍 木棍 九环大刀 禅杖 三节棍 三股叉 短棒 峨眉刺 铁骨扇 单镰 双节棍 九节鞭 软剑 长棒 双镰 锁镰 绳镖',
  ['pf1e-unarmed-strike']
);
group(15, '双管手枪 手枪 滑膛枪 左轮手枪 步枪 霰弹枪');

export const WEAPON_GROUP_LABELS = Object.freeze([
  '斧',
  '弓',
  '近身武器',
  '弩',
  '双头武器',
  '连枷',
  '重刃',
  '轻刃',
  '天生武器',
  '长柄武器',
  '矛',
  '投掷武器',
  '锤',
  '武僧武器',
  '火器',
]);
// Older editors dropped actionId after saving an inventory form. Recover
// only the explicit built-in item keys, never the name of a custom item.
const gearAliases = new Map([
  ['gear-chm-weapon-长剑', 'pf1e-longsword'],
  ['gear-chm-weapon-长弓', 'pf1e-longbow'],
  ['gear-chm-weapon-匕首', 'pf1e-dagger'],
  ['gear-chm-weapon-巨剑', 'pf1e-greatsword'],
  ['gear-chm-weapon-袖箭', 'chm-weapon-袖箭'],
]);
export function catalogueWeaponId(itemId) {
  if (gearAliases.has(itemId)) return gearAliases.get(itemId);
  if (!itemId?.startsWith('gear-chm-weapon-')) return null;
  const id = itemId.slice(5);
  return groups.has(id) ? id : null;
}

export function weaponGroupLabels(actionId) {
  return (groups.get(actionId) || []).map((id) => WEAPON_GROUP_LABELS[Number(id.split('-').at(-1)) - 1]);
}

export function weaponTraining(actor, actionId) {
  const matching = groups.get(actionId);
  const fighter = actor.system.classes?.find((c) => c.classPackId === 'fighter' || c.id === 'fighter');
  if (!matching || !(fighter?.level >= 5)) return 0;
  const choices = fighter.careerChoices || [];
  let bonus = 0;
  for (const f of actor.system.features || []) {
    if (f.enabled === false || !matching.includes(f.id)) continue;
    const selected = choices.find((c) => c.optionIds?.includes(f.id));
    if (!selected || selected.level < 5 || selected.level > fighter.level) continue;
    bonus = Math.max(bonus, 1 + Math.floor((Math.min(17, fighter.level) - selected.level) / 4));
  }
  return bonus;
}

const twoHanded = new Set([
  'pf1e-greatsword',
  ...'巨斧 长矛 巨木棒 巨镰 halberd-戟 斩马刀 钩镰枪 薙刀 野太刀 重型链枷 木棍 刺刀 猎猪矛 spear-矛 新月战斧 鹤嘴锄 长枪 禅杖 刺叉 三节棍 三股叉 长棒 双头链枷 双刃剑 手杖刀 双镰 锁镰 流星锤 斩矛'
    .split(' ')
    .map((name) => 'chm-weapon-' + name),
]);
export function attackHand(action, selected) {
  return selected || (twoHanded.has(action.id) ? 'two' : 'main');
}
