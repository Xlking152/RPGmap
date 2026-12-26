import { escapeHtml as esc } from '../html.js';
import { visibleFields } from '../../rule-cards/templates.js';
import { createActiveCardForm, automationLabels } from '../active-card-form.js';

import { button, field, select, opts } from './inputs.js';
export { button, field, select, opts };

// Valid legacy aliases need a real selected option. Otherwise a browser
// silently saves the first item when the author edits only the description.
const withCurrent = (items,ref) => !ref || items.some(([id])=>id===ref)
  ? items : [[ref,'已导入 · '+ref], ...items];

export function valuesForm(template, values = {}, defaults = {}) {
  return visibleFields(template, { ...defaults, ...values }).map(f => {
    const value = Object.hasOwn(values, f.id) ? values[f.id] : (defaults[f.id] ?? f.default);
    const name = f.label + (f.required ? ' *' : '');
    const key = 'value:' + f.id;
    if (f.type === 'select' || f.type === 'boolean') {
      const choices = f.type === 'boolean' ? [['true', '是'], ['false', '否']] : f.options.map(x => [x, x]);
      return select(name, key, [['', '沿用默认值'], ...choices], value);
    }
    return field(name, key, value, f.type);
  }).join('');
}

export function setFieldValue(template, values, input) {
  const id = input.dataset.field.slice(6);
  const f = template.fields.find(f => f.id === id);
  if (!input.value && f.type !== 'text') delete values[id];
  else values[id] = f.type === 'number' ? input.valueAsNumber : f.type === 'boolean' ? input.value === 'true' : input.value;
}

export function passiveFields(root, service, actor, original, update, customOnly = false) {
  const { source, when, changes } = service.fresh();
  let custom = original && !original.ref ? structuredClone(original) : { source, when, changes };
  let ref = original?.ref, search = '';
  const catalog = service.pack.builtIn.catalog();
  const list = () => catalog.filter(c => (c.name + ' ' + c.ref).toLowerCase().includes(search.toLowerCase()));
  const read = () => ref !== undefined ? { ref } : structuredClone(custom);
  function render() {
    root.innerHTML = (customOnly ? '' : select('被动类型', 'kind', [['custom','自定义修正'],['builtin','内置专长或特质']], ref === undefined ? 'custom' : 'builtin')) +
      (ref !== undefined ? field('搜索', 'search', search, 'search') +
        select('特性', 'ref', withCurrent(list().map(c => [c.ref, c.name + ' · ' + (automationLabels[c.automation] || '按规则判定')]), ref), ref) :
        `<div class="rc-pair">${select('来源', 'source', Object.entries(service.sources), custom.source)}
          ${select('生效条件', 'when', Object.entries(service.conditions), custom.when)}</div>
        ${custom.changes.map((m,i) => `<div class="rc-change" data-change="${i}">
          ${select('影响属性', 'target', service.targets(actor), m.target)}
          ${field('数值', 'value', m.value, 'number')}
          ${select('加值类型', 'bonusType', service.bonuses(m.target), m.bonusType)}
          ${custom.changes.length > 1 ? button('minus','移除') : ''}
        </div>`).join('')}
        ${custom.changes.length < 6 ? button('plus','＋ 修正') : ''}`);
  }
  root.oninput = event => {
    const el = event.target, key = el.dataset.field, value = el.value;
    if (key === 'search') {
      search = value;
      const results = list();
      ref = results[0]?.ref || '';
      root.querySelector('[data-field=ref]').innerHTML = opts(results.map(c => [c.ref, c.name]), ref);
    } else if (key === 'kind') {
      ref = value === 'custom' ? undefined : list()[0]?.ref || '';
      render();
    } else if (key === 'ref') ref = value;
    else if (key === 'source' || key === 'when') custom[key] = value;
    else {
      const row = custom.changes[Number(el.closest('[data-change]').dataset.change)];
      row[key] = key === 'value' ? el.valueAsNumber : value;
      if (key === 'target') {
        if (!service.bonuses(value).some(([k]) => k === row.bonusType)) row.bonusType = 'untyped';
        render();
      }
    }
    update();
  };
  root.onclick = e => {
    if (e.target.dataset.rc === 'plus') custom.changes.push(service.nextChange(custom.when));
    else if (e.target.dataset.rc === 'minus') custom.changes.splice(Number(e.target.closest('[data-change]').dataset.change), 1);
    else return;
    render();
    update();
  };
  render();
  return read;
}

export function moduleFields(root, ruleset, actor, keys, modules, update) {
  const service = ruleset.actor.ruleCards;
  const reads = new Map();
  root.innerHTML = keys.map(k => `<section class="rc-stack rc-panel" data-function="${k}"></section>`).join('');
  for (const key of keys) {
    const box = root.querySelector('[data-function="' + key + '"]');
    const part = modules?.[key];
    if (key === 'check') {
      box.innerHTML = select('检定技能', 'check', withCurrent(ruleset.actor.cardLibrary.checks(),part?.ref),part?.ref);
      box.oninput = update;
      reads.set(key, () => ({ ref: box.querySelector('select').value }));
    } else if (key === 'passive') reads.set(key, passiveFields(box, service, actor, part, update));
    else {
      const active = service.pack.active;
      const types = Object.entries(active.types).filter(([k]) => k !== 'spell');
      const initial = key === 'spell' ? 'spell' : part?.type || 'ability';
      box.innerHTML = (key === 'spell'
        ? select('学习方式','learn',[['','仅关联动作'],['yes','同时登记到所选施法来源，不自动准备']],part?.learn ? 'yes' : '')
        : select('主动类型', 'action', types, initial)) + '<div class="rc-stack" data-current></div>';
      const learn = box.querySelector('[data-field=learn]');
      if (learn) learn.oninput = update;
      function bind(type) {
        const host = box.ownerDocument.createElement('div');
        host.className = 'rc-stack';
        box.querySelector('[data-current]').replaceChildren(host);
        const form = createActiveCardForm(host, active, actor, { onChange: update, definition: true, ruleset });
        if (type === 'ability' && part?.type !== type) form.selectLayer(true);
        else form.show({ mode: 'active', type, ...(part && (key === 'spell' || part.type === type) ?
          (key === 'spell' ? { ref:part.ref } : structuredClone(part)) : { ref: active.catalog(type)[0]?.ref || '' }) });
        reads.set(key, () => {
          const { mode, id, name, castingSourceId, ...payload } = form.get();
          return key === 'spell' ? { ref:payload.ref, ...((learn.value || part?.learn === false) && {learn:Boolean(learn.value)}) } : structuredClone(payload);
        });
      }
      bind(initial);
      const menu = box.querySelector('[data-field=action]');
      if (menu) menu.oninput = () => { bind(menu.value); update(); };
    }
  }
  return () => Object.fromEntries([...reads].map(([k, read]) => [k, read()]));
}
