import { escapeHtml } from './html.js';
import { ruleIconUrl } from './rule-icon-url.js';
import { developmentRules, developmentGlyphs } from '../ruleset/source-defaults.js';

export function spellGlyph(item, size = 32, ruleset = null) {
  if (!item || typeof item !== 'object') return '';
  // Source-only callers such as offline reports predate the document-bound UI.
  const rule = ruleset || (!globalThis.document && developmentRules.find(r => r.presentation?.spellGlyph));
  const glyph = rule?.presentation?.spellGlyph?.(item);
  if (!Number.isSafeInteger(glyph?.index) || glyph.index < 0) return '';
  const index = glyph.index;
  const sprite = rule.metadata?.packageFingerprint ? ruleIconUrl(rule, glyph.resource) : developmentGlyphs;
  if (!sprite) return '';
  size = Math.max(10, Math.min(256, Number(size) || 32));
  const label = escapeHtml(glyph.label);
  return `<svg role="img" aria-label="${label}" class="spell-glyph" data-spell-glyph="${index}" viewBox="0 0 48 48" width="${size}" height="${size}"><title>${label}</title><use href="${escapeHtml(sprite)}#spell-${index}"/></svg>`;
}
