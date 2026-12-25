// Form data is kept once. Only exact spell IDs and their own offered choices
// can select a profile, including after a save is reloaded.
const sizeNames = {
  diminutive: '微型',
  tiny: '超小型',
  small: '小型',
  medium: '中型',
  large: '大型',
  huge: '超大型',
};
const names = {
  animal: '动物',
  magic: '魔法兽',
  air: '气元素',
  earth: '土元素',
  fire: '火元素',
  water: '水元素',
  plant: '植物',
  giant: '巨人',
  monstrous: '人形怪物',
  undead: '不死生物',
  vermin: '虫类',
  fey: '精类',
  ooze: '泥怪',
  humanoid: '类人生物',
};
const ranks = ['', 'i', 'ii', 'iii', 'iv'];
const profiles = new Map();
const available = new Map();
const list = (key) => available.get(key) || [];
const add = (spell, ...choices) => available.set('pf1e-spell-' + spell, choices);
const change = (key, value, bonusType = 'size') => ({ target: 'system.' + key, mode: 'add', value, bonusType });
const stats = ['str', 'dex', 'con'];
const mergedGear = new Set(['animal', 'magic', 'air', 'earth', 'fire', 'water', 'plant', 'vermin', 'ooze', 'dragon']);
function make(kind, size, [str, dex, con, natural = 0], details = {}) {
  const id = (details.tag || kind) + '-' + size;
  const name = sizeNames[size] + (details.label || names[kind]);
  const modifiers = [str, dex, con].flatMap((amount, i) =>
    amount ? [change('attributes.' + stats[i], amount, i === 2 && details.enhanceCon ? 'enhancement' : 'size')] : []
  );
  if (natural) modifiers.push(change('defense.ac', natural, 'naturalArmor'));
  if (details.speed) modifiers.push(change('combat.speedFeet', details.speed, 'enhancement'));
  if (details.resistance)
    modifiers.push(change('defense.resistances.' + details.element, details.resistance, 'untyped'));
  const option = { id, name, rule: { modifiers } };
  const profile = { ...details, id, kind, size, mergedGear: mergedGear.has(kind) };
  if (profiles.has(id)) throw Error('重复的变形选项 ' + id);
  profiles.set(id, profile);
  return option;
}

const sizes = ['small', 'medium', 'tiny', 'large', 'diminutive', 'huge'];
const beast = [
  [0, 2, 0, 1],
  [2, 0, 0, 2],
  [-2, 4, 0, 1],
  [4, -2, 0, 4],
  [-4, 6, 0, 1],
  [6, -4, 0, 6],
];
const variants = (kind, rows) => rows.map((scores, i) => make(kind, sizes[i], scores));
const animals = variants('animal', beast);
const magic = variants('magic', [
  [0, 4, 0, 2],
  [4, 0, 0, 4],
  [-2, 8, 0, 3],
  [6, -2, 2, 6],
  [-4, 10, 0, 0],
  [8, -4, 2, 7],
]);
const humanoid = variants('humanoid', [
  [0, 2, 0],
  [2, 0, 0],
]);
add('alter-self', ...humanoid);
add('magical-beast-shape', ...magic);
function series(prefix, rows, n = 4) {
  for (let i = 1; i <= n; i++) add(prefix + '-' + ranks[i], ...rows.slice(0, i * 2));
}
series('monstrous-physique', variants('monstrous', beast));
series('vermin-shape', variants('vermin', [[0, 2, 0, 2], [2, 0, 0, 3], beast[2], [4, -2, 0, 5]]), 2);
series(
  'fey-form',
  variants('fey', [
    [0, 2, 2],
    [2, 0, 2],
    [-2, 6, 0],
    [4, -2, 4],
    [-4, 8, 0],
    [6, -4, 6],
  ])
);
const undead = variants('undead', [beast[0], beast[1], beast[2], [4, -2, 0, 6], beast[4], beast[5]]);
series('undead-anatomy', undead, 3);
add(
  'undead-anatomy-iv',
  ...undead.slice(0, 2),
  make('undead', 'tiny', [-2, 8, 0, 3], { tag: 'undead4' }),
  make('undead', 'large', [6, -2, 2, 6], { tag: 'undead4' }),
  ...undead.slice(4)
);
const scales = ['small', 'medium', 'large', 'huge'];
const ooze = [
  [0, -4, 4],
  [0, -6, 6],
  [2, -8, 8],
  [4, -10, 10],
].map((r, i) => make('ooze', scales[i], r, { baseSpeed: i === 3 ? 20 : 10 }));
const plants = [
  [0, 0, 2, 2],
  [2, 0, 2, 2],
  [4, 0, 2, 4],
  [8, -2, 4, 6],
].map((r, i) => make('plant', scales[i], r, { enhanceCon: i === 1 }));
const giants = [make('giant', 'large', [6, -2, 4, 4]), make('giant', 'huge', [8, -2, 6, 6], { speed: 10 })];
add('giant-form-i', giants[0]);
add('giant-form-ii', ...giants);
const elements = {
  air: [
    [0, 2, 0, 2],
    [0, 4, 0, 3],
    [2, 4, 0, 4],
    [4, 6, 0, 4],
  ],
  earth: [
    [2, 0, 0, 4],
    [4, 0, 0, 5],
    [6, -2, 2, 6],
    [8, -2, 4, 6],
  ],
  fire: [
    [0, 2, 0, 2],
    [0, 4, 0, 3],
    [0, 4, 2, 4],
    [0, 6, 4, 4],
  ],
  water: [
    [0, 0, 2, 4],
    [0, 0, 4, 5],
    [2, -2, 6, 6],
    [4, -2, 8, 6],
  ],
};
const elemental = [];
const dragons = [];
export const dragonKinds = [
  ['black', '黑龙', 'acid', 'line'],
  ['blue', '蓝龙', 'electricity', 'line'],
  ['green', '绿龙', 'acid', 'cone'],
  ['red', '红龙', 'fire', 'cone', 'cold'],
  ['white', '白龙', 'cold', 'cone', 'fire'],
  ['brass', '黄铜龙', 'fire', 'line'],
  ['bronze', '青铜龙', 'electricity', 'line'],
  ['copper', '赤铜龙', 'acid', 'line'],
  ['gold', '金龙', 'fire', 'cone'],
  ['silver', '银龙', 'cold', 'cone', 'fire'],
];
for (let i = 1; i <= 4; i++) {
  for (const [kind, rows] of Object.entries(elements)) {
    elemental.push(
      make(kind, scales[i - 1], rows[i - 1], {
        elemental: true,
        darkvision: 60,
        ...(kind === 'fire' && { resistance: 20, element: 'fire', vulnerable: 'cold' }),
      })
    );
  }
  add('elemental-body-' + ranks[i], ...elemental);
  add('beast-shape-' + ranks[i], ...animals.slice(0, 2 * i), ...magic.slice(0, Math.max(0, 2 * i - 4)));
  if (i === 4) break;
  add('ooze-form-' + ranks[i], ...ooze.slice(0, i + 1));
  add('plant-shape-' + ranks[i], ...plants.slice(0, i + 1));
  for (const [tag, label, element, shape, vulnerable] of dragonKinds) {
    dragons.push(
      make(
        'dragon',
        scales[i],
        [
          [4, 0, 2, 4],
          [6, 0, 4, 6],
          [10, 0, 8, 8],
        ][i - 1],
        {
          tag,
          label,
          element,
          shape,
          vulnerable,
          tier: i,
          darkvision: i === 3 ? 120 : 60,
          ...(i === 3 ? { immune: element } : { resistance: ['red', 'silver'].includes(tag) ? 30 : 20 }),
          ...(i > 1 && { dr: (i - 1) * 5 + '/魔法' }),
        }
      )
    );
  }
  add('form-of-the-dragon-' + ranks[i], ...dragons);
}
add('polymorph', ...humanoid, ...animals.slice(0, 4), ...elemental.slice(0, 4));
add(
  'polymorph-greater',
  ...humanoid,
  ...animals,
  ...magic.slice(0, 4),
  ...elemental.slice(0, 12),
  ...plants.slice(0, 3),
  ...dragons.slice(0, 10)
);

