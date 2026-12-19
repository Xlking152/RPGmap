#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportCompendiumPackJson } from '../src/content/exchange-format.js';

export const DEFAULT_CHM_INPUT = 'C:\\Users\\15210\\Downloads\\Pathfinder.v2.32.0.SC.LCID0804.chm';
export const DEFAULT_CHM_OUTPUT = 'artifact/pf1e-chm-packs';

const SIZE_MAP = new Map([
  ['超微', 'fine'], ['微型', 'diminutive'], ['超小', 'tiny'],
  ['小型', 'small'], ['中型', 'medium'], ['大型', 'large'],
  ['巨型', 'huge'], ['超巨', 'gargantuan'], ['巨像', 'colossal'],
  ['fine', 'fine'], ['diminutive', 'diminutive'], ['tiny', 'tiny'],
  ['small', 'small'], ['medium', 'medium'], ['large', 'large'],
  ['huge', 'huge'], ['gargantuan', 'gargantuan'], ['colossal', 'colossal'],
]);

function decodeEntities(text = '') {
  return String(text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

export function decodeHtmlBuffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  const latinHead = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  const charsetMatch = latinHead.match(/charset\s*=\s*['"]?([a-z0-9_-]+)/i);
  const declared = charsetMatch ? charsetMatch[1].toLowerCase() : '';
  if (declared.includes('gb') || declared === 'cp936') {
    return new TextDecoder('gb18030').decode(bytes);
  }
  if (declared.includes('utf-8') || declared === 'utf8') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

export function extractHtmlTitle(html = '') {
  const h1 = html.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i);
  if (h1) {
    const cleaned = decodeEntities(h1[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title) {
    return decodeEntities(title[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
  }
  return '';
}

export function stripHtmlToText(html = '') {
  return decodeEntities(
    String(html)
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\r\n/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function slugId(prefix, name, fallback = 'item') {
  const base = String(name || fallback)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${prefix}-${base || fallback}`;
}

function parseFeetToMeters(text = '') {
  const ftMatch = String(text).match(/(\d+)\s*(?:尺|英尺|ft\.?|feet)/i);
  if (ftMatch) return Number((Number(ftMatch[1]) * 0.3048).toFixed(2));
  if (/接触|触及|touch/i.test(text)) return 1.5;
  if (/自身|个人|personal/i.test(text)) return 0;
  if (/近距|close/i.test(text)) return 7.5;
  if (/中距|medium/i.test(text)) return 30;
  if (/远距|long/i.test(text)) return 120;
  return 9;
}

/**
 * 纯函数：从中文 PF1e CHM 法术 HTML 页面提取标准 ActionDefinition。
 */
export function parseChmSpellHtml(html, { filePath = '' } = {}) {
  const text = stripHtmlToText(html);
  if (!text) return null;

  const hasSpellMarkers = /(?:学派|派系|系别)\s*[：:]/.test(text)
    && /(?:施法时间|环位|环阶|等级)\s*[：:]/.test(text);
  if (!hasSpellMarkers) return null;

  const title = extractHtmlTitle(html) || text.split('\n')[0]?.trim() || '';
  if (!title || title.length > 80) return null;

  const schoolMatch = text.match(/(?:学派|派系|系别)\s*[：:]\s*([^\n；;]+)/);
  const levelMatch = text.match(/(?:环位|环阶|等级|法术等级)\s*[：:]\s*([^\n]+)/);
  const castTimeMatch = text.match(/施法时间\s*[：:]\s*([^\n]+)/);
  const rangeMatch = text.match(/(?:距离|射程)\s*[：:]\s*([^\n]+)/);
  const areaMatch = text.match(/(?:范围|目标|效果|区域)\s*[：:]\s*([^\n]+)/);
  const saveMatch = text.match(/豁免\s*[：:]\s*([^\n；;]+)/);
  const srMatch = text.match(/(?:法术抗力|法抗)\s*[：:]\s*([^\n]+)/);

  const levelStr = levelMatch?.[1] || '';
  const ringNumbers = [...levelStr.matchAll(/(\d+)/g)].map(m => Number(m[1])).filter(n => n >= 0 && n <= 9);
  const spellLevel = ringNumbers.length ? Math.min(...ringNumbers) : 1;

  const saveText = saveMatch?.[1] || '';
  let saveType = null;
  if (/强韧|fort/i.test(saveText)) saveType = 'fort';
  else if (/反射|ref/i.test(saveText)) saveType = 'ref';
  else if (/意志|will/i.test(saveText)) saveType = 'will';
  const saveOutcome = /减半|half/i.test(saveText) ? 'half' : (/部分|partial/i.test(saveText) ? 'partial' : 'negates');

  const areaText = areaMatch?.[1] || '';
  let targetMode = 'single';
  let radiusMeters = 0;
  if (/自身|个人/u.test(rangeMatch?.[1] || areaText)) targetMode = 'self';
  else if (/锥形|锥状/u.test(areaText)) targetMode = 'cone';
  else if (/线形|线状/u.test(areaText)) targetMode = 'line';
  else if (/半径|爆发|扩散|球形|范围/u.test(areaText)) {
    targetMode = 'circle';
    radiusMeters = parseFeetToMeters(areaText);
  }

  const dmgMatch = text.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*点?(火焰|寒冷|闪电|强酸|音波|力场|正能量|负能量|穿刺|挥砍|钝击)?(?:伤害)?/);
  const damageEffect = dmgMatch
    ? { formula: dmgMatch[1].replace(/\s+/g, ''), damageType: dmgMatch[2] || '魔法' }
    : undefined;

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const descLines = lines.slice(1).filter(l => !/^(?:学派|派系|系别|环位|环阶|等级|施法时间|成分|距离|射程|范围|目标|效果|持续时间|豁免|法术抗力|法抗)\s*[：:]/.test(l));
  const description = descLines.join('\n').slice(0, 1200);

  return {
    id: slugId('chm-spell', title),
    name: title,
    category: 'spell',
    spellLevel,
    school: schoolMatch?.[1]?.trim() || '',
    castingTime: castTimeMatch?.[1]?.trim() || '1 标准动作',
    rangeText: rangeMatch?.[1]?.trim() || '',
    areaText,
    saveText: saveText.trim(),
    spellResistance: srMatch?.[1]?.trim() || '',
    description,
    cost: spellLevel > 0 ? { type: 'spellSlot', spellLevel, amount: 1 } : { type: 'none', amount: 0 },
    targeting: {
      mode: targetMode,
      rangeMeters: parseFeetToMeters(rangeMatch?.[1] || ''),
      ...(radiusMeters > 0 ? { radiusMeters } : {}),
    },
    check: saveType
      ? { type: 'save', saveType, saveOutcome, dcFormula: `10+${spellLevel}+@spellcasting.abilityMod` }
      : { type: 'none' },
    effects: {
      ...(damageEffect ? { damage: damageEffect } : {}),
    },
    ...(filePath ? { sourceFile: filePath } : {}),
  };
}

/**
 * 自动从中文专长效果描述中提取常见固定加值为 ModifierEntry[]。
 */
export function extractFeatModifiersFromText(featName, text = '') {
  const modifiers = [];
  const patterns = [
    { re: /先攻(?:检定)?(?:获得)?\s*[+＋]\s*(\d+)/, target: 'combat.initiative', bonusType: 'untyped' },
    { re: /强韧(?:豁免)?(?:检定)?(?:获得)?\s*[+＋]\s*(\d+)/, target: 'saves.fort', bonusType: 'untyped' },
    { re: /反射(?:豁免)?(?:检定)?(?:获得)?\s*[+＋]\s*(\d+)/, target: 'saves.ref', bonusType: 'untyped' },
    { re: /意志(?:豁免)?(?:检定)?(?:获得)?\s*[+＋]\s*(\d+)/, target: 'saves.will', bonusType: 'untyped' },
    { re: /AC(?:获得)?\s*[+＋]\s*(\d+)\s*闪避/, target: 'defense.ac', bonusType: 'dodge' },
    { re: /[+＋]\s*(\d+)\s*(?:点)?闪避加值(?:到|至)?\s*AC/i, target: 'defense.ac', bonusType: 'dodge' },
    { re: /攻击(?:检定)?(?:获得)?\s*[+＋]\s*(\d+)/, target: 'combat.attack', bonusType: 'untyped' },
    { re: /最大生命值(?:增加|获得)?\s*[+＋]\s*(\d+)/, target: 'health.max', bonusType: 'untyped' },
    { re: /速度(?:增加|提升)?\s*[+＋]\s*(\d+)\s*(?:尺|英尺|ft)/i, target: 'combat.speedFeet', bonusType: 'untyped' },
  ];
  const seen = new Set();
  for (const { re, target, bonusType } of patterns) {
    const match = text.match(re);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value === 0) continue;
    const key = `${target}:${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    modifiers.push({ target, value, bonusType, mode: 'add', label: featName });
  }
  return modifiers;
}

/**
 * 纯函数：从中文 PF1e CHM 专长 HTML 页面提取标准 FeatureItem。
 */
export function parseChmFeatHtml(html, { filePath = '' } = {}) {
  const text = stripHtmlToText(html);
  if (!text) return null;

  const hasFeatMarkers = /(?:先决条件|前置条件|前提)\s*[：:]/.test(text)
    || /(?:专长效果|效果|收益|益处)\s*[：:]/.test(text);
  const looksLikeSpell = /(?:施法时间|法术抗力)\s*[：:]/.test(text);
  const looksLikeMonster = /\bCR\s*\d+/i.test(text) && /先攻/.test(text) && /力量\s*\d+/.test(text);
  if (!hasFeatMarkers || looksLikeSpell || looksLikeMonster) return null;

  const rawTitle = extractHtmlTitle(html) || text.split('\n')[0]?.trim() || '';
  if (!rawTitle || rawTitle.length > 80) return null;

  const categoryMatch = rawTitle.match(/[（(]([^）)]+)[）)]/)
    || text.match(/(?:类型|分类)\s*[：:]\s*([^\n]+)/);
  const name = rawTitle.replace(/[（(][^）)]+[）)]/g, '').trim() || rawTitle;
  const prereqMatch = text.match(/(?:先决条件|前置条件|前提)\s*[：:]\s*([^\n]+)/);
  const benefitMatch = text.match(/(?:专长效果|效果|收益|益处)\s*[：:]\s*([\s\S]+?)(?:\n(?:通常|普通|特殊|备注)\s*[：:]|$)/);
  const description = (benefitMatch?.[1] || text).replace(/\s+/g, ' ').trim().slice(0, 1000);

  return {
    id: slugId('chm-feat', name),
    name,
    category: 'feat',
    featType: categoryMatch?.[1]?.trim() || '通用',
    source: 'PF1e CHM',
    prerequisites: prereqMatch?.[1]?.trim() || '',
    enabled: true,
    description,
    modifiers: extractFeatModifiersFromText(name, description),
    ...(filePath ? { sourceFile: filePath } : {}),
  };
}

/**
 * 纯函数：从中文 PF1e CHM 怪物图鉴 HTML 页面提取标准 PF1e Actor 模板。
 */
export function parseChmMonsterHtml(html, { filePath = '' } = {}) {
  const text = stripHtmlToText(html);
  if (!text) return null;

  const crMatch = text.match(/(?:CR|挑战等级)\s*[：:]?\s*(\d+(?:\/\d+)?)/i);
  const hpMatch = text.match(/(?:HP|生命值)\s*[：:]?\s*(\d+)/i);
  const acMatch = text.match(/AC\s*[：:]?\s*(\d+)(?:[^0-9]*接触\s*(\d+))?(?:[^0-9]*措手不及\s*(\d+))?/i);
  if (!crMatch || !hpMatch || !acMatch) return null;

  const rawTitle = extractHtmlTitle(html) || text.split('\n')[0]?.trim() || '';
  const name = rawTitle.replace(/\s*CR\s*\d+(?:\/\d+)?/i, '').trim();
  if (!name || name.length > 80) return null;

  const cr = crMatch[1];
  const hpMax = Math.max(1, Number(hpMatch[1]));
  const acTotal = Number(acMatch[1]);
  const touchAc = acMatch[2] ? Number(acMatch[2]) : null;
  const flatFootedAc = acMatch[3] ? Number(acMatch[3]) : null;

  const initMatch = text.match(/先攻\s*[：:]?\s*([+-]?\d+)/);
  const speedMatch = text.match(/速度\s*[：:]?\s*(\d+)\s*(?:尺|英尺|ft)/i);
  const fortMatch = text.match(/强韧\s*[：:]?\s*([+-]?\d+)/);
  const refMatch = text.match(/反射\s*[：:]?\s*([+-]?\d+)/);
  const willMatch = text.match(/意志\s*[：:]?\s*([+-]?\d+)/);

  const strMatch = text.match(/(?:力量|STR)\s*[：:]?\s*(\d+)/i);
  const dexMatch = text.match(/(?:敏捷|DEX)\s*[：:]?\s*(\d+)/i);
  const conMatch = text.match(/(?:体质|CON)\s*[：:]?\s*(\d+)/i);
  const intMatch = text.match(/(?:智力|INT)\s*[：:]?\s*(\d+)/i);
  const wisMatch = text.match(/(?:感知|WIS)\s*[：:]?\s*(\d+)/i);
  const chaMatch = text.match(/(?:魅力|CHA)\s*[：:]?\s*(\d+)/i);

  const sensesMatch = text.match(/感官\s*[：:]?\s*([^\n]+)/);
  const meleeMatch = text.match(/近战\s*[：:]?\s*([^\n]+)/);
  const rangedMatch = text.match(/远程\s*[：:]?\s*([^\n]+)/);

  let size = 'medium';
  for (const [cn, key] of SIZE_MAP.entries()) {
    if (text.includes(cn)) { size = key; break; }
  }

  const attributes = {
    str: strMatch ? Number(strMatch[1]) : 10,
    dex: dexMatch ? Number(dexMatch[1]) : 10,
    con: conMatch ? Number(conMatch[1]) : 10,
    int: intMatch ? Number(intMatch[1]) : 10,
    wis: wisMatch ? Number(wisMatch[1]) : 10,
    cha: chaMatch ? Number(chaMatch[1]) : 10,
  };
  const dexMod = Math.floor((attributes.dex - 10) / 2);
  const conMod = Math.floor((attributes.con - 10) / 2);
  const wisMod = Math.floor((attributes.wis - 10) / 2);

  const naturalArmor = Math.max(0, acTotal - 10 - dexMod);
  const darkvisionMatch = (sensesMatch?.[1] || '').match(/黑暗视觉\s*(\d+)/);

  const actions = [];
  if (meleeMatch) {
    const atkText = meleeMatch[1].trim();
    const bonus = Number(atkText.match(/([+-]\d+)/)?.[1] || 0);
    const dmg = atkText.match(/(\d+d\d+(?:[+-]\d+)?)/)?.[1] || '1d6';
    actions.push({
      id: slugId('chm-atk', `${name}-melee`),
      name: `${name} 近战攻击`,
      category: 'attack',
      description: atkText,
      targeting: { mode: 'single', rangeMeters: 1.5 },
      check: { type: 'attack', bonusFormula: String(bonus), targetDefense: 'ac' },
      effects: { damage: { formula: dmg, damageType: '物理' } },
    });
  }
  if (rangedMatch) {
    const atkText = rangedMatch[1].trim();
    const bonus = Number(atkText.match(/([+-]\d+)/)?.[1] || 0);
    const dmg = atkText.match(/(\d+d\d+(?:[+-]\d+)?)/)?.[1] || '1d6';
    actions.push({
      id: slugId('chm-atk', `${name}-ranged`),
      name: `${name} 远程攻击`,
      category: 'attack',
      description: atkText,
      targeting: { mode: 'single', rangeMeters: 18 },
      check: { type: 'attack', bonusFormula: String(bonus), targetDefense: 'ac' },
      effects: { damage: { formula: dmg, damageType: '物理' } },
    });
  }

  return {
    id: slugId('chm-monster', name),
    name,
    type: 'monster',
    summary: `CR ${cr} · HP ${hpMax} · AC ${acTotal}${touchAc !== null ? ` (接触 ${touchAc}` : ''}${flatFootedAc !== null ? ` / 措手不及 ${flatFootedAc})` : touchAc !== null ? ')' : ''}`,
    tags: ['CHM', `CR ${cr}`, size],
    system: {
      identity: {
        cr,
        size,
        subtitle: `CR ${cr} 怪物`,
      },
      attributes,
      health: { max: hpMax },
      defense: {
        naturalArmor,
        touchAcOverride: touchAc,
        flatFootedAcOverride: flatFootedAc,
      },
      combat: {
        speedFeet: speedMatch ? Number(speedMatch[1]) : 30,
        miscInitiative: initMatch ? Number(initMatch[1]) - dexMod : 0,
      },
      saves: {
        baseFort: fortMatch ? Number(fortMatch[1]) - conMod : 0,
        baseRef: refMatch ? Number(refMatch[1]) - dexMod : 0,
        baseWill: willMatch ? Number(willMatch[1]) - wisMod : 0,
      },
      senses: {
        normalVisionFeet: 120,
        lowLightVision: /昏暗视觉|低光视觉/.test(sensesMatch?.[1] || ''),
        darkvisionFeet: darkvisionMatch ? Number(darkvisionMatch[1]) : 0,
      },
      actions,
      notes: [sensesMatch?.[0], meleeMatch?.[0], rangedMatch?.[0]].filter(Boolean).join('\n'),
    },
    ...(filePath ? { sourceFile: filePath } : {}),
  };
}

export function buildChmCompendiumPacks({
  spells = [],
  feats = [],
  monsters = [],
  sourcePath = '',
  generatedAt = new Date().toISOString(),
} = {}) {
  const spellsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'spells',
    packId: 'pf1e-chm-spells',
    name: 'PF1e 中文 CHM 法术库',
    version: '2.32.0',
    exportedAt: generatedAt,
    items: spells,
  });
  const featsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'features',
    packId: 'pf1e-chm-feats',
    name: 'PF1e 中文 CHM 专长库',
    version: '2.32.0',
    exportedAt: generatedAt,
    items: feats,
  });
  const monstersPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'monsters',
    packId: 'pf1e-chm-monsters',
    name: 'PF1e 中文 CHM 怪物图鉴库',
    version: '2.32.0',
    exportedAt: generatedAt,
    items: monsters,
  });
  const manifest = {
    schemaVersion: 1,
    rulesetId: 'pf1e',
    source: sourcePath ? path.basename(sourcePath) : 'Pathfinder CHM',
    generatedAt,
    counts: {
      spells: spells.length,
      feats: feats.length,
      monsters: monsters.length,
    },
    packs: [
      { file: 'spells.json', packId: spellsPack.packId, category: 'spells', count: spells.length },
      { file: 'feats.json', packId: featsPack.packId, category: 'features', count: feats.length },
      { file: 'monsters.json', packId: monstersPack.packId, category: 'monsters', count: monsters.length },
    ],
  };
  return { spellsPack, featsPack, monstersPack, manifest };
}

async function collectHtmlFiles(dir) {
  const results = [];
  async function walk(current) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.html?$/i.test(entry.name)) results.push(full);
    }
  }
  await walk(dir);
  return results;
}

