/**
 * Pathfinder SC 2.32.0 career indexes. Reads local, previously extracted data
 * only. No HTML, images or prose are shipped in the reference packs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeHtmlBuffer, stripHtmlToText } from './import-pf1e-chm.mjs';
import { prepareClasses, parseMythic } from './pf1e-career-details.mjs';
import { parseArchetypes } from './pf1e-archetypes.mjs';
import { sourceBook } from './pf1e-book-resources.mjs';

const groups = [
  ['core', [256,259,264,270,275,282,286,290,294,297,301],
    'barbarian bard cleric druid fighter monk paladin ranger rogue sorcerer wizard'],
  ['base', [307,312,316,320,324,329,333,337,343,346,351],
    'alchemist antipaladin cavalier gunslinger inquisitor magus ninja oracle samurai summoner witch'],
  ['hybrid', [356,360,364,366,369,373,377,381,385,389],
    'arcanist bloodrager brawler hunter investigator shaman skald slayer swashbuckler warpriest'],
  ['unchained', [395,399,403,406], 'unchained-summoner unchained-monk unchained-barbarian unchained-rogue'],
  ['occult', [412,419,423,427,432,438], 'kineticist medium mesmerist occultist psychic spiritualist'],
  ['other', [444,452,455,457], 'vigilante shifter vampire-hunter omdura'],
];
const NPC = { adept:'导师', aristocrat:'望族', commoner:'平民', expert:'专家', warrior:'武者' };
const names = { 286:'圣武士', 294:'游荡者', 395:'解放召唤师', 399:'解放武僧', 403:'解放野蛮人',
  406:'解放游荡者', 499:'活体石像', 970:'科技法师', 1809:'外勤探员' };
const prestigeIds = {
  464:'arcane-archer', 465:'arcane-trickster', 466:'assassin', 467:'dragon-disciple', 469:'duelist',
  470:'eldritch-knight', 471:'loremaster', 472:'mystic-theurge', 473:'chronicler', 474:'shadowdancer',
};
// Spell slots are indexed by spell level, including level zero for prepared casters.
const cast = {
  254: 'wis divine prepared 0', 259: 'cha arcane spontaneous', 264: 'wis divine prepared 0',
  270: 'wis divine prepared 0', 286: 'cha divine prepared', 290: 'wis divine prepared',
  297: 'cha arcane spontaneous', 301: 'int arcane prepared 0', 307: 'int alchemy prepared',
  312: 'cha divine prepared', 324: 'wis divine spontaneous', 329: 'int arcane prepared 0',
  337: 'cha divine spontaneous', 346: 'cha arcane spontaneous', 351: 'int arcane prepared 0',
  356: 'int arcane hybrid', 360: 'cha arcane spontaneous', 366: 'wis divine spontaneous',
  369: 'int alchemy prepared', 373: 'wis divine prepared 0', 377: 'cha arcane spontaneous',
  389: 'wis divine prepared 0', 395: 'cha arcane spontaneous', 419: 'cha psychic spontaneous',
  423: 'cha psychic spontaneous', 427: 'int psychic spontaneous', 432: 'int psychic spontaneous',
  438: 'wis psychic spontaneous', 455: 'wis divine spontaneous', 457: 'cha divine spontaneous',
  494: 'cha arcane spontaneous', 526: 'cha arcane spontaneous',
};
const listKeys = {297:'法师',337:'牧师',356:'法师',369:'炼金术师',377:'吟游诗人',389:'牧师',455:'审判者',494:'双刃杀手',526:'财运先知'};
// Also scan supplemental books, including multiple careers sharing one page.
// null marks the same class already present under its main rules heading.
const supplements = {
  1064:['安息杀手',null], 1066:['染血天使'], 1069:['协会探究者','协会博学者','战争学徒'], 1070:['银之编剧'],
  1071:[null,'灰海盗','钢隼','暮光之爪'], 1073:['西冠魔鬼'], 1277:['灵魂守卫'], 1420:['巨灵束缚者'],
  1707:['内海海盗'], 1748:['寻光者'], 1757:['半身人投机客'], 1796:['均衡密使'], 1962:['妖精誓缚者'],
  2017:['苏比亚炼金师'], 2235:['密传骑士'], 2236:['仪式师'], 2243:['督察'], 2263:['骑士'],
  2268:['后继者远征骑士'], 2274:['墓穴使徒'], 2303:['切尔纳萨多守望者'], 2323:['凡世渡魂人'],
};
const unique = values => [...new Set(values)];
const tidy = value => String(value || '').replace(/<[^>]*>/g,'').replace(/&nbsp;|\s+/g,'')
  .replace(/&#(\d{1,6});/g,(_,n)=>String.fromCodePoint(+n)).replaceAll('＋','+').replaceAll('：',':');
const number = value => Number.parseInt(value,10);

function pages(dir) {
  const toc = [], stack = [], cache = new Map();
  const read = file => {
    if (!/^[a-zA-Z0-9_-]+\.(?:html?|hhc)$/i.test(file)) throw new Error('不支持的职业文件名 ' + file);
    if (!cache.has(file)) cache.set(file, decodeHtmlBuffer(readFileSync(join(dir,file))));
    return cache.get(file);
  };
  let last;
  for (const match of read('toc.hhc').matchAll(/<UL>|<\/UL>|<param name="Name" value="([^"]+)">\s*<param name="Local" value="([^"]*)">/ig)) {
    if (match[0].toUpperCase()==='<UL>') stack.push(last);
    else if (match[0].toUpperCase()==='</UL>') stack.pop();
    else {
      last = match[1];
      const file = match[2].split('#')[0];
      toc.push({ index:toc.length, path:[...stack.filter(Boolean),last], file, name:last,
        get html() { return read(file).replace(/<head\b[^>]*>[\s\S]*?<\/head>/i,''); } });
    }
  }
  // Anchors guard against a different edition silently being assigned 2.32 ids.
  if (toc[256]?.name !== '野蛮人' || toc[464]?.name !== '魔射手' || toc[561]?.name !== '大法师') {
    throw new Error('职业目录结构与简体中文 2.32.0 不符，请核对规则书版本');
  }
  return toc;
}

function tables(html,index) {
  // Some pages omit closing cell tags, contain empty nested tables or use
  // line breaks inside a single row of columns (the shifter).
  let flat = html;
  for (let pass=0;pass<4;pass++) {
    const next = flat.replace(/<table\b[^>]*>\s*<tbody>\s*<tr>\s*<td>\s*<\/td>\s*<\/tr>\s*<\/tbody>\s*<\/table>/ig,'');
    if (next===flat) break;
    flat = next;
  }
  return [...flat.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/ig)].map(match=>{
    const rows = match[1].split(/<tr\b[^>]*>/ig).slice(1).map(x=>x.split(/<t[dh]\b[^>]*>/ig).slice(1));
    if (index===452 && rows.length===1) {
      const cols = rows[0].map(x=>x.split(/<br\s*\/?>/ig).map(tidy));
      return cols[0].map((_,i)=>cols.map(c=>c[i]));
    }
    const spaced = rows.some(row=>row.length>9 && !tidy(row[1]) && tidy(row[2])?.startsWith('+') && !tidy(row[3]));
    return rows.map(row=>row.filter((_,i)=>!spaced || !(i%2)).map(tidy));
  });
}

function textRows(html) {
  const raw = stripHtmlToText(html);
  const matches = [...raw.matchAll(/(?:^|\s)(10|[1-9])级?\s*(\+\d+)\s*(\+\d+)\s*(\+\d+)\s*(\+\d+)/g)];
  return matches.map((m,i)=>{
    let rest = tidy(raw.slice(m.index+m[0].length,matches[i+1]?.index)).split(/职业能力|武器与|职业特性|臃肿学徒/)[0];
    const advances = rest.match(/\+1施法等级|现有施法者职业等级\+1/)?.[0] || '';
    return [...m.slice(1),rest.replace(advances,''),advances];
  });
}

function skills(text) {
  const section = text.split(/(?:升级|每级|每等级)?技能点/)[0].replace(/本职技能。/g,'').split(/本职技能|职业技能/).at(-1);
  const normalized = section.replaceAll('手艺','工艺').replaceAll('奥术','奥秘').replaceAll('神秘','奥秘')
    .replaceAll('逃脱','脱逃').replaceAll('辨识法术','法术辨识').replaceAll('本地','地方')
    .replaceAll('驯兽','驯养动物').replaceAll('工程学','工程').replaceAll('地下城','地城');
  const names = '特技 估价 唬骗 攀爬 工艺 交涉 解除装置 易容 脱逃 飞行 驯养动物 医疗 威吓 语言学 察觉 表演 专业 骑术 察言观色 巧手 法术辨识 隐匿 生存 游泳 使用魔法装置'.split(' ');
  const list = names.filter(s=>normalized.includes(s));
  const schools = '奥秘 地城 工程 地理 历史 地方 自然 贵族 位面 宗教'.split(' ');
  const knowledge = [...normalized.matchAll(/知识[（(〔]([^）)〕]*)/g)].map(m=>m[1]).join(',');
  for (const s of schools) {
    if (/所有|全部|全选/.test(knowledge) || knowledge.includes(s)) list.push('知识（'+s+'）');
  }
  return list;
}

function prerequisites(text) {
  const raw = text.split(/进阶(?:先决)?(?:条件|要求|需求)|先决条件|进阶资格|成为条件/).at(-1).split(/本职技能|职业技能|等级(?:基本攻击|BAB)|表:/)[0].slice(-620);
  const bab = number(raw.match(/(?:基本攻击(?:加值|加成)?|BAB)[（(]?[^:。]{0,8}:?\+(\d+)/i)?.[1]);
  const ranks = [...raw.matchAll(/([\u4e00-\u9fff]{2,6}(?:[（(][^\s()（）]{1,5}[）)])?)[:]?(\d{1,2})(?:级|阶|点)/g)]
    .filter(m=>skills('本职技能'+m[1]).length===1 && !/施法|法术等级/.test(m[1]))
    .map(m=>({name:skills('本职技能'+m[1])[0],ranks:+m[2]}));
  const spell = raw.match(/([1-9一二三四五六七八九])(?:级|环)(?:或更高)?(?:的)?(奥术|神术|法术|异能法术)/);
  const minimumSpellLevel = spell && (number(spell[1]) || '〇一二三四五六七八九'.indexOf(spell[1]));
  const requires = unique([...raw.matchAll(/(技能|专长|阵营|法术|语言|种族|信仰|特殊|职业能力|武器和防具擅长|神祇|神祗|派系|熟练|武器擅长|职业特性)[（(a-zA-Z）)]*:/g)].map(m=>m[1]));
  return { ...(bab ? { bab } : {}), ...(ranks.length && !raw.includes('或') ? { skills:ranks } : {}),
    ...(minimumSpellLevel ? { minimumSpellLevel, spellTradition:({奥术:'arcane',神术:'divine',异能法术:'psychic'})[spell[2]] || 'any' } : {}),
    manual:unique([...requires,'其他入职条件']) };
}

function slotTable(rows,offset,start,bonus=false) {
  return Object.fromEntries(rows.map(row=>[number(row[0]),Object.fromEntries(
    row.slice(offset).flatMap((value,i)=>{
      const n = number(value?.split('+')[bonus ? 1 : 0]);
      return Number.isFinite(n) ? [[i+start,n]] : [];
    })
  )]));
}

function casting(def,index,rows,other) {
  if (cast[index] && (index!==254 || def.id==='adept')) {
    const [ability,tradition,type,first='1'] = cast[index].split(' ');
    const offset = index===389 ? 7 : 6;
    def.spellListKey = listKeys[index] || def.name;
    def.spellcasting = { ability, tradition, type, maxSpellLevel:Math.max(...rows.map(r=>r.length-offset-1+number(first))) };
    if (index===494) def.spellcasting.schools = ['幻术','变化'];
    if (index===526) def.spellcasting.schools = ['预言','附魔'];
    if ([286,290,312,455].includes(index)) def.spellcasting.casterLevelOffset = -3;
    def.spellSlotsByLevel = slotTable(rows,offset,+first);
    if (index===264) def.bonusSlotsByLevel = slotTable(rows,offset,+first,true);
    if (type!=='prepared' && other.length && index!==427) {
      def[type==='hybrid'?'spellsPreparedByLevel':'spellsKnownByLevel'] = slotTable(other,1,[360,455,494,526].includes(index)?1:0);
    }
    return;
  }
  if (def.kind!=='prestige' || index===483) return;
  const advanceWhen = rows.map(row=>index===1420 ? row[5]?.includes('现有施法者等级') : /\+1|1级|施法/.test(row[6]));
  if (!advanceWhen.some(Boolean)) return;
  const labels = rows.map(row=>row[6]).join('');
  const tradition = ({464:'arcane',467:'arcane',479:'alchemy',482:'divine',522:'arcane',2268:'divine'})[index]
    || (/奥术/.test(labels) ? 'arcane' : /神术/.test(labels) ? 'divine' : 'any');
  const traditions = index===472 ? ['arcane','divine'] : [tradition];
  def.spellcasting = { advanceWhen, traditions, ...([479,522].includes(index) ? { requiredClassId:index===479?'alchemist':'witch' } : {}) };
  if (index===467) def.spellcasting.requiredType = 'spontaneous';
  if (index===2268) def.spellcasting.allowedClassIds = ['cleric','paladin'];
}

function parseClass(page,id,kind,name,npcIndex=0) {
  const {index,html} = page;
  const allText = tidy(html);
  let raw = kind==='npc' ? allText.split(/阵营:任意/)[npcIndex+1] || '' : allText;
  if (supplements[index]?.length>1) {
    const hits = [...raw.matchAll(/生命骰[^。]{0,18}?d(?:6|8|10|12)/ig)];
    raw = raw.slice(hits[npcIndex].index,hits[npcIndex+1]?.index);
  }
  if (index===1748) raw = raw.replace('职业技能（每等级4+智力调整值）','每级技能点4+智力');
  const grid = tables(html,index);
  const main = grid.filter(a=>/强韧|反射/.test(a.slice(0,3).flat().join('')) && a.length>=4)[npcIndex] || [];
  const valid = row=>row.length>=5 && number(row[0])>=1 && row[1]?.startsWith('+');
  const rows = [551,556,557].includes(index)?textRows(html):index===1748
    ? [...raw.matchAll(/([1-5])(?:st|nd|rd|th)(\+\d)(\+\d)(\+\d)(\+\d)(.*?)(?=[1-5](?:st|nd|rd|th)\+|每级技能点)/g)].map(m=>m.slice(1))
    : main.filter(valid);
  const other = grid[grid.indexOf(main)+1]?.filter(row=>number(row[0])>=1 && !row[1]?.startsWith('+')).slice(-rows.length) || [];
  const maxLevel = kind!=='prestige'?20:[2263,2268].includes(index)?3:[1420,1748,1757,2274].includes(index)?5:10;
  const hit = raw.match(/(?:生命骰|HD:)[^。]{0,18}?d(6|8|10|12)/i)?.[1];
  const skillRanks = number(raw.match(/技能点[^。]{0,36}?([2468])\+智力/i)?.[1]);
  const classSkills = index===970 ? [] : skills(index===1748 ? raw.split('每级技能点4+智力')[1]?.split('职业特性')[0] || '' : raw);
  const missing = [];
  if (!hit) missing.push('生命骰');
  if (!skillRanks) missing.push('每级技能点');
  if (!classSkills.length && id!=='expert') missing.push('本职技能');
  if ([1748,2263].includes(index)) missing.push('旧版技能换算');
  const levelTable = rows.map(row=>({ bab:number(row[1]),fort:number(row[2]),ref:number(row[3]),will:number(row[4]) }));
  if (rows.length!==maxLevel || rows.some((r,i)=>number(r[0])!==i+1) ||
    levelTable.some(row=>Object.values(row).some(v=>!Number.isInteger(v)))) missing.push('逐级攻击和豁免表');
  const last = levelTable.at(-1) || {};
  const def = { id, name, sourceFile:page.file, category:'classes', kind, maxLevel, hitDie:hit?'d'+hit:null,
    skillRanksPerLevel:skillRanks||null, classSkills, levelTable,
    babProgression:last.bab===maxLevel?'full':last.bab===maxLevel/2?'half':'medium',
    saveProgressions:Object.fromEntries(['fort','ref','will'].map(k=>[k,last[k]>=maxLevel/2?'good':'poor'])),
    ...(kind==='prestige'?{ prerequisites:prerequisites(raw) }:{}),
    support:missing.length?'reference':'assisted', missing, tags:[kind], classFeatures:[] };
  casting(def,index,rows,other);
  for (const row of rows) {
    const level = number(row[0]);
    const column = [364,483].includes(index)?6:5;
    const cell = (row[column] || '').replace('狂血之力血怒','狂血之力，血怒').replace('动物之力自然训练','动物之力，自然训练')
      .replace('念力催眠师诡计','念力，催眠师诡计').replace('念力精神增幅','念力，精神增幅').replace('+1现有施法者等级，','');
    const featureNames = cell.replace(/[(（]([^()（）]*)[)）]/g,m=>m.replace(/[,，、]/g,'·')).split(/[、,，；;]/)
      .map(s=>s.replace(/^[—－-]+|[。*]+$/g,'')).filter(Boolean);
    for (const [n,label] of featureNames.entries()) {
      def.classFeatures.push({ id:id+'-'+level+'-'+(n+1), level, name:label });
    }
  }
  return def;
}

function parseClasses(toc) {
  const classes = [];
  for (const [kind,indices,ids] of groups) {
    indices.forEach((i,n)=>classes.push(parseClass(toc[i],ids.split(' ')[n],kind,names[i]||toc[i].name)));
  }
  for (const [n,[id,name]] of Object.entries(NPC).entries()) classes.push(parseClass(toc[254],id,'npc',name,n));
  for (const page of toc.filter(t=>t.file && (t.path[1]==='进阶职业' && ![462,468,500,501,516].includes(t.index)
    || [970,1098,1099,1101,1809].includes(t.index)))) {
    const id = prestigeIds[page.index] || 'prestige-'+page.file.split('.')[0].replace('page_','');
    classes.push(parseClass(page,id,'prestige',names[page.index]||page.name));
  }
  for (const [i,names] of Object.entries(supplements)) {
    names.forEach((name,n)=>{
      if (name) classes.push(parseClass(toc[i],'prestige-extra-'+i+'-'+(n+1),'prestige',name,n));
    });
  }
  return classes;
}

export async function parseCareers(dir, book = sourceBook()) {
  const toc = pages(dir);
  const classes = parseClasses(toc);
  prepareClasses(classes,toc,book);
  const { archetypes,rejected } = parseArchetypes(toc,classes,book);
  const mythic = parseMythic(toc,tables);
  const report = {
    groups:Object.fromEntries([...new Set(classes.map(c=>c.kind))].map(k=>[k,classes.filter(c=>c.kind===k).length])),
    incomplete:classes.filter(c=>c.missing.length).map(c=>({ id:c.id, missing:c.missing })),
    mythic:mythic.length,archetypes:archetypes.length,unresolvedArchetypePages:rejected,
    buildableClasses:classes.filter(c=>c.support!=='reference').length,
    assistedArchetypes:archetypes.filter(c=>c.support==='assisted').length,
  };
  return {classes,archetypes,mythic,report};
}
