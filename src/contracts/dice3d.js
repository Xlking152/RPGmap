/**
 * RPGmap v3.5.0 3D 物理骰子契约层（纯逻辑，零 DOM / WebGL 依赖）。
 * 负责定义标准多面体规格、d100 双骰拆分、以及将通用骰子引擎结果拆解为 3D 投掷任务队列。
 */

export const MAX_3D_DICE_PER_ROLL = 24;

export const SUPPORTED_3D_DICE_SIDES = Object.freeze([4, 6, 8, 10, 12, 20, 100]);

const D10_LABELS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
const D100_TENS_LABELS = Object.freeze(['00', '10', '20', '30', '40', '50', '60', '70', '80', '90']);
const D100_ONES_LABELS = Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

function rangeLabels(n) {
  return Object.freeze(Array.from({ length: n }, (_, index) => String(index + 1)));
}

export const DICE3D_SPECS = Object.freeze({
  d4: Object.freeze({
    id: 'd4',
    sides: 4,
    geometry: 'tetrahedron',
    faceCount: 4,
    labels: rangeLabels(4),
    readMode: 'bottom',
    radius: 0.92,
  }),
  d6: Object.freeze({
    id: 'd6',
    sides: 6,
    geometry: 'box',
    faceCount: 6,
    labels: rangeLabels(6),
    readMode: 'top',
    radius: 0.78,
  }),
  d8: Object.freeze({
    id: 'd8',
    sides: 8,
    geometry: 'octahedron',
    faceCount: 8,
    labels: rangeLabels(8),
    readMode: 'top',
    radius: 0.9,
  }),
  d10: Object.freeze({
    id: 'd10',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D10_LABELS,
    readMode: 'top',
    radius: 0.92,
  }),
  d12: Object.freeze({
    id: 'd12',
    sides: 12,
    geometry: 'dodecahedron',
    faceCount: 12,
    labels: rangeLabels(12),
    readMode: 'top',
    radius: 0.94,
  }),
  d20: Object.freeze({
    id: 'd20',
    sides: 20,
    geometry: 'icosahedron',
    faceCount: 20,
    labels: rangeLabels(20),
    readMode: 'top',
    radius: 1.0,
  }),
  d100: Object.freeze({
    id: 'd100',
    sides: 100,
    composite: true,
    parts: Object.freeze(['d100-tens', 'd100-ones']),
  }),
  'd100-tens': Object.freeze({
    id: 'd100-tens',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D100_TENS_LABELS,
    readMode: 'top',
    percentileRole: 'tens',
    radius: 0.94,
  }),
  'd100-ones': Object.freeze({
    id: 'd100-ones',
    sides: 10,
    geometry: 'pentagonal-trapezohedron',
    faceCount: 10,
    labels: D100_ONES_LABELS,
    readMode: 'top',
    percentileRole: 'ones',
    radius: 0.88,
  }),
});

export function isSupported3dSides(sides) {
  return SUPPORTED_3D_DICE_SIDES.includes(Number(sides));
}

export function getDice3dSpec(dieType) {
  return DICE3D_SPECS[String(dieType || '')] || null;
}

/**
 * 将 d100 点数（1..100）拆分为十位骰（00..90）与个位骰（0..9）。
 * 规则：100 -> 00 + 0；7 -> 00 + 7；40 -> 40 + 0；73 -> 70 + 3。
 */
export function splitPercentileValue(rawValue) {
  const num = Math.trunc(Number(rawValue));
  const clamped = Number.isFinite(num) ? Math.min(100, Math.max(1, num)) : 100;
  const normalized = clamped === 100 ? 0 : clamped;
  const tensDigit = Math.floor(normalized / 10);
  const onesDigit = normalized % 10;
  return {
    originalValue: clamped,
    tensValue: tensDigit * 10,
    onesValue: onesDigit,
    tensLabel: D100_TENS_LABELS[tensDigit],
    onesLabel: D100_ONES_LABELS[onesDigit],
    tensFaceIndex: tensDigit,
    onesFaceIndex: onesDigit,
  };
}

/**
 * 将标准骰子数值转换为对应面的索引与文本标签。
 */
