import { readFile, writeFile } from 'node:fs/promises';
import { parseGear } from './pf1e-gear.mjs';
import { featureRule, reviewedFeatures, reviewedItems, ammunitionFor } from '../src/rulesets/pf1e/gear.js';
import { maneuverActions, maneuverKey } from '../src/rulesets/pf1e/maneuvers.js';
import { normalizeActionDefinition } from '../src/actions/model.js';

const root = new URL('../packs/pf1e/', import.meta.url);
const read = async file => JSON.parse(await readFile(new URL(file, root),'utf8'));
const save = (file,data) => writeFile(new URL(file,root), JSON.stringify(data,null,2) + '\n');
const words = text => new Set(text.trim().split(/\s+/));
// Explicit generic names only. Never copy book paragraphs, titles, proper
// names, source paths or an inferred modifier into the distributable pack.
const arms = words('黄铜指虎 拳套 匕首 铁手套 轻型硬头锤 拳刃 镰刀 带刺铁手套 木桩 木棒 重型硬头锤 钉头锤 短矛 刺刀 猎猪矛 长矛 木棍 矛 吹箭 飞镖 重弩 标枪 轻弩 投石索 蝴蝶双刀 宽短剑 手斧 反曲刀 轻锤 轻型镐 闷棍 双钩 短剑 甲刺 飞斧 旋棍 战斧 重型镐 轻型链枷 长剑 九环大刀 细剑 弯刀 倒钩矛 杖剑 三叉戟 战锤 新月战斧 巨斧 巨木棒 巨剑 戟 重型链枷 钩镰枪 斩马刀 长枪 鹤嘴锄 禅杖 薙刀 野太刀 刺叉 三节棍 巨镰 三股叉 飞轮 复合长弓 复合短弓 长弓 重标枪 短弓 袖箭 短棒 峨眉刺 铁骨扇 单镰 双节棍 拳剑 钩刀 折剑匕首 手甲钩 胁差 重剑 反曲剑 武士刀 九节鞭 钩剑 软剑 长鞭 长棒 双头链枷 手杖刀 双镰 鱼叉 锁镰 流星锤 刺链 双刃剑 回力镖 双发弩 手弩 连发手弩 连发重弩 连发轻弩 绳镖 登舰斧 水兵刀 飞爪 斩矛 手枪 双管手枪 滑膛枪 左轮手枪 步枪 霰弹枪');
const protection = words('皮甲 镶嵌皮甲 胸甲 链甲 鳞甲 全身甲 半身甲 小圆盾 轻木盾 重木盾 轻钢盾 重钢盾 塔盾');
const featReferences = words('精通重击 武器专攻 武器专精 高等武器专攻 高等武器专精 快速拔刀 远程射击 闪避 灵活移动 跳跃攻击 健壮 熟练施法者 施法免材 精通徒手打击 精通盾击 盾牌专攻 精通盾牌专攻 盾牌熟练 轻甲熟练 中甲熟练 重甲熟练 军用武器熟练 简易武器熟练 异种武器熟练 双武器战斗 精通双武器战斗 高等双武器战斗 双武器防御 多重射击 精通精准射击 战斗反射 盲斗 大顺势斩 强力顺势斩 狂暴猛击 武器技巧 骑乘战斗 骑乘射击 践踏 快速装填 超常施法 自然施法 法术穿透 高等法术穿透 高等法术专攻 法术强效 法术极效 法术增程 法术延时 法术瞬发 法术默发 法术定发 法术升阶 法术扩大 抄录卷轴 调制药水 制造魔杖 制造权杖 制造法杖 锻造戒指 制造奇物 领导力 耐力 顽强 奔跑 技能专攻');
const traitReferences = words('骑士精神 警戒之眼 难以杀死 乐于助人 谨慎战士 单挑客 机灵鬼 好搭档 隐刃手 急性子 护枪匠 警备兵 伏击者 医护师 变通者 天佑者 灵感力 预言师');
const gear = await parseGear(process.argv[2]);
if (gear.report.missing.length) throw new Error('规则书不完整，未写入公开合集。');
const manifest = await read('manifest.json');
const starter = {};
for (const key of ['items','features','actions']) starter[key] = await read(key + '.json');

