import { escapeEntityHtml as esc, renderEntitySheetSections } from '../sheet-renderer.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { detailButton, renderHoldings } from '../../ui/cards/controls.js';
import { ruleControl } from '../../ruleset/interface.js';

export function ruleSheetIcon(ruleset, icon, size = 24) {
  return icon ? renderIconBadge({ icon }, { ruleset, size }) : '';
}

// Retain the same header and permission checks as the built-in sheets.
// Only the current value and a stable identifier travel through the DOM.
export function ruleHero(panel, ruleset, interactive) {
  const { resources, forms, aliases } = panel;
  const resource = row => {
    const step = (amount, title) => `<button type="button" class="small-button" aria-label="${esc(row.label)}${title} 1" data-sheet-control="resource" data-control-id="${esc(row.id)}" data-step="${amount}" ${ruleControl(panel, 'resource', row.id, amount) ? '' : 'disabled'}>${amount < 0 ? '−' : '+'}</button>`;
    const percent = row.max > 0 ? Math.max(0, Math.min(100, 100 * row.current / row.max)) : 0;
    const color = /^#[0-9a-f]{6}$/i.test(row.color) ? ';background:' + row.color : '';
    return `<div class="sheet-resource-row" data-rule-resource="${esc(row.id)}">
      <div class="sheet-resource-top">${ruleSheetIcon(ruleset, row.icon)}<span>${esc(row.label)}</span><strong>${row.current} / ${row.max}</strong>
        ${interactive && row.editable ? `<span class="sheet-resource-btns">${step(-1, '减少')}${step(1, '增加')}</span>` : ''}
      </div><div class="sheet-progress-track"><span style="width:${percent}%${color}"></span></div></div>`;
  };
  const switchable = interactive && forms.length > 1;
  const form = row => {
    const label = ruleSheetIcon(ruleset, row.icon) + esc(row.label);
    if (!switchable) return row.active ? `<span class="sheet-meta-pill">${label}</span>` : '';
    return `<button type="button" class="small-button ${row.active ? 'primary' : ''}" data-sheet-control="form" data-control-id="${esc(row.id)}" aria-pressed="${row.active}" ${row.active ? 'disabled' : ''}>${label}</button>`;
  };
  return {
    resources: resources.length ? `<div class="sheet-resource-bars sheet-rule-resources" role="group" aria-label="${esc(aliases.resources || '资源')}">${resources.map(resource).join('')}</div>` : '',
    forms: forms.length ? `<div class="sheet-rule-forms"><small>${esc(aliases.forms || '形态')}</small>${forms.map(form).join('')}</div>` : '',
  };
}

export function renderRuleSheetTab({ ruleset, panel, tab, actor, editable, interactive, gm, description }) {
  const { aliases, tabs } = panel;
  const hasCards = !!ruleset.actor?.cardLibrary && !actor.audienceRestricted;
  const onPage = row => row.tab === tab;
  const fields = panel.fields.filter(onPage).map(row => `<div class="sheet-triad-badge" data-rule-field="${esc(row.id)}">
    ${ruleSheetIcon(ruleset, row.icon)}<small>${esc(row.label)}</small><strong>${esc(typeof row.value === 'boolean' ? (row.value ? '是' : '否') : row.value)}</strong></div>`);
  const abilityList = (collection, heading, kind) => {
    const rows = panel[collection].filter(onPage);
    if (!rows.length) return '';
    return `<section class="sheet-panel-card"><h3>${esc(aliases[collection] || heading)}</h3>
      ${rows.map(row => `<article class="sheet-rule-entry" data-rule-${kind}="${esc(row.id)}">
        ${ruleSheetIcon(ruleset, row.icon, 36)}
        <div class="sheet-rule-copy"><strong>${esc(row.name)}</strong>
          ${row.resourceLabel && row.cost > 0 ? `<small>${esc(row.resourceLabel)} · ${row.cost}</small>` : ''}
          ${row.description ? `<p>${esc(row.description)}</p>` : ''}
        </div>
        ${hasCards ? detailButton(collection, row.id) : ''}
        ${kind === 'skill' && interactive && gm && ruleset.capabilities?.runtime
          ? `<button type="button" class="small-button primary" data-sheet-control="skill" data-control-id="${esc(row.id)}" ${row.usable ? '' : 'disabled'}>${esc(aliases.use || '使用')}</button>` : ''}
      </article>`).join('')}</section>`;
  };
  const text = description?.tabs?.find(item => item.id === tab)?.sections?.filter(section => section.type === 'text');
  const cardTab = tabs.find(item => item.id === 'checks') || tabs.find(item => item.id !== 'status') || tabs[0];
  // If the package declares an actions page the action panel owns these controls.
  const cards = hasCards && !tabs.some(item => item.id === 'actions') && tab === cardTab.id
    ? `<section class="sheet-panel-card"><div class="sheet-card-head"><h3>${esc(aliases.cards || '规则卡')}</h3>
      ${editable ? '<button type="button" class="small-button" data-sheet-rule-card-new="text">＋ 添加规则卡</button>' : ''}
      ${editable && actor.system?.cardLibrary?.length ? '<button type="button" class="small-button" data-sheet-card-export>导出规则卡包</button>' : ''}
      </div>${renderHoldings(actor.system, editable, ruleset)}</section>` : '';
  return (fields.length ? `<div class="sheet-rule-fields">${fields.join('')}</div>` : '') +
    abilityList('skills', '技能', 'skill') + abilityList('passives', '被动', 'passive') +
    renderEntitySheetSections(text) + cards;
}
