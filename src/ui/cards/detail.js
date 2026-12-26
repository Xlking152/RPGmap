import { escapeHtml as esc } from '../html.js';
import { readRuntimeState } from '../../engine/state-access.js';
import { renderIconBadge } from '../icon-badge.js';
import { describeCard, settlementLabels } from '../../rule-cards/presentation.js';
import { heldRows, cardDeclaration } from './controls.js';
import { rulePanel } from '../../ruleset/interface.js';
import { summarizeActionCard } from '../../actions/ui/io.js';
import { inspectActionResourceCost } from '../../actions/resolution.js';
import { bindCardDialog } from './context.js';

const labels = {
  source: '来源', requirements: '使用条件', resource: '消耗', range: '范围', target: '目标', check: '判定',
  effect: '效果', description: '完整描述', rules: '规则原文', instructions: '使用说明', notes: '裁定提示',
};
export function modal(doc, title, body, extra = '', api) {
  const node = doc.createElement('dialog');
  node.className = 'pf-card-dialog rc-window ' + extra;
  node.setAttribute('aria-label', title);
  node.innerHTML = `<header class="rc-title"><h2>${esc(title)}</h2><button type="button" data-rc-close>关闭</button></header>${body}`;
  node.querySelector('[data-rc-close]').onclick = () => node.close();
  node.addEventListener('keydown', event => event.stopPropagation());
  bindCardDialog(node,api);
  doc.body.append(node);
  node.showModal();
  return node;
}

export function cardView({ ruleset, actor, worldSettings, unit, api, ...request }) {
  const layout = ruleset.ui?.layout;
  const native = layout && ['skills','passives'].includes(request.collection)
    && layout[request.collection]?.find(row => row.id === (request.id || request.item?.id));
  const library = ruleset.actor.cardLibrary;
  let declaration = native;
  if (layout && library) {
    // Only an explicit pack + card pairing describes a native ability.
    // The actor's own copy may have a personalized name or description.
    if (native?.packId && actor && !request.instanceId) {
      for (const row of heldRows(actor.system)) if (row.pack.packId === native.packId &&
        row.instance.cardId === native.cardId && row.instance.enabled) {
        request.instanceId = row.instance.id;
        break;
      }
    }
    if (!native) {
      const held = request.instanceId && library.get(actor,request.instanceId);
      declaration = cardDeclaration(ruleset, held?.packId || request.pack?.packId, held?.card.id || request.card?.id);
    }
  }
  const derived = request.derived || (actor && !request.card?.access &&
    (declaration || !request.card || request.card.modules) && ruleset.actor.derive?.(actor));
  const panel = declaration && derived && rulePanel(ruleset, derived);
  const current = panel && (layout.skills.includes(declaration) ? panel.skills : panel.passives)
    .find(row => row.id === declaration.id);
  if (native) request.item = current || { ...request.item, ...native,
    name: native.name || request.item?.name || native.id, description: native.description || request.item?.description };
  const view = describeCard(library || {}, {
    ...request, actor, derived,
    summarize(info) {
      const { action } = info;
      const summary = summarizeActionCard(action, unit);
      const spell = action.category === 'spell';
      const combine = (...parts) => [...new Set(parts.filter(Boolean))].join(' · ');
      const range = info.range || request.item?.rangeText;
      info.range = spell && action.rangeMeters > 0 ? combine(range, summary.rangeText) : range || summary.rangeText;
      info.target ||= request.item?.targetText || request.item?.areaText || summary.targetingLabel;
      const check = summary.checkLabel.replace(/@combat\.(?:meleeAttack|rangedAttack)/g, v => v.includes('melee') ? '近战命中' : '远程命中');
      info.check = spell ? combine(info.check || request.item?.saveText, action.check.kind !== 'none' && check)
        : combine(info.check, request.item?.saveText || check);
      if ((!info.effect || spell) && summary.effectSummary !== '自定义效果') info.effect = combine(info.effect, summary.effectSummary);
      if (!info.resource) {
        const cost = inspectActionResourceCost(action, actor, { ruleset, worldSettings });
        if (cost?.blocked) {
          info.blocked = info.resource = cost.label;
          return;
        }
        info.resource = cost ? cost.label + ' × ' + cost.amount +
          (actor ? ' · 剩余 ' + (cost.infinite ? '不限' : cost.current) : '') : summary.costText;
        if (actor && cost && !cost.sufficient) info.blocked = cost.label + '不足';
      }
    },
  });
  if (declaration) {
    if (native && !view.template) view.type = layout.aliases[request.collection] || (request.collection === 'skills' ? '技能' : '被动');
    view.icon ||= declaration.icon;
    const pool = current && panel.resources.find(row => row.id === current.resourceId);
    if (!view.resource && pool && Number.isFinite(current.cost) && current.cost > 0) {
      view.resource = pool.label + ' × ' + current.cost + ' · 剩余 ' + pool.current;
    }
  }
  return view;
}

