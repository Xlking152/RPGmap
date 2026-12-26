import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeHtmlBuffer } from './import-pf1e-chm.mjs';
import { sourceBook } from './pf1e-book-resources.mjs';

// Source pages are allowlisted. Never ship narrative, world lore, a CR
// inferred from hit dice, or an attack inferred from a monster description.
const companions = new Map([['page_299.html', '动物'], ['page_1419.html', '动物'], ['page_1420.html', '植物'], ['page_1421.html', '虫类']]);
const genericPages = new Set(['page_301.html','page_1493.html','page_518.html','page_216.html','page_539.html',
  'zhe4c0bcffb2.htm','zhaae8259af7.htm']);
const sizeKeys = { 超微型:'fine', 微型:'diminutive', 超小型:'tiny', 小型:'small', 中型:'medium', 大型:'large', 超大型:'huge', 巨型:'huge', 超巨型:'gargantuan' };
const attributes = { str:'力量', dex:'敏捷', con:'体质', int:'智力', wis:'感知', cha:'魅力' };
const palette = { 动物:'#296544', 植物:'#247162', 虫类:'#805021', 构装体:'#445983', 龙类:'#973d36', 魔法兽:'#665495' };
const hints = {
  毒素:'命中后另行核对毒素豁免和后续频率。', 攫抓:'命中后单独结算擒抱。', 绊摔:'命中后核对摔绊。', 猛扑:'冲锋后的多次攻击分别检定。',
  攀附:'附着和脱离由主持人处理。', 水生:'移动前确认水域和呼吸条件。', 灵敏嗅觉:'可追踪气味，由主持人给出方位。',
  '集群特性':'在覆盖区域内检查集群伤害与免疫。', '快速治疗':'回合开始时核对恢复值。', '反射闪避':'通过反射后核对是否免伤。',
  震慑:'命中后另检定震慑。', 践踏:'请按目标体型核对践踏。', '喷吐':'主持人确认喷吐范围、豁免与冷却。',
  '墨云':'主持人标记遮蔽范围与剩余轮数。',
};
const mod = n => n > 0 ? Math.floor((n - 10) / 2) : 0;
const bonus = n => n > 0 ? '+' + n : n < 0 ? String(n) : '';
const numeric = (text, regex) => {
  const value = regex.exec(text)?.[1];
  return value === undefined ? null : Number(value);
};

function plain(html) {
  return html.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(?:p|tr|h\d|li)>|<br\b[^>]*>/gi, ' ').replace(/<[^>]*>/g, '')
    .normalize('NFKC').replace(/&nbsp;|&#160;/gi, ' ').replace(/[−–—]/g, '-').replace(/\s+/g, ' ').trim();
}

function scores(block, kind) {
  const result = {};
  const reverse = /^\s*:?\s*\d+\s*力量/.test(block);
  for (const [key, name] of Object.entries(attributes)) {
    const value = (reverse ? new RegExp('(\\d+)\\s*' + name) : new RegExp(name + '\\s*:?\\s*(\\d+|-)')).exec(block)?.[1];
    if (!value && !(key === 'int' && kind === '虫类')) return null;
    result[key] = value === '-' || !value ? 0 : Number(value);
  }
  return result;
}

function attack(id, { name, count = 1, damage, hit, range, rider }) {
  return {
    id, name, category:'attack', rangeMeters: range,
    description: ['每次使用只结算一击。', count > 1 && ('全攻时该部位可攻击 ' + count + ' 次。'), rider && '附加效果请另行裁定。'].filter(Boolean).join(''),
    cost: { type:'action', label:'标准动作' },
    targeting: { mode:'single' },
    check: { kind:'attack', attackType:'melee', defenseStat:'ac', bonusFormula:String(hit), critThreatMin:20, critMultiplier:2, confirmCrit:true },
    effects: { damage:[{ formula:damage, damageType:'物理', woundType:'L', label:name, multiplyOnCrit:true }] },
  };
}

function attacksFromStats(id, block, reach) {
  const melee = block.match(/近战\s*:?\s*(.{1,180}?)(?=占据|触及|远程|特殊攻击|基本数据|数据\(|属性|力量|。)/)?.[1] || '';
  const results = [];
  for (const m of melee.matchAll(/(\d+)?\s*([\u3400-\u9fff]{1,9})\s*(?:\([a-z\s-]+\))?\s*([+-]\s*\d+)\s*\(\s*(\d+d\d+(?:\s*[+-]\s*\d+)?)([^)]*)\)/gi)) {
    results.push(attack(id + '-strike-' + results.length, { name:m[2], count:Number(m[1] || 1),
      hit: Number(m[3].replace(/\s/g, '')), damage:m[4].replace(/\s/g, ''), range:Math.max(1.5, reach * .3), rider:m[5].trim() }));
  }
  return results;
}