export function resolveTargetFace(dieType, value) {
  const spec = getDice3dSpec(dieType);
  if (!spec || spec.composite) return null;
  const num = Math.trunc(Number(value));
  if (dieType === 'd100-tens') {
    const normalized = Number.isFinite(num) ? ((Math.floor(num / 10) % 10) + 10) % 10 : 0;
    return { faceIndex: normalized, label: spec.labels[normalized] };
  }
  if (dieType === 'd100-ones') {
    const normalized = Number.isFinite(num) ? ((num % 10) + 10) % 10 : 0;
    return { faceIndex: normalized, label: spec.labels[normalized] };
  }
  const clamped = Number.isFinite(num) ? Math.min(spec.sides, Math.max(1, num)) : 1;
  const faceIndex = clamped - 1;
  return { faceIndex, label: spec.labels[faceIndex] };
}

function collectRollObjects(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (payload.kind === 'dice-roll-batch' && Array.isArray(payload.results)) {
    return payload.results.filter(item => item && typeof item === 'object');
  }
  if (payload.kind === 'dice-roll' && payload.roll && typeof payload.roll === 'object') {
    return [payload.roll];
  }
  if (payload.roll && typeof payload.roll === 'object') {
    return [payload.roll];
  }
  if (Array.isArray(payload.results) && payload.results.length) {
    return payload.results.filter(item => item && typeof item === 'object');
  }
  if (Array.isArray(payload.terms)) {
    return [payload];
  }
  return [];
}

/**
 * 将通用骰子引擎结果（kind: 'dice-roll' 或 'dice-roll-batch'）拆解为 3D 投掷任务队列。
 * 保留 value / dropped / isExplodedRoll / critSuccess / critFail 标记，单次同屏默认上限 24 颗。
 */
export function extractDice3dRollQueue(payload, { maxDice = MAX_3D_DICE_PER_ROLL } = {}) {
  const limit = Number.isInteger(maxDice) && maxDice > 0 ? maxDice : MAX_3D_DICE_PER_ROLL;
  const rolls = collectRollObjects(payload);
  const items = [];
  let totalExtracted = 0;
  let pairSeq = 0;

  for (let rollIndex = 0; rollIndex < rolls.length; rollIndex += 1) {
    const roll = rolls[rollIndex];
    const terms = Array.isArray(roll.terms) ? roll.terms : [];
    const rollLabel = String(roll.label || payload?.label || '');

    for (let termIndex = 0; termIndex < terms.length; termIndex += 1) {
      const term = terms[termIndex];
      if (!term || term.kind !== 'dice') continue;
      const sides = Number(term.sides);
      if (!isSupported3dSides(sides)) continue;

      const rawDice = Array.isArray(term.dice) && term.dice.length
        ? term.dice
        : (Array.isArray(term.rolls) ? term.rolls.map(value => ({ value })) : []);

      for (let dieIndex = 0; dieIndex < rawDice.length; dieIndex += 1) {
        const die = rawDice[dieIndex];
        const value = Math.trunc(Number(die?.value));
        if (!Number.isFinite(value)) continue;

        const flags = {
          dropped: Boolean(die?.dropped),
          isExplodedRoll: Boolean(die?.isExplodedRoll),
          exploded: Boolean(die?.exploded),
          success: Boolean(die?.success),
          critSuccess: Boolean(die?.critSuccess),
          critFail: Boolean(die?.critFail),
        };
        const wave = flags.isExplodedRoll ? 1 : 0;

        if (sides === 100) {
          totalExtracted += 2;
          if (items.length + 2 > limit) continue;
          const split = splitPercentileValue(value);
          pairSeq += 1;
          const pairId = `d100-${pairSeq}`;
          items.push(
            {
              id: `die-${items.length}`,
              dieType: 'd100-tens',
              sides: 100,
              value: split.tensValue,
              originalValue: split.originalValue,
              targetLabel: split.tensLabel,
              targetFaceIndex: split.tensFaceIndex,
              pairId,
              percentileRole: 'tens',
              wave,
              rollIndex,
              termIndex,
              label: rollLabel,
              ...flags,
            },
            {
              id: `die-${items.length + 1}`,
              dieType: 'd100-ones',
              sides: 100,
              value: split.onesValue,
              originalValue: split.originalValue,
              targetLabel: split.onesLabel,
              targetFaceIndex: split.onesFaceIndex,
              pairId,
              percentileRole: 'ones',
              wave,
              rollIndex,
              termIndex,
              label: rollLabel,
              ...flags,
            },
          );
        } else {
          totalExtracted += 1;
          if (items.length >= limit) continue;
          const dieType = `d${sides}`;
          const target = resolveTargetFace(dieType, value);
          if (!target) continue;
          items.push({
            id: `die-${items.length}`,
            dieType,
            sides,
            value,
            originalValue: value,
            targetLabel: target.label,
            targetFaceIndex: target.faceIndex,
            pairId: null,
            percentileRole: null,
            wave,
            rollIndex,
            termIndex,
            label: rollLabel,
            ...flags,
          });
        }
      }
    }
  }

  return {
    items,
    totalExtracted,
    truncated: totalExtracted > items.length,
    omittedCount: Math.max(0, totalExtracted - items.length),
    hasExplodedWave: items.some(item => item.wave > 0),
  };
}

