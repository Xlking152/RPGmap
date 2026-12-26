// Unbundled Node consumers (legacy tools and source tests) have synchronous
// entry points. The browser, desktop, workers and archives replace this
// module with an empty registry at build time.
import { infiniteHorrorRuleset } from '../rulesets/infinite-horror/index.js';
import { pf1eRuleset } from '../rulesets/pf1e/index.js';

export const developmentRules = [infiniteHorrorRuleset, pf1eRuleset];
export const developmentGlyphs = new URL('../ui/spell-glyphs.svg', import.meta.url).href;
export const distribution = null;