function companionAttacks(id, text, size, str) {
  const segment = text.match(/攻击\s*:?\s*(.+?)\s*;\s*;?\s*属性/)?.[1] || '';
  const attacks = [...segment.matchAll(/(\d+)?\s*([\u3400-\u9fff]{1,8})\s*\(\s*(\d+d\d+)([^)]*)\)/gi)];
  const number = attacks.reduce((n, m) => n + Number(m[1] || 1), 0);
  return attacks.map((m, i) => {
    const secondary = number > 1 && (/次要/.test(m[4]) || !/主要/.test(m[4]) && /^(尾扫|尾击|蹄踢|蹄击|翼击|触手)$/.test(m[2]));
    const multiplier = number === 1 ? 1.5 : secondary ? .5 : 1;
    const added = str < 0 ? str : Math.floor(str * multiplier);
    return attack(id + '-strike-' + i, { name:m[2], count:Number(m[1] || 1), damage:m[3] + bonus(added),
      hit:1 + size.acAttackMod + str - (secondary ? 5 : 0), range:1.5, rider:m[4].trim() });
  });
}

function specialActions(name, id, sourceFile, raw) {
  if (name === '行军蚁集群' && sourceFile === 'page_216.html' && /集群\s*\(3d6\)/.test(raw)) return [{
    id:id + '-swarm', name:'集群伤害', category:'ability', rangeMeters:1.5, targeting:{ mode:'single' },
    description:'仅选择回合结束时与集群重叠的目标，逐个结算。附着、免疫与扰乱心神另计。',
    check:{ kind:'none' }, effects:{ damage:[{ formula:'3d6', damageType:'物理', label:'集群伤害', multiplyOnCrit:false }] },
  }];
  const poisons = { 绿螫蝎:[6,'恶心 1 轮'], 蚰蜒:[2,'晕眩 1 轮'], 猩红蜘蛛:[4,'力量受损 1 点'] };
  if (sourceFile !== 'page_301.html' || !poisons[name] || !/强韧\s*DC\s*10/.test(raw)) return [];
  const [rounds, effect] = poisons[name];
  return [{ id:id + '-poison', name:'毒素豁免', category:'ability', rangeMeters:1.5,
    description:'造成伤口后单独检定。每轮一次，最多 ' + rounds + ' 轮。失败时由主持人记录' + effect + '，成功一次结束。',
    targeting:{ mode:'single' }, check:{ kind:'save', saveAbility:'fort', dc:10, saveOutcome:'negates' },
    effects:{ damage:[] } }];
}

