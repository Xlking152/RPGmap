// A genuine v2.32.0 extraction may contribute the *remaining* 604 spell
// identifiers. Verify only the fields that enter the compiled mechanics.
// A user pack, modified roll, translated description or executable field
// cannot override any rule. No personal book text is distributed here.
import { compilePf1eSpell } from './spells.js';

import { spellComponents } from '../../../scripts/pf1e-spell-fields.mjs';

const legacyFields = [
  'id',
  'name',
  'spellLevels',
  'minClassLevels',
  'spellLevel',
  'school',
  'rangeText',
  'targetText',
  'areaText',
  'effectText',
  'duration',
  'saveText',
  'spellResistance',
];
const fields = [...legacyFields, 'components', 'castingTime', 'materialGp', 'focusGp', 'materialOrDivine'];
// Keep pre-v4.1 extractions usable without trusting any of the newer fields.
const currentDigest = 'c5c1c9991f84fcd81ce9368be67bc95dde1a448e731d1a2a31bc1c92229d8f3e';
const legacyDigest = 'b93d036ded267a5aee03e516c25629383a2d898b3cc47122c78c181f780ce9a5';
const trustedRow = (item, keys) =>
  Object.fromEntries(keys.filter((k) => item[k] !== undefined).map((k) => [k, item[k]]));
export function referenceSpellDigest(hash, items, keys = fields) {
  const rows = items.map((item) => trustedRow(item, keys)).sort((a, b) => (a.id < b.id ? -1 : a.id === b.id ? 0 : 1));
  return hash(JSON.stringify(rows));
}

export function referenceSpellRules(local, builtIn, hash) {
  const rows = local
    .flatMap((pack) => pack.entries)
    .filter((e) => e.category === 'spells' && !builtIn.has(e.id))
    .map((e) => e.item);
  if (rows.length !== 604) return new Map();
  const current = referenceSpellDigest(hash, rows) === currentDigest;
  if (!current && referenceSpellDigest(hash, rows, legacyFields) !== legacyDigest) return new Map();
  return new Map(
    rows.map((item) => {
      const source = trustedRow(item, current ? fields : legacyFields);
      if (current) {
        const info = spellComponents(source.components);
        delete source.components;
        Object.assign(source, info);
      }
      return [item.id, compilePf1eSpell(source)];
    })
  );
}