/**
 * 从服务端权威掷骰结果（单条 roll、批量 results 数组或 chatData）构建暗骰脱敏提示
 * （严禁包含任何点数、总值、成功数或判定结果）。
 */
export function buildGhostDiceHint(rollInput, senderName = '') {
  const rollList = Array.isArray(rollInput)
    ? rollInput
    : Array.isArray(rollInput?.results)
      ? rollInput.results
      : rollInput?.roll
        ? [rollInput.roll]
        : [rollInput];
  const countsBySides = new Map();
  for (const rollResult of rollList) {
    const terms = Array.isArray(rollResult?.terms) ? rollResult.terms : [];
    for (const term of terms) {
      if (!term || term.kind !== 'dice') continue;
      const sides = Number(term.sides);
      if (!isSupported3dSides(sides)) continue;
      const baseCount = Array.isArray(term.dice) && term.dice.length
        ? term.dice.filter(d => !d?.isExplodedRoll).length || term.dice.length
        : Math.max(0, Math.trunc(Number(term.count) || (Array.isArray(term.rolls) ? term.rolls.length : 0)));
      if (baseCount <= 0) continue;
      countsBySides.set(sides, (countsBySides.get(sides) || 0) + baseCount);
    }
  }
  const dice = [...countsBySides.entries()].map(([sides, count]) => ({ sides, count }));
  return {
    visibility: 'gm',
    senderName: typeof senderName === 'string' ? senderName.trim() : '',
    dice,
  };
}

/**
 * 将暗骰脱敏提示 ghostDiceHint（仅含 { sides, count }，零真实点数）转换为幽灵骰 3D 投掷队列。
 */
