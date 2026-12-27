import { renderIconBadge } from './icon-badge.js';
import { artwork } from './compendium/view.js';
import { entityAvatarHtml } from '../entities/sheet-renderer.js';
import { renderUiIcon } from './icons.js';
import {
  getActorProgressionSummary,
  previewActorLevelUp,
  applyActorLevelUp,
} from '../progression/level-up-engine.js';
import { careerContext, loadCareerCatalog } from '../progression/career-catalog.js';
import { rollDice } from '../dice/index.js';

async function fetchCareers(rulesetId, userOnly, signal, api) {
  const key = encodeURIComponent(rulesetId);
  async function fetchJson(url) {
    if (userOnly) url += (url.includes('?') ? '&' : '?') + 'userOnly=1';
    const response = api?.multiplayer?.getStatus?.()?.connected
      ? await api.multiplayer.fetchCompendium(url, { signal })
      : await fetch(url, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('无法读取职业合集');
    return response.json();
  }
  const {packs} = await fetchJson('/api/compendiums?rulesetId='+key);
  return loadCareerCatalog(packs,id=>fetchJson('/api/compendiums/pack/'+key+'/'+encodeURIComponent(id)));
}

// Rulesets own their choices and form. The host supplies the current room's
// catalogue and the same preview/apply functions used by document operations.
export async function openLevelUpWizard(options = {}) {
  const { ruleset, signal } = options;
  const open = ruleset?.presentation?.openLevelUpWizard;
  if (typeof open !== 'function' || signal?.aborted) return null;
  return open(options, {
    rollDice, renderUiIcon, careerContext, getActorProgressionSummary, previewActorLevelUp, applyActorLevelUp,
    renderIconBadge: (item, appearance) => renderIconBadge(item, { ...appearance, ruleset }),
    art: (item,category,size) => artwork({...item,category},ruleset,size),
    portrait: actor => entityAvatarHtml(actor,ruleset),
    fetchCareers: () => fetchCareers(ruleset.id, !!ruleset.ui?.layout, signal, options.api),
  });
}
