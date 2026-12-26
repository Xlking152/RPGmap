import { escapeHtml as esc } from '../html.js';

// Both legacy compendium pickers also accept a single card source. Leave
// validation and conversion to the active ruleset's card library.
export function isCardSource(text) {
  const input = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (input?.kind !== undefined) return ['rule-card-pack','rule-card-extension'].includes(input.kind);
  if (typeof input?.ruleset !== 'string') return false;
  // The original single passive and mixed pack have no envelope kind.
  // Only route their own shapes, leaving validation to the ruleset.
  return input.version === 1 && Array.isArray(input.changes) && typeof input.when === 'string' ||
    input.version === 2 && Array.isArray(input.cards) && ['active','passive'].includes(input.cards[0]?.mode);
}

export const extensionList = extensions => extensions?.map(e => e.packId + '@' + e.revision).join('、');
export function cardRequirements(pack) {
  const req = pack.compatibility || {};
  const labels = [req.rulesetVersion && '规则 ' + pack.ruleset + ' ' + req.rulesetVersion,
    req.modules?.length && '模块 ' + req.modules.join('、'),
    req.resources?.length && '资源 ' + req.resources.join('、'),
    req.extensions?.length && '扩展 ' + extensionList(req.extensions)].filter(Boolean);
  return labels.length ? '<br><small>需要 ' + esc(labels.join(' · ')) + '</small>' : '';
}

export const opts = (items, value) => items.map(([id, name]) =>
  `<option value="${esc(id)}"${String(value) === String(id) ? ' selected' : ''}>${esc(name)}</option>`).join('');
export const button = (key, label, style = '') =>
  `<button type="button" class="${style}" data-rc="${esc(key)}">${esc(label)}</button>`;
export const select = (label, key, items, value) =>
  `<label>${esc(label)}<select data-field="${esc(key)}">${opts(items, value)}</select></label>`;
export function field(label, key, value, type = 'text', placeholder = '') {
  const attrs = `data-field="${esc(key)}" placeholder="${esc(placeholder)}"`;
  const input = type === 'long' ? `<textarea ${attrs} maxlength="65536">${esc(value)}</textarea>` :
    `<input type="${type}" ${attrs} value="${esc(value)}"${type === 'number' ? ' step="any"' : ''}>`;
  return `<label>${esc(label)}${input}</label>`;
}
