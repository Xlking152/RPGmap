import { featureRule, reviewedRuleId } from '../gear.js';
import { castingDefinition } from '../casting-lists.js';
import { readXlsxCachedWorkbook } from '../../../entities/xlsx-lite.js';
import { normalizeActionDefinition } from '../../../actions/model.js';

export const PF1E_DNN_XLSX_CORE_SHEETS = Object.freeze(['人物', '主状态', '特性', '物品', '法术']);

function normalizeLabel(raw) {
  return String(raw ?? '')
    .normalize('NFKC')
    .replace(/[\s\u00a0]+/g, '')
    .replace(/[：:（）()【】[\]]/g, '')
    .trim()
    .toLowerCase();
}

function cleanText(raw, fallback = '') {
  if (raw === null || raw === undefined) return fallback;
  const text = String(raw).trim();
  return text || fallback;
}

function parseNumber(raw, fallback = null) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  const text = String(raw).normalize('NFKC').trim();
  const match = text.match(/[-+]?\d+(?:\.\d+)?/);
  if (!match) return fallback;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : fallback;
}

function parseIntOr(raw, fallback = 0) {
  const num = parseNumber(raw, fallback);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function parseCellAddress(address) {
  const match = /^([A-Z]+)(\d+)$/.exec(String(address || ''));
  if (!match) return null;
  let col = 0;
  for (const ch of match[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(match[2]), colLetters: match[1] };
}

function buildSheetGrid(sheet) {
  const rows = new Map();
  let maxRow = 0;
  let maxCol = 0;
  if (sheet?.cells instanceof Map) {
    for (const [address, val] of sheet.cells.entries()) {
      if (val === undefined || val === null || val === '') continue;
      const pos = parseCellAddress(address);
      if (!pos) continue;
      if (!rows.has(pos.row)) rows.set(pos.row, new Map());
      rows.get(pos.row).set(pos.col, val);
      if (pos.row > maxRow) maxRow = pos.row;
      if (pos.col > maxCol) maxCol = pos.col;
    }
  }
  return { rows, maxRow, maxCol };
}

function getCell(grid, row, col) {
  return grid.rows.get(row)?.get(col);
}

function findRightValue(grid, row, col, maxSpan = 5) {
  for (let offset = 1; offset <= maxSpan; offset += 1) {
    const val = getCell(grid, row, col + offset);
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return { col: col + offset, value: val };
    }
  }
  return null;
}

function findLabeledValue(grid, aliases, { maxRightSpan = 4, fallbackBelow = false } = {}) {
  const normalizedAliases = new Set(aliases.map(normalizeLabel));
  for (let row = 1; row <= grid.maxRow; row += 1) {
    const rowMap = grid.rows.get(row);
    if (!rowMap) continue;
    const cols = [...rowMap.keys()].sort((a, b) => a - b);
    for (const col of cols) {
      const raw = rowMap.get(col);
      const norm = normalizeLabel(raw);
      if (!normalizedAliases.has(norm)) continue;
      const right = findRightValue(grid, row, col, maxRightSpan);
      if (right && !normalizedAliases.has(normalizeLabel(right.value))) {
        return right.value;
      }
      if (fallbackBelow) {
        const below = getCell(grid, row + 1, col);
        if (below !== undefined && below !== null && String(below).trim() !== '') {
          return below;
        }
      }
    }
  }
  return null;
}

function slugId(prefix, text, index) {
  const clean = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return `${prefix}-${clean || index + 1}-${index + 1}`;
}

export function resolvePf1eDnnWorkbookSheets(workbook) {
  const sheets = workbook?.sheets instanceof Map ? [...workbook.sheets.values()] : [];
  const findByAlias = aliases => {
    const set = new Set(aliases.map(normalizeLabel));
    return sheets.find(sheet => set.has(normalizeLabel(sheet?.name))) || null;
  };

  const character = findByAlias(['人物', '角色', '人物信息', '角色信息']);
  const mainStats = findByAlias(['主状态', '状态', '属性', '角色属性', '数值']);
  const features = findByAlias(['特性', '专长', '专长与特性', '特性与专长']);
  const items = findByAlias(['物品', '装备', '物品与装备', '武器与物品']);
  const spells = findByAlias(['法术', '法术表', '施法']);

  const warnings = [];
  if (!character) warnings.push({ code: 'sheet_missing', sheet: '人物' });
  if (!mainStats) warnings.push({ code: 'sheet_missing', sheet: '主状态' });
  if (!features) warnings.push({ code: 'sheet_optional_missing', sheet: '特性' });
  if (!items) warnings.push({ code: 'sheet_optional_missing', sheet: '物品' });
  if (!spells) warnings.push({ code: 'sheet_optional_missing', sheet: '法术' });

  return {
    character,
    mainStats,
    features,
    items,
    spells,
    sheets: [character, mainStats, features, items, spells].filter(Boolean).map(s => s.name),
    warnings,
  };
}

function parseCharacterSheet(sheet) {
  const grid = buildSheetGrid(sheet);
  const name = cleanText(findLabeledValue(grid, ['角色名', '姓名', '人物名', '角色名称', '名称'], { fallbackBelow: true }), '');
  const playerName = cleanText(findLabeledValue(grid, ['玩家', '玩家名', 'PL'], { fallbackBelow: true }), '');
  const race = cleanText(findLabeledValue(grid, ['种族'], { fallbackBelow: true }), '');
  const alignment = cleanText(findLabeledValue(grid, ['阵营'], { fallbackBelow: true }), '');
  const gender = cleanText(findLabeledValue(grid, ['性别'], { fallbackBelow: true }), '');
  const age = cleanText(findLabeledValue(grid, ['年龄'], { fallbackBelow: true }), '');
  const deity = cleanText(findLabeledValue(grid, ['信仰', '神祇', '神明'], { fallbackBelow: true }), '');
  const appearance = cleanText(findLabeledValue(grid, ['外貌', '外貌描述', '外观', '外貌特征'], { maxRightSpan: 6, fallbackBelow: true }), '');
  const background = cleanText(findLabeledValue(grid, ['背景', '背景故事', '人物背景', '经历'], { maxRightSpan: 6, fallbackBelow: true }), '');

  const noteParts = [];
  if (playerName) noteParts.push(`玩家：${playerName}`);
  if (gender || age) noteParts.push(`性别/年龄：${[gender, age].filter(Boolean).join(' / ')}`);
  if (deity) noteParts.push(`信仰：${deity}`);
  if (appearance) noteParts.push(`外貌描述：\n${appearance}`);
  if (background) noteParts.push(`背景故事：\n${background}`);

  return {
    identity: {
      name,
      playerName,
      race,
      alignment,
      gender,
      age,
      deity,
    },
    notes: noteParts.join('\n\n'),
  };
}

function parseClassesFromMainStats(grid) {
  const classes = [];
  const headerKeywords = new Set(['职业', '职业名', '职业变体', '职业名称']);
  for (let row = 1; row <= grid.maxRow; row += 1) {
    const rowMap = grid.rows.get(row);
    if (!rowMap) continue;
    let classCol = null;
    let archetypeCol = null;
    let levelCol = null;
    let hdCol = null;
    for (const [col, raw] of rowMap.entries()) {
      const norm = normalizeLabel(raw);
      if (headerKeywords.has(norm)) classCol = col;
      else if (['变体', '进阶', '变体进阶', '子职'].includes(norm)) archetypeCol = col;
      else if (['等级', 'lv', '职业等级'].includes(norm)) levelCol = col;
      else if (['生命骰', 'hd', '血骰'].includes(norm)) hdCol = col;
    }
    if (classCol !== null && levelCol !== null) {
      for (let r = row + 1; r <= Math.min(grid.maxRow, row + 12); r += 1) {
        const name = cleanText(getCell(grid, r, classCol));
        const lvl = parseNumber(getCell(grid, r, levelCol), null);
        if (!name || normalizeLabel(name).includes('合计') || normalizeLabel(name).includes('总计')) {
          if (classes.length) break;
          continue;
        }
        if (lvl === null || lvl <= 0) continue;
        const archetype = archetypeCol !== null ? cleanText(getCell(grid, r, archetypeCol)) : '';
        const hdRaw = hdCol !== null ? cleanText(getCell(grid, r, hdCol)) : '';
        const hdMatch = hdRaw.match(/d?(\d+)/i);
        const hitDie = hdMatch ? `d${hdMatch[1]}` : 'd8';
        classes.push({
          id: slugId('class', name, classes.length),
          name: archetype ? `${name}（${archetype}）` : name,
          archetype,
          level: Math.trunc(lvl),
          hitDie,
        });
      }
      if (classes.length) break;
    }
  }

  if (!classes.length) {
    const singleClass = cleanText(findLabeledValue(grid, ['职业', '主职业', '职业名称']));
    const singleLevel = parseIntOr(findLabeledValue(grid, ['等级', '总等级', '角色等级', 'lv']), 1);
    const hdRaw = cleanText(findLabeledValue(grid, ['生命骰', 'hd']));
    const hdMatch = hdRaw.match(/d?(\d+)/i);
    if (singleClass) {
      classes.push({
        id: slugId('class', singleClass, 0),
        name: singleClass,
        archetype: '',
        level: Math.max(1, singleLevel),
        hitDie: hdMatch ? `d${hdMatch[1]}` : 'd8',
      });
    }
  }
  return classes;
}

function parseMainStatsSheet(sheet) {
  const grid = buildSheetGrid(sheet);

  const abilityMap = [
    ['str', ['力量', 'str', '力量str']],
    ['dex', ['敏捷', 'dex', '敏捷dex']],
    ['con', ['体质', 'con', '体质con']],
    ['int', ['智力', 'int', '智力int']],
    ['wis', ['感知', 'wis', '感知wis']],
    ['cha', ['魅力', 'cha', '魅力cha']],
  ];
  const attributes = {};
  for (const [key, aliases] of abilityMap) {
    const val = parseNumber(findLabeledValue(grid, aliases), null);
    attributes[key] = val !== null && val > 0 ? Math.trunc(val) : 10;
  }

  const classes = parseClassesFromMainStats(grid);
  for (const cls of classes) {
    const canonical = castingDefinition(cls);
    if (canonical) cls.classPackId = canonical.id;
  }
  const totalLevel = classes.reduce((sum, c) => sum + (c.level || 0), 0)
    || Math.max(1, parseIntOr(findLabeledValue(grid, ['总等级', '等级', '角色等级']), 1));
  const className = classes.map(c => `${c.name} ${c.level}`).join(' / ')
    || cleanText(findLabeledValue(grid, ['职业', '主职业']), '');

  const baseFort = parseIntOr(findLabeledValue(grid, ['强韧基础', '基础强韧', '强韧豁免', '强韧', 'fort']), 0);
  const baseRef = parseIntOr(findLabeledValue(grid, ['反射基础', '基础反射', '反射豁免', '反射', 'ref']), 0);
  const baseWill = parseIntOr(findLabeledValue(grid, ['意志基础', '基础意志', '意志豁免', '意志', 'will']), 0);

  const maxHp = Math.max(1, parseIntOr(findLabeledValue(grid, ['hp最大值', '最大hp', '最大生命值', '生命上限', '生命值', 'hp']), 10));
  const tempHp = Math.max(0, parseIntOr(findLabeledValue(grid, ['临时生命', '临时hp', '临时生命值']), 0));
  const nonlethal = Math.max(0, parseIntOr(findLabeledValue(grid, ['瘀伤', '非致命伤', '非致命伤害', '非致命']), 0));

  const speedRaw = findLabeledValue(grid, ['速度', '基础速度', '陆地速度', '移动速度']);
  const speedFeet = Math.max(5, parseIntOr(speedRaw, 30));
  const dr = cleanText(findLabeledValue(grid, ['dr', '伤害减免']), '');

  const armorBonus = parseIntOr(findLabeledValue(grid, ['护甲加值', '盔甲加值', '护甲']), 0);
  const shieldBonus = parseIntOr(findLabeledValue(grid, ['盾牌加值', '盾牌']), 0);
  const naturalArmor = parseIntOr(findLabeledValue(grid, ['天生护甲', '天生加值']), 0);
  const deflection = parseIntOr(findLabeledValue(grid, ['偏斜加值', '偏斜']), 0);
  const dodge = parseIntOr(findLabeledValue(grid, ['闪避加值', '闪避']), 0);

  const bab = parseIntOr(findLabeledValue(grid, ['bab', '基础攻击', '基础攻击加值']), 0);
  const miscInitiative = parseIntOr(findLabeledValue(grid, ['先攻杂项', '先攻加值']), 0);
  const miscCmb = parseIntOr(findLabeledValue(grid, ['cmb杂项']), 0);
  const miscCmd = parseIntOr(findLabeledValue(grid, ['cmd杂项']), 0);

  return {
    classes,
    level: totalLevel,
    className,
    attributes,
    saves: { baseFort, baseRef, baseWill },
    health: { max: maxHp, temp: tempHp, nonlethal },
    defense: { armorBonus, shieldBonus, naturalArmorBonus: naturalArmor, deflectionBonus: deflection, dodgeBonus: dodge, dr },
    combat: { bab, speedFeet, reachFeet: 5, miscInitiative, miscCmb, miscCmd },
  };
}

function parseFeaturesSheet(sheet) {
  if (!sheet) return { features: [], languages: [] };
  const grid = buildSheetGrid(sheet);
  const features = [];
  const languages = [];

  // Languages (single labeled cell or comma-separated)
  const langRaw = cleanText(findLabeledValue(grid, ['语言', '掌握语言', '已知语言'], { maxRightSpan: 6, fallbackBelow: true }));
  if (langRaw) {
    for (const lang of langRaw.split(/[,，、;；/\n]+/).map(s => s.trim()).filter(Boolean)) {
      languages.push(lang);
    }
  }

  let currentType = 'feat';
  let currentSource = '特性表';
  let nameCol = 1;
  let levelCol = null;
  let descCol = 2;

  for (let row = 1; row <= grid.maxRow; row += 1) {
    const rowMap = grid.rows.get(row);
    if (!rowMap) continue;
    const cols = [...rowMap.keys()].sort((a, b) => a - b);
    const rowTexts = cols.map(c => cleanText(rowMap.get(c)));
    const firstNorm = normalizeLabel(rowTexts[0] || '');

    // Detect section headers
    if (rowTexts.some(t => ['专长', '专长列表', '角色专长'].includes(normalizeLabel(t)))) {
      currentType = 'feat';
      currentSource = '专长';
      levelCol = null;
      for (const c of cols) {
        const n = normalizeLabel(rowMap.get(c));
        if (['专长', '名称', '专长名', '专长名称'].includes(n)) nameCol = c;
        else if (['lv', '等级', '获取等级'].includes(n)) levelCol = c;
        else if (['效果', '描述', '说明', '备注'].includes(n)) descCol = c;
      }
      continue;
    }
    if (rowTexts.some(t => ['职业特性', '职业能力'].includes(normalizeLabel(t)))) {
      currentType = 'classFeature';
      currentSource = '职业特性';
      levelCol = null;
      for (const c of cols) {
        const n = normalizeLabel(rowMap.get(c));
        if (['职业特性', '名称', '特性名'].includes(n)) nameCol = c;
        else if (['lv', '等级', '获取等级'].includes(n)) levelCol = c;
        else if (['效果', '描述', '说明', '备注'].includes(n)) descCol = c;
      }
      continue;
    }
    if (rowTexts.some(t => ['背景特性', '人物特性', '种族特性', '特性'].includes(normalizeLabel(t))) && rowTexts.length <= 4) {
      currentType = 'trait';
      currentSource = '背景特性';
      levelCol = null;
      for (const c of cols) {
        const n = normalizeLabel(rowMap.get(c));
        if (['背景特性', '特性', '名称', '特性名'].includes(n)) nameCol = c;
        else if (['效果', '描述', '说明', '备注'].includes(n)) descCol = c;
      }
      continue;
    }
    if (rowTexts.some(t => ['缺陷', '背景缺陷'].includes(normalizeLabel(t)))) {
      currentType = 'background';
      currentSource = '缺陷';
      levelCol = null;
      for (const c of cols) {
        const n = normalizeLabel(rowMap.get(c));
        if (['缺陷', '名称'].includes(n)) nameCol = c;
        else if (['效果', '描述', '说明', '备注'].includes(n)) descCol = c;
      }
      continue;
    }
    if (['语言', '掌握语言', '已知语言'].includes(firstNorm)) continue;

    // Extract entry row
    const name = cleanText(getCell(grid, row, nameCol) ?? rowTexts[0]);
    if (!name || ['名称', '专长', '特性', '效果', '描述', 'lv', '等级'].includes(normalizeLabel(name))) continue;
    const levelVal = levelCol !== null ? parseNumber(getCell(grid, row, levelCol), null) : null;
    const descParts = [];
    for (const c of cols) {
      if (c === nameCol || c === levelCol) continue;
      const val = cleanText(rowMap.get(c));
      if (val && val !== name) descParts.push(val);
    }
    const description = cleanText(getCell(grid, row, descCol), descParts.join('；'));

    features.push({
      id: slugId('feat', name, features.length),
      name,
      category: currentType,
      source: currentSource,
      ...(levelVal !== null ? { level: Math.trunc(levelVal) } : {}),
      enabled: true,
      description: description === name ? '' : description,
      modifiers: [],
    });
  }

  if (languages.length) {
    features.unshift({
      id: 'feat-languages',
      name: `语言：${languages.join('、')}`,
      category: 'background',
      source: '语言',
      enabled: true,
      description: `掌握语言：${languages.join('、')}`,
      modifiers: [],
    });
  }

  return { features, languages };
}

function parseCriticalSpec(critRaw) {
  const text = cleanText(critRaw, '×2');
  const rangeMatch = text.match(/(\d+)\s*[-–~]\s*20/);
  const multMatch = text.match(/[x×*]\s*(\d+)/i);
  return {
    critRange: rangeMatch ? Math.max(15, Math.min(20, Number(rangeMatch[1]))) : 20,
    critMultiplier: multMatch ? Math.max(2, Math.min(5, Number(multMatch[1]))) : 2,
  };
}

function parseItemsAndWeaponsSheet(sheet) {
  if (!sheet) return { weaponActions: [], inventory: [] };
  const grid = buildSheetGrid(sheet);
  const weaponActions = [];
  const inventory = [];

  let mode = null; // 'weapon' | 'item'
  let colsMap = {};

  for (let row = 1; row <= grid.maxRow; row += 1) {
    const rowMap = grid.rows.get(row);
    if (!rowMap) continue;
    const cols = [...rowMap.keys()].sort((a, b) => a - b);
    const norms = new Map(cols.map(c => [c, normalizeLabel(rowMap.get(c))]));
    const normValues = [...norms.values()];

    // Detect weapon table header
    if (normValues.some(v => ['武器', '武器名', '武器名称'].includes(v))
      && normValues.some(v => ['伤害', '骰子', '伤害骰'].includes(v))) {
      mode = 'weapon';
      colsMap = {};
      for (const [c, n] of norms.entries()) {
        if (['武器', '武器名', '武器名称', '名称'].includes(n)) colsMap.name = c;
        else if (['熟练', '分类', '类别', '简易军用'].includes(n)) colsMap.prof = c;
        else if (['近远', '攻击方式', '近战远程'].includes(n)) colsMap.mode = c;
        else if (['伤害', '伤害骰'].includes(n)) colsMap.damage = c;
        else if (['伤害类型', '类型'].includes(n)) colsMap.damageType = c;
        else if (['射程', '距离'].includes(n)) colsMap.range = c;
        else if (['重击', '暴击', '重击范围'].includes(n)) colsMap.crit = c;
        else if (['重量', '负重'].includes(n)) colsMap.weight = c;
        else if (['特性', '特殊', '备注', '说明'].includes(n)) colsMap.special = c;
      }
      continue;
    }

    // Detect inventory table header
    if (normValues.some(v => ['物品', '物品名', '物品名称', '装备', '道具', '名称'].includes(v))
      && (normValues.some(v => ['数量', '个数'].includes(v)) || normValues.some(v => ['重量', '负重'].includes(v)))
      && !normValues.some(v => ['伤害', '伤害骰'].includes(v))) {
      mode = 'item';
      colsMap = {};
      for (const [c, n] of norms.entries()) {
        if (['物品', '物品名', '物品名称', '装备', '道具', '名称'].includes(n)) colsMap.name = c;
        else if (['数量', '个数'].includes(n)) colsMap.qty = c;
        else if (['重量', '单重', '负重'].includes(n)) colsMap.weight = c;
        else if (['价值', '价格', 'gp'].includes(n)) colsMap.valueGp = c;
        else if (['分类', '类别'].includes(n)) colsMap.category = c;
        else if (['备注', '说明', '描述', '效果'].includes(n)) colsMap.desc = c;
      }
      continue;
    }

    if (mode === 'weapon' && colsMap.name !== undefined) {
      const name = cleanText(getCell(grid, row, colsMap.name));
      if (!name || ['合计', '总计', '总重'].includes(normalizeLabel(name))) continue;
      const damageRaw = cleanText(colsMap.damage !== undefined ? getCell(grid, row, colsMap.damage) : '', '1d6');
      const damageType = cleanText(colsMap.damageType !== undefined ? getCell(grid, row, colsMap.damageType) : '', '物理');
      const modeText = cleanText(colsMap.mode !== undefined ? getCell(grid, row, colsMap.mode) : '');
      const rangeRaw = cleanText(colsMap.range !== undefined ? getCell(grid, row, colsMap.range) : '');
      const rangeNum = parseNumber(rangeRaw, null);
      const isRanged = /远程|弓|弩|投掷|枪/u.test(modeText + name) || (rangeNum !== null && rangeNum > 10);
      const crit = parseCriticalSpec(colsMap.crit !== undefined ? getCell(grid, row, colsMap.crit) : '');
      const weight = parseNumber(colsMap.weight !== undefined ? getCell(grid, row, colsMap.weight) : 0, 0);
      const prof = cleanText(colsMap.prof !== undefined ? getCell(grid, row, colsMap.prof) : '');
      const special = cleanText(colsMap.special !== undefined ? getCell(grid, row, colsMap.special) : '');
      const damageFormula = /\d+d\d+/i.test(damageRaw)
        ? (isRanged ? damageRaw : `${damageRaw}+@abilities.str.mod`)
        : '1d6+@abilities.str.mod';

      const action = normalizeActionDefinition({
        id: slugId('dnn-wpn', name, weaponActions.length),
        name,
        category: 'attack',
        description: [prof, modeText, damageType, special].filter(Boolean).join(' · '),
        targeting: {
          mode: 'single',
          rangeMeters: rangeNum !== null && rangeNum > 0 ? Number((rangeNum * 0.3048).toFixed(2)) : (isRanged ? 18 : 1.5),
        },
        check: {
          type: 'attack',
          bonusFormula: isRanged ? '@combat.rangedAttack' : '@combat.meleeAttack',
          targetDefense: 'ac',
          critThreatMin: crit.critRange,
          critMultiplier: crit.critMultiplier,
        },
        effects: {
          damage: {
            formula: damageFormula,
            damageType,
          },
        },
      });
      weaponActions.push(action);

      // Also mirror weapon in inventory so weight is tracked
      inventory.push({
        id: slugId('item-wpn', name, inventory.length),
        name,
        category: 'weapon',
        quantity: 1,
        weight: Math.max(0, weight || 0),
        equipped: true,
        usable: false,
        charges: null,
        useEffect: '',
        description: [prof, modeText, `伤害 ${damageRaw}`, damageType, special].filter(Boolean).join(' · '),
        modifiers: [],
      });
      continue;
    }

    if (mode === 'item' && colsMap.name !== undefined) {
      const name = cleanText(getCell(grid, row, colsMap.name));
      if (!name || ['合计', '总计', '总重'].includes(normalizeLabel(name))) continue;
      const qty = Math.max(1, parseIntOr(colsMap.qty !== undefined ? getCell(grid, row, colsMap.qty) : 1, 1));
      const weight = Math.max(0, parseNumber(colsMap.weight !== undefined ? getCell(grid, row, colsMap.weight) : 0, 0) || 0);
      const valueGp = Math.max(0, parseNumber(colsMap.valueGp !== undefined ? getCell(grid, row, colsMap.valueGp) : 0, 0) || 0);
      const desc = cleanText(colsMap.desc !== undefined ? getCell(grid, row, colsMap.desc) : '');
      const isConsumable = /药水|卷轴|炸弹|干粮|火把|箭矢/u.test(name);
      inventory.push({
        id: slugId('item', name, inventory.length),
        name,
        category: isConsumable ? 'consumable' : 'gear',
        quantity: qty,
        weight,
        valueGp,
        equipped: false,
        usable: isConsumable,
        charges: null,
        useEffect: isConsumable ? desc : '',
        description: desc,
        modifiers: [],
      });
    }
  }

  return { weaponActions, inventory };
}

function parseSpellsSheet(sheet) {
  const spellSlots = {};
  for (let level = 0; level <= 9; level += 1) {
    spellSlots[String(level)] = { current: 0, max: 0 };
  }
  const spellActions = [];
  if (!sheet) return { spellSlots, spellActions, casterLevel: 0 };

  const grid = buildSheetGrid(sheet);
  const casterLevel = Math.max(0, parseIntOr(findLabeledValue(grid, ['施法者等级', 'cl', '施法等级']), 0));

  // Detect 0-9 level slot rows or columns, and known spell list
  let spellTableCols = null;

  for (let row = 1; row <= grid.maxRow; row += 1) {
    const rowMap = grid.rows.get(row);
    if (!rowMap) continue;
    const cols = [...rowMap.keys()].sort((a, b) => a - b);
    const norms = new Map(cols.map(c => [c, normalizeLabel(rowMap.get(c))]));
    const normValues = [...norms.values()];

    // Check for spell slots per level (e.g. "0环" / "1环" ... "9环" + count)
    for (const [c, n] of norms.entries()) {
      const lvlMatch = n.match(/^([0-9])环(?:法术位|每日|上限)?$/);
      if (lvlMatch) {
        const lvl = lvlMatch[1];
        const right = findRightValue(grid, row, c, 3);
        const count = parseNumber(right?.value, null);
        if (count !== null && count >= 0 && count <= 30) {
          const max = Math.trunc(count);
          spellSlots[lvl] = { current: max, max };
        }
      }
    }

    // Check for known spells table header
    if (normValues.some(v => ['法术', '法术名', '法术名称', '已知法术'].includes(v))) {
      spellTableCols = {};
      for (const [c, n] of norms.entries()) {
        if (['法术', '法术名', '法术名称', '已知法术'].includes(n)) spellTableCols.name = c;
        else if (['环', '环阶', '法术环阶', '等级', '环位'].includes(n)) spellTableCols.level = c;
        else if (['学派', '系别'].includes(n)) spellTableCols.school = c;
        else if (['描述', '效果', '说明', '备注'].includes(n)) spellTableCols.desc = c;
      }
      continue;
    }

    if (spellTableCols && spellTableCols.name !== undefined) {
      const name = cleanText(getCell(grid, row, spellTableCols.name));
      if (!name || ['合计', '总计'].includes(normalizeLabel(name))) continue;
      const level = spellTableCols.level !== undefined
        ? Math.max(0, Math.min(9, parseIntOr(getCell(grid, row, spellTableCols.level), 0)))
        : 0;
      const school = cleanText(spellTableCols.school !== undefined ? getCell(grid, row, spellTableCols.school) : '');
      const desc = cleanText(spellTableCols.desc !== undefined ? getCell(grid, row, spellTableCols.desc) : '');
      spellActions.push(normalizeActionDefinition({
        id: slugId(`dnn-spell-l${level}`, name, spellActions.length),
        name,
        category: 'spell',
        description: [school ? `${level}环 ${school}` : `${level}环法术`, desc].filter(Boolean).join(' · '),
        cost: level > 0 ? { type: 'spellSlot', spellLevel: level, amount: 1 } : { type: 'none', amount: 0 },
        targeting: { mode: 'single', rangeMeters: 9 },
        check: { type: 'none' },
        effects: {},
      }));
    }
  }

  return { spellSlots, spellActions, casterLevel };
}

/**
 * 纯函数：解析《【DNN】PF人物卡 v2.0.xlsx》的 5 个核心工作表。
 */
export function parsePf1eDnnActorSheets({
  character,
  mainStats,
  features: featuresSheet = null,
  items: itemsSheet = null,
  spells: spellsSheet = null,
  fileName = '',
  avatarImage = null,
} = {}) {
  if (!character && !mainStats) {
    throw new Error('PF1e 人物卡必须至少包含「人物」或「主状态」工作表');
  }

  const charData = character ? parseCharacterSheet(character) : { identity: {}, notes: '' };
  const mainData = mainStats ? parseMainStatsSheet(mainStats) : {
    classes: [],
    level: 1,
    className: '',
    attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    saves: { baseFort: 0, baseRef: 0, baseWill: 0 },
    health: { max: 10, temp: 0, nonlethal: 0 },
    defense: {},
    combat: { bab: 0, speedFeet: 30, reachFeet: 5 },
  };
  const featData = parseFeaturesSheet(featuresSheet);
  for (const feat of featData.features) {
    const rule = featureRule(reviewedRuleId(feat.name, feat.category));
    if (!rule) continue;
    feat.ruleId = rule.id;
    // Old spreadsheets may already include these effects in a manual total.
    if (rule.toggle || rule.toughness || (rule.name === '闪避' && mainData.defense.dodgeBonus > 0)) {
      feat.enabled = false;
      feat.description = `导入时暂未启用，请核对开关或已计入的数值。 ${feat.description}`.trim();
    }
  }
  const itemData = parseItemsAndWeaponsSheet(itemsSheet);
  const spellData = parseSpellsSheet(spellsSheet);

  const fallbackName = String(fileName || '').replace(/\.xlsx$/i, '').trim() || '未命名 PF1e 角色';
  const name = charData.identity.name || fallbackName;
  const casters = mainData.classes.map(castingDefinition).filter(Boolean);
  const casterLevel = spellData.casterLevel || (
    Object.values(spellData.spellSlots).some(s => s.max > 0) && casters.length <= 1
      ? mainData.classes.find(castingDefinition)?.level || mainData.level : 0
  );

  const system = {
    identity: {
      race: charData.identity.race || '',
      className: mainData.className || '',
      level: mainData.level,
      alignment: charData.identity.alignment || '',
      size: 'medium',
      subtitle: [charData.identity.race, mainData.className].filter(Boolean).join(' '),
      playerName: charData.identity.playerName || '',
      gender: charData.identity.gender || '',
      age: charData.identity.age || '',
      deity: charData.identity.deity || '',
    },
    attributes: mainData.attributes,
    health: { max: mainData.health.max },
    defense: mainData.defense,
    combat: mainData.combat,
    saves: mainData.saves,
    classes: mainData.classes,
    features: featData.features,
    inventory: itemData.inventory,
    actions: [...itemData.weaponActions, ...spellData.spellActions],
    spellcasting: {
      casterLevel,
      ability: casters.length === 1 ? casters[0].ability : null,
      spellSlots: spellData.spellSlots,
    },
    notes: charData.notes,
    runtime: {
      health: {
        current: mainData.health.max,
        temp: mainData.health.temp,
        nonlethal: mainData.health.nonlethal,
      },
    },
  };

  return {
    templateId: 'dnn-pf1e-v2',
    name,
    identity: {
      ...system.identity,
      name,
    },
    system,
    avatarImage,
    source: {
      type: 'xlsx',
      template: 'dnn-pf1e-v2',
      rulesetId: 'pf1e',
      fileName,
      importedAt: new Date().toISOString(),
      sheets: [...PF1E_DNN_XLSX_CORE_SHEETS],
      warnings: [],
    },
  };
}

/**
 * 读取浏览器 File 或 ArrayBuffer，解析为 PF1e Actor 导入载荷。
 */
export async function importPf1eDnnActorXlsx(file) {
  const arrayBuffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const workbook = await readXlsxCachedWorkbook(arrayBuffer);
  const resolved = resolvePf1eDnnWorkbookSheets(workbook);
  if (!resolved.character && !resolved.mainStats) {
    const error = new Error('无法识别 PF1e DNN 人物卡：缺少「人物」与「主状态」工作表');
    error.code = 'xlsx_sheet_missing';
    error.warnings = resolved.warnings;
    throw error;
  }
  const avatarImage = resolved.character?.images?.[0] || resolved.mainStats?.images?.[0] || null;
  const result = parsePf1eDnnActorSheets({
    character: resolved.character,
    mainStats: resolved.mainStats,
    features: resolved.features,
    items: resolved.items,
    spells: resolved.spells,
    fileName: file?.name || '',
    avatarImage,
  });
  result.source.sheets = resolved.sheets;
  result.source.warnings.push(...resolved.warnings);
  return result;
}
