// A persistent status carries a reference, parameters and a clock. A save
// file never supplies dice, target selectors or code for future turns.
const acid = (formula) => ({ formula, damageType: '强酸' });
const burning = { formula: '1d6', damageType: '火焰', save: 'ref', endsOnSave: true };
const ongoing = new Map(
  Object.entries({
    'deadly-finale': () => [6, { formula: '3d6', damageType: '流血' }],
    'elemental-touch': (cl, _step, choice) =>
      choice === 'acid' ? [Math.max(1, Math.floor(cl / 3)), acid('1')] : [null, burning],
    'elemental-aura': (cl, _step, choice) => (choice === 'acid' ? [cl, acid('1')] : [null, burning]),
    poison: () => [5, { save: 'fort', endsOnSave: true, injury: { key: 'con', dice: '1d3', poison: true } }],
    'acid-arrow': (cl) => [Math.min(6, Math.floor(cl / 3)), acid('2d4')],
    'acidic-spray': (cl) => [1, { ...acid(Math.max(1, Math.min(7, Math.floor(cl / 2))) + 'd6'), save: 'ref' }],
    'caustic-eruption': (cl) => [2, acid(Math.max(1, Math.min(10, Math.floor(cl / 2))) + 'd6')],
    'corrosive-consumption': (cl, step) => [2, acid(Math.min(15, cl) + (step === 1 ? 'd4' : 'd6'))],
    'burst-of-nettles': () => [1, acid('1d6')],
    'fire-storm': () => [null, { formula: '4d6', damageType: '火焰' }],
    'flaming-sphere-greater': () => [null, burning],
    'spontaneous-immolation': () => [null, burning],
    'touch-of-combustion': () => [null, burning],
    'pain-strike': (cl) => [Math.min(10, cl) - 1, { formula: '1d6', damageType: '痛苦', woundType: 'B' }],
    'resonating-word': (_cl, step) => [
      2,
      {
        formula: step === 1 ? '5d6' : '10d6',
        damageType: '音波',
        save: 'fort',
        half: true,
        statusId: 'pf1e-stunned',
        conditionRounds: step === 1 ? 1 : '1d4+1',
      },
    ],
  })
);

export function continuation(actionId, cl, step = 1, choice) {
  if (!Number.isInteger(cl) || cl < 1 || cl > 1000 || !actionId?.startsWith('pf1e-spell-')) return null;
  const recipe = ongoing.get(actionId.slice(11));
  if (!recipe) return null;
  const [rounds, profile] = recipe(cl, step, choice);
  if (rounds === 0 || (rounds !== null && step > rounds)) return null;
  return { rounds, ...profile };
}

export function ongoingDefinition(id, name, profile) {
  return {
    id:
      'pf1e-ongoing-' +
      id.slice(11) +
      (/elemental-(touch|aura)$/.test(id) ? (profile.damageType === '强酸' ? '-acid' : '-fire') : ''),
    name: name + ' · 持续',
    category: 'debuff',
    scopes: ['actor'],
    icon: profile.damageType === '火焰' ? 'flame' : 'activity',
    maxStacks: 1,
    description: '仅在战斗换轮时结算。效果被解除、洗去或中和时可直接移除此状态。',
  };
}