export function renderCardFace(view, ruleset) {
  const { template, type, name, icon, tags, mode, fields } = view;
  const row = (title, value) => value !== undefined && value !== null && value !== ''
    ? `<div><dt>${esc(title)}</dt><dd>${esc(value)}</dd></div>` : '';
  const section = keys => keys.map(k => row(template?.labels[k] || ruleset?.ui?.layout?.aliases?.[k] || labels[k], view[k])).join('');
  const blocks = {
    description: section(['description']),
    fields: fields.map(([label, value]) => row(label, value)).join(''),
    mechanics: section(['requirements', 'resource', 'range', 'target', 'check', 'effect']),
    rules: section(['rules', 'instructions', 'notes']),
    source: section(['source']),
  };
  return `<article class="rc-face">
    <div class="rc-heading">${renderIconBadge({ name, icon }, { size: 44, ruleset })}
      <div><small>${esc([type, ...tags].join(' · '))}</small><h3>${esc(name)}</h3></div>
    </div>
    ${view.summary ? `<p>${esc(view.summary)}</p>` : ''}
    <div class="rc-verdict${view.blocked ? ' is-blocked' : ''}">
      <b>${esc(settlementLabels[mode] || settlementLabels.manual)}</b><span>${esc(view.available)}</span>
    </div>
    <dl>${(template?.blocks || Object.keys(blocks)).map(key => blocks[key]).join('')}</dl>
  </article>`;
}

export function openCardDetail(doc, context) {
  try {
    const view = cardView(context);
    const { ruleset, api } = context;
    const node = modal(doc, (ruleset.ui?.layout?.aliases?.cards || '规则卡') + '详情', renderCardFace(view, ruleset), 'rc-reader', api);
    // Older native actions can contain only short combat notes. Fetch the
    // original on demand, never a merged user override or local book.
    if (!ruleset.ui?.layout && view.builtin && doc.defaultView.fetch) {
      const abort = new AbortController();
      node.addEventListener('close', () => abort.abort(), { once:true });
      doc.defaultView.fetch('/api/compendiums/item/*/' + encodeURIComponent(view.builtin) +
        '?builtin=1&rulesetId=' + encodeURIComponent(context.ruleset.id), { signal:abort.signal, cache:'no-store' })
        .then(res => res.ok && res.json()).then(data => {
          const item = data?.item;
          if (!node.open || (api && api.ruleset !== ruleset) || data?.source !== 'builtin' || item?.id !== view.builtin || !item.description) return;
          if (view.description !== '来源未提供完整描述' && view.description !== item.description &&
            view.description !== view.notes) view.instructions = view.description;
          view.description = item.description;
          view.source = [data.packName,view.source].filter(Boolean).join('\n');
          view.range ||= item.rangeText;
          view.target ||= item.targetText || item.areaText;
          view.check ||= item.saveText;
          node.querySelector('.rc-face').outerHTML = renderCardFace(view,ruleset);
        }).catch(() => {}); // Offline, the actor's own copy remains readable.
    }
    return node;
  } catch (error) {
    return modal(doc, '无法读取规则卡', `<div class="rc-body">${esc(error.message)}</div>`, '', context.api);
  }
}

export function inspectShortcut(doc, api, ctx, id, fallback) {
  const context = { ...ctx, api, ruleset: api.ruleset, worldSettings: readRuntimeState(api).preferences?.worldV2?.settings };
  if (id) {
    const special = id.match(/^(skill|feature|passive):(.+)$/);
    if (special) return openCardDetail(doc, { ...context, collection: special[1] + 's', id: special[2] });
    const exists = ctx.actor.system.actions?.some(row => row.id === id);
    return openCardDetail(doc, { ...context, id, collection: 'actions', ...(!exists && { item: fallback }) });
  }
  const rows = [...heldRows(ctx.actor.system)].map(({ instance, name }) => ({id:instance.id,name}));
  const dialog = modal(doc, '已持有的规则卡', `<section class="rc-body">
    ${rows.map(r => `<button type="button" data-rc-held="${esc(r.id)}">${esc(r.name)}</button>`).join('')}
  </section>`, 'rc-reader', api);
  dialog.onclick = e => {
    const instanceId = e.target.closest('[data-rc-held]')?.dataset.rcHeld;
    if (instanceId) openCardDetail(doc, { ...context, instanceId });
  };
}
