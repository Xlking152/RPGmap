// Compatibility exports for the source book audit scripts.
import { createHash } from 'node:crypto';
import { registeredPf1eRuleset } from '../../src/ruleset/index.js';

const hash = text => createHash('sha256').update(text).digest('hex');
const catalogue = registeredPf1eRuleset.catalogue;
export const referenceSpellDigest = (items, keys) => catalogue.referenceSpellDigest(hash, items, keys);
export const referenceSpellRules = (local, builtin) => catalogue.referenceSpellRules(local, builtin, hash);