function creature({ name, englishName, sourceFile, kind, block, raw, sizes, size, attrs, cr = '', hp, ac, touch, init, bab, reach = 5, saves, natural }) {
  const companion = !cr;
  const id = (companion ? 'pf1e-companion-' : 'chm-monster-') + name;
  const dx = mod(attrs.dex);
  const base = 10 + dx + sizes[size].acAttackMod;
  const defenses = { naturalArmorBonus: natural ?? ac - (touch ?? base), miscAcBonus: (touch ?? base) - base };
  const speedBlock = block.match(/速度\s*:?\s*([^;。]{1,110})/)?.[1] || '';
  const walk = numeric(speedBlock, /^(\d+)\s*英?尺/);
  const swim = numeric(speedBlock, /游泳\s*(\d+)\s*英?尺/);
  const fly = numeric(speedBlock, /飞行\s*(\d+)\s*英?尺/);
  const climb = numeric(speedBlock, /攀爬\s*(\d+)\s*英?尺/);
  const speeds = [['陆行',walk],['游泳',swim],['飞行',fly],['攀爬',climb]].filter(([, value]) => value).map(([label, feet]) => label + feet + '尺');
  const sense = key => numeric(block, new RegExp(key + '\\s*(\\d+)\\s*英?尺')) || numeric(block, new RegExp('(\\d+)\\s*英?尺' + key)) || 0;
  const actions = companion ? companionAttacks(id, block, sizes[size], mod(attrs.str)) : attacksFromStats(id, block, reach);
  if (!companion) actions.push(...specialActions(name, id, sourceFile, raw));
  const abilities = Object.keys(hints).filter(label => block.includes(label) && hints[label]);
  const label = companion ? '伙伴起始数据' : 'CR ' + cr;
  const notes = [
    companion && '按伙伴表第 1 级计算，2d8 取平均值。未含自选专长、技巧与后续进化，不作挑战等级使用。',
    !attrs.int && '无智力值，心智类效果请核对免疫。', !attrs.con && '无体质值，免疫和损毁请另行处理。',
    !actions.length && '没有可独立检定的常规攻击。', reach === 0 && '触及为零，近战时请核对是否进入同格。',
    ...abilities.map(key => key + ' · ' + hints[key]),
  ].filter(Boolean);
  const title = [label, kind, sizes[size].label, ...speeds].join(' · ');
  return {
    id, name:companion ? name + '伙伴' : name, ...englishName && { englishName }, type:'monster', sourceFile, creatureType:kind,
    bestiaryKind: companion ? 'companion' : 'creature', abilities, tags:[kind, label, ...abilities, ...speeds],
    summary: [label, kind, 'HP ' + hp, 'AC ' + ac, ...speeds].join(' · '),
    description: [title, ...notes].join('\n'),
    system: {
      identity:{ cr, race: name, size, subtitle:title, alignment: block.match(/守序善良|中立善良|混乱善良|守序中立|绝对中立|混乱中立|守序邪恶|中立邪恶|混乱邪恶/)?.[0] || '' },
      tokenAppearance:{ color:palette[kind], diameterMeters:sizes[size].diameterMeters },
      attributes:attrs, health:{ max:hp }, defense:defenses, saves,
      combat:{ bab, speedFeet:walk ?? 0, reachFeet:reach, miscInitiative:init - dx,
        movementCapabilities:{ walk:Boolean(walk), fly:Boolean(fly), flySpeedFeet:fly || 0, swim:Boolean(swim), swimCostMultiplier:swim ? 1 : 2 } },
      senses:{ normalVisionFeet:120, lowLightVision:block.includes('昏暗视觉'), darkvisionFeet:sense('黑暗视觉'),
        blindsenseFeet:sense('盲感'), blindsightFeet:sense('盲视'), tremorsenseFeet:sense('震颤感知') },
      actions, notes:notes.join('\n'),
    },
  };
}

function parseCompanions(text, sourceFile, kind, add, skip, sizes) {
  const pieces = text.split('起始数据');
  for (let i = 1; i < pieces.length; i++) {
    const heading = [...pieces[i - 1].matchAll(/([\u3400-\u9fff、,]{1,20})\s*\(([A-Z][a-zA-Z, -]{1,49})\)/g)]
      .filter(m => !/^(Ex|Sp|Su)$/.test(m[2])).at(-1);
    const name = heading?.[1];
    const block = pieces[i].split(/[四七47]级进化/)[0].trim();
    const size = sizeKeys[block.match(/体型\s*:?\s*(\S{2})/)?.[1]];
    const attrs = scores(block.split('属性')[1] || '', kind);
    if (!name || !attrs || !size || !/速度/.test(block)) { skip(name || '#' + i, '缺基础属性'); continue; }
    const natural = numeric(block, /AC\s*\+(\d+)/i) || 0;
    const ac = 10 + natural + sizes[size].acAttackMod + mod(attrs.dex);
    add(creature({ name, englishName:heading[2], sourceFile, kind, block, sizes, size, attrs,
      hp:Math.max(2, 9 + 2 * mod(attrs.con)), ac, init:mod(attrs.dex), bab:1, natural,
      saves:{ baseFort:3, baseRef:3, baseWill:0 } }));
  }
}

