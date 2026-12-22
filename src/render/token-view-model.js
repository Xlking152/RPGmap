import { tokenDiameterMeters, tokenElevationMeters } from '../elevation/model.js';
import { normalizeTokenRotation } from '../token/properties.js';
import { deriveActorDocument, describeActor } from '../actor/index.js';

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function text(value, fallback = '') {
  const result = typeof value === 'string' ? value.trim() : '';
  return result || fallback;
}

function safeColor(value, fallback = '#3d9b63') {
  const color = text(value);
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

export function actorDisplayForm(actor, { ruleset } = {}) {
  return deriveActorDocument(actor, ruleset ? { ruleset } : {})?.form || null;
}

// Reserve screen cells, not map space. The primary selection always claims its
// name and bar first. Never measure hundreds of live Leaflet nodes for a zoom.
export function crowdedTokenDetails(models, primary, selected, project, stacks = null) {
  const cells = new Set(), hidden = new Set(), portraits = new Map();
  for (const id of new Set([primary,...selected,...models.keys()])) {
    const model = models.get(id);
    if (!model) continue;
    if (model.audienceVisibility === 'vague') { hidden.add(id); continue; }
    const {x,y,size} = project(model);
    const w = Math.max(31, size*.56, Math.min(76, model.name.length*6 + (model.elevationMeters ? 31 : 8)));
    const h = size/2 + 29;
    const area = [];
    for (let i = Math.floor((x-w)/16); i <= Math.floor((x+w)/16); i++) {
      for (let j = Math.floor((y-h)/16); j <= Math.floor((y+h)/16); j++) area.push(i*1e6+j);
    }
    if (area.some(key=>cells.has(key))) hidden.add(id);
    else for (const key of area) cells.add(key);
    if (!stacks) continue;
    // Labels are wider than portraits. Bucket portraits separately at their
    // maximum on-screen diameter; a 500-token stack still uses one anchor.
    const cell = Math.floor(x/144)*1e6 + Math.floor(y/144);
    const owner = portraits.get(cell)?.find(p => Math.hypot(x-p.x,y-p.y) < (size+p.size)/2);
    if (owner) {
      if (!stacks.has(owner.id)) stacks.set(owner.id, [owner.id]);
      stacks.get(owner.id).push(id);
    } else {
      const anchor = { id,x,y,size };
      for (const dx of [-1e6,0,1e6]) for (const dy of [-1,0,1]) {
        const key = cell + dx + dy;
        if (!portraits.has(key)) portraits.set(key, []);
        portraits.get(key).push(anchor);
      }
    }
  }
  return hidden;
}

// The map may still be waiting for its next paint after an audience patch.
// Check current public tokens before using any cached presentation.
export function tokenStackOptions(ids, models, lookup) {
  const options = [];
  for (const id of ids) {
    const token = lookup(id), model = models.get(id);
    if (!model || !token || token.placement !== 'map' || token.hidden
      || token.audienceVisibility === 'vague' || model.audienceVisibility === 'vague'
      || (token.visibility?.mode === 'gm' && !model.gmViewer)
      || (token.audienceRestricted && !model.audienceRestricted)
      || String(token.actorId) !== model.actorId) continue;
    const name = text(token.name, model.name);
    options.push({ id, label: model.showName && token.showName !== false && name !== id
      ? name : `棋子 ${options.length + 1}` });
  }
  return options;
}

/**
 * Build the map-facing display model from a canonical Scene Token plus its
 * resolved Actor (Base Actor for linked Tokens; Synthetic Actor for unlinked
 * Tokens). Appearance precedence is explicit Token override -> current Ruleset
 * presentation override -> Core Actor prototype/img fallback.
 */
export function resolveTokenHealthBadge(health, ruleset = null) {
  if (!health || typeof health !== 'object') return null;
  const max = Number(health.max) || 0;
  if (max <= 0) return null;
  const rulesetId = String(ruleset?.id || '');
  if (rulesetId === 'pf1e' || health.mode === 'hp') {
    if (health.dead) return { state: 'dead', label: '死亡', grayscale: true };
    if (health.dying) return { state: 'dying', label: '濒死', grayscale: false };
    if (health.unconscious) return { state: 'unconscious', label: '昏迷', grayscale: false };
    if (health.disabled) return { state: 'disabled', label: '失能', grayscale: false };
    if (health.staggered) return { state: 'staggered', label: '恍惚', grayscale: false };
    return null;
  }
  if (health.dead) return { state: 'dead', label: '阵亡', grayscale: true };
  if (health.deteriorating) return { state: 'dying', label: '濒死', grayscale: false };
  if (health.unconscious) return { state: 'unconscious', label: '昏迷', grayscale: false };
  if (health.injury === 'severe') return { state: 'severe', label: '重伤', grayscale: false };
  return null;
}

export function createTokenViewModel({
  token,
  actor,
  selected = false,
  ruleset,
  gmViewer = false,
  invisible = false,
  healthBadge = null,
  floorDimmed = false,
  floorBadge = '',
} = {}) {
  if (!token || !actor || token.placement !== 'map' || token.hidden === true) return null;
  const x = finite(token.x);
  const y = finite(token.y);
  if (x === null || y === null) return null;

  const presentation = describeActor(actor, ruleset ? { ruleset } : {}) || {};
  const name = text(token.name, text(presentation.name, text(actor.name, String(token.id || 'Token'))));
  const avatarDataUrl = text(
    token?.texture?.src
      ?? presentation.avatarDataUrl
      ?? actor?.prototypeToken?.texture?.src
      ?? actor?.img
      ?? actor?.avatarDataUrl,
    '',
  ) || null;
  const color = safeColor(
    token?.color
      ?? presentation.color
      ?? actor?.prototypeToken?.color,
  );

  return Object.freeze({
    id: String(token.id),
    actorId: String(token.actorId),
    x,
    y,
    name,
    avatarDataUrl,
    color,
    diameterMeters: tokenDiameterMeters(token),
    rotation: normalizeTokenRotation(token.rotation, 0),
    elevationMeters: tokenElevationMeters(token),
    showName: token.showName !== false,
    selected: Boolean(selected),
    actorLink: token.actorLink !== false,
    audienceRestricted: token.audienceRestricted === true || actor.audienceRestricted === true,
    audienceVisibility: token.audienceVisibility || null,
    gmViewer: Boolean(gmViewer),
    gmOnly: token?.visibility?.mode === 'gm',
    invisible: Boolean(invisible),
    healthBadge: healthBadge ? Object.freeze({ ...healthBadge }) : null,
    floorDimmed: Boolean(floorDimmed),
    floorBadge: floorBadge ? String(floorBadge) : '',
  });
}
