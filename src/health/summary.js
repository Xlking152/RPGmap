import { normalizeHealthBand, healthBandColor, visibleTokenHealth } from './injury.js';

// Never look up an actor here. Even a readable template can have a private
// instance. Render only the band / optional pair granted for this token.
export function restrictedHealthSummary(token) {
  if (!token?.audienceRestricted || token.audienceVisibility === 'vague') return '';
  const band=normalizeHealthBand(token.publicHealthBand);
  if (!band) return '';
  const hp=visibleTokenHealth(token);
  const amount=hp ? `　${hp.current} / ${hp.max}` : '';
  return `<span data-health-summary style="display:inline-flex;align-items:center;gap:.65em;padding:4px 10px;border-radius:7px;background:#153738;color:#e3f0eb">
    ${hp?'生命值':'伤势'}<strong style="color:${healthBandColor(band)}">${band}${amount}</strong></span>`;
}
