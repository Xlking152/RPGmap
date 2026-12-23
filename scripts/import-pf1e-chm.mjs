#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { exportCompendiumPackJson, parseCompendiumPackJson } from '../src/content/exchange-format.js';
import { normalizeActionDefinition } from '../src/actions/model.js';
import { inferSemanticIconKey } from '../src/ui/icon-catalog.js';

import { scanBook, CHM_SHA256 } from './pf1e-source.mjs';
import { parseCareers } from './pf1e-careers.mjs';
import { createHash } from 'node:crypto';
import { isMainThread } from 'node:worker_threads';
export const DEFAULT_CHM_INPUT = '../Pathfinder.v2.32.0.SC.LCID0804.chm';
export const DEFAULT_CHM_OUTPUT = 'output/pf1e-chm-packs';

const SIZE_MAP = new Map([
  ['超微', 'fine'], ['微型', 'diminutive'], ['超小', 'tiny'],
  ['小型', 'small'], ['中型', 'medium'], ['大型', 'large'],
  ['巨型', 'huge'], ['超巨', 'gargantuan'], ['巨像', 'colossal'],
  ['fine', 'fine'], ['diminutive', 'diminutive'], ['tiny', 'tiny'],
  ['small', 'small'], ['medium', 'medium'], ['large', 'large'],
  ['huge', 'huge'], ['gargantuan', 'gargantuan'], ['colossal', 'colossal'],
]);

const DAMAGE_TYPE_MAP = [
  ['火焰', /火焰|火伤|灼烧|燃(?:烧)?/],
  ['寒冷', /寒冷|冰冻|寒霜|冷冻/],
  ['闪电', /闪电|电击|雷电/],
  ['强酸', /强酸|酸蚀|酸液|腐蚀/],
  ['音波', /音波|声波/],
  ['力场', /力场/],
  ['正能量', /正能量/],
  ['负能量', /负能量/],
  ['穿刺', /穿刺/],
  ['挥砍', /挥砍/],
  ['钝击', /钝击/],
  ['非致命', /非致命|瘀伤/],
];

const STATUS_MATCHERS = [
  { statusId: 'pf1e-prone', re: /倒地|滑倒|击倒|绊倒/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-shaken', re: /战栗|惊恐|恐慌/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-blinded', re: /目盲|失明|致盲/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-entangled', re: /纠缠|缠绕|束缚/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-fatigued', re: /疲乏|疲劳/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-exhausted', re: /力竭/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-stunned', re: /晕眩|震慑|眩晕/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-paralyzed', re: /麻痹|定身|石化/, kind: 'debuff', nameOnly: false },
  { statusId: 'pf1e-invisible', re: /隐形/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-haste', re: /加速术/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-bless', re: /祝福术/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-mage-armor', re: /法师护甲/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-shield', re: /护盾术/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-barkskin', re: /树肤术/, kind: 'buff', nameOnly: true },
  { statusId: 'pf1e-protection-from-evil', re: /防护邪恶/, kind: 'buff', nameOnly: true },
];

const BONUS_TYPE_CN_MAP = [
  ['enhancement', /增强/],
  ['resistance', /抗力/],
  ['deflection', /偏斜/],
  ['dodge', /闪避/],
  ['natural', /天生护甲|天防/],
  ['armor', /护甲/],
  ['shield', /盾牌/],
  ['morale', /士气/],
  ['competence', /表现|能力/],
  ['luck', /幸运/],
  ['insight', /洞察/],
  ['sacred', /神圣/],
  ['profane', /亵渎/],
  ['circumstance', /环境/],
  ['alchemical', /炼金/],
  ['racial', /种族/],
  ['trait', /背景|特质/],
  ['size', /体型/],
];

const TOC_TRAIT_PAGES = [
  { file: 'page_150.html', label: '战斗背景', isFlaw: false },
  { file: 'page_151.html', label: '信念背景', isFlaw: false },
  { file: 'page_152.html', label: '魔法背景', isFlaw: false },
  { file: 'page_153.html', label: '社会背景', isFlaw: false },
  { file: 'page_154.html', label: '派系背景', isFlaw: false },
  { file: 'page_155.html', label: '种族背景', isFlaw: false },
  { file: 'page_156.html', label: '地区背景', isFlaw: false },
  { file: 'page_157.html', label: '宗教背景', isFlaw: false },
  { file: 'zhc3ea784a66.htm', label: '宇宙背景', isFlaw: false },
  { file: 'page_1579.html', label: '装备背景', isFlaw: false },
  { file: 'zh4fc8a2e018.htm', label: '坐骑背景', isFlaw: false },
  { file: 'zh8c5ec22f89.htm', label: '典范背景', isFlaw: false },
  { file: 'page_158.html', label: '缺陷', isFlaw: true },
];

const TOC_FEAT_PAGES = [
  { file: 'page_195.html', book: 'CRB' },
  { file: 'page_196.html', book: 'APG' },
  { file: 'page_197.html', book: 'ARG' },
  { file: 'page_203.html', book: 'ACG' },
  { file: 'page_198.html', book: 'UM' },
  { file: 'page_199.html', book: 'UC' },
  { file: 'page_200.html', book: 'UCa' },
  { file: 'page_856.html', book: 'UI' },
  { file: 'page_201.html', book: 'B1' },
  { file: 'page_622.html', book: 'MA' },
  { file: 'page_311.html', book: 'OA' },
  { file: 'page_555.html', book: 'MTT' },
  { file: 'page_552.html', book: 'RTT' },
  { file: 'page_556.html', book: 'DTT' },
  { file: 'page_566.html', book: 'MagTT' },
  { file: 'page_276.html', book: 'ISC' },
  { file: 'page_277.html', book: 'ISM' },
  { file: 'page_321.html', book: 'ISG' },
  { file: 'page_1368.html', book: 'ISR' },
];

const TOC_WEAPON_PAGES = [
  { file: 'page_207.html', book: 'CRB/UE' },
  { file: 'page_1590.html', book: 'AA' },
  { file: 'page_1006.html', book: 'AA2' },
  { file: 'page_208.html', book: 'UC 火器' },
];

const TOC_ARMOR_PAGES = [
  { file: 'page_206.html', book: 'CRB/UE' },
  { file: 'page_1021.html', book: 'AA2' },
];

const TOC_MAGIC_ITEM_PAGES = [
  { file: 'page_216.html', slot: '护甲', category: 'magic' },
  { file: 'page_218.html', slot: '武器', category: 'magic' },
  { file: 'page_220.html', slot: '戒指', category: 'magic' },
  { file: 'page_221.html', slot: '权杖', category: 'magic' },
  { file: 'page_222.html', slot: '法杖', category: 'magic' },
  { file: 'page_223.html', slot: '腰部', category: 'magic' },
  { file: 'page_224.html', slot: '躯体', category: 'magic' },
  { file: 'page_225.html', slot: '胸部', category: 'magic' },
  { file: 'page_226.html', slot: '眼部', category: 'magic' },
  { file: 'page_227.html', slot: '脚部', category: 'magic' },
  { file: 'page_228.html', slot: '手部', category: 'magic' },
  { file: 'page_229.html', slot: '头部', category: 'magic' },
  { file: 'page_230.html', slot: '头饰', category: 'magic' },
  { file: 'page_231.html', slot: '颈部', category: 'magic' },
  { file: 'page_232.html', slot: '肩部', category: 'magic' },
  { file: 'page_233.html', slot: '腕部', category: 'magic' },
  { file: 'page_234.html', slot: '无位置', category: 'magic' },
  { file: 'page_567.html', slot: '无位置（艾恩石）', category: 'magic' },
];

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
      .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\u3000/g, ' ')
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

function uniqueId(baseId, usedIds) {
  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }
  let idx = 2;
  while (usedIds.has(`${baseId}-${idx}`)) idx++;
  const next = `${baseId}-${idx}`;
  usedIds.add(next);
  return next;
}

/**
 * PF1e 桌面网格换算：5 ft = 1.5 m（对齐 packs/pf1e/ 约定）。
 */
function parseFeetToMeters(text = '', fallback = 9) {
  const str = String(text || '');
  const ftMatch = str.match(/(\d+(?:\.\d+)?)\s*(?:尺|英尺|ft\.?|feet)/i);
  if (ftMatch) return Number((Number(ftMatch[1]) * 0.3).toFixed(2));
  if (/自身|个人|personal/i.test(str)) return 0;
  if (/接触|触及|touch/i.test(str)) return 1.5;
  if (/近距|close/i.test(str)) return 9;
  if (/中距|medium/i.test(str)) return 30;
  if (/远距|long/i.test(str)) return 120;
  return fallback;
}

