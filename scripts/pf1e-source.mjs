import { inheritSpellFields, spellComponents } from './pf1e-spell-fields.mjs';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const CHM_SHA256 = '181ec15ec1a2c778049a33bbe13f60445c3031e85a909605bf6656f2eaa75a47';
export function decodeBook(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}
function plain(s) {
  return s.replace(/&(nbsp|amp|quot|lt|gt|apos|#\d+|#x[a-f0-9]+);/gi, (_, k) => {
    const i = k[0] === '#' ? Number(k.slice(1).replace(/^x/i, '0x')) : 0;
    return i > 0 && i <= 0x10ffff ? String.fromCodePoint(i) :
      ({ nbsp:' ', amp:'&', quot:'"', lt:'<', gt:'>', apos:"'" })[k.toLowerCase()] || ' ';
  }).normalize('NFKC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g,' ').trim();
}

export function readIndex(html) {
  const links = [], stack = [];
  let title = '';
  for (const m of html.matchAll(/<ul\b|<\/ul>|<param\s+name="(Name|Local)"\s+value="([^"]*)"/gi)) {
    if (/^<ul/i.test(m[0])) stack.push(title);
    else if (!m[1]) stack.pop();
    else if (/name/i.test(m[1])) title = plain(m[2]);
    else {
      let url = plain(m[2]);
      try { url = decodeURIComponent(url); } catch { /* literal % */ }
      const [file, anchor = ''] = url.split('#');
      links.push({ title, trail:stack.slice(1), file, anchor });
    }
  }
  return links;
}