function decompileChm(chmPath, targetDir) {
  if (process.platform === 'win32') {
    try {
      execFileSync('hh.exe', ['-decompile', targetDir, chmPath], { stdio: 'ignore', timeout: 120_000 });
      return 'hh.exe';
    } catch {
      // fallback to 7z
    }
  }
  execFileSync('7z', ['x', `-o${targetDir}`, '-y', chmPath], { stdio: 'ignore', timeout: 120_000 });
  return '7z';
}

function parseCliArgs(argv) {
  let input = DEFAULT_CHM_INPUT;
  let output = DEFAULT_CHM_OUTPUT;
  for (const arg of argv) {
    if (arg.startsWith('--input=')) input = arg.slice('--input='.length);
    else if (arg.startsWith('--output=')) output = arg.slice('--output='.length);
  }
  return { input, output };
}

export async function runChmImportCli(argv = process.argv.slice(2)) {
  const { input, output } = parseCliArgs(argv);
  try {
    await fs.access(input);
  } catch {
    throw new Error(`未找到 CHM 文件：${input}`);
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpgmap-pf1e-chm-'));
  try {
    const tool = decompileChm(input, tmpDir);
    const htmlFiles = await collectHtmlFiles(tmpDir);
    const spells = [];
    const feats = [];
    const monsters = [];
    const seenSpells = new Set();
    const seenFeats = new Set();
    const seenMonsters = new Set();

    for (const file of htmlFiles) {
      const rel = path.relative(tmpDir, file).replace(/\\/g, '/');
      const buf = await fs.readFile(file);
      const html = decodeHtmlBuffer(buf);

      const spell = parseChmSpellHtml(html, { filePath: rel });
      if (spell && !seenSpells.has(spell.name)) {
        seenSpells.add(spell.name);
        spells.push(spell);
        continue;
      }
      const monster = parseChmMonsterHtml(html, { filePath: rel });
      if (monster && !seenMonsters.has(monster.name)) {
        seenMonsters.add(monster.name);
        monsters.push(monster);
        continue;
      }
      const feat = parseChmFeatHtml(html, { filePath: rel });
      if (feat && !seenFeats.has(feat.name)) {
        seenFeats.add(feat.name);
        feats.push(feat);
      }
    }

    const { spellsPack, featsPack, monstersPack, manifest } = buildChmCompendiumPacks({
      spells,
      feats,
      monsters,
      sourcePath: input,
    });

    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(path.join(output, 'spells.json'), JSON.stringify(spellsPack, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(output, 'feats.json'), JSON.stringify(featsPack, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(output, 'monsters.json'), JSON.stringify(monstersPack, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

    console.log(JSON.stringify({
      ok: true,
      decompiler: tool,
      htmlFilesScanned: htmlFiles.length,
      output: path.resolve(output),
      counts: manifest.counts,
    }, null, 2));
    return manifest;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runChmImportCli().catch(error => {
    console.error(`[import-pf1e-chm] ${error?.message || error}`);
    process.exit(1);
  });
}