function splitCnEnName(rawTitle = '') {
  const cleaned = String(rawTitle)
    .replace(/\s+/g, ' ')
    .replace(/【[^】]*】/g, '')
    .replace(/〔[^〕]*〕/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/#\d+.*$/, '')
    .replace(/出自\s*《.*$/, '')
    .replace(/出自\s*Pathfinder.*$/i, '')
    .replace(/\s*\/\s*(?:CRB|APG|ARG|ACG|UM|UC|UE|OA|UI|ISC|ISWG)\s*$/i, '')
    .replace(/\*+$/g, '')
    .trim();
  const parenMatch = cleaned.match(/^([\u4e00-\u9fa5A-Za-z0-9+＋·\-—：:\s]+?)\s*[（(]\s*([A-Za-z][A-Za-z0-9\s,'’\-/:;.&+，]+)\s*[）)]$/);
  if (parenMatch) {
    return {
      name: parenMatch[1].replace(/\s+/g, '').replace(/[：:]$/, '').trim() || parenMatch[1].trim(),
      englishName: parenMatch[2].replace(/\s+/g, ' ').trim(),
    };
  }
  const trailingEn = cleaned.match(/^([\u4e00-\u9fa5+\d·\-—\s]+?)\s+([A-Z][A-Za-z0-9\s,'’\-/:;.&+]{2,})$/);
  if (trailingEn && /[\u4e00-\u9fa5]/.test(trailingEn[1])) {
    return {
      name: trailingEn[1].trim(),
      englishName: trailingEn[2].replace(/\s+/g, ' ').trim(),
    };
  }
  return { name: cleaned, englishName: '' };
}

function isCleanEntryName(name = '') {
  if (!name || name.length < 2 || name.length > 36) return false;
  if (!/[\u4e00-\u9fa5]/.test(name)) return false;
  if (/^(?:出自|来源|http|表[：:]|译者|先决条件|专长效果|施法者等级|价格|重量|灵光|灵氲|需求|成本|你的|当你|你对)/.test(name)) return false;
  if (/[。！？]$/.test(name) || /[,，]/.test(name)) return false;
  if (/^[A-Za-z].*[）)]/.test(name)) return false;
  return true;
}

function detectDamageType(text = '') {
  for (const [label, re] of DAMAGE_TYPE_MAP) {
    if (re.test(text)) return label;
  }
  return '魔法';
}

function detectBonusType(text = '', fallback = 'untyped') {
  for (const [type, re] of BONUS_TYPE_CN_MAP) {
    if (re.test(text)) return type;
  }
  return fallback;
}

function parseGpValue(text = '') {
  const s = String(text || '').replace(/,/g, '');
  const gp = s.match(/(\d+(?:\.\d+)?)\s*(?:gp|金币)/i);
  if (gp) return Number(gp[1]);
  const sp = s.match(/(\d+(?:\.\d+)?)\s*(?:sp|银币)/i);
  if (sp) return Number((Number(sp[1]) * 0.1).toFixed(2));
  const cp = s.match(/(\d+(?:\.\d+)?)\s*(?:cp|铜币)/i);
  if (cp) return Number((Number(cp[1]) * 0.01).toFixed(2));
  const numOnly = s.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  return numOnly ? Number(numOnly[1]) : 0;
}

function parseWeightLbs(text = '') {
  const s = String(text || '').replace(/,/g, '');
  const frac = s.match(/(\d+)\s*\/\s*(\d+)\s*(?:磅|lb)/i);
  if (frac) return Number((Number(frac[1]) / Number(frac[2])).toFixed(2));
  const m = s.match(/(\d+(?:\.\d+)?)\s*(?:磅|lb)/i);
  return m ? Number(m[1]) : 0;
}

function parseCritSpec(text = '') {
  const s = String(text || '').replace(/–|—/g, '-');
  const rangeMatch = s.match(/(\d{2})\s*-\s*20/);
  const multMatch = s.match(/[×xX*]\s*(\d)/);
  return {
    critThreatMin: rangeMatch ? Math.max(15, Math.min(20, Number(rangeMatch[1]))) : 20,
    critMultiplier: multMatch ? Math.max(2, Math.min(4, Number(multMatch[1]))) : 2,
  };
}

/**
 * 构建单个标准 PF1e 法术 ActionDefinition（100% 对齐 src/actions/model.js 与 packs/pf1e/spells.json）。
 */
function buildSpellAction({
  rawTitle,
  school = '',
  levelStr = '',
  castingTime = '',
  components = '',
  rangeText = '',
  areaText = '',
  duration = '',
  saveText = '',
  spellResistance = '',
  description = '',
  sourceBook = '',
  filePath = '',
}) {
  const { name, englishName } = splitCnEnName(rawTitle);
  if (!isCleanEntryName(name)) return null;

  const ringNumbers = [...String(levelStr).matchAll(/(?:^|[^\d])([0-9])(?=$|[^\d])/g)]
    .map(m => Number(m[1]))
    .filter(n => n >= 0 && n <= 9);
  const spellLevel = ringNumbers.length ? Math.min(...ringNumbers) : 1;

  const rangeMeters = parseFeetToMeters(rangeText);
  let targetMode = 'single';
  let sizeMeters = rangeMeters;
  let widthMeters = 0;
  let angleDeg = 60;
  let includeAllies = false;
  let includeSelf = false;

  if (/自身|个人/u.test(rangeText) && !/半径|爆发|扩散|锥形|线形/u.test(areaText)) {
    targetMode = 'self';
    sizeMeters = 0;
    includeSelf = true;
  } else if (/锥形|锥状/u.test(areaText)) {
    targetMode = 'cone';
    sizeMeters = parseFeetToMeters(areaText, 0) || rangeMeters || 4.5;
    angleDeg = 90;
    includeAllies = true;
  } else if (/线形|线状/u.test(areaText)) {
    targetMode = 'line';
    sizeMeters = parseFeetToMeters(areaText, 0) || rangeMeters || 18;
    widthMeters = 1.5;
    includeAllies = true;
  } else if (/立方|见方|正方形|方格|10\s*尺\s*[×xX*]\s*10/u.test(areaText)) {
    targetMode = 'rect';
    sizeMeters = parseFeetToMeters(areaText, 0) || 3;
    widthMeters = sizeMeters;
    includeAllies = true;
  } else if (/半径|爆发|扩散|球形|圆柱|发散/u.test(areaText)) {
    targetMode = 'circle';
    sizeMeters = parseFeetToMeters(areaText, 0) || 6;
    includeAllies = true;
  }

  const isAoE = targetMode === 'circle' || targetMode === 'cone' || targetMode === 'line' || targetMode === 'rect';
  const isHarmless = /无害|harmless/i.test(saveText) || /无害|harmless/i.test(spellResistance);
  const isHealing = /治疗|治愈|恢复[\s\S]{0,12}(?:生命|HP)/u.test(`${name} ${description}`)
    && !/造成[\s\S]{0,16}伤害/u.test(description.slice(0, 120));
  if (isHarmless || isHealing) {
    includeAllies = true;
    includeSelf = true;
  }

  let saveAbility = null;
  if (/强韧|fort/i.test(saveText)) saveAbility = 'fort';
  else if (/反射|ref/i.test(saveText)) saveAbility = 'ref';
  else if (/意志|will/i.test(saveText)) saveAbility = 'will';
  const saveOutcome = /减半|half/i.test(saveText)
    ? 'half'
    : (/部分|partial/i.test(saveText) ? 'partial' : 'negates');

  const isRangedTouch = !isAoE && /远程接触攻击|远程触击/u.test(description);
  const isMeleeTouch = !isAoE && !isRangedTouch && /近战接触攻击|近战触击/u.test(description);

  let check;
  if (isRangedTouch) {
    check = {
      kind: 'attack',
      attackType: 'ranged_touch',
      bonusFormula: '@combat.rangedAttack',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'touchAc',
      saveAbility,
      dc: saveAbility ? `10+${spellLevel}+@spellcasting.abilityMod` : null,
      saveOutcome,
      partialMultiplier: 0.5,
    };
  } else if (isMeleeTouch) {
    check = {
      kind: 'attack',
      attackType: 'touch',
      bonusFormula: '@combat.meleeAttack',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'touchAc',
      saveAbility,
      dc: saveAbility ? `10+${spellLevel}+@spellcasting.abilityMod` : null,
      saveOutcome,
      partialMultiplier: 0.5,
    };
  } else if (saveAbility && !isHarmless) {
    check = {
      kind: 'save',
      attackType: null,
      bonusFormula: '',
      critThreatMin: 20,
      critMultiplier: 2,
      confirmCrit: true,
      defenseStat: 'ac',
      saveAbility,
      dc: `10+${spellLevel}+@spellcasting.abilityMod`,
      saveOutcome,
      partialMultiplier: 0.5,
    };
  } else {
    check = { kind: 'none' };
  }

  const damage = [];
  let healing = null;
  if (isHealing) {
    const healMatch = description.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)/);
    if (healMatch) {
      healing = {
        formula: healMatch[1].replace(/\s+/g, ''),
        woundType: 'L',
        label: name,
      };
    }
  } else {
    const dmgMatch = description.match(/(\d+d\d+(?:\s*[+-]\s*\d+)?)\s*点?(?:的)?(火焰|寒冷|闪电|强酸|酸蚀|音波|力场|正能量|负能量|穿刺|挥砍|钝击|非致命|瘀伤|魔法)?(?:点)?伤害/);
    if (dmgMatch) {
      damage.push({
        formula: dmgMatch[1].replace(/\s+/g, ''),
        damageType: dmgMatch[2] ? detectDamageType(dmgMatch[2]) : detectDamageType(`${school} ${description}`),
        woundType: /非致命|瘀伤/.test(dmgMatch[2] || '') ? 'B' : 'L',
        label: name,
        multiplyOnCrit: check.kind === 'attack',
      });
    }
  }

  const applyStatuses = [];
  const statusScanText = `${name} ${description.slice(0, 320)}`;
  for (const { statusId, re, kind, nameOnly } of STATUS_MATCHERS) {
    const targetText = nameOnly ? name : statusScanText;
    if (!re.test(targetText)) continue;
    const trigger = kind === 'buff'
      ? 'always'
      : (check.kind === 'save' ? 'onSaveFail' : (check.kind === 'attack' ? 'onHit' : 'always'));
    applyStatuses.push({
      statusId,
      stacks: 1,
      duration: null,
      trigger,
      note: '',
    });
    if (applyStatuses.length >= 2) break;
  }

  const cleanDesc = String(description || '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  const action = normalizeActionDefinition({
    id: slugId('chm-spell', name),
    name,
    description: cleanDesc || `${school || '法术'}（${spellLevel}环）`,
    category: 'spell',
    rangeMeters,
    cost: spellLevel > 0
      ? { type: 'spellSlot', spellLevel, amount: 1, label: `${spellLevel} 环法术位` }
      : { type: 'none', spellLevel: 0, amount: 0, label: '0 环戏法' },
    targeting: {
      mode: targetMode,
      sizeMeters,
      widthMeters,
      angleDeg,
      includeAllies,
      includeSelf,
      maxTargets: null,
    },
    check,
    effects: {
      damage,
      healing,
      conditionalEffects: [],
      applyStatuses,
      removeStatuses: [],
    },
  });

  return {
    ...action,
    ...(englishName ? { englishName } : {}),
    spellLevel,
    school: school.trim(),
    classLevels: levelStr.trim(),
    castingTime: castingTime.trim() || '1 标准动作',
    ...(components.trim() ? { components: components.trim() } : {}),
    rangeText: rangeText.trim(),
    ...(areaText.trim() ? { areaText: areaText.trim() } : {}),
    ...(duration.trim() ? { duration: duration.trim() } : {}),
    saveText: saveText.trim(),
    spellResistance: spellResistance.trim(),
    ...(sourceBook ? { source: sourceBook } : {}),
    ...(filePath ? { sourceFile: filePath } : {}),
  };
}

/**
 * 纯函数：解析包含多个法术条目的中文 PF1e CHM HTML 页面（也兼容单法术页面）。
 */
export function parseChmSpellsPage(html, { filePath = '', sourceBook = '' } = {}) {
  const text = stripHtmlToText(html);
  if (!text || !/(?:学派|派系|系别)/.test(text)) return [];

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const spells = [];

  const schoolIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:学派|派系|系别)(?:\s*[：:]|\s*$|\s+[\u4e00-\u9fa5])/.test(lines[i])) {
      schoolIndices.push(i);
    }
  }
  if (!schoolIndices.length) return [];

  const FIELD_LABELS = [
    ['school', /^(?:学派|派系|系别)(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['level', /^(?:环位|环阶|等级|法术等级)(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['domain', /^(?:领域|血脉|秘仪)(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['castingTime', /^施法时间(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['components', /^成分(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['range', /^(?:距离|射程)(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['area', /^(?:范围|目标|效果|区域)(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['duration', /^持续时间(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['save', /^豁免(?:\s*[：:]|\s*$|\s+)(.*)$/],
    ['sr', /^(?:法术抗力|法抗)(?:\s*[：:]|\s*$|\s+)(.*)$/],
  ];

  for (let s = 0; s < schoolIndices.length; s++) {
    const startIdx = schoolIndices[s];
    const nextStartIdx = s + 1 < schoolIndices.length ? schoolIndices[s + 1] : lines.length;

    let titleIdx = startIdx - 1;
    while (titleIdx >= 0 && (/^[A-Z]$/.test(lines[titleIdx]) || /^[-—=]+$/.test(lines[titleIdx]))) {
      titleIdx--;
    }
    let rawTitle = titleIdx >= 0 ? lines[titleIdx] : '';
    if (!rawTitle && schoolIndices.length === 1) {
      rawTitle = extractHtmlTitle(html);
    }
    if (!rawTitle || rawTitle.length > 100 || /^(?:学派|环位|施法时间|成分|距离|持续时间|豁免|法术抗力|CRB|APG|UM|UC|ARG|ACG)/.test(rawTitle)) {
      continue;
    }

    let blockEnd = nextStartIdx;
    if (s + 1 < schoolIndices.length) {
      let nextTitle = nextStartIdx - 1;
      while (nextTitle > startIdx && (/^[A-Z]$/.test(lines[nextTitle]) || /^[-—=]+$/.test(lines[nextTitle]))) {
        nextTitle--;
      }
      blockEnd = Math.max(startIdx + 1, nextTitle);
    }

    const fields = {
      school: '',
      level: '',
      castingTime: '',
      components: '',
      range: '',
      area: '',
      duration: '',
      save: '',
      sr: '',
    };
    const descLines = [];
    let currentKey = null;
    let passedSrOrSave = false;

    for (let i = startIdx; i < blockEnd; i++) {
      const line = lines[i];
      // Always check for field labels until we have already captured SR and started description
      let matchedKey = null;
      let matchedVal = '';
      if (!(passedSrOrSave && descLines.length > 0)) {
        for (const [key, re] of FIELD_LABELS) {
          const m = line.match(re);
          if (m) {
            matchedKey = key;
            matchedVal = (m[1] || '').trim();
            break;
          }
        }
      }

      if (matchedKey) {
        currentKey = matchedKey;
        if (matchedKey === 'sr') passedSrOrSave = true;
        if (matchedKey !== 'domain' && matchedVal) {
          fields[matchedKey] = fields[matchedKey] ? `${fields[matchedKey]} ${matchedVal}` : matchedVal;
        }
        continue;
      }

      // If SR already has a value, everything after is description
      if (passedSrOrSave && fields.sr) {
        if (/^[A-Z]$/.test(line) && i === blockEnd - 1) continue;
        descLines.push(line);
      } else if (currentKey && currentKey !== 'domain') {
        // Append multi-line field value unless it's clearly a long body paragraph
        if (line.length > 85 && /[。！？]/.test(line)) {
          passedSrOrSave = true;
          descLines.push(line);
        } else {
          fields[currentKey] = fields[currentKey] ? `${fields[currentKey]} ${line}` : line;
        }
      } else {
        if (/^[A-Z]$/.test(line) && i === blockEnd - 1) continue;
        descLines.push(line);
      }
    }

    if (!fields.level && !fields.castingTime) continue;

    const spell = buildSpellAction({
      rawTitle,
      school: fields.school,
      levelStr: fields.level,
      castingTime: fields.castingTime,
      components: fields.components,
      rangeText: fields.range,
      areaText: fields.area,
      duration: fields.duration,
      saveText: fields.save,
      spellResistance: fields.sr,
      description: descLines.join('\n'),
      sourceBook,
      filePath,
    });
    if (spell) spells.push(spell);
  }

  return spells;
}

/**
 * 纯函数：从单个中文 PF1e CHM 法术 HTML 页面提取标准 ActionDefinition。
 */
export function parseChmSpellHtml(html, { filePath = '', sourceBook = '' } = {}) {
  const list = parseChmSpellsPage(html, { filePath, sourceBook });
  return list[0] || null;
}

/**
 * 自动从中文专长/背景特性/物品效果描述中提取常见固定加值为 ModifierEntry[]。
 */
export function extractFeatModifiersFromText(entryName, text = '', defaultBonusType = 'untyped') {
  const modifiers = [];
  const patterns = [
    { re: /先攻(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'combat.initiative', defaultType: defaultBonusType },
    { re: /强韧(?:豁免)?(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'saves.fort', defaultType: defaultBonusType },
    { re: /反射(?:豁免)?(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'saves.ref', defaultType: defaultBonusType },
    { re: /意志(?:豁免)?(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'saves.will', defaultType: defaultBonusType },
    { re: /(?:所有|全|三项)豁免(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'ALL_SAVES', defaultType: defaultBonusType },
    { re: /AC(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?(闪避|偏斜|护甲|盾牌|天生护甲|天防|洞察|神圣|亵渎|幸运)?/, target: 'defense.ac', defaultType: 'dodge' },
    { re: /[+＋]\s*(\d+)\s*(?:点)?(闪避|偏斜|护甲|盾牌|天生护甲|天防)加值(?:到|至)?\s*AC/i, target: 'defense.ac', defaultType: 'dodge' },
    { re: /近战攻击(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'combat.meleeAttack', defaultType: defaultBonusType },
    { re: /远程攻击(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'combat.rangedAttack', defaultType: defaultBonusType },
    { re: /(?<!近战|远程)攻击(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'combat.attack', defaultType: defaultBonusType },
    { re: /伤害(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'combat.damage', defaultType: defaultBonusType },
    { re: /(?:战技加值|CMB)(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/i, target: 'combat.cmb', defaultType: defaultBonusType },
    { re: /(?:战技防御|CMD)(?:检定)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/i, target: 'combat.cmd', defaultType: defaultBonusType },
    { re: /最大生命值(?:增加|获得|得到)?\s*[+＋]\s*(\d+)/, target: 'health.max', defaultType: defaultBonusType },
    { re: /(?:陆地)?速度(?:增加|提升)?\s*[+＋]\s*(\d+)\s*(?:尺|英尺|ft)/i, target: 'combat.speedFeet', defaultType: defaultBonusType },
    { re: /力量(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.str', defaultType: 'enhancement' },
    { re: /敏捷(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.dex', defaultType: 'enhancement' },
    { re: /体质(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.con', defaultType: 'enhancement' },
    { re: /智力(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.int', defaultType: 'enhancement' },
    { re: /感知(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.wis', defaultType: 'enhancement' },
    { re: /魅力(?:值)?(?:获得|得到)?\s*[+＋]\s*(\d+)\s*(?:点)?([^\s，。,；;]{0,6})/, target: 'abilities.cha', defaultType: 'enhancement' },
  ];
  const seen = new Set();
  for (const { re, target, defaultType } of patterns) {
    const match = text.match(re);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value === 0 || value > 30) continue;
    const bonusType = detectBonusType(match[2] || '', defaultType);
    const targets = target === 'ALL_SAVES' ? ['saves.fort', 'saves.ref', 'saves.will'] : [target];
    for (const t of targets) {
      const key = `${t}:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      modifiers.push({ target: t, value, bonusType, mode: 'add', label: entryName });
    }
  }
  return modifiers;
}

/**
 * 纯函数：解析包含多个专长的中文 PF1e CHM 专长页面（也兼容单专长页面）。
 */
export function parseChmFeatsPage(html, { filePath = '', sourceBook = 'PF1e CHM' } = {}) {
  // Strip summary tables cleanly without losing feats between tables
  const noTablesHtml = String(html).replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '\n');
  const text = stripHtmlToText(noTablesHtml);
  if (!text) return [];
  if (/(?:施法时间|法术抗力)\s*[：:]/.test(text) && !/(?:专长效果)\s*[：:]/.test(text)) return [];

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const benefitIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:专长效果|收益|益处|效果)\s*[：:]/.test(lines[i])) {
      benefitIndices.push(i);
    }
  }
  if (!benefitIndices.length) return [];

  const FEAT_TITLE_RE = /[（(]\s*[A-Za-z][^）)]+[）)]|〔[^〕]+〕/;
  const feats = [];

  for (let b = 0; b < benefitIndices.length; b++) {
    const benefitIdx = benefitIndices[b];
    const prevBound = b > 0 ? benefitIndices[b - 1] + 1 : 0;
    const nextBenefitIdx = b + 1 < benefitIndices.length ? benefitIndices[b + 1] : lines.length;

    let prereq = '';
    let titleIdx = -1;
    for (let k = benefitIdx - 1; k >= Math.max(prevBound, benefitIdx - 8); k--) {
      const l = lines[k];
      const pm = l.match(/^(?:先决条件|前置条件|前提)\s*[：:]\s*(.*)$/);
      if (pm) {
        prereq = pm[1].trim();
        continue;
      }
      if (/^(?:通常状况|通常|普通|特殊说明|特殊|备注)\s*[：:]/.test(l)) {
        break;
      }
      if (FEAT_TITLE_RE.test(l) && l.length <= 95 && !/[。！？]$/.test(l)) {
        titleIdx = k;
        break;
      }
    }

    let rawTitle = titleIdx >= 0 ? lines[titleIdx] : '';
    if (!rawTitle && benefitIndices.length === 1) {
      rawTitle = extractHtmlTitle(html);
    }
    if (!rawTitle && benefitIdx > prevBound) {
      // Fallback: pick nearest short non-sentence line above benefitIdx/prereq
      for (let k = benefitIdx - 1; k >= Math.max(prevBound, benefitIdx - 4); k--) {
        const l = lines[k];
        if (!/^(?:先决条件|前置条件|前提|通常|特殊)/.test(l) && l.length <= 40 && !/[。！？，,]/.test(l)) {
          rawTitle = l;
          break;
        }
      }
    }
    if (!rawTitle || rawTitle.length > 95) continue;

    let endIdx = nextBenefitIdx;
    if (b + 1 < benefitIndices.length) {
      let nextStart = nextBenefitIdx - 1;
      for (let k = nextBenefitIdx - 1; k > benefitIdx; k--) {
        const l = lines[k];
        if (/^(?:先决条件|前置条件|前提)\s*[：:]/.test(l)) {
          nextStart = k;
          continue;
        }
        if (FEAT_TITLE_RE.test(l) && l.length <= 95 && !/[。！？]$/.test(l)) {
          nextStart = k;
          break;
        }
        if (k < nextBenefitIdx - 6) break;
      }
      endIdx = Math.max(benefitIdx + 1, nextStart);
    }

    const featTypeMatch = rawTitle.match(/〔([^〕]+)〕/)
      || rawTitle.match(/[（(]\s*(战斗|超魔|造物|团队|重击|流派|砂砾|勇毅|神话|种族|怪物|演武|魔法|通用|Teamwork|Combat|Metamagic)\s*[）)]/i);
    const featType = featTypeMatch ? featTypeMatch[1].trim() : '通用';
    const { name, englishName } = splitCnEnName(
      rawTitle.replace(/[（(]\s*(?:战斗|超魔|造物|团队|重击|流派|砂砾|勇毅|神话|种族|怪物|演武|魔法|通用)\s*[）)]/g, ''),
    );
    if (!isCleanEntryName(name)) continue;

    const benefitParts = [];
    for (let i = benefitIdx; i < endIdx; i++) {
      const l = lines[i];
      if (i === benefitIdx) {
        benefitParts.push(l.replace(/^(?:专长效果|收益|益处|效果)\s*[：:]\s*/, '').trim());
      } else if (/^(?:通常状况|通常|普通|特殊说明|特殊|备注)\s*[：:]/.test(l)) {
        break;
      } else {
        benefitParts.push(l);
      }
    }
    const description = benefitParts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!description) continue;

    feats.push({
      id: slugId('chm-feat', name),
      name,
      ...(englishName ? { englishName } : {}),
      category: 'feat',
      featureType: 'feat',
      featType,
      source: sourceBook,
      prerequisites: prereq,
      enabled: true,
      description,
      modifiers: extractFeatModifiersFromText(name, description, 'untyped'),
      ...(filePath ? { sourceFile: filePath } : {}),
    });
  }

  return feats;
}

/**
 * 纯函数：从单个中文 PF1e CHM 专长 HTML 页面提取标准 FeatureItem。
 */
export function parseChmFeatHtml(html, { filePath = '', sourceBook = 'PF1e CHM' } = {}) {
  const list = parseChmFeatsPage(html, { filePath, sourceBook });
  return list[0] || null;
}

/**
 * 纯函数：解析中文 PF1e CHM 背景特性 / 缺陷页面。
 */
export function parseChmTraitsPage(html, { filePath = '', traitCategory = '背景特性', isFlaw = false } = {}) {
  const text = stripHtmlToText(html);
  if (!text) return [];

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const traits = [];

  const blocks = [];
  let current = '';
  const TRAIT_HEAD_RE = /^([\u4e00-\u9fa5A-Za-z0-9·\-—'’\s]{2,40})[（(]\s*([A-Za-z][A-Za-z0-9\s,'’\-/:;&]+?)\s*[）)]\s*(?:【([^】]+)】)?\s*[：:]\s*(.*)$/;
  for (const line of lines) {
    if (TRAIT_HEAD_RE.test(line)) {
      if (current) blocks.push(current);
      current = line;
    } else if (current) {
      if (/^[（(]?[\u4e00-\u9fa5]{2,12}(?:背景|缺陷)[（(]/.test(line) && !/[：:]/.test(line)) {
        blocks.push(current);
        current = '';
      } else {
        current += ' ' + line;
      }
    }
  }
  if (current) blocks.push(current);

  for (const block of blocks) {
    const m = block.match(TRAIT_HEAD_RE);
    if (!m) continue;
    const name = m[1].trim();
    const englishName = m[2].replace(/\s+/g, ' ').trim();
    const sourceBook = (m[3] || 'APG/UCa').trim();
    const description = m[4].replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!isCleanEntryName(name) || !description || description.length < 10) continue;
    if (/^(?:基本背景|战斗背景|信念背景|魔法背景|社会背景|种族背景|地区背景|宗教背景|派系背景|背景特性)/.test(name)) continue;

    traits.push({
      id: slugId(isFlaw ? 'chm-flaw' : 'chm-trait', name),
      name,
      englishName,
      category: isFlaw ? 'background' : 'trait',
      featureType: isFlaw ? 'flaw' : 'trait',
      traitCategory,
      source: sourceBook,
      prerequisites: '',
      enabled: true,
      description,
      modifiers: isFlaw ? [] : extractFeatModifiersFromText(name, description, 'trait'),
      ...(filePath ? { sourceFile: filePath } : {}),
    });
  }

  return traits;
}

/**
 * 纯函数：解析 CHM 武器表格页面为标准 ActionDefinition[]。
 */
export function parseChmWeaponsPage(html, { filePath = '', sourceBook = 'CRB/UE' } = {}) {
  const tables = [...String(html).matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)];
  const actions = [];

  for (const tblMatch of tables) {
    const rows = [...tblMatch[0].matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)];
    if (rows.length < 3) continue;

    let groupLabel = '';
    let isRangedGroup = false;
    let isWeaponTable = false;

    for (const rowMatch of rows) {
      const cells = [...rowMatch[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map(c => stripHtmlToText(c[1]).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim());
      if (!cells.length) continue;

      const joined = cells.join(' ');
      if (/小型伤害|中型伤害/.test(joined) && /重击/.test(joined)) {
        isWeaponTable = true;
        if (/远程/.test(cells[0])) isRangedGroup = true;
        else if (/近战|徒手/.test(cells[0])) isRangedGroup = false;
        groupLabel = cells[0];
        continue;
      }
      if (!isWeaponTable) continue;
      if (cells.length === 1 || (cells[1] === '价格' && cells[4] === '重击')) {
        if (/远程/.test(cells[0])) isRangedGroup = true;
        else if (/近战|徒手/.test(cells[0])) isRangedGroup = false;
        groupLabel = cells[0];
        continue;
      }
      if (cells.length < 8) continue;

      const rawName = cells[0];
      const price = cells[1];
      const dmgMedium = cells[3];
      const critRaw = cells[4];
      const rangeRaw = cells[5];
      const weightRaw = cells[6];
      const dmgTypeRaw = cells[7];
      const specialRaw = cells[8] || '';
      const bookRaw = cells[9] || sourceBook;

      if (!rawName || !/\d+d\d+/.test(dmgMedium)) continue;
      let name = rawName;
      let englishName = '';
      const enCn = rawName.match(/^([A-Za-z][A-Za-z0-9\s,'’\-/()]+?)\s+([\u4e00-\u9fa5][\u4e00-\u9fa50-9（）()\-\s]+)$/);
      if (enCn) {
        englishName = enCn[1].trim();
        name = enCn[2].trim();
      } else {
        const split = splitCnEnName(rawName);
        name = split.name;
        englishName = split.englishName;
      }
      if (!isCleanEntryName(name)) continue;

      const diceMatch = dmgMedium.match(/(\d+d\d+(?:[+-]\d+)?)/);
      if (!diceMatch) continue;
      const baseDice = diceMatch[1];
      const { critThreatMin, critMultiplier } = parseCritSpec(critRaw);
      const isReach = /长触及|触及/.test(specialRaw);
      const rangeMeters = isRangedGroup
        ? (parseFeetToMeters(rangeRaw) || 18)
        : (isReach ? 3 : 1.5);
      const attackType = isRangedGroup ? 'ranged' : 'melee';
      const bonusFormula = isRangedGroup ? '@combat.rangedAttack' : '@combat.meleeAttack';
      const damageFormula = isRangedGroup ? baseDice : `${baseDice}+@abilities.str.mod`;
      const damageType = dmgTypeRaw || detectDamageType(specialRaw);
      const isNonlethal = /瘀伤|非致命/.test(specialRaw);

      const descParts = [
        groupLabel ? `${groupLabel}` : '',
        `${critThreatMin < 20 ? `${critThreatMin}–20` : '20'}/×${critMultiplier}`,
        damageType,
        rangeRaw ? `射程 ${rangeRaw}` : '',
        specialRaw ? `特性：${specialRaw}` : '',
        price ? `价格 ${price}` : '',
        weightRaw ? `重量 ${weightRaw}` : '',
      ].filter(Boolean);

      const action = normalizeActionDefinition({
        id: slugId('chm-weapon', name),
        name,
        description: descParts.join('；'),
        category: 'attack',
        rangeMeters,
        cost: { type: 'action', label: '标准动作' },
        targeting: { mode: 'single', sizeMeters: rangeMeters },
        check: {
          kind: 'attack',
          attackType,
          bonusFormula,
          critThreatMin,
          critMultiplier,
          confirmCrit: true,
          defenseStat: 'ac',
        },
        effects: {
          damage: [{
            formula: damageFormula,
            damageType: isNonlethal ? `${damageType}/非致命` : damageType,
            woundType: isNonlethal ? 'B' : 'L',
            label: `${name}伤害`,
            multiplyOnCrit: true,
          }],
        },
      });

      actions.push({
        ...action,
        ...(englishName ? { englishName } : {}),
        weaponGroup: groupLabel,
        price,
        weight: parseWeightLbs(weightRaw),
        source: bookRaw,
        ...(filePath ? { sourceFile: filePath } : {}),
      });
    }
  }

  return actions;
}

/**
 * 构建 PF1e 核心战技与标准战斗动作（补充 CHM 武器表）。
 */
function buildCoreCombatManeuverActions() {
  const specs = [
    {
      id: 'chm-combat-trip',
      name: '战技：绊摔',
      englishName: 'Trip',
      description: '以近战攻击替代，CMB 对抗目标 CMD；命中使目标挂「倒地」状态。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: { applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, trigger: 'onHit', note: '被绊摔倒地' }] },
    },
    {
      id: 'chm-combat-bull-rush',
      name: '战技：冲撞',
      englishName: 'Bull Rush',
      description: 'CMB 对抗目标 CMD；成功将目标击退 5 ft（1.5 m），每超出 CMD 5 点额外推开 5 ft。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: {},
    },
    {
      id: 'chm-combat-disarm',
      name: '战技：缴械',
      englishName: 'Disarm',
      description: 'CMB 对抗目标 CMD；成功使目标掉落 1 件手持物品（超出 CMD 10 点以上掉落 2 件）。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: {},
    },
    {
      id: 'chm-combat-grapple',
      name: '战技：擒抱',
      englishName: 'Grapple',
      description: 'CMB 对抗目标 CMD；成功使双方进入受擒状态，后续回合可维持并压制或造成伤害。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: { applyStatuses: [{ statusId: 'pf1e-entangled', stacks: 1, trigger: 'onHit', note: '受擒（近似纠缠）' }] },
    },
    {
      id: 'chm-combat-sunder',
      name: '战技：击破武器',
      englishName: 'Sunder',
      description: 'CMB 对抗目标 CMD；成功对目标手持或穿戴的装备造成武器伤害（需扣减硬度）。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: {},
    },
    {
      id: 'chm-combat-overrun',
      name: '战技：闯越',
      englishName: 'Overrun',
      description: '移动或冲锋时以 CMB 对抗目标 CMD 穿过其占据方格；超出 CMD 5 点以上可将其撞倒。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: { applyStatuses: [{ statusId: 'pf1e-prone', stacks: 1, trigger: 'onHit', note: '超出 CMD 5 点以上撞倒' }] },
    },
    {
      id: 'chm-combat-dirty-trick',
      name: '战技：阴招',
      englishName: 'Dirty Trick',
      description: 'CMB 对抗目标 CMD；成功使目标陷入目盲、晕眩、耳聋、纠缠、战栗或恶心 1 轮（每超出 5 点 +1 轮）。',
      category: 'ability',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.cmb', defenseStat: 'cmd', critThreatMin: 20, critMultiplier: 1, confirmCrit: false },
      effects: { applyStatuses: [{ statusId: 'pf1e-blinded', stacks: 1, duration: { unit: 'rounds', value: 1 }, trigger: 'onHit', note: '阴招致盲' }] },
    },
    {
      id: 'chm-combat-charge',
      name: '冲锋攻击',
      englishName: 'Charge',
      description: '整轮动作：沿直线移动至多 2 倍速度并发动一次近战攻击，本次攻击 +2，直至下轮开始 AC -2。',
      category: 'attack',
      rangeMeters: 1.5,
      cost: { type: 'action', label: '整轮动作' },
      targeting: { mode: 'single', sizeMeters: 1.5 },
      check: { kind: 'attack', attackType: 'melee', bonusFormula: '@combat.meleeAttack+2', defenseStat: 'ac', critThreatMin: 20, critMultiplier: 2, confirmCrit: true },
      effects: { damage: [{ formula: '1d8+@abilities.str.mod', damageType: '挥砍', woundType: 'L', label: '冲锋伤害', multiplyOnCrit: true }] },
    },
  ];
  return specs.map(s => ({
    ...normalizeActionDefinition(s),
    englishName: s.englishName,
    source: 'CRB/APG',
  }));
}

/**
 * 纯函数：解析 CHM 防具与盾牌表格页面为标准 InventoryItem[]。
 */
export function parseChmArmorPage(html, { filePath = '', sourceBook = 'CRB/UE' } = {}) {
  const tables = [...String(html).matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)];
  const items = [];

  for (const tblMatch of tables) {
    const rows = [...tblMatch[0].matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)];
    let isArmorTable = false;
    let currentGroup = '盔甲';

    for (const rowMatch of rows) {
      const cells = [...rowMatch[0].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map(c => stripHtmlToText(c[1]).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim());
      if (!cells.length) continue;
      const joined = cells.join(' ');
      if (/护甲加值|盾牌加值/.test(joined) && /防具检定/.test(joined)) {
        isArmorTable = true;
        currentGroup = cells[0] || '盔甲';
        continue;
      }
      if (!isArmorTable) continue;
      if (cells.length <= 2 || (/轻型盔甲|中型盔甲|重型盔甲|盾牌|附加/.test(cells[0]) && cells[1] === '价格')) {
        currentGroup = cells[0];
        continue;
      }
      if (cells.length < 6) continue;

      const rawName = cells[0];
      const price = cells[1];
      const acBonusMatch = (cells[2] || '').match(/[+＋]\s*(\d+)/);
      if (!rawName || !acBonusMatch) continue;

      const { name, englishName } = splitCnEnName(rawName);
      if (!isCleanEntryName(name)) continue;

      const acVal = Number(acBonusMatch[1]);
      const isShield = /盾/.test(currentGroup) || /盾/.test(name);
      const weightCell = cells.find(c => /磅|lb/i.test(c)) || '';
      const maxDex = cells[3] || '-';
      const acp = cells[4] || '0';
      const asf = cells[5] || '0%';

      items.push({
        id: slugId('chm-armor', name),
        name,
        ...(englishName ? { englishName } : {}),
        category: 'gear',
        slot: isShield ? '盾牌' : currentGroup,
        quantity: 1,
        weight: parseWeightLbs(weightCell),
        valueGp: parseGpValue(price),
        equipped: false,
        usable: false,
        charges: null,
        useEffect: '',
        description: `${currentGroup}；${isShield ? '盾牌' : '护甲'}加值 +${acVal}，最大敏捷加值 ${maxDex}，防具检定减值 ${acp}，奥术失败率 ${asf}。`,
        modifiers: [{
          target: 'defense.ac',
          value: acVal,
          bonusType: isShield ? 'shield' : 'armor',
          mode: 'add',
          label: name,
        }],
        source: sourceBook,
        ...(filePath ? { sourceFile: filePath } : {}),
      });
    }
  }
  return items;
}

/**
 * 纯函数：解析 CHM 魔法物品详述页面（按 `灵光`/`灵氲` 块分段）为标准 InventoryItem[]。
 */
export function parseChmMagicItemsPage(html, { filePath = '', slot = '奇物', category = 'magic' } = {}) {
  const noTablesHtml = String(html).replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, '\n');
  const text = stripHtmlToText(noTablesHtml);
  if (!text) return [];

  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const auraIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^(?:灵光|灵氲)\s*[：:]/.test(lines[i])) {
      auraIndices.push(i);
    }
  }
  if (!auraIndices.length) return [];

  const META_LINE_RE = /^(?:施法者等级|价格|重量|位置|槽位|需求|成本|制造条件|制造成本|灵光|灵氲|CL)\s*[：:]/i;
  const items = [];
  for (let a = 0; a < auraIndices.length; a++) {
    const startIdx = auraIndices[a];
    const prevBound = a > 0 ? auraIndices[a - 1] + 1 : 0;
    const nextStartIdx = a + 1 < auraIndices.length ? auraIndices[a + 1] : lines.length;

    // Walk backward past metadata lines (like "施法者等级：5级；重量：50磅" or "价格：...") to find the item title
    let titleIdx = startIdx - 1;
    while (titleIdx >= prevBound && (META_LINE_RE.test(lines[titleIdx]) || /^[A-Z]$/.test(lines[titleIdx]))) {
      titleIdx--;
    }
    const rawTitle = titleIdx >= prevBound ? lines[titleIdx] : '';
    if (!rawTitle || rawTitle.length > 90) continue;

    const { name, englishName } = splitCnEnName(rawTitle);
    if (!isCleanEntryName(name)) continue;

    // End before next item's title/meta block
    let endIdx = nextStartIdx;
    if (a + 1 < auraIndices.length) {
      let nextTitle = nextStartIdx - 1;
      while (nextTitle > startIdx && META_LINE_RE.test(lines[nextTitle])) nextTitle--;
      endIdx = Math.max(startIdx + 1, nextTitle);
    }

    const blockLines = lines.slice(Math.max(titleIdx + 1, startIdx - 3), endIdx);
    const blockText = blockLines.join('\n');

    const auraMatch = blockText.match(/(?:灵光|灵氲)\s*[：:]\s*([^\n；;]+)/);
    const clMatch = blockText.match(/(?:施法者等级|CL)\s*[：:]?\s*(\d+)/i);
    const priceMatch = blockText.match(/价格\s*[：:]\s*([^\n]+)/);
    const weightMatch = blockText.match(/重量\s*[：:]\s*([^\n]+)/);

    const descLines = lines.slice(startIdx, endIdx).filter(l => !META_LINE_RE.test(l));
    const description = descLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
    if (!description) continue;

    const isUsable = /每日\s*\d+\s*次|每天\s*\d+\s*次|充能|消耗|饮用|使用后|命令字/.test(description);
    const chargeMatch = description.match(/(\d+)\s*(?:发|次)?充能/);
    const charges = chargeMatch ? { current: Number(chargeMatch[1]), max: Number(chargeMatch[1]) } : null;

    items.push({
      id: slugId('chm-item', name),
      name,
      ...(englishName ? { englishName } : {}),
      category,
      slot,
      quantity: 1,
      weight: parseWeightLbs(weightMatch?.[1] || ''),
      valueGp: parseGpValue(priceMatch?.[1] || ''),
      equipped: false,
      usable: isUsable,
      charges,
      useEffect: isUsable ? description.slice(0, 120) : '',
      aura: auraMatch?.[1]?.replace(/施法者等级[\s\S]*$/, '').trim() || '',
      casterLevel: clMatch ? Number(clMatch[1]) : null,
      description,
      modifiers: extractFeatModifiersFromText(name, description, 'enhancement'),
      ...(filePath ? { sourceFile: filePath } : {}),
    });
  }

  return items;
}

/**
 * 纯函数：从单个怪物数据块文本构建标准 PF1e Monster Actor（对齐 packs/pf1e/monsters.json）。
 */
function buildMonsterFromBlock(rawTitle, text, { filePath = '' } = {}) {
  const crMatch = text.match(/(?:CR|挑战等级)\s*[：:]?\s*(\d+(?:\/\d+)?)/i);
  const hpMatch = text.match(/(?:HP|生命值)\s*[：:]?\s*(\d+)/i);
  const acMatch = text.match(/AC\s*[：:]?\s*(\d+)(?:[^0-9\n]*接触\s*(\d+))?(?:[^0-9\n]*措手不及\s*(\d+))?/i);
  if (!crMatch || !hpMatch || !acMatch) return null;

  const { name, englishName } = splitCnEnName(rawTitle.replace(/\s*(?:CR|挑战等级)\s*\d+(?:\/\d+)?/i, ''));
  if (!name || name.length > 48 || !/[\u4e00-\u9fa5]/.test(name) || /[）)]$/.test(name)) return null;

  const cr = crMatch[1];
  const hpMax = Math.max(1, Number(hpMatch[1]));
  const acTotal = Number(acMatch[1]);
  const touchAc = acMatch[2] ? Number(acMatch[2]) : null;
  const flatFootedAc = acMatch[3] ? Number(acMatch[3]) : null;

  const initMatch = text.match(/先攻\s*[：:]?\s*([+-]?\d+)/);
  const speedMatch = text.match(/速度\s*[：:]?\s*(\d+)\s*(?:尺|英尺|ft)/i);
  const flyMatch = text.match(/飞行\s*(\d+)\s*(?:尺|英尺|ft)/i);
  const swimMatch = text.match(/游泳\s*(\d+)\s*(?:尺|英尺|ft)/i);
  const reachMatch = text.match(/触及\s*[：:]?\s*(\d+)\s*(?:尺|英尺|ft)/i);
  const babMatch = text.match(/BAB\s*[：:]?\s*([+-]?\d+)/i);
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
  const alignMatch = text.match(/(守序善良|中立善良|混乱善良|守序中立|绝对中立|混乱中立|守序邪恶|中立邪恶|混乱邪恶)/);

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

  const naturalArmorBonus = Math.max(0, acTotal - 10 - dexMod);
  const darkvisionMatch = (sensesMatch?.[1] || '').match(/黑暗视觉\s*(\d+)/);
  const blindsenseMatch = (sensesMatch?.[1] || '').match(/盲感\s*(\d+)/);
  const blindsightMatch = (sensesMatch?.[1] || '').match(/盲视\s*(\d+)/);
  const speedFeet = speedMatch ? Number(speedMatch[1]) : 30;
  const reachFeet = reachMatch ? Number(reachMatch[1]) : 5;

  const actions = [];
  if (meleeMatch) {
    const atkText = meleeMatch[1].trim();
    const bonus = Number(atkText.match(/([+-]\d+)/)?.[1] || 0);
    const dmg = atkText.match(/(\d+d\d+(?:[+-–]\d+)?)/)?.[1]?.replace('–', '-') || '1d6';
    const { critThreatMin, critMultiplier } = parseCritSpec(atkText);
    actions.push(normalizeActionDefinition({
      id: slugId('chm-atk', `${name}-melee`),
      name: `${name} 近战攻击`,
      category: 'attack',
      description: atkText,
      rangeMeters: Math.max(1.5, Number((reachFeet * 0.3).toFixed(2))),
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: Math.max(1.5, Number((reachFeet * 0.3).toFixed(2))) },
      check: {
        kind: 'attack',
        attackType: 'melee',
        bonusFormula: String(bonus),
        critThreatMin,
        critMultiplier,
        confirmCrit: true,
        defenseStat: 'ac',
      },
      effects: {
        damage: [{ formula: dmg, damageType: '物理', woundType: 'L', label: '近战伤害', multiplyOnCrit: true }],
      },
    }));
  }
  if (rangedMatch) {
    const atkText = rangedMatch[1].trim();
    const bonus = Number(atkText.match(/([+-]\d+)/)?.[1] || 0);
    const dmg = atkText.match(/(\d+d\d+(?:[+-–]\d+)?)/)?.[1]?.replace('–', '-') || '1d6';
    const { critThreatMin, critMultiplier } = parseCritSpec(atkText);
    actions.push(normalizeActionDefinition({
      id: slugId('chm-atk', `${name}-ranged`),
      name: `${name} 远程攻击`,
      category: 'attack',
      description: atkText,
      rangeMeters: 18,
      cost: { type: 'action', label: '标准动作' },
      targeting: { mode: 'single', sizeMeters: 18 },
      check: {
        kind: 'attack',
        attackType: 'ranged',
        bonusFormula: String(bonus),
        critThreatMin,
        critMultiplier,
        confirmCrit: true,
        defenseStat: 'ac',
      },
      effects: {
        damage: [{ formula: dmg, damageType: '物理', woundType: 'L', label: '远程伤害', multiplyOnCrit: true }],
      },
    }));
  }

  return {
    id: slugId('chm-monster', name),
    name,
    ...(englishName ? { englishName } : {}),
    type: 'monster',
    summary: `CR ${cr} · HP ${hpMax} · AC ${acTotal}${touchAc !== null ? ` (接触 ${touchAc}` : ''}${flatFootedAc !== null ? ` / 措手不及 ${flatFootedAc})` : touchAc !== null ? ')' : ''}`,
    tags: ['CHM', `CR ${cr}`, size],
    system: {
      identity: {
        cr,
        size,
        alignment: alignMatch?.[1] || '绝对中立',
        subtitle: `CR ${cr} 怪物`,
      },
      attributes,
      health: { max: hpMax },
      defense: {
        armorBonus: 0,
        shieldBonus: 0,
        naturalArmorBonus,
        deflectionBonus: 0,
        dodgeBonus: 0,
        miscAcBonus: 0,
        dr: '',
        sr: 0,
        resistances: { fire: 0, cold: 0, electricity: 0, acid: 0, sonic: 0 },
      },
      combat: {
        bab: babMatch ? Number(babMatch[1]) : 0,
        speedFeet,
        speedMeters: Number((speedFeet * 0.3).toFixed(2)),
        reachFeet,
        miscInitiative: initMatch ? Number(initMatch[1]) - dexMod : 0,
        movementCapabilities: {
          walk: true,
          swim: Boolean(swimMatch),
          waterWalk: false,
          fly: Boolean(flyMatch),
          flySpeedFeet: flyMatch ? Number(flyMatch[1]) : 0,
          swimCostMultiplier: 2,
        },
      },
      saves: {
        baseFort: fortMatch ? Number(fortMatch[1]) - conMod : 0,
        baseRef: refMatch ? Number(refMatch[1]) - dexMod : 0,
        baseWill: willMatch ? Number(willMatch[1]) - wisMod : 0,
        miscFort: 0,
        miscRef: 0,
        miscWill: 0,
      },
      senses: {
        normalVisionFeet: 120,
        lowLightVision: /昏暗视觉|低光视觉/.test(sensesMatch?.[1] || ''),
        darkvisionFeet: darkvisionMatch ? Number(darkvisionMatch[1]) : 0,
        blindsenseFeet: blindsenseMatch ? Number(blindsenseMatch[1]) : 0,
        blindsightFeet: blindsightMatch ? Number(blindsightMatch[1]) : 0,
        tremorsenseFeet: 0,
      },
      actions,
      notes: [sensesMatch?.[0], meleeMatch?.[0], rangedMatch?.[0]].filter(Boolean).join('\n'),
    },
    ...(filePath ? { sourceFile: filePath } : {}),
  };
}

/**
 * 纯函数：解析包含多个怪物数据块的中文 PF1e CHM HTML 页面（也兼容单怪物页面）。
 */
export function parseChmMonstersPage(html, { filePath = '' } = {}) {
  const text = stripHtmlToText(html);
  if (!text) return [];

  const normalized = text
    .replace(/\b(CR|XP|AC|HP|BAB|CMB|CMD)\s*\n\s*/gi, '$1 ')
    .replace(/(先攻|强韧|反射|意志|速度|近战|远程|力量|敏捷|体质|智力|感知|魅力|接触|措手不及|感官|触及|占据)\s*\n\s*/g, '$1 ');

  const lines = normalized.split('\n').map(l => l.trim()).filter(Boolean);
  const crIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (/(?:^|\s)(?:CR|挑战等级)\s*[：:]?\s*\d+(?:\/\d+)?(?:\s|$)/i.test(lines[i])) {
      crIndices.push(i);
    }
  }
  if (!crIndices.length) return [];

  const monsters = [];
  for (let c = 0; c < crIndices.length; c++) {
    const startIdx = crIndices[c];
    const nextIdx = c + 1 < crIndices.length ? crIndices[c + 1] : lines.length;

    let rawTitle = lines[startIdx];
    if (/^(?:CR|挑战等级)\s*[：:]?\s*\d+(?:\/\d+)?$/i.test(rawTitle) && startIdx > 0) {
      rawTitle = lines[startIdx - 1];
      // If wrapped English tail like "Dragon）", prepend the previous line
      if (/^[A-Za-z][^（(]*[）)]$/.test(rawTitle) && startIdx >= 2) {
        rawTitle = `${lines[startIdx - 2]} ${rawTitle}`;
      }
    }
    if ((!rawTitle || rawTitle.length > 80) && crIndices.length === 1) {
      rawTitle = extractHtmlTitle(html);
    }
    const blockEnd = c + 1 < crIndices.length ? Math.max(startIdx + 1, nextIdx - 1) : lines.length;
    const blockText = lines.slice(Math.max(0, startIdx - 1), blockEnd).join('\n');
    const monster = buildMonsterFromBlock(rawTitle, blockText, { filePath });
    if (monster) monsters.push(monster);
  }
  return monsters;
}

/**
 * 纯函数：从单个中文 PF1e CHM 怪物图鉴 HTML 页面提取标准 PF1e Actor 模板。
 */
export function parseChmMonsterHtml(html, { filePath = '' } = {}) {
  const list = parseChmMonstersPage(html, { filePath });
  return list[0] || null;
}

export function buildChmCompendiumPacks({
  spells = [],
  feats = [],
  traits = [],
  actions = [],
  items = [],
  monsters = [],
  sourcePath = '',
  generatedAt = new Date().toISOString(),
} = {}) {
  const tagSemantic = (list, fallbackCategory) => list.map(entry => {
    if (!entry || typeof entry !== 'object') return entry;
    const raw = String(entry.icon || '').trim();
    if (raw.startsWith('sem:')) return entry;
    return { ...entry, icon: inferSemanticIconKey({ ...entry, category: entry.category || fallbackCategory }) };
  });

  const taggedSpells = tagSemantic(spells, 'spell');
  const taggedFeats = tagSemantic(feats, 'feat');
  const taggedTraits = tagSemantic(traits, 'trait');
  const taggedActions = tagSemantic(actions, 'attack');
  const taggedItems = tagSemantic(items, 'item');
  const taggedMonsters = tagSemantic(monsters, 'monster');

  const spellsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'spells',
    packId: 'pf1e-chm-spells-0-to-9',
    name: 'PF1e 中文 CHM 全环位法术库（0–9 环）',
    version: '2.32.0',
    description: '基于 Pathfinder v2.32.0 中文 CHM 批量解析清洗的 0–9 环标准法术合集，含施法环位、目标范围、攻击/豁免判定与伤害/状态效果。',
    exportedAt: generatedAt,
    items: taggedSpells,
  });
  const featsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'features',
    packId: 'pf1e-chm-feats-core',
    name: 'PF1e 中文 CHM 核心专长库',
    version: '2.32.0',
    description: '基于 Pathfinder v2.32.0 中文 CHM 整理的核心及扩展专长合集，含先决条件与被动数值修正 modifiers[]。',
    exportedAt: generatedAt,
    items: taggedFeats,
  });
  const traitsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'features',
    packId: 'pf1e-chm-traits-backgrounds',
    name: 'PF1e 中文 CHM 背景特性与缺陷库',
    version: '2.32.0',
    description: '覆盖战斗、信念、魔法、社会、派系、种族、地区、宗教、宇宙、装备、坐骑、典范背景特性与缺陷。',
    exportedAt: generatedAt,
    items: taggedTraits,
  });
  const actionsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'actions',
    packId: 'pf1e-chm-actions-combat',
    name: 'PF1e 中文 CHM 武器与战斗动作库',
    version: '2.32.0',
    description: '包含简易/军用/异种/火器武器攻击动作（含精确重击威胁与倍率）及核心 PF1e 战技动作。',
    exportedAt: generatedAt,
    items: taggedActions,
  });
  const itemsPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'items',
    packId: 'pf1e-chm-items-magic',
    name: 'PF1e 中文 CHM 护甲与魔法物品库',
    version: '2.32.0',
    description: '包含防具盾牌、戒指、权杖、法杖、各槽位奇物与魔法武器防具，自动提取被动属性/豁免/AC 修正。',
    exportedAt: generatedAt,
    items: taggedItems,
  });
  const monstersPack = exportCompendiumPackJson({
    rulesetId: 'pf1e',
    category: 'monsters',
    packId: 'pf1e-chm-monsters-bestiary',
    name: 'PF1e 中文 CHM 怪物与魔宠图鉴库',
    version: '2.32.0',
    description: '从 Pathfinder v2.32.0 中文 CHM 提取的生物、魔宠与怪物数据块模板。',
    exportedAt: generatedAt,
    items: taggedMonsters,
  });

  const spellLevelDistribution = {};
  for (let lv = 0; lv <= 9; lv++) spellLevelDistribution[String(lv)] = 0;
  for (const sp of spells) {
    const lv = String(sp?.cost?.spellLevel ?? sp?.spellLevel ?? 0);
    if (spellLevelDistribution[lv] !== undefined) spellLevelDistribution[lv]++;
  }

  const manifest = {
    schemaVersion: 1,
    rulesetId: 'pf1e',
    version: '2.32.0',
    source: sourcePath ? path.basename(sourcePath) : 'Pathfinder CHM',
    generatedAt,
    counts: {
      spells: spells.length,
      feats: feats.length,
      traits: traits.length,
      actions: actions.length,
      items: items.length,
      monsters: monsters.length,
    },
    spellLevelDistribution,
    packs: [
      { file: 'spells-0-to-9.json', packId: spellsPack.packId, category: 'spells', name: spellsPack.name, count: spells.length },
      { file: 'feats-core.json', packId: featsPack.packId, category: 'features', name: featsPack.name, count: feats.length },
      { file: 'traits-backgrounds.json', packId: traitsPack.packId, category: 'features', name: traitsPack.name, count: traits.length },
      { file: 'actions-combat.json', packId: actionsPack.packId, category: 'actions', name: actionsPack.name, count: actions.length },
      { file: 'items-magic.json', packId: itemsPack.packId, category: 'items', name: itemsPack.name, count: items.length },
      { file: 'monsters-bestiary.json', packId: monstersPack.packId, category: 'monsters', name: monstersPack.name, count: monsters.length },
    ],
  };

  return {
    spellsPack,
    featsPack,
    traitsPack,
    actionsPack,
    itemsPack,
    monstersPack,
    manifest,
  };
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
  const opts = { stdio:'ignore', timeout:120000, windowsHide:true };
  if (process.platform === 'win32') {
    execFileSync(path.join(process.env.SystemRoot || 'C:/Windows','hh.exe'), ['-decompile', targetDir, chmPath], opts);
    return 'hh.exe';
  }
  execFileSync('7z', ['x', '-o'+targetDir, '-y', chmPath], opts);
  return '7z';
}

function parseCliArgs(argv) {
  let input = DEFAULT_CHM_INPUT;
  let output = DEFAULT_CHM_OUTPUT;
  let extractedDir = '';
  for (const arg of argv) {
    if (arg.startsWith('--input=')) input = arg.slice('--input='.length);
    else if (arg.startsWith('--output=')) output = arg.slice('--output='.length);
    else if (arg.startsWith('--extracted-dir=')) extractedDir = arg.slice('--extracted-dir='.length);
  }
  return { input, output, extractedDir };
}

async function readFileIfExists(fullPath) {
  try {
    return decodeHtmlBuffer(await fs.readFile(fullPath));
  } catch {
    return null;
  }
}

export async function runChmImportCli(argv = process.argv.slice(2), {starter = [], quiet = false} = {}) {
  const { input, output, extractedDir } = parseCliArgs(argv);
  let workDir = extractedDir;
  let ownsTmpDir = false;
  let tool = 'pre-extracted';

  try {
    if (!workDir) {
      const info = await fs.stat(input);
      if (info.size !== 69003495) throw new Error('仅支持中文规则书 v2.32.0 原文件。');
      const bytes = await fs.readFile(input);
      if (createHash('sha256').update(bytes).digest('hex') !== CHM_SHA256) throw new Error('CHM 文件校验失败，请检查版本。');
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpgmap-pf1e-chm-'));
      ownsTmpDir = true;
      const verified = path.join(workDir,'verified.chm');
      await fs.writeFile(verified,bytes,{flag:'wx'});
      tool = decompileChm(verified, workDir);
    }
    const htmlFiles = await collectHtmlFiles(workDir);
    if (!extractedDir && htmlFiles.length !== 2140) throw new Error('规则书解包不完整，已保留原资料。');
    if (!starter.length) {
      const data = await fs.readFile(new URL('../packs/pf1e/spells.json',import.meta.url),'utf8').catch(()=>null);
      if (data) starter=JSON.parse(data).items;
    }
    const scan = await scanBook(workDir, starter);
    const careers = htmlFiles.length===2140 ? await parseCareers(workDir) : null;
    const {spells} = scan;
    const feats = [], traits = [], actions = [], items = [], monsters = [];
    const seenFeatNames = new Set();
    const usedFeatIds = new Set();
    const seenTraitNames = new Set();
    const usedTraitIds = new Set();
    const seenActionNames = new Set();
    const usedActionIds = new Set();
    const seenItemNames = new Set();
    const usedItemIds = new Set();
    const seenMonsterNames = new Set();
    const usedMonsterIds = new Set();

    for (const { file, book } of TOC_FEAT_PAGES) {
      const html = await readFileIfExists(path.join(workDir, file));
      if (!html) continue;
      for (const ft of parseChmFeatsPage(html, { filePath: file, sourceBook: book })) {
        if (seenFeatNames.has(ft.name)) continue;
        seenFeatNames.add(ft.name);
        ft.id = uniqueId(ft.id, usedFeatIds);
        feats.push(ft);
      }
    }

    for (const { file, label, isFlaw } of TOC_TRAIT_PAGES) {
      const html = await readFileIfExists(path.join(workDir, file));
      if (!html) continue;
      for (const tr of parseChmTraitsPage(html, { filePath: file, traitCategory: label, isFlaw })) {
        if (seenTraitNames.has(tr.name)) continue;
        seenTraitNames.add(tr.name);
        tr.id = uniqueId(tr.id, usedTraitIds);
        traits.push(tr);
      }
    }

    for (const act of buildCoreCombatManeuverActions()) {
      seenActionNames.add(act.name);
      act.id = uniqueId(act.id, usedActionIds);
      actions.push(act);
    }
    for (const { file, book } of TOC_WEAPON_PAGES) {
      const html = await readFileIfExists(path.join(workDir, file));
      if (!html) continue;
      for (const act of parseChmWeaponsPage(html, { filePath: file, sourceBook: book })) {
        if (seenActionNames.has(act.name)) continue;
        seenActionNames.add(act.name);
        act.id = uniqueId(act.id, usedActionIds);
        actions.push(act);
      }
    }

    for (const { file, book } of TOC_ARMOR_PAGES) {
      const html = await readFileIfExists(path.join(workDir, file));
      if (!html) continue;
      for (const itm of parseChmArmorPage(html, { filePath: file, sourceBook: book })) {
        if (seenItemNames.has(itm.name)) continue;
        seenItemNames.add(itm.name);
        itm.id = uniqueId(itm.id, usedItemIds);
        items.push(itm);
      }
    }
    for (const { file, slot, category } of TOC_MAGIC_ITEM_PAGES) {
      const html = await readFileIfExists(path.join(workDir, file));
      if (!html) continue;
      for (const itm of parseChmMagicItemsPage(html, { filePath: file, slot, category })) {
        if (seenItemNames.has(itm.name)) continue;
        seenItemNames.add(itm.name);
        itm.id = uniqueId(itm.id, usedItemIds);
        items.push(itm);
      }
    }

    for (const full of htmlFiles) {
      const rel = path.relative(workDir, full).replace(/\\/g, '/');
      const html = await readFileIfExists(full);
      if (!html) continue;
      if (!/(?:CR|挑战等级)/i.test(html) || !/AC/i.test(html)) continue;
      for (const mon of parseChmMonstersPage(html, { filePath: rel })) {
        if (seenMonsterNames.has(mon.name)) continue;
        seenMonsterNames.add(mon.name);
        mon.id = uniqueId(mon.id, usedMonsterIds);
        monsters.push(mon);
      }
    }

    const built = buildChmCompendiumPacks({
      spells,
      feats,
      traits,
      actions,
      items,
      monsters,
      sourcePath: input,
    });

    const outputs = [
      ['spells-0-to-9.json', built.spellsPack],
      ['feats-core.json', built.featsPack],
      ['traits-backgrounds.json', built.traitsPack],
      ['actions-combat.json', built.actionsPack],
      ['items-magic.json', built.itemsPack],
      ['monsters-bestiary.json', built.monstersPack],
    ];

    const validation = {};
    const audit = { pages:scan.pages, pending:scan.pending, duplicates:scan.duplicates, spellLists:scan.spellLists };
    if (careers) {
      audit.careers = careers.report;
      for (const [key,category,title] of [['classes','classes','职业与进阶职业'],['archetypes','archetypes','职业变体'],['mythic','features','神话道途']]) {
        const items=careers[key];
        built.manifest.counts[key]=items.length;
        outputs.push([key+'.json',exportCompendiumPackJson({
          rulesetId:'pf1e',category,packId:'pf1e-chm-'+key,name:'PF1e '+title,
          version:'2.32.0',exportedAt:built.manifest.generatedAt,items,
        })]);
      }
    }
    built.manifest.audit = { pages:scan.pages.length, pending:scan.pending.length, duplicates:scan.duplicates.length };
    built.manifest.packs = [];
    await fs.mkdir(output,{recursive:true});
    for (const [name,base] of outputs) {
      const groups = new Map();
      for (const entry of base.items) {
        const key = entry.category==='spell' ? (entry.sourceFile?.match(/^Spell ([a-z0-9]+)\./i)?.[1]?.toLowerCase() || 'other') : 'base';
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(entry);
      }
      for (const [key,entries] of groups) {
        const batches = [[]];
        let size=0;
        for (const item of entries) {
          const n=Buffer.byteLength(JSON.stringify(item))+1;
          if (n+size>7*1024*1024) { batches.push([]); size=0; }
          batches.at(-1).push(item); size+=n;
        }
        for (const [i,items] of batches.entries()) {
          const suffix = '-'+key+'-'+(i+1);
          const filename = name.replace('.json',suffix+'.json');
          const pack = {...base,items,packId:base.packId+suffix,name:base.name+' · '+key.toUpperCase()+' '+(i+1)};
          const serialized = JSON.stringify(pack)+'\n';
          const check = parseCompendiumPackJson(serialized, 'pf1e');
          if (!check.ok || Buffer.byteLength(serialized)>8388608) throw new Error('合集包校验失败 '+filename+' '+check.error);
          validation[filename] = { ok:true, count:items.length, category:pack.category };
          built.manifest.packs.push({file:filename,packId:pack.packId,category:pack.category,name:pack.name,count:items.length});
          await fs.writeFile(path.join(output,filename),serialized,'utf8');
        }
      }
    }
    await fs.writeFile(path.join(output, 'source-audit.json'), JSON.stringify(audit,null,2)+'\n','utf8');
    await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(built.manifest,null,2)+'\n','utf8');
    if (!quiet) console.log(JSON.stringify({
      ok: true,
      decompiler: tool,
      htmlFilesScanned: htmlFiles.length,
      output: path.resolve(output),
      counts: built.manifest.counts,
      spellLevelDistribution: built.manifest.spellLevelDistribution,
      validation,
    }, null, 2));
    return built.manifest;
  } finally {
    if (ownsTmpDir) {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainThread && isMain) {
  runChmImportCli().catch(error => {
    console.error(`[import-pf1e-chm] ${error?.message || error}`);
    process.exit(1);
  });
}
