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
const aliases = { 圣骑士:'圣武士', 诗人:'吟游诗人', 炼金术士:'炼金术师', 反圣骑士:'反圣武士', 邪武士:'反圣武士', 召唤术士:'召唤师',
  血脉狂怒者:'血怒者', 血脉暴怒者:'血怒者', 战斗祭祀:'战斗祭司', 战争祭司:'战斗祭司', 战争祭祀:'战斗祭司', 巡林客:'游侠', 游吟诗人:'吟游诗人', 审判官:'审判者', 异能师:'异能者' };
export function readLevels(text) {
  const result = {};
  for (const m of text.replace(/\s*[/、／]\s*/g,'/').matchAll(/([\p{Script=Han}]+(?:\/[\p{Script=Han}]+)*)\s*[:第]?\s*([0-9])(?!\d)/gu)) {
    for (let label of m[1].split('/')) {
      label = label.replace(/^(?:法术等级|等级|环位|环阶)/,'');
      const key = aliases[label] || label;
      if (classes.has(key)) result[key] = Number(m[2]);
    }
  }
  return result;
}
const label = /^(派系|系别|学派|法术等级|等级|环位|环阶|施法时间|施法动作|成分|法术成分|构成|施法成分|范围|距离|射程|目标|区域|效果|作用范围|持续时间|持续|豁免检定|豁免|法术抗力|抗力|领域|子域|血脉|奥秘|描述|法术描述)\s*[:;]?\s*(.*)$/;
const fields = { 施法时间:'castingTime', 施法动作:'castingTime', 成分:'components', 法术成分:'components', 构成:'components', 施法成分:'components', 范围:'rangeText', 距离:'rangeText', 射程:'rangeText', 目标:'targetText', 区域:'areaText', 作用范围:'areaText', 效果:'effectText', 持续时间:'duration', 持续:'duration', 豁免检定:'saveText', 豁免:'saveText', 法术抗力:'spellResistance', 抗力:'spellResistance' };
const slug = s => s.toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const digest = v => createHash('sha256').update(v).digest('hex').slice(0,16);

export function scanSpells(lines, file, source, audit = []) {
  const spells = [];
  let anchor = '', start = 0;
  const rows = lines.flatMap(line => line.split(/(?:\s*;\s*|\s+)(?=(?:环位|法术等级|等级|环阶|法术抗力)\s*[:\s])/));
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
      const part = label.exec(rows[k]);
      if (!part || part[1].includes('描述') || rows[k].includes('。') || rows[k].length > 160) break;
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
        if (original.englishName===item.englishName && original.name===item.name) {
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
  return { spells:[...byId.values()], pages, pending, duplicates };
}