function parseBlocks(text, sourceFile, add, skip, sizes) {
  const matches = [...text.matchAll(/\bCR\s*:?\s*(\d+(?:\/\d+)?)\s+.{0,90}?XP/gi)];
  for (let i = 0; i < matches.length; i++) {
    const { index, 1:cr } = matches[i];
    const heading = /([\u3400-\u9fff]{1,10})\s*(?:\(([a-zA-Z, -]{2,48})\))?\s*,?\s*$/.exec(text.slice(Math.max(0,index - 76), index));
    if (!heading) continue;
    const [, name, englishName] = heading;
    if (name.includes('艾恩') || sourceFile === 'page_216.html' && name !== '行军蚁集群' ||
      sourceFile === 'page_539.html' && name !== '活化物体') { skip(name, '排除设定名称或非图鉴条目'); continue; }
    const raw = text.slice(index, Math.min(index + 1100, matches[i + 1]?.index ?? Infinity));
    const block = raw.split(/专长|技能|组织/)[0];
    const kind = block.split('先攻')[0].match(/动物|虫类|植物|构装体|魔法兽|龙类/)?.[0];
    const size = sizeKeys[block.split('先攻')[0].match(/超微型|微型|超小型|小型|中型|超大型|大型|巨型/)?.[0]];
    const attrs = scores(block.slice(block.indexOf('力量')), kind);
    const hp = numeric(block, /HP\s*:?\s*(\d+)/i);
    const ac = numeric(block, /\bAC\s*:?\s*(\d+)/i);
    const touch = numeric(block, /接触\s*:?\s*(\d+)/);
    const init = numeric(block, /先攻\s*:?\s*([+-]?\d+)/);
    const bab = numeric(block, /(?:BAB|基础攻击)\s*:?\s*([+-]?\d+)/i);
    const fort = numeric(block, /强韧\s*:?\s*([+-]?\d+)/);
    const ref = numeric(block, /反射\s*:?\s*([+-]?\d+)/);
    const will = numeric(block, /意志\s*:?\s*([+-]?\d+)/);
    if (!kind || !size || !attrs || !hp || !ac || [init, bab, fort, ref, will].includes(null)) {
      skip(name, '数据块缺必要数值'); continue;
    }
    add(creature({ name, englishName, sourceFile, kind, block, raw, sizes, size, attrs, cr, hp, ac, touch, init, bab,
      reach:numeric(block, /触及\s*:?\s*(\d+)/) ?? 5,
      saves:{ baseFort:fort - mod(attrs.con), baseRef:ref - mod(attrs.dex), baseWill:will - mod(attrs.wis) } }));
  }
}

export async function parseBestiary(dir, { sizes } = sourceBook()) {
  const monsters = [];
  const seen = new Set();
  const report = { pages:0, rated:0, companions:0, actions:0, skipped:[] };
  for (const sourceFile of (await readdir(dir)).sort()) {
    if (!genericPages.has(sourceFile) && !companions.has(sourceFile)) continue;
    const text = plain(decodeHtmlBuffer(await readFile(join(dir, sourceFile))));
    const skip = (name, reason) => report.skipped.push({ sourceFile, name, reason });
    const add = item => {
      if (seen.has(item.id)) { skip(item.name, '重复'); return; }
      seen.add(item.id);
      if (item.bestiaryKind === 'companion') report.companions++;
      else report.rated++;
      report.actions += item.system.actions.length;
      monsters.push(item);
    };
    report.pages++;
    if (companions.has(sourceFile)) parseCompanions(text, sourceFile, companions.get(sourceFile), add, skip, sizes);
    else parseBlocks(text, sourceFile, add, skip, sizes);
  }
  return { monsters, report };
}

export async function buildBestiary(dir, packsDir) {
  const { monsters, report } = await parseBestiary(dir);
  const load = async file => JSON.parse(await readFile(join(packsDir, file), 'utf8'));
  const starter = await load('monsters.json');
  const names = new Set(starter.items.map(item => item.name));
  const items = monsters.filter(item => !names.has(item.name));
  if (!items.length) throw new Error('未找到可用的怪物数据');
  const pack = { ...starter, packId:'pf1e-bestiary-extended', name:'PF1e 生物与伙伴图鉴', items };
  const file = 'monsters-extended.json';
  const manifest = await load('manifest.json');
  const entry = { file, packId:pack.packId, category:'monsters', name:pack.name, count:items.length };
  manifest.packs = manifest.packs.filter(row => row.file !== file).concat(entry);
  for (const [filename, value] of [[file, pack], ['manifest.json', manifest]]) {
    await writeFile(join(packsDir, filename), JSON.stringify(value, null, 2) + '\n');
  }
  return { ...report, bundled:items.length, starterDuplicates:monsters.length - items.length };
}

if (process.argv[1]?.endsWith('pf1e-bestiary.mjs') && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error('请指定已解压规则书目录');
  const dir = resolve(process.argv[2]);
  const report = process.argv.includes('--write')
    ? await buildBestiary(dir, fileURLToPath(new URL('../packs/pf1e/', import.meta.url)))
    : (await parseBestiary(dir)).report;
  console.log(JSON.stringify(report));
}