export function extractGhostDice3dQueue(ghostDiceHint, { maxDice = MAX_3D_DICE_PER_ROLL } = {}) {
  const limit = Number.isInteger(maxDice) && maxDice > 0 ? maxDice : MAX_3D_DICE_PER_ROLL;
  const diceList = Array.isArray(ghostDiceHint?.dice) ? ghostDiceHint.dice : [];
  const items = [];
  let totalExtracted = 0;
  let pairSeq = 0;

  for (let termIndex = 0; termIndex < diceList.length; termIndex += 1) {
    const entry = diceList[termIndex];
    const sides = Number(entry?.sides);
    const count = Math.max(0, Math.min(100, Math.trunc(Number(entry?.count) || 0)));
    if (!isSupported3dSides(sides) || count <= 0) continue;

    for (let i = 0; i < count; i += 1) {
      if (sides === 100) {
        totalExtracted += 2;
        if (items.length + 2 > limit) continue;
        pairSeq += 1;
        const pairId = `ghost-d100-${pairSeq}`;
        items.push(
          {
            id: `ghost-${items.length}`,
            dieType: 'd100-tens',
            sides: 100,
            value: null,
            originalValue: null,
            targetLabel: '',
            targetFaceIndex: 0,
            pairId,
            percentileRole: 'tens',
            wave: 0,
            rollIndex: 0,
            termIndex,
            label: '',
            ghost: true,
            dropped: false,
            isExplodedRoll: false,
            exploded: false,
            success: false,
            critSuccess: false,
            critFail: false,
          },
          {
            id: `ghost-${items.length + 1}`,
            dieType: 'd100-ones',
            sides: 100,
            value: null,
            originalValue: null,
            targetLabel: '',
            targetFaceIndex: 0,
            pairId,
            percentileRole: 'ones',
            wave: 0,
            rollIndex: 0,
            termIndex,
            label: '',
            ghost: true,
            dropped: false,
            isExplodedRoll: false,
            exploded: false,
            success: false,
            critSuccess: false,
            critFail: false,
          },
        );
      } else {
        totalExtracted += 1;
        if (items.length >= limit) continue;
        items.push({
          id: `ghost-${items.length}`,
          dieType: `d${sides}`,
          sides,
          value: null,
          originalValue: null,
          targetLabel: '',
          targetFaceIndex: 0,
          pairId: null,
          percentileRole: null,
          wave: 0,
          rollIndex: 0,
          termIndex,
          label: '',
          ghost: true,
          dropped: false,
          isExplodedRoll: false,
          exploded: false,
          success: false,
          critSuccess: false,
          critFail: false,
        });
      }
    }
  }

  return {
    items,
    totalExtracted,
    truncated: totalExtracted > items.length,
    omittedCount: Math.max(0, totalExtracted - items.length),
    hasExplodedWave: false,
    ghost: true,
  };
}

export const DICE_PRESET_TIERS = Object.freeze(['procedural', 'glb']);
export const DICE_MATERIAL_TYPES = Object.freeze(['matte', 'glossy', 'metallic', 'stone', 'plastic', 'glass']);
export const DEFAULT_DICE_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function freezePreset(preset) {
  const mat = Object.freeze({ ...preset.material });
  const faces = preset.faces && typeof preset.faces === 'object' ? Object.freeze({ ...preset.faces }) : Object.freeze({});
  return Object.freeze({
    id: preset.id,
    name: preset.name,
    tier: 'procedural',
    material: mat,
    font: preset.font || DEFAULT_DICE_FONT,
    faces,
    proceduralFallback: Object.freeze({
      material: mat,
      font: preset.font || DEFAULT_DICE_FONT,
      faces,
    }),
  });
}

export const BUILTIN_DICE_PRESETS = Object.freeze({
  'classic-slate': freezePreset({
    id: 'classic-slate',
    name: '经典石板',
    material: {
      type: 'stone',
      bodyColor: '#1e293b',
      labelColor: '#f8fafc',
      edgeColor: '#475569',
      roughness: 0.42,
      metalness: 0.14,
    },
    font: DEFAULT_DICE_FONT,
    faces: {},
  }),
  'crimson-obsidian': freezePreset({
    id: 'crimson-obsidian',
    name: '赤曜石',
    material: {
      type: 'glossy',
      bodyColor: '#2b0d14',
      labelColor: '#fde68a',
      edgeColor: '#dc2626',
      roughness: 0.22,
      metalness: 0.28,
    },
    font: 'Georgia, "Times New Roman", serif',
    faces: {},
  }),
  'emerald-mithril': freezePreset({
    id: 'emerald-mithril',
    name: '翡翠秘银',
    material: {
      type: 'metallic',
      bodyColor: '#0d3b2e',
      labelColor: '#ecfdf5',
      edgeColor: '#34d399',
      roughness: 0.26,
      metalness: 0.58,
    },
    font: 'Georgia, "Times New Roman", serif',
    faces: {},
  }),
  'abyssal-starlight': freezePreset({
    id: 'abyssal-starlight',
    name: '深海星辉',
    material: {
      type: 'glossy',
      bodyColor: '#0f172a',
      labelColor: '#e0f2fe',
      edgeColor: '#38bdf8',
      roughness: 0.24,
      metalness: 0.36,
    },
    font: DEFAULT_DICE_FONT,
    faces: {},
  }),
});