export function bookLines(html) {
  return html.replace(/<!--[\s\S]*?-->|<(style|script|head)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .replace(/\s+/g,' ')
    .replace(/<a\b[^>]*?\b(?:name|id)=["']?([^"'\s>]+)[^>]*>/gi, '\n¶$1\n')
    .replace(/<(?:s|strike|del)\b[^>]*>|<[^>]+line-through[^>]*>/gi, '†')
    .replace(/<br\b[^>]*>|<\/(?:p|h\d|tr|td|div|li)>/gi,'\n')
    .replace(/<[^>]*>/g,'').split('\n').map(plain).filter(Boolean);
}

const classes = new Set('法师 术士 牧师 德鲁伊 圣武士 游侠 吟游诗人 炼金术师 女巫 召唤师 审判者 魔战士 先知 反圣武士 血怒者 萨满 猎人 战斗祭司 奥能师 歌者 战歌者 战巫 通灵者 灵媒 催眠师 操念使 逸闻学者 召魂师 秘学士 异能者 灵能师 通灵师 唤魂师 灵能使 召灵师 灵能法师 神导士 通念师 唤魂者 先祖 破法者 调查员'.split(' '));
classes.add('导师');
classes.add('解放召唤师');
const aliases = { 唤魂者:'唤魂师', 通灵师:'通灵者', 圣骑士:'圣武士', 诗人:'吟游诗人', 炼金术士:'炼金术师', 反圣骑士:'反圣武士', 邪武士:'反圣武士', 召唤术士:'召唤师',
  炼金师:'炼金术师', 异能师者:'异能者', 判官:'审判者', 审判长:'审判者', 魔战:'魔战士',
  血脉狂怒者:'血怒者', 血脉暴怒者:'血怒者', 战斗祭祀:'战斗祭司', 战争祭司:'战斗祭司', 战争祭祀:'战斗祭司', 巡林客:'游侠', 游吟诗人:'吟游诗人', 审判官:'审判者', 异能师:'异能者' };
export function readLevels(text) {
  text = text.replace(/召唤师\s*[（(]U[）)]/gi, '解放召唤师')
    .replace(/术士\/巫师|术士法师|法术\/术士/g, '术士/法师').replace(/牧师,(?=\d)/g, '牧师');
  const result = {};
  for (const m of text.replace(/\s*[/、／]\s*/g,'/').matchAll(/([\p{Script=Han}]+(?:\/[\p{Script=Han}]+)*)\s*[:第]?\s*([0-9])(?!\d)/gu)) {
    for (let label of m[1].split('/')) {
      label = label.replace(/^(?:法术等级|等级|环位|环阶)/,'');
      const key = aliases[label] || label;
      if (classes.has(key)) result[key==='血怒者'?'血脉狂怒者':key] = Number(m[2]);
    }
  }
  return result;
}
const label = /^(派系|系别|学派|法术等级|等级|环位|环阶|施法时间|施放时间|施法动作|动作(?=\s*:)|成分|法术成分|构成|施法成分|材料成分|组成部分|范围|距离|射程|目标或区域|法术目标|目标|区域|效果|作用范围|持续时间|持续|豁免检定|豁免|法术抗力|抗力|领域|子域|血脉|奥秘|描述|法术描述)\s*[:;]?\s*(.*)$/;
const fields = { 施放时间:'castingTime', 动作:'castingTime', 材料成分:'components', 组成部分:'components', 目标或区域:'targetText', 法术目标:'targetText', 施法时间:'castingTime', 施法动作:'castingTime', 成分:'components', 法术成分:'components', 构成:'components', 施法成分:'components', 范围:'rangeText', 距离:'rangeText', 射程:'rangeText', 目标:'targetText', 区域:'areaText', 作用范围:'areaText', 效果:'effectText', 持续时间:'duration', 持续:'duration', 豁免检定:'saveText', 豁免:'saveText', 法术抗力:'spellResistance', 抗力:'spellResistance' };
const slug = s => s.toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const digest = v => createHash('sha256').update(v).digest('hex').slice(0,16);

export function scanSpells(lines, file, source, audit = []) {
  const spells = [];
  let anchor = '', start = 0;
  const sourceRows = lines.flatMap(line => line.split(/(?:\s*;\s*|\s+)(?=(?:环位|法术等级|等级|环阶|法术抗力)\s*[:\s])/));
  const rows = [];
  for (const [i,line] of sourceRows.entries()) {
    // Some supplements print a delta block without repeating the base spell's school.
    if (/^(?:环位|法术等级)\s*:?\s*[\u3400-\u9fff]/.test(line) &&
        /[\u3400-\u9fff].*\([A-Za-z][A-Za-z ,.'’-]+\)$/.test(sourceRows[i-1] || '') &&
        !label.test(sourceRows[i-1])) rows.push('学派 参照原术');
    rows.push(line);
  }
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i];
    if (line.startsWith('¶')) { anchor = line.slice(1); start = i; continue; }
    if (!/^(?:学派|派系|系别)/.test(line) || line.length > 100) continue;
    const j = rows.slice(i+1,i+6).findIndex(t => /^(?:环位|法术等级|等级|环阶)/.test(t));
    if (j < 0) continue;
    const levelAt = i+1+j;
    const school = rows.slice(i,levelAt).join(' ').replace(/^(?:学派|派系|系别)\s*:?\s*/,'').trim();
    let levels = rows[levelAt].replace(/^(?:环位|法术等级|等级|环阶)\s*:?\s*/,'');
    if (!levels) levels = rows[levelAt+1] || '';
    const spellLevels = readLevels(levels);
    const sourceAnchor = i-start < 8 ? anchor : '';
    const title = rows.slice(Math.max(0,i-6),i).reverse().find(t=>!/^¶|^※|^出自|^(?:译者|来源|出处|来自|译注|原文)[: ]/.test(t)) || '';
    if (file==='page_601.html') { audit.push({file,sourceAnchor,title,school,levels,reason:'独立真言系统'}); continue; }
    const clean = title.replace(/†|【PFS.*?】/gi,'').replace(/\|本条翻译致谢.*$|\[\/b\].*$|\s*Google 一下$/i,'').replace(/\s*(?:\[[^\]]+\]|\([\u3400-\u9fff·-]+\))\s*$/,'').trim();
    const match = clean.match(/^(.{1,35}?)\s*\(([A-Za-z][^()]{0,85})\)\s*[*★※]?$/) ||
      clean.match(/^([^a-zA-Z]{1,30}?)\s*([A-Za-z][A-Za-z ,’'.-]{1,85})$/);
    let name = (match?.[1] || clean).trim();
    const englishName = (match?.[2] || '').trim();
    // A heading can start before the HTML anchor (e.g. 目盲/ + 耳聋术).
    const prefix = sourceAnchor && rows[start-1];
    if (englishName.includes('/') && /^[\u3400-\u9fff]{1,10}\/$/.test(prefix) && !name.includes('/')) name = prefix + name;
    if (/^power word[, ]/i.test(englishName) && !name.includes('真言术')) name='真言术:'+name;
    if (!/[\u3400-\u9fff]/.test(name) || name.length>26 || /[。;，,]|https?|[()]/.test(name) || !Object.keys(spellLevels).length || !school) {
      audit.push({file,sourceAnchor,title,school,levels,reason:'核对名称、学派或法表'}); continue;
    }
    const key = slug(englishName) || slug(sourceAnchor.replace(/^spell-/i,'')) || digest(name);
    const item = { id:'pf1e-spell-'+key, name, englishName, source, sourceFile:file, sourceAnchor, category:'spell', school,
      spellLevels, spellLevel:Math.min(...Object.values(spellLevels)), levelText:levels, automation:'manual' };
    if (title!==clean) item.sourceTitle = title;
    let k = levelAt+1;
    if (rows[k] === levels) k++;
    for (; k < Math.min(rows.length,levelAt+20); k++) {
      if (/^(施法|法术效果)$/.test(rows[k])) continue;
      if (k===levelAt+1 && /^(?:圣武士|牧师|法师|术士|游侠|德鲁伊)\s*\d/.test(rows[k]) && label.test(rows[k+1] || '')) continue;
      const part = label.exec(rows[k].replace(/。$/,''));
      if (!part || part[1].includes('描述') || rows[k].slice(0,-1).includes('。') || rows[k].length > 160) break;
      const field = fields[part[1]];
      let value = part[2];
      if (!value && rows[k+1] && !label.test(rows[k+1]) && !rows[k+1].startsWith('¶')) value = rows[++k];
      if (field && value && !item[field]) item[field] = value;
    }
    let end = k;
    while (end < rows.length && !rows[end].startsWith('¶') && !/^(?:学派|派系|系别)/.test(rows[end]) && end-k<45) end++;
    item.description = rows.slice(k, end - (/^(?:学派|派系|系别)/.test(rows[end]) ? 1 : 0)).join('\n').slice(0,10000);
    if (title.includes('†') || /PFS|协会禁用/i.test(title)) item.pfsNote = '原文有删除线或协会标记，请由 GM 核对适用范围。';
    spells.push(item);
  }
  return spells;
}

// A spell entry can predate a later class. Use an exact English list match,
// keep a conflicting explicitly printed level for review, never a substring.
const restrictedLists = [
  { name:'双刃杀手', file:'page_292.html', schools:/^(幻术|变化)/, additions:[
    ['obscuring-mist','true-strike'], ['darkness','summon-swarm'], ['fog-cloud','see-invisibility'],
    ['clairaudience-clairvoyance','hold-person'], ['dimension-door','modify-memory'],
  ] },
  { name:'财运先知', file:'page_782.html', schools:/^(预言|附魔|惑控)/, additions:[
    ['divine-favor','floating-disk'], ['augury','zone-of-truth'], ['arcane-lock','make-whole'],
    ['glibness','obscure-object'], ['discern-lies','divination'],
  ] },
];

export async function reconcileLists(dir, pages, spells) {
  const named = new Map();
  const key = s=>slug(s).replace(/^(lesser|greater|mass)-(.+)$/,'$2-$1');
  for (const item of spells) {
    if (!item.englishName) continue;
    const id = key(item.englishName);
    named.set(id,named.has(id)?null:item);
  }
  const conflicts=[], unmatched=[], lists=[];
  const files = new Set(pages.map(page => page.file));
  const derived = [
    ['导魂者','page_1376.html',['牧师','审判者'],0,6],
    ['猎人','page_103.html',['德鲁伊','游侠'],0,6],
    ['吸血鬼猎人','page_1209.html',['审判者'],1,4],
  ].filter(([,file]) => files.has(file));
  for (const page of pages) {
    // The adept list sits between two classes on the combined NPC page.
    const adept = page.file === 'page_862.html';
    if (!adept && !/^法术列表/.test(page.source)) continue;
    let name = adept ? '导师' : page.trail.at(-1);
    if (page.file==='page_248.html') name='解放召唤师';
    if (name==='圣骑士') name='圣武士';
    const list={name,file:page.file,matched:0,added:0};
    lists.push(list);
    // Unannotated and English-only lists are superseded by their book-labelled versions.
    if (['page_268.html','page_272.html'].includes(page.file)) {list.superseded=true; continue;}
    let rank = null, restriction=false;
    for (const line of bookLines(decodeBook(await readFile(path.join(dir,page.file))))) {
      if (adept && /^望族\s*\(Aristocrat\)/i.test(line)) break;
      if (/^PFS不可用法术/.test(line)) {restriction=true; continue;}
      const m = line.match(/^(\d)[级环](?:[\u3400-\u9fff]{0,6}法术|戏法|祷念)\s*:?$/);
      if (m) {rank=Number(m[1]); continue;}
      if (/^(祷念|戏法)$/.test(line)) {rank=0; continue;}
      if (rank===null || line.startsWith('¶')) continue;
      const matches = page.file==='page_264.html' ?
        [line.replace(/\s*\((mass|greater|lesser|communal)\)/ig,', $1').match(/^[^a-z]+([a-z][a-z ,.'’–-]+?)(?:\([A-Z]+\)|\*|$)/i)].filter(Boolean) :
        [...line.matchAll(/\(([a-z][A-Za-z ,.'’–-]{2,80})\)/gi)];
      for (const [,title] of matches) {
        const item=named.get(key(title));
        if (!item) {unmatched.push({file:page.file,name,title,rank}); continue;}
        if (restriction || (/PFS不可用|PFS未审|†/.test(line) && matches.length===1)) {
          item.pfsNote = '协会限制或待审核，普通团由 GM 裁定。详见 '+page.file;
        }
        if (restriction) continue;
        list.matched++;
        for (const role of (name==='术士'?['术士','法师']:[name])) {
          const current=item.spellLevels[role];
          if (current===undefined) {
            item.spellLevels[role]=rank;
            (item.listSources ||= {})[role]=page.file;
            list.added++;
          } else if (current!==rank) conflicts.push({file:page.file,id:item.id,role,rank,current});
        }
      }
    }
  }
  for (const item of spells) {
    for (const [shared,base] of [['奥能师','法师'],['先知','牧师'],['战斗祭司','牧师'],['调查员','炼金术师'],['歌者','吟游诗人']]) {
      const n=item.spellLevels[base];
      if (Number.isInteger(n) && (n<=6 || !['战斗祭司','调查员','歌者'].includes(shared))) item.spellLevels[shared] ??= n;
    }
    for (const [role,file,bases,low,high] of derived) {
      const levels = bases.map(key => item.spellLevels[key]).filter(n => Number.isInteger(n) && n >= low && n <= high);
      if (levels.length) {
        item.spellLevels[role] = Math.min(...levels);
        (item.listSources ||= {})[role] = file;
      }
    }
    for (const {name,file,schools,additions} of restrictedLists) {
      if (!files.has(file)) continue;
      const level = item.spellLevels.法师;
      const unlock = additions.findIndex(pair => pair.includes(slug(item.englishName || '')));
      if (level >= 1 && level <= 4 && schools.test(item.school)) item.spellLevels[name] = level;
      else if (unlock !== -1) {
        const rank = level ?? item.spellLevels.牧师 ?? item.spellLevels.吟游诗人;
        if (!(rank >= 1 && rank <= 4)) continue;
        item.spellLevels[name] = rank;
        (item.minClassLevels ||= {})[name] = 2 * (unlock + 1);
      } else continue;
      (item.listSources ||= {})[name] = file;
    }
    item.spellLevel=Math.min(...Object.values(item.spellLevels));
  }
  return {lists,conflicts,unmatched};
}

export async function scanBook(dir, starter = []) {
  const index = new Map(), aliases = new Map(), pages = [], pending = [], duplicates = [];
  for (const filename of ['toc.hhc','index.hhk']) {
    const bytes = await readFile(path.join(dir,filename)).catch(()=>null);
    for (const link of bytes ? readIndex(decodeBook(bytes)) : []) {
      const key = link.file.toLowerCase();
      if (!index.has(key)) index.set(key, link);
      if (link.anchor) {
        const ref = key+'#'+link.anchor;
        const titles = aliases.get(ref) || new Set();
        titles.add(link.title);
        aliases.set(ref,titles);
      }
    }
  }
  const entries = (await readdir(dir,{recursive:true})).filter(n=>/\.html?$/i.test(n)).sort();
  const byId = new Map(), byName = new Map();
  for (const old of starter) {
    byName.set(old.name.replace(/（\d环）/g,'').normalize('NFKC'),old);
    byName.set(old.id.replace(/^pf1e-/,''),old);
  }
  for (const file of entries) {
    const html = decodeBook(await readFile(path.join(dir,file)));
    const entry = index.get(file.toLowerCase());
    const lines = bookLines(html);
    const source = entry?.title || file.replace(/\.html?$/i,'');
    const page = { file, source, trail:entry?.trail || [], status:entry?'reference':'unindexed', count:0,
      anchors:lines.filter(t=>t.startsWith('¶')).length, translator:lines.slice(0,12).find(t=>t.includes('译者'))?.slice(0,120) || '' };
    pages.push(page);
    const before = pending.length;
    for (const item of scanSpells(lines,file,source,pending)) {
      const old = byName.get(slug(item.englishName)) || byName.get(item.name);
      if (old) { item.id=old.id; item.aliases=[old.name]; }
      const more = aliases.get(file.toLowerCase()+'#'+item.sourceAnchor);
      if (more) item.aliases = [...new Set([...(item.aliases||[]),...more])].filter(t=>t!==item.name);
      if (byId.has(item.id)) {
        const original = byId.get(item.id);
        if (original.name===item.name || (item.englishName && slug(original.englishName)===slug(item.englishName))) {
          original.aliases=[...new Set([...(original.aliases||[]),item.name,...(item.aliases||[])])].filter(x=>x!==original.name);
          (original.alsoIn ||= []).push({file,anchor:item.sourceAnchor});
          duplicates.push({file,sourceAnchor:item.sourceAnchor,id:item.id,first:original.sourceFile}); continue;
        }
        item.id += '-'+digest(file+'#'+item.sourceAnchor+item.name);
      }
      byId.set(item.id,item); page.count++;
    }
    if (page.count) page.status = 'parsed';
    else if (pending.length > before) page.status = 'pending';
    else if (/license|index|勘误|目录|索引|版权/i.test(file+' '+source)) page.status = 'metadata';
  }
  const spells=[...byId.values()];
  const schools=new Map(spells.map(s=>[slug(s.englishName),s.school]));
  for (const item of spells) {
    if (item.school!=='参照原术') continue;
    const prefix=item.name.match(/^【(.{2})】/);
    if (prefix) { item.school=prefix[1]+'系'; item.name=item.name.slice(prefix[0].length); continue; }
    const base = slug(item.englishName).replace(/-(greater|lesser|mass|communal)$/,'');
    item.school=schools.get(base) || item.school;
  }
  inheritSpellFields(spells);
  for (const spell of spells) {
    const {components, ...costs}=spellComponents(spell.components);
    Object.assign(spell,costs);
  }
  const spellLists=await reconcileLists(dir,pages,spells);
  for (const {id,role,rank,current,file} of spellLists.conflicts) {
    const item=byId.get(id);
    (item.levelNotes ||= []).push({role,rank,current,file});
  }
  return { spells, pages, pending, duplicates, spellLists };
}
