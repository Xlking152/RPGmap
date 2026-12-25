import { activeForm } from './forms.js';
import { hasFeat } from './gear.js';
import { pf1eSpellMetadata } from './spell-index.js';

const plants = new Set(
  (
    'entangle sickening-entanglement thorny-entanglement thirsting-entanglement spike-growth ' +
    'warp-wood plant-growth diminish-plants wall-of-thorns command-plants control-plants tree-shape liveoak ' +
    'speak-with-plants transport-via-plants repel-wood wood-shape animate-plants shambler'
  ).split(' ')
);
const costLabel = (n) => (n === 'variable' ? '（价格需核对）' : n ? '（' + n + ' gp）' : '');

// Costs are requirements, not permission to spend currency. A focus survives
// the cast and M/DF depends on the casting source chosen for this spell.
export function castingRequirements(id, source, actor, profile) {
  if (plants.has(id.replace(/^pf1e-spell-/, '')))
    profile.saveTags = [...new Set([...(profile.saveTags || []), '植物'])];
  const info = pf1eSpellMetadata(id);
  const raw = info?.components;
  if (!raw) return;
  const mods = profile.metamagic || [];
  const divine = source?.tradition === 'divine';
  const noMaterial = info.materialOrDivine && divine;
  const needsMaterial = !noMaterial && /材料|\bM\b/.test(raw);
  const needsFocus = /器材|\bF\b/.test(raw);
  const focusGp = info.focusGp;
  let price = info.materialGp;
  if (id === 'pf1e-spell-restoration' && profile.effectChoice) price = profile.permanent ? 1000 : 100;
  if (id === 'pf1e-spell-stoneskin-communal') price = 250;
  const eschew = needsMaterial && hasFeat(actor, '施法免材') && (!price || Number(price) <= 1);
  const form = activeForm(actor?.effects);
  const wild = form?.effect.source.actionId === 'pf1e-power-wild-shape';
  const natural = !!wild && hasFeat(actor, '自然施法');
  const verbal = /语言|言语|\bV\b/.test(raw) && !mods.includes('silent');
  const somatic = /姿势|\bS\b/.test(raw) && !mods.includes('still');
  const required = [];
  if (verbal) required.push('语言');
  if (somatic) required.push('姿势');
  if (needsMaterial && !eschew)
    required.push('材料' + costLabel(price) + (id === 'pf1e-spell-stoneskin-communal' ? '／目标' : ''));
  if (needsFocus) required.push('器材' + costLabel(focusGp));
  if (noMaterial || (!info.materialOrDivine && /法器|\bDF\b/.test(raw))) required.push('法器');
  if (/思维|念头|\bT\b/.test(raw) && !mods.includes('intuitive')) required.push('思维');
  if (/情绪|情感|\bE\b/.test(raw) && !mods.includes('logical')) required.push('情绪');
  if (wild && !natural && form.kind === 'animal' && (verbal || somatic)) {
    profile.blocked =
      '荒野变形的动物形态无法完成' +
      [verbal ? '语言' : '', somatic ? '姿势' : ''].filter(Boolean).join('、') +
      '成分。请解除变形或使用自然施法。';
  } else if (form?.mergedGear && !natural && required.length) {
    profile.gmNotes.push('请核对当前形态能否完成施法成分。');
  }
  const summary = required.concat(eschew ? ['施法免材'] : [], natural ? ['自然施法'] : []).join('、');
  return {
    required,
    summary,
    eschew: !!eschew,
    natural: !!natural,
    ...(price && needsMaterial && !eschew && { materialGp: price }),
    ...(needsFocus && focusGp && { focusGp }),
  };
}