const wildId = 'pf1e-power-wild-shape';
const facesId = 'pf1e-power-faces';
available.set(wildId, [...animals, ...elemental, ...plants]);
available.set(facesId, humanoid);
export function wildShapes(level) {
  if (level < 4) return [];
  return [
    ...animals.slice(0, level >= 8 ? 6 : level >= 6 ? 4 : 2),
    ...elemental.slice(0, Math.max(0, Math.min(4, Math.floor(level / 2) - 2)) * 4),
    ...plants.slice(0, level < 8 ? 0 : level >= 12 ? 4 : level >= 10 ? 3 : 2),
  ];
}

export const spellForms = (id) => available.get(id);
export const isForm = (id) => available.has(id);
export function formOf(id, choice, level = 0) {
  if (!list(id).some((o) => o.id === choice)) return null;
  const form = profiles.get(choice);
  const elemental =
    form.elemental &&
    ((id === wildId && level >= 10) || id.endsWith('-iii') || id.endsWith('-iv') || id.endsWith('-greater'));
  const ooze = form.kind === 'ooze' && id !== 'pf1e-spell-ooze-form-i';
  return {
    ...form,
    immuneCrit: !!elemental || ooze,
    immuneBleed: !!elemental,
    ...(elemental && (id.endsWith('-iv') || (id === wildId && level >= 12)) && { dr: '5/—' }),
    ...(form.kind === 'vermin' && { mind: 2 }),
    ...(form.kind === 'ooze' && { mind: id.endsWith('-iii') ? 8 : 4 }),
  };
}
export function activeForm(effects) {
  for (const fx of effects || []) {
    if (fx.enabled === false || fx.duration?.remaining === 0 || !isForm(fx.source?.actionId)) continue;
    const data = formOf(fx.source.actionId, fx.source.effectChoice, fx.source.effectLevel);
    if (data) return { ...data, effect: fx };
  }
}

// Normalize unusually sized original creatures before the new form's bonuses.
const original = {
  fine: [6, -6, 0],
  diminutive: [6, -4, 0],
  tiny: [4, -2, 0],
  large: [-4, 2, -2],
  huge: [-8, 4, -4],
  gargantuan: [-12, 4, -6],
  colossal: [-16, 4, -8],
};
export function normalizeFormStats(size) {
  return (original[size] || []).flatMap((v, i) => (v ? [change('attributes.' + stats[i], v, 'untyped')] : []));
}
