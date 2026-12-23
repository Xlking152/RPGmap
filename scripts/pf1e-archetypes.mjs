import archetypePack from '../packs/pf1e/archetypes.json' with {type:'json'};
import { blocks } from './pf1e-career-details.mjs';

const replacement = /取代|替换|代替|替代|置换/;
const alteration = /调整|改变|修改|变更|更改/;
const marker = /(?:取代|替换|代替|替代|置换|调整|改变|修改|变更|更改)了?([^。；]{1,85})/g;
const coreAliases = {
  'fighter:弓手':'arch-archer', 'fighter:双持战士':'arch-two-weapon-warrior',
  'barbarian:坚毅狂暴者':'arch-invulnerable-rager','paladin:医护骑士':'arch-hospitaler',
  'ranger:野兽大师':'arch-beast-master','rogue:短刃宗师':'arch-knife-master',
};
// These entries have no standalone heading, or list the English title first.
const standalone = {
  1025:['hunter','宫廷猎人'], 1026:['slayer','华裳剑'], 1027:['summoner','精类召唤师'],
  1048:['witch','姜饼女巫'], 1291:['druid','歌利亚德鲁伊'],1308:['rogue','工兵'],
  1436:['paladin','混沌骑士'],1775:['bard','巨龙使者'],1998:['druid','河流德鲁伊'],
  2065:['kineticist','灰烬之地勇士'],2113:['inquisitor','契约监督者'],
};
const aliasClasses = { '盗贼':'rogue','圣骑士':'paladin','铳士':'gunslinger','枪手':'gunslinger',
  '炼金术士':'alchemist','炼金师':'alchemist','诗人':'bard','骑士':'cavalier','奥术师':'arcanist','游吟诗人':'bard','战争祭祀':'warpriest' };
const subheads = new Set(('元素拟态 变形者挥击 叶形者拟态 自武艺手册 意化形体 流派大师 自然形态 凶猛变身 突变变身 变形者冲刺 野猪 鳄鱼 海豚 蜻蜓 电鳗 螳螂 章鱼 蠍子 蜘蛛 骁骏 狻猊 精通武器变形 撕裂之爪 圣兽 '+
  '新狂暴之力 沼泽技能 前静默乐手 九刃星骑士团 游侠战斗流派 冻结剂 精类幻灵 植物 药草知识 女巫庇护主主题 古兽 传奇英灵 遥控构装陷阱 中的射击 原始召唤').split(' '));

function signature(label) {
  return label.replaceAll('铠甲','盔甲').replaceAll('护甲训练','盔甲训练').replaceAll('陷阱感知','陷阱感')
    .replaceAll('盗贼','游荡者').replaceAll('灵光','灵氲').replaceAll('野性变身','自然变身')
    .replaceAll('武器和盔甲擅长','武器防具擅长').replaceAll('女巫魔宠','魔宠')
    .replace(/第[一二三四五]/g,'').replace(/(?:每[日天]|[+\d（(]).*$/,'');
}

function sourceRange(def) {
  const features = def.classFeatures.map(f=>({f,key:signature(f.ruleKey||f.name)})).filter(x=>x.key.length>=2);
  return features.sort((a,b)=>b.key.length-a.key.length);
}

function findMatches(text,features) {
  // More specific matches consume their prefix (e.g. improved uncanny dodge).
  const raw = text.replace(/[（(][A-Za-z][^）)]*[）)]/g,'').replaceAll('铠甲','盔甲')
    .replaceAll('护甲训练','盔甲训练').replaceAll('陷阱感知','陷阱感').replaceAll('盗贼','游荡者')
    .replaceAll('灵光','灵氲').replaceAll('女巫魔宠','魔宠').replaceAll('野性变身','自然变身');
  const levels = [...raw.matchAll(/(\d+)(?=[、，,级])/g)].map(m=>+m[1]);
  const matches = [];
  const keys = [...new Set(features.map(x=>x.key))];
  let rest = raw;
  for (const key of keys) {
    if (!rest.includes(key)) continue;
    const start = rest.indexOf(key);
    const tail = rest.slice(start+key.length);
    const ranks = tail.match(/^\d+(?:[，、,]\d+)*/)?.[0].split(/[，、,]/).map(Number);
    const candidates = features.filter(x=>x.key===key);
    const multi = candidates.length>1;
    for (const [n,{f}] of candidates.entries()) {
      if (multi && ranks && !ranks.includes(n+1)) continue;
      if (multi && !ranks && raw.includes('级') && levels.length && !levels.includes(f.level)) continue;
      matches.push({id:f.id,level:f.level,name:f.name});
    }
    rest = rest.replaceAll(key,'');
  }
  return matches;
}

