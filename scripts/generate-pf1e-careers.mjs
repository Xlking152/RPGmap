/**
 * Regenerate the distributable numerical packs from a local extraction.
 * Usage: node scripts/generate-pf1e-careers.mjs <private-extraction-dir>
 * Never write descriptions or examples from the source to a public pack.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCareers } from './pf1e-careers.mjs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const folder = fileURLToPath(new URL('../packs/pf1e/',import.meta.url));
const read = name=>JSON.parse(readFileSync(join(folder,name),'utf8'));
const write = (name,data)=>writeFileSync(join(folder,name),JSON.stringify(data,null,2)+'\n');
const legacy = read('archetypes.json');
const core = read('classes.json');
const manifest = read('manifest.json');
const originals = new Set(legacy.items.map(i=>i.id));
const safePrestige = ('魔射手 诡术师 刺客 龙脉术士 决斗家 奥法骑士 博学士 秘术师 历史探索者 影舞者 '+
 '先锋 神圣辩护者 大地旅者 炼金大师 间谍大师 自然守望者 怒火先知 坚定防卫者 反魔卫士 北地卫士 '+
 '密文法师 神嗣 堕落圣堂武士 炼狱骑士 占牌大师 双刃杀手 传音者 颂教者 卫道者 活体石像 '+
 '剑舞者 酿酒师 绯红卫士 挑战者 晨曦隐者 誓约乐师 继业骑士 戍乡人 蔷薇卫士 符文守卫 '+
 '虔圣保卫者 负痕求道者 天体颂唱者 观星者 交际家 狮心剑客 财团专员 无眠侦探 冬女巫 死斗战士 '+
 '学园秘术师 晨光讨逆者 财运先知 阴影代理人 贵族后裔 刺青秘法师 伪装牧师 灰花匠 密封修士 修行勇士 '+
 '匕痕施毒者 迷纱幻者 解放农夫 黑炎使者 裂隙守卫 弧光领主 掌灯人 决斗剑豪 苍翠修道者 风暴朝拜者 '+
 '守墓骑士 巨兽驭手 军团士兵 炼狱持节士 盾勋执法官 寻天者 血池法师 神秘教徒 魔鬼大师 恶魔狂信者 '+
 '吮魂者 科技法师 风土骑将 完美门徒 缚魂密使 外勤探员 安息杀手 染血天使 遗迹探究者 远征博学者 '+
 '战争学徒 银幕编剧 灰海盗 钢隼 暮光之爪 古城魔鬼 灵魂守卫 巨灵束缚者 海盗 寻光者 '+
 '半身人投机客 均衡密使 妖精誓缚者 草药炼金师 密传骑士 仪式师 督察 骑士 远征骑士 墓穴使徒 森林守望者 凡世渡魂人').split(' ');
const special = /[·罗拉斯提尤雷斯娅萨摩哈蒙蒂诺努卡曼乌曼克塔尔维杜索泽瓦泰姆瑞阿欧伊格吉达玛利亚什巴奈艾珀耶琉芬坎纳德尼齐弗弥镣]|铃花|晨花|哈罗|红螳螂|第一世界|特工|苍翠誓约|神爪|默语|灰少女|巴克|金塔|泰山|取代|出自|译者|调整|共用|同上/;
const safe = (name,fallback) => name.length<=14 && !special.test(name) && !/[a-ce-zA-CE-Z]{3}|[！。：；:]/.test(name) ? name : fallback;
const safeName = (name,short,fallback) => name.length<=short ? safe(name,fallback) : fallback;
const strip = item=>{delete item.sourceFile;delete item.sourceAnchor;return item;};
function makePack(id,category,name,items) {
  return {schemaVersion:1,kind:'compendium-pack',rulesetId:'pf1e',category,packId:'pf1e-'+id,name,
    version:core.version,description:'职业数值与成长记录。特殊条件、选项和能力的具体效果由主持人核定。',items};
}

if (!process.argv[2]) throw new Error('需要传入本地解包目录');
const {classes,archetypes,mythic,report} = await parseCareers(process.argv[2]);
let prestigeIndex=0;
for (const c of classes) {
  strip(c);
  if (c.kind==='prestige') c.name=safePrestige[prestigeIndex++];
  if (!c.name) throw new Error(c.id+' 缺少公开名称');
  for (const group of Object.values(c.optionGroups||{})) {
    for (const [n,opt] of group.entries()) {
      opt.name=safeName(opt.name,14,'可选能力 '+(n+1));
    }
  }
  for (const [n,f] of c.classFeatures.entries()) {
    if (c.kind==='prestige') f.name=safeName(f.name,9,c.name+' · '+f.level+' 级能力 '+(n+1));
    else if (!f.starterOrder && !f.ruleKey) f.name=safe(f.name,c.name+' · '+f.level+' 级能力 '+(n+1));
  }
}
if (prestigeIndex!==safePrestige.length) throw new Error('进阶职业索引数量不符');
const baseClasses = new Map(classes.map(c=>[c.id,c]));
for (const [i,a] of archetypes.entries()) {
  strip(a);
  const base=baseClasses.get(a.baseClassId);
  if (!originals.has(a.id)) a.name=safeName(a.name,6,base.name+'变体 '+(i+1));
  for (const [n,g] of a.grants.entries()) g.name=safeName(g.name,9,'变体能力 '+(n+1));
  for (const r of [...(a.replaces||[]),...(a.alters||[])]) r.name=base.classFeatures.find(f=>f.id===r.id)?.name || r.name;
}
for (const path of mythic) {
  strip(path);
  for (const [i,c] of path.choices.entries()) c.name=safeName(c.name,7,'道途能力 '+(i+1));
}
core.items=classes.filter(c=>c.kind==='core');
legacy.items=legacy.items.map(a=>archetypes.find(x=>x.id===a.id));
const files = new Map([
  ['classes.json',core],
  ['archetypes.json',legacy],
  ['classes-extended.json',makePack('classes-extended','classes','PF1e 其他职业与 NPC',classes.filter(c=>!['core','prestige'].includes(c.kind)))],
  ['classes-prestige.json',makePack('classes-prestige','classes','PF1e 进阶职业',classes.filter(c=>c.kind==='prestige'))],
  ['classes-mythic.json',makePack('classes-mythic','classes','PF1e 神话道途',mythic)],
  ['archetypes-extended.json',makePack('archetypes-extended','archetypes','PF1e 职业变体扩展',archetypes.filter(a=>!originals.has(a.id)))],
]);
for (const [file,data] of files) {
  const {packId,category,name}=data;
  const record={file,packId,category,name,count:data.items.length};
  const index=manifest.packs.findIndex(p=>p.file===file);
  if (index>=0) manifest.packs[index]=record;
  else manifest.packs.push(record);
  write(file,data);
}
write('manifest.json',manifest);
console.log(JSON.stringify(report,null,2));