export const SYSTEM_DEFAULT_DICE_APPEARANCE = BUILTIN_DICE_PRESETS['classic-slate'];

export function getBuiltinDicePreset(presetId) {
  return BUILTIN_DICE_PRESETS[String(presetId || '')] || null;
}

export function listBuiltinDicePresets() {
  return Object.values(BUILTIN_DICE_PRESETS);
}

function lookupDicePreset(presetId, customPresets = null) {
  const key = typeof presetId === 'string' ? presetId.trim() : '';
  if (!key) return null;
  if (customPresets) {
    if (customPresets instanceof Map && customPresets.has(key)) return customPresets.get(key);
    if (Array.isArray(customPresets)) {
      const hit = customPresets.find(item => item && item.id === key);
      if (hit) return hit;
    } else if (typeof customPresets === 'object' && customPresets[key]) {
      return customPresets[key];
    }
  }
  return getBuiltinDicePreset(key);
}

function mergeFaces(baseFaces, patchFaces) {
  const out = {};
  for (const source of [baseFaces, patchFaces]) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [dieType, faceMap] of Object.entries(source)) {
      if (!faceMap || typeof faceMap !== 'object' || Array.isArray(faceMap)) continue;
      out[dieType] = { ...(out[dieType] || {}) };
      for (const [faceKey, faceValue] of Object.entries(faceMap)) {
        if (faceValue && typeof faceValue === 'object') {
          out[dieType][faceKey] = { ...faceValue };
        }
      }
    }
  }
  return out;
}

function applyPresetLayer(current, preset, sourceLayer) {
  if (!preset || typeof preset !== 'object') return current;
  const isGlb = preset.tier === 'glb';
  const effective = isGlb && preset.proceduralFallback
    ? {
      ...preset.proceduralFallback,
      id: preset.id || current.presetId,
      name: preset.name || current.name,
      tier: preset.tier,
      material: { ...preset.proceduralFallback.material, ...(preset.material || {}) },
    }
    : preset;
  const mat = effective.material && typeof effective.material === 'object' ? effective.material : {};
  const nextTier = DICE_PRESET_TIERS.includes(effective.tier) ? effective.tier : current.tier;
  const nextMaterial = {
    type: DICE_MATERIAL_TYPES.includes(mat.type) ? mat.type : current.material.type,
    bodyColor: typeof mat.bodyColor === 'string' && mat.bodyColor.trim() ? mat.bodyColor.trim() : current.material.bodyColor,
    labelColor: typeof mat.labelColor === 'string' && mat.labelColor.trim() ? mat.labelColor.trim() : current.material.labelColor,
    edgeColor: typeof mat.edgeColor === 'string' && mat.edgeColor.trim() ? mat.edgeColor.trim() : current.material.edgeColor,
    roughness: Number.isFinite(Number(mat.roughness)) ? Math.min(1, Math.max(0, Number(mat.roughness))) : current.material.roughness,
    metalness: Number.isFinite(Number(mat.metalness)) ? Math.min(1, Math.max(0, Number(mat.metalness))) : current.material.metalness,
  };
  const nextFont = typeof effective.font === 'string' && effective.font.trim() ? effective.font.trim() : current.font;
  const nextFaces = mergeFaces(current.faces, effective.faces);
  return {
    presetId: effective.id || current.presetId,
    name: effective.name || current.name,
    tier: nextTier,
    material: nextMaterial,
    font: nextFont,
    faces: nextFaces,
    ...(nextTier === 'glb' && preset.models && typeof preset.models === 'object'
      ? {
        packId: preset.packId || '',
        models: preset.models,
        proceduralFallback: {
          material: nextMaterial,
          font: nextFont,
          faces: nextFaces,
        },
      }
      : {}),
    sourceLayer,
  };
}