function definition(page,head,body,def,features,old) {
  const id = old?.id || 'arch-'+def.id+'-'+page.index+'-'+head.index;
  const grants = [], replaces = new Map(), alters = new Map(), missing = new Set();
  const labels = new Set();
  let current;
  function grant() {
    if (!current || !current.name || !current.level || current.level>20 || labels.has(current.name)) return;
    if (!current.mapped && !current.explicit) return;
    labels.add(current.name);
    grants.push({ id:id+'-grant-'+(grants.length+1),level:current.level,name:current.name });
  }
  for (const line of body) {
    const title = line.match(/^([\u3400-\u9fff·]{2,13})(?:[（(A-Za-z][^:。]{0,68})?:/);
    if (title && !/译者|来源|出处|出自|编注|译注|引用|[本此这该]能力|^(?:注|特殊|先决)/.test(title[1])) {
      grant();
      const level = line.split(':').slice(1).join(':').match(/^(?:在|从|当|自)?(?:第)?(\d{1,2})级/);
      current = {name:title[1],level:level?+level[1]:0,explicit:!!level};
    }
    for (const m of line.matchAll(marker)) {
      const change = replacement.test(m[0])?replaces:alters;
      const mapped = findMatches(m[1],features);
      if (!mapped.length) {
        if (/(?:能力|特性|取代|替换|替代|调整)/.test(m[0])) missing.add('部分替换或调整需裁定');
        continue;
      }
      for (const match of mapped) change.set(match.id,match);
      if (current) {
        current.level ||= Math.min(...mapped.map(x=>x.level));
        current.mapped = true;
      }
    }
  }
  grant();
  for (const key of replaces.keys()) alters.delete(key);
  if (!grants.length) missing.add('新增能力与获得等级');
  if (!replaces.size && !alters.size) missing.add('替换或调整的原能力');
  if (def.kind==='unchained' && [405,407].includes(page.index)) missing.add('与解放职业的适用性');
  const reference = !grants.length || (!replaces.size && !alters.size) || missing.has('与解放职业的适用性');
  const result = {
    id,name:head.name,baseClassId:def.id,baseClassName:def.name,sourceFile:page.file,category:'archetypes',
    icon:def.icon,summary:'替换 '+replaces.size+' 项，调整 '+alters.size+' 项，授予 '+grants.length+' 项。具体条件由主持人确认。',
    tags:[def.id,'archetype'],replaces:[...replaces.values()],alters:[...alters.values()],grants,
    support:reference?'reference':'assisted',missing:[...missing],
  };
  if (old) {
    result.name = old.name;
    result.icon = old.icon;
    result.summary = old.summary;
    // Preserve only grants corresponding to the same level in the revised table.
    for (const saved of old.grants) {
      const same = grants.find(x=>x.level===saved.level);
      if (same) Object.assign(same,{...saved,name:same.name});
    }
  }
  return result;
}

function titleCandidate(text,base,aliases) {
  const prefix = text.match(/^(.+?)变体:(.+)$/);
  if (prefix && aliases[prefix[1]]) {
    base = {id:aliases[prefix[1]]};
    text = prefix[2];
  }
  text = text.replace(/出自.*$/,'').replace(/ようじんぼう/,'').replace(/（变体）/,'');
  if (!text || text.length>78 || /。|:|翻译|译者|出自|^来源|^(?:前|新)?职业变体|^此|^本能力|^该能力|^译注/.test(text)) return;
  const short = text.replace(/^(?:.*?变体:)/,'').replace(/^(?:【[^】]*】|[一二三四五六七八九十]、)/,'');
  const match = short.match(/^([\u3400-\u9fff·\-]{2,15})(?:[（(]?([A-Za-z][A-Za-z\-'’,.&\x60]{2,64}))?(.*)$/);
  if (!match || /变体|学派|秘示域|魂域|血统|血脉|子域|巫术|天赋|^狂暴之力$|^黑刃$|^冠位之力$/.test(match[1])) return;
  const [,name,english,tail] = match;
  if (subheads.has(name) || /关于|能力取代|取代|取替|调整/.test(name)) return;
  const hinted = Object.keys(aliases).sort((a,b)=>b.length-a.length).find(c=>tail.includes(c+'变体') || tail.includes(c+'职业变体') || tail.includes('【'+c+'】'));
  if (!hinted && (!base || !english || !/^[)）]?(?:[（(，,［〔【\[].+|PFS.*)?$/.test(tail))) return;
  if (/^(?:.*[,，])?(?:Ex|Su|Sp)$/i.test(english||'') || /^(?:[（(](?:Ex|Su|Sp)[)）]|[)）]?(?:能力|职业|变体))/.test(tail)) return;
  const classId = base?.kind==='unchained'?base.id:aliases[hinted]||base?.id;
  if (!classId || name===base?.name || name===base?.name?.replace('解放','') || aliases[name]) return;
  return {name,classId,english:english?.toLowerCase()};
}

export function parseArchetypes(toc,classes) {
  const original = archetypePack.items;
  const data = new Map(), rejected = [], aliases = {...aliasClasses}, seen = new Set();
  const baseClasses = classes.filter(c=>!['prestige','npc'].includes(c.kind));
  for (const c of baseClasses) aliases[c.name]=c.id;
  const features = new Map(baseClasses.map(c=>[c.id,sourceRange(c)]));
  const pages = toc.filter(page=>page.file && page.path.some(v=>v.includes('变体')) && page.index>254 &&
    page.index!==459 && !/动物伙伴变体|魔宠变体|动物变体|神裔能力|魔裔能力/.test(page.path.join('/')));
  for (const page of pages) {
    const base = page.index<459 ? baseClasses.find(c=>c.sourceFile===toc.slice(0,page.index).reverse()
      .find(p=>p.path.length===3 && p.file && !p.name.includes('变体'))?.file)
      : baseClasses.find(c=>c.id===aliases[page.name.split(/变体|[+/]/)[0]]);
    const lines = blocks(page.html);
    if (page.index===1010) continue; // A mystery, not an oracle archetype.
    const heads = [];
    const single = standalone[page.index];
    if (single) heads.push({name:single[1],classId:single[0],index:0});
    if (page.index===1819) {
      for (const key of ['cleric','wizard']) {
        const c = baseClasses.find(x=>x.id===key);
        const item = definition(page,{index:0,name:'古卷学者'},lines,c,features.get(key));
        item.support = 'reference';
        item.missing = ['部分领域能力及法术位调整'];
        data.set(item.id,item);
      }
      continue;
    }
    for (const [index,text] of lines.entries()) {
      if (page.index===2187 && text.startsWith('圣兽')) heads.push({name:'圣兽',classId:'shifter',index});
      const match = titleCandidate(text,base,aliases);
      if (match) heads.push({...match,index});
    }
    let count = 0;
    for (const [n,head] of heads.entries()) {
      const c = baseClasses.find(x=>x.id===head.classId);
      if (!c) continue;
      const body = lines.slice(head.index+1,heads[n+1]?.index), text = body.join('');
      if (text.length<22 || !(replacement.test(text) || alteration.test(text) || /(?:变体|职业能力|[1-9]级时)/.test(text))) continue;
      const key = c.id+':'+head.name;
      const english = c.id+':'+head.english;
      if (seen.has(key) || (head.english && seen.has(english))) continue;
      const old = original.find(x=>x.id===coreAliases[key]);
      const item = definition(page,head,body,c,features.get(c.id),old);
      seen.add(key);
      if (head.english) seen.add(english);
      data.set(item.id,item);
      count++;
    }
    if (!count && !heads.length && lines.length && lines.some(s=>replacement.test(s)) &&
      !/秘示域|领域|子域|魂域|天赋|戒律|血统/.test(page.name)) rejected.push(page.file);
  }
  // Existing homebrew records remain addressable by old characters. Never
  // manufacture a rulebook provenance for cards that have no matching text.
  for (const old of original) if (!data.has(old.id)) data.set(old.id,{
    ...old,sourceFile:'archetypes.json',category:'archetypes',support:'reference',missing:['未核实原版同名规则'],
  });
  return { archetypes:[...data.values()], rejected };
}