const manual = '请 GM 核对先决条件、使用时机和适用对象。';
const feature = ({id,name,category,icon}) => {
  const rule = featureRule(id);
  return { id, name, category, enabled:!rule?.toggle, icon:icon || 'sem:class.feat.*',
    description:rule?.hint || manual, automation:rule?.mode || 'reference', modifiers:rule?.modifiers || [] };
};
starter.features.items = starter.features.items.map(feature);
const featNames = new Set(starter.features.items.map(f => featureRule(f.id)?.name || f.name));
const features = [];
for (const record of [...reviewedFeatures(), ...gear.feats.filter(f=>featReferences.has(f.name)),
  ...gear.traits.filter(f=>traitReferences.has(f.name))]) {
  if (!featNames.has(record.name)) features.push(feature(record));
  featNames.add(record.name);
}

const curated = reviewedItems();
const armor = ({ id, name, slot, weight, valueGp, modifiers, icon }) => ({id,name,slot,weight,valueGp,modifiers,
  category:'gear', quantity:1, equipped:false, usable:false, ...(icon ? {icon}:{}), automation:'assisted',
  description:'装备后提供 +' + modifiers[0].value + (slot === '盾牌' ? ' 盾牌加值。' : ' 护甲加值。') + '施法失败与熟练要求请 GM 核对。'});
starter.items.items = starter.items.items.map(item => {
  const reviewed = curated.find(g=>g.id === item.id);
  if (reviewed) return {...reviewed, name:item.name, icon:item.icon};
  if (item.id.startsWith('chm-armor-')) return armor(item);
  if (item.id === 'chm-item-储法戒指') return {id:item.id,name:item.name,category:'magic',slot:'戒指',
    quantity:1,weight:item.weight,valueGp:item.valueGp,modifiers:[],equipped:false,usable:false,
    description:'记录至多 5 环法术，存入和施放由 GM 确认。',automation:'reference',icon:item.icon};
  return item;
});
const starterItems = new Set(starter.items.items.map(item => item.id));
const items = [...curated.filter(i => !starterItems.has(i.id)),
  ...gear.items.filter(i => i.id.startsWith('chm-armor-') && protection.has(i.name) && !starterItems.has(i.id)).map(armor)];
const maneuvers = maneuverActions();
starter.actions.items = starter.actions.items.map(action => {
  const key = maneuverKey(action.id);
  if (key) return { ...maneuvers.find(a=>maneuverKey(a.id) === key), id:action.id, name:action.name, icon:action.icon };
  const ammo = ammunitionFor(action.name);
  const data = normalizeActionDefinition(action);
  return { ...data, ...(ammo ? { ammo } : {}), icon:action.icon };
});
const actions = maneuvers.filter(a=>!starter.actions.items.some(s=>maneuverKey(s.id)===maneuverKey(a.id)));
for (const weapon of gear.actions) {
  if (!arms.has(weapon.name) || !weapon.id.startsWith('chm-weapon-')) continue;
  const item = gear.items.find(i => i.actionId === weapon.id);
  if (!item?.weapon?.damageFormula || !/^\d+d\d+(?:\+@abilities.str.mod)?$/.test(item.weapon.damageFormula)) continue;
  const existing = starter.actions.items.find(a=>a.name === weapon.name);
  const description = '按中型武器结算。请 GM 核对熟练、持握方式和特殊效果。';
  if (!existing) actions.push({ ...normalizeActionDefinition(weapon), description, automation:'assisted' });
  items.push({id:item.id,name:item.name,slot:'武器',category:'weapon',quantity:1,equipped:false,usable:false,
    valueGp:item.valueGp,weight:item.weight,actionId:existing?.id || weapon.id,weapon:item.weapon,modifiers:[],
    description, automation:'assisted'});
}
const extras = {features,actions,items};
const names = { features:'专长和特性', actions:'武器攻击和战技', items:'装备和补给' };
for (const [key,records] of Object.entries(extras)) {
  const packId = 'pf1e-extra-' + key;
  const file = key + '-extra.json';
  const name = 'PF1e ' + names[key];
  const pack = {...starter[key], packId, name, items:records};
  const ids = [...starter[key].items,...records].map(i=>i.id);
  if (new Set(ids).size !== ids.length) throw new Error('重复 ID ' + key);
  await save(key + '.json',starter[key]);
  await save(file,pack);
  manifest.packs = manifest.packs.filter(p=>p.packId !== packId);
  manifest.packs.push({file,packId,category:key,name,count:records.length});
}
await save('manifest.json',manifest);
console.log(JSON.stringify({local:gear.report,extra:Object.fromEntries(Object.entries(extras).map(([k,v])=>[k,v.length]))}));
