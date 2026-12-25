import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { bookLines, decodeBook } from './pf1e-source.mjs';
import { TOC_FEAT_PAGES, TOC_TRAIT_PAGES, TOC_WEAPON_PAGES, TOC_ARMOR_PAGES, TOC_MAGIC_ITEM_PAGES,
  buildCoreCombatManeuverActions, parseChmWeaponsPage, parseChmArmorPage, parseChmMagicItemsPage,
  parseChmFeatsPage, parseChmTraitsPage } from './import-pf1e-chm.mjs';
import { featureRule, gearRule, reviewedItems, ammunitionFor } from '../src/rulesets/pf1e/gear.js';
import { maneuverActions } from '../src/rulesets/pf1e/maneuvers.js';

const textLines = html => bookLines(html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '\n'))
  .map(s => s.replace(/[†‡]/g,'').trim()).filter(Boolean);
const slug = name => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'');
const simpleName = line => line?.replace(/^[*#\s]+/,'')
  .match(/^([\p{Script=Han}·、《》「」・－—／\-]{2,22})(?=[\s*〔(【《A-Za-z]|$)/u)?.[1]?.trim();
const source = (item, mode, note) => ({ ...item, automation: mode,
  ...(note ? { gmNotes: [note] } : {}) });
function archive(prefix) {
  const entries = new Map();
  const ids = new Set();
  const add = (item, replace = false) => {
    if (!item.name) return;
    if (prefix !== 'chm-weapon' && !item.id?.startsWith('gear-') && !item.id?.startsWith('preset-')) {
      const raw = item.name.normalize('NFKC');
      const name = simpleName(raw) || raw;
      if (prefix === 'chm-feat' && (/^[《+]|[0-9]|你的|即是|工具箱/.test(name) || name.length > 12)) return;
      if (name.length > 14 || /^(?:你|如果|有人向|当你|蕴藏|伙伴的位置|奥术魔法的力量|在你|这一|每当|你的|武器大师手册$|通常状况|先决条件|专长效果|制造条件|施法者等级|效果$)/.test(name)) return;
      item = { ...item, name: name + (raw.endsWith('(神话)') ? '（神话）' : '') };
    }
    const prior = entries.get(item.name);
    if (prior && !replace) return;
    let id = prior?.id || item.id || prefix + '-' + slug(item.name);
    if (!prior) {
      const base = id;
      let index = 1;
      while (ids.has(id)) id = base + '-' + ++index;
      ids.add(id);
    }
    entries.set(item.name, { ...item, id });
  };
  return { entries, add };
}

// Anchors inside a prerequisite often point at an entirely different feat.
// Keep them inline until the line has been reconstructed. A real title may
// have no anchor at all, or the English title on the next line.
const benefit = /^(?:专长效果|效果|好处|利益|收益|益处|获益|能力|受益|效果与利益|效益|优点|专长收益)\s*:/;
const prerequisite = /^(?:先决条件|先决要求|前提|前提条件|前置条件|前置要求|需求)\s*:/;
function featTitle(row,next) {
  const {text,id} = row;
  const name = simpleName(text.replaceAll('[','(')) || (text.startsWith('烧!烧!烧!') ? '烧烧烧' : '');
  if (!name || /^(?:来源|出自|先决条件|前置条件|需求|前提|特殊|备注|通常|能力|受益|见|来自|效果|说明|一般情况)$/.test(name)
    || text.length > 125 || /[。?？]/.test(text) || text.includes(':') && !id) return;
  const separate = /^[A-Za-z][A-Za-z'’ .()!+“”,\-:*/]+/.test(next?.text || '');
  if (!id && !separate && !/[A-Za-z]|[（(〔](?:战斗|怪物|团队|专长|通用|超魔)/.test(text)) return;
  const englishName = (separate ? next.text : text).match(/[A-Za-z][A-Za-z'’ .!+“”,\-]*/)?.[0]?.trim();
  const featType = text.match(/[〔[(]((?:战斗|超魔|造物|团队|重击|流派|砂砾|勇毅|神话|种族|怪物|演武|魔法|通用)[^〕\])]{0,18})[〕\])]/)?.[1] || '通用';
  return {name,featType,...(englishName && {englishName}),...(id && {anchor:id})};
}

export function featEntries(html, file, book) {
  const raw = html.replace(/<hr\b[^>]*>/gi,'<br>')
    .replace(/<a\b[^>]*?\b(?:name|id)=["']?([^"'\s>]+)[^>]*>/gi,
      (_,key)=>/^feat-[a-z0-9_-]+$/i.test(key) ? '⟦'+key.slice(5)+'⟧' : '');
  const lines = textLines(raw).map(row=>{
    const id = row.match(/^⟦([0-9a-z_-]+)⟧/i)?.[1];
    return {text:row.replace(/⟦[0-9a-z_-]+⟧/gi,'').trim(),id};
  }).filter(r=>r.text);
  const entries = [];
  let previous = -1;
  for (let i=0;i<lines.length;i++) {
    if (!benefit.test(lines[i].text)) continue;
    let chosen;
    for (let k=i-1;k>Math.max(previous,i-11);k--) {
      const title = featTitle(lines[k],lines[k+1]);
      if (!title) continue;
      if (!chosen || title.anchor) chosen = {title,start:k,effect:i};
      if (title.anchor) break;
    }
    if (chosen) entries.push(chosen);
    previous=i;
  }
  if (!entries.length) return parseChmFeatsPage(html, {filePath:file,sourceBook:book});
  return entries.map(({title,start,effect},i)=>{
    const end = entries[i+1]?.start ?? lines.length;
    const requirement = lines.slice(start+1,effect).find(row=>prerequisite.test(row.text));
    return {...title,name:title.name+(book === 'MA' ? '（神话）' : ''),
      category:'feat',featureType:'feat',source:book,sourceFile:file,enabled:true,
      prerequisites:requirement?.text.replace(prerequisite,'').trim() || '',
      description:lines.slice(effect,end).map(r=>r.text).join('\n').slice(0,3500)};
  });
}

function traitBlocks(html, page, output) {
  const lines = textLines(html);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const name = simpleName(line);
    if (!name || !/[A-Za-z]/.test(line) || /^(?:基本背景|战斗背景|背景特性|信念背景|种族背景|宗教背景|地区背景|魔法背景|社会背景|缺陷|译者|来源)$/.test(name)) continue;
    const match = line.match(/^([^:。]{1,160}?[)】])\s*:\s*(.+)$/);
    const desc = match?.[2] || (page.isFlaw ? lines.slice(i + 1, i + 5).find(l => l.startsWith('效果:')) : null);
    if (!desc || !line.slice(name.length).match(/^\s*[(A-Z/]/i)) continue;
    output.add({ name, category: page.isFlaw ? 'drawback' : 'trait', featureType: page.isFlaw ? 'drawback' : 'trait',
      sourceFile: page.file, source: line.match(/【([A-Za-z0-9]+)】/)?.[1] || 'PF1e',
      traitCategory: page.label, prerequisites: match?.[1]?.match(/,([^()]+)\)/)?.[1] || '',
      description: desc.slice(0,2300), enabled: true }, true);
  }
}

function magicBlocks(html, page, output) {
  const lines = textLines(html);
  const start = /^(?:灵光|灵氲|灵韵|灵韻|灵蕴|灵晕|灵雾|灵氛|灵晕强度)\s*[: ]/;
  for (let i = 1; i < lines.length; i++) {
    if (!start.test(lines[i])) continue;
    const title = lines[i - 1];
    const name = simpleName(title);
    if (!name || title.length > 115 || /[。!?:]/.test(title)) continue;
    let end = i + 1;
    while (end < lines.length && !start.test(lines[end])) end++;
    const block = lines.slice(i, end - (end < lines.length ? 1 : 0));
    const raw = block.join('\n');
    const gp = raw.match(/(?:价格|市价|售价)\s*:?\s*([\d,.]+)\s*(?:gp|金币)/i);
    const lbs = raw.match(/重量\s*:?\s*([\d.]+)\s*磅/);
    const cl = raw.match(/(?:施法者等级|CL)\s*:?\s*(\d+)/i);
    const body = block.slice(1).filter(l => !/^(?:¶|价格|重量|市价|制造|需求|成本|[A-Z]{2,6}$)/.test(l)).join('\n').trim();
    const prior = output.entries.get(name);
    if (!body || !gp && !cl) continue;
    output.add({ name, category: 'magic', slot: page.slot, sourceFile: page.file, quantity: 1, equipped: false,
      description: body.slice(0,3500), valueGp: Number(gp?.[1]?.replace(/,/g,'')) || prior?.valueGp || 0,
      casterLevel: Number(cl?.[1]) || null, weight: Number(lbs?.[1]) || prior?.weight || 0,
      usable: page.slot === '法杖' || page.slot === '权杖' || Boolean(prior?.usable),
      ...(page.slot === '法杖' ? { charges: { max: 10, current: 10 } } : {}) }, true);
  }
}

// Match table headers instead of reading the firearm misfire and capacity
// columns as weapon weight and damage type. AA2 inserts separator cells.
function weaponTable(html) {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, t => {
    let drop = [];
    return t.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, row => {
      const cells = row.match(/<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi)?.filter(c => !/^\|$/.test(bookLines(c).join('').trim()));
      if (!cells || cells.length < 8) return row;
      const header = cells.map(c => bookLines(c).join(''));
      if (header.includes('重击')) drop = header.flatMap((label,i) => /哑火|容弹量/.test(label) ? [i] : []);
      return '<tr>' + cells.filter((_,i) => !drop.includes(i)).join('') + '</tr>';
    });
  });
}

export async function parseGear(dir) {
  const feats = archive('chm-feat'), traits = archive('chm-trait');
  const actions = archive('chm-weapon'), items = archive('chm-item');
  const missing = [];
  const read = async file => {
    try { return decodeBook(await readFile(path.join(dir, file))); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missing.push(file);
      return '';
    }
  };
  const featPages = [...TOC_FEAT_PAGES, { file: 'page_624.html', book: 'MA' }, { file: 'page_1564.html', book: 'Style' }];
  for (const { file, book } of featPages) {
    const html = await read(file);
    for (const entry of featEntries(html,file,book)) feats.add(entry);
  }
  for (const page of TOC_TRAIT_PAGES) {
    const html = await read(page.file);
    for (const entry of parseChmTraitsPage(html, { filePath: page.file, traitCategory: page.label, isFlaw: page.isFlaw })) {
      if (entry.description && entry.description.length < 450 && !/[】）]\s*[：:]/.test(entry.description)) traits.add(entry);
    }
    traitBlocks(html, page, traits);
  }
  for (const action of buildCoreCombatManeuverActions()) actions.add(action);
  for (const action of maneuverActions()) actions.add(action, true);
  for (const { file, book } of [...TOC_WEAPON_PAGES, { file: 'zh06474f5b1a.htm', book: 'UI' }]) {
    for (const action of parseChmWeaponsPage(weaponTable(await read(file)), { filePath: file, sourceBook: book })) {
      const ammo = file === 'page_208.html' ? { itemId:'gear-ammo-bullets', itemName:'火器子弹', perShot:1 } : ammunitionFor(action.name);
      const name = action.name.replace(/^(Spear|Halberd)\s+/, '');
      actions.add({ ...action, name, ...(ammo ? { ammo } : {}) });
    }
  }
  for (const { file, book } of TOC_ARMOR_PAGES) {
    for (const armor of parseChmArmorPage(await read(file), { filePath: file, sourceBook: book })) items.add(armor);
  }
  for (const page of TOC_MAGIC_ITEM_PAGES) {
    const html = await read(page.file);
    for (const item of parseChmMagicItemsPage(html, { ...page, filePath: page.file })) items.add(item);
    magicBlocks(html, page, items);
  }
  for (const action of actions.entries.values()) {
    if (!action.id.startsWith('chm-weapon-')) continue;
    const damage = action.effects.damage[0];
    items.add({ id: 'gear-' + action.id, name: action.name, category: 'weapon', slot: '武器', equipped: false,
      weapon:{ damageFormula:damage?.formula, damageType:damage?.damageType, attackType:action.check.attackType,
        rangeMeters:action.rangeMeters, critThreatMin:action.check.critThreatMin, critMultiplier:action.check.critMultiplier,
        ...(action.ammo ? { ammoItemId:action.ammo.itemId, ammoName:action.ammo.itemName, ammoPerShot:action.ammo.perShot } : {}) },
      quantity: 1, weight: action.weight, valueGp: Number(action.price?.replace(/[, ]|gp/gi,'')) || 0,
      sourceFile: action.sourceFile, actionId: action.id, description: action.description, usable: false });
  }
  for (const item of reviewedItems()) items.add(item);
  const feature = item => {
    const rule = featureRule(item.id);
    return source({ ...item, ...(rule?.toggle ? { enabled:false } : {}), modifiers: rule?.modifiers || [] }, rule?.mode || 'reference',
      rule?.hint || '请核对先决条件、适用对象和触发时机。');
  };
  const result = {
    feats: [...feats.entries.values()].map(feature), traits: [...traits.entries.values()].map(feature),
    actions: [...actions.entries.values()],
    items: [...items.entries.values()].map(item => {
      const rule = gearRule(item.id);
      const mods = rule?.modifiers || (item.id.startsWith('chm-armor-') ? item.modifiers : []);
      return source({ ...item, modifiers: mods, useEffect: rule?.hint || '' },
        rule?.mode || (mods.length ? 'assisted' : 'reference'), rule?.hint || '仅记录已核实的数值，特殊效果由 GM 裁定。');
    }),
  };
  const report = { missing, counts: Object.fromEntries(Object.entries(result).map(([k,list]) => [k,list.length])),
    references: result.feats.concat(result.traits, result.items).filter(x => x.automation === 'reference').length };
  return { ...result, report };
}
