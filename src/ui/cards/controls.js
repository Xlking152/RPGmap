import { escapeHtml as esc } from '../html.js';
import { createTemplateIndex } from '../../rule-cards/templates.js';

export function cardDeclaration(ruleset, packId, cardId) {
  const layout = ruleset?.ui?.layout;
  if (!layout || !packId || !cardId) return;
  const matches = row => row.packId === packId && row.cardId === cardId;
  return layout.skills?.find(matches) || layout.passives?.find(matches);
}

export function* heldRows(system) {
  for (const {pack,instances} of system?.cardLibrary || []) {
    const byId = new Map(pack.cards.map(c => [c.id,c]));
    for (const instance of instances) {
      const card = byId.get(instance.cardId);
      yield {pack,instance,card,name:instance.overrides.name || card?.name || instance.cardId};
    }
  }
}

// Resolve display names and inherited labels once per visible list. Never
// rebuild the full definition and template tree for every action button.
export function cardLabels(system) {
  const rows = new Map(), templates = new Map();
  for (const {pack,instance,card,name} of heldRows(system)) {
    if (!instance.enabled || !card) continue;
    for (const link of instance.links) {
      const id = ({skills:'skill:', features:'feature:', actions:''})[link.collection] + link.id;
      if (!link.original && rows.has(id)) continue;
      if (!templates.has(pack)) templates.set(pack,new Map(createTemplateIndex(pack.templates).list().map(t=>[t.id,t])));
      const template = templates.get(pack).get(card.templateId);
      rows.set(id,{name,icon:card.icon || template?.icon,use:template?.labels.use});
    }
  }
  return rows;
}

export function detailSlot(button, id, name) {
  const label = esc('查看「' + name + '」详情');
  return `<span class="rc-slot">${button}<button type="button" class="rc-info" title="${label}" aria-label="${label}" data-rc-shortcut="${esc(id)}">i</button></span>`;
}

export const detailButton = (collection, id) =>
  `<button type="button" class="small-button" data-sheet-detail="${collection}" data-rc-id="${esc(id)}">详情</button>`;

export function renderHoldings(system, editable, ruleset) {
  if (!system?.cardLibrary?.length) return '';
  const rows = [];
  for (const { instance, card, name } of heldRows(system)) {
    const id = esc(instance.id);
    const change = (key, title) => `<button type="button" class="small-button" data-sheet-change="${key}" data-rc-id="${id}">${title}</button>`;
    rows.push(`<div>
      <button type="button" class="small-button" data-sheet-detail="held" data-rc-id="${id}">${esc(name)} · 详情</button>
      ${instance.enabled ? '' : '<small>已停用</small>'}
      ${editable ? [card?.modules && Object.keys(card.modules).length ? (instance.enabled ? change('disable', '停用') : change('enable', '启用')) : '',
        change('customize', '个性化'), change('remove', '移除')].join('') : ''}
    </div>`);
  }
  return `<section class="rc-owned"><strong>已持有的${esc(ruleset?.ui?.layout?.aliases?.cards || '规则卡')} · ${rows.length}</strong>${rows.join('')}</section>`;
}