function applyColorOverride(current, patch, customPresets, sourceLayer) {
  if (!patch || typeof patch !== 'object') return current;
  let next = current;
  if (patch.presetId) {
    const preset = lookupDicePreset(patch.presetId, customPresets);
    if (preset) next = applyPresetLayer(next, preset, sourceLayer);
  }
  const matPatch = {};
  if (typeof patch.bodyColor === 'string' && patch.bodyColor.trim()) matPatch.bodyColor = patch.bodyColor.trim();
  if (typeof patch.labelColor === 'string' && patch.labelColor.trim()) matPatch.labelColor = patch.labelColor.trim();
  if (typeof patch.edgeColor === 'string' && patch.edgeColor.trim()) matPatch.edgeColor = patch.edgeColor.trim();
  if (Object.keys(matPatch).length) {
    next = {
      ...next,
      material: { ...next.material, ...matPatch },
      sourceLayer,
    };
  }
  return next;
}

/**
 * 四层 3D 骰子外观继承解析（纯函数、零规则集硬编码）：
 * 1. 系统默认（systemDefault）
 * 2. 规则集声明式 ui.dice（defaultPresetId -> rollKindColors -> damageTypeColors）
 * 3. 角色卡专属 actor.prototypeToken.dicePresetId
 * 4. 玩家本机偏好 userLocalPref（当 overrideOthers=true 时覆盖他人皮肤；否则仅在本人掷骰时生效）
 */
export function resolveDiceAppearance({
  systemDefault = SYSTEM_DEFAULT_DICE_APPEARANCE,
  rulesetDiceUi = null,
  actorDicePresetId = null,
  userLocalPref = null,
  rollContext = {},
  customPresets = null,
} = {}) {
  let current = applyPresetLayer(
    {
      presetId: SYSTEM_DEFAULT_DICE_APPEARANCE.id,
      name: SYSTEM_DEFAULT_DICE_APPEARANCE.name,
      tier: SYSTEM_DEFAULT_DICE_APPEARANCE.tier,
      material: { ...SYSTEM_DEFAULT_DICE_APPEARANCE.material },
      font: SYSTEM_DEFAULT_DICE_APPEARANCE.font,
      faces: {},
      sourceLayer: 'system',
    },
    systemDefault,
    'system',
  );

  // Layer 2: 规则集声明式 ui.dice（默认皮肤 -> rollKind -> damageType）
  if (rulesetDiceUi && typeof rulesetDiceUi === 'object') {
    if (rulesetDiceUi.defaultPresetId) {
      const rulesetPreset = lookupDicePreset(rulesetDiceUi.defaultPresetId, customPresets);
      if (rulesetPreset) current = applyPresetLayer(current, rulesetPreset, 'ruleset');
    }
    const rollKind = typeof rollContext?.rollKind === 'string' ? rollContext.rollKind.trim() : '';
    if (rollKind && rulesetDiceUi.rollKindColors?.[rollKind]) {
      current = applyColorOverride(current, rulesetDiceUi.rollKindColors[rollKind], customPresets, 'ruleset');
    }
    const damageType = typeof rollContext?.damageType === 'string' ? rollContext.damageType.trim() : '';
    if (damageType && rulesetDiceUi.damageTypeColors?.[damageType]) {
      current = applyColorOverride(current, rulesetDiceUi.damageTypeColors[damageType], customPresets, 'ruleset');
    }
  }

  // Layer 3: 角色卡专属 dicePresetId
  if (actorDicePresetId) {
    const actorPreset = lookupDicePreset(actorDicePresetId, customPresets);
    if (actorPreset) {
      current = applyPresetLayer(current, actorPreset, 'actor');
    }
  }

  // Layer 4: 玩家本机偏好（含「覆盖他人皮肤」开关）
  if (userLocalPref && typeof userLocalPref === 'object') {
    const isOwnRoll = rollContext?.isOwnRoll !== false;
    const shouldApplyUserPref = Boolean(userLocalPref.overrideOthers) || isOwnRoll;
    if (shouldApplyUserPref) {
      if (userLocalPref.presetId) {
        const prefPreset = lookupDicePreset(userLocalPref.presetId, customPresets);
        if (prefPreset) current = applyPresetLayer(current, prefPreset, 'user');
      }
      if (userLocalPref.customPreset && typeof userLocalPref.customPreset === 'object') {
        current = applyPresetLayer(current, userLocalPref.customPreset, 'user');
      }
    }
  }

  return current;
}
