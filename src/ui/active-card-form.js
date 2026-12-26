import { escapeHtml as esc } from './html.js';
import { ACTION_SAVE_LABELS, ACTION_TARGETING_LABELS, ACTION_TRIGGER_LABELS } from '../actions/ui/io.js';

export const automationLabels = { automatic: '自动结算', assisted: '辅助结算', manual: '待做 · GM 裁定' };
const presetLabels = { effect: '数值或状态', helper: '仅检定、范围或计时' };
const attacks = { melee: '近战', ranged: '远程', touch: '接触', ranged_touch: '远程接触' };
const checks = { attack: '攻击检定', save: '目标豁免', none: '直接生效' };
const presets = {
  strike: '攻击附带状态',
  blast: '范围伤害',
  heal: '单体治疗',
  guard: '赋予被动',
  buff: '施加状态',
  cleanse: '解除状态',
};
const opts = (items, current) =>
  (Array.isArray(items) ? items : Object.entries(items))
    .map(([id, label]) => `<option value="${esc(id)}"${id === current ? ' selected' : ''}>${esc(label)}</option>`)
    .join('');
const select = (label, key, items, value, disabled = false) =>
  `<label>${esc(label)}<select data-ac="${key}"${disabled ? ' disabled' : ''}>${opts(items, value)}</select></label>`;
const amount = (label, key, value, step = '1') =>
  `<label>${label}<input type="number" data-ac="${key}" step="${step}" value="${Number.isFinite(value) ? value : ''}"></label>`;
const toggle = (label, key, value) =>
  `<label class="rc-toggle"><input type="checkbox" data-ac="${key}"${value ? ' checked' : ''}>${label}</label>`;
const text = (label, key, value) =>
  `<label>${label}<input data-ac="${key}" maxlength="60" autocomplete="off" value="${esc(value)}"></label>`;
const newId = () =>
  'rc-' + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
const defaultCheck = (kind) =>
  kind === 'attack'
    ? { kind, attackType: 'melee', bonus: 0, critThreatMin: 20, critMultiplier: 2 }
    : kind === 'save'
      ? { kind, dc: 15, saveAbility: 'ref', saveOutcome: 'half' }
      : { kind };
const target = (mode, ally = false) => ({
  mode,
  ...(mode !== 'self' && { includeSelf: ally, includeAllies: ally }),
  ...(['circle', 'cone', 'rect', 'line'].includes(mode) && { sizeMeters: 3 }),
  ...(mode === 'cone' && { angleDeg: 90 }),
  ...(['line', 'rect'].includes(mode) && { widthMeters: 1.5 }),
  ...(mode === 'multi' && { maxTargets: 3 }),
});
const triggers = (kind) => (kind === 'attack' ? ['onHit', 'onCrit'] : kind === 'save' ? ['onSaveFail'] : ['always']);
const defaultDamage = (kind, damageType) => ({ formula: '1d6', damageType, multiplyOnCrit: kind === 'attack' });
const status = (id, kind, remove = false) => ({
  statusId: id,
  trigger: triggers(kind)[0],
  ...(!remove && { rounds: 1 }),
});

const modifier = (kind, defaults) => ({ trigger: triggers(kind)[0], rounds: 3, changes: [{ ...defaults.modifier }] });

function ability(template, defaults, id = newId()) {
  const base = {
    mode: 'active',
    type: 'ability',
    id,
    name: presets[template],
    rangeMeters: 1.5,
    targeting: target('single', true),
    check: defaultCheck('none'),
  };
  if (template === 'guard') return { ...base, name: '护佑', effects: { modifier: modifier('none', defaults) } };
  if (template === 'heal') return { ...base, effects: { healing: '1d8+1' } };
  if (template === 'buff') return { ...base, effects: { applyStatuses: [status(defaults.buff, 'none')] } };
  if (template === 'cleanse')
    return { ...base, effects: { removeStatuses: [status(defaults.condition, 'none', true)] } };
  if (template === 'blast')
    return {
      ...base,
      rangeMeters: 9,
      targeting: target('circle'),
      check: defaultCheck('save'),
      effects: { damage: [defaultDamage('save', defaults.area)] },
    };
  return {
    ...base,
    targeting: target('single'),
    check: defaultCheck('attack'),
    effects: {
      damage: [defaultDamage('attack', defaults.damage)],
      applyStatuses: [status(defaults.condition, 'attack')],
    },
  };
}

export function grantedAbility(service,{name,when,changes,itemId}) {
  if (itemId || !changes.every(m => service.modifierTargets.some(([id]) => id === m.target)))
    throw new Error('个人技能或绑定物品无法复制给其他角色');
  const {mode,id,name:ignored,...active} = ability('guard',service.defaults);
  Object.assign(active.effects.modifier,{name,when,changes:structuredClone(changes)});
  return active;
}

export function createActiveCardForm(root, service, actor, { original, onChange, definition = false, ruleset }) {
  const { defaults } = service;
  const { layout, hud } = ruleset?.ui || {};
  const aliases = layout?.aliases || {};
  const modes = hud?.targetModes || Object.keys(ACTION_TARGETING_LABELS);
  const kinds = hud?.checkKinds || Object.keys(checks);
  const templatesForRule = Object.entries(presets).filter(([id]) =>
    kinds.includes(id === 'strike' ? 'attack' : id === 'blast' ? 'save' : 'none'));
  const allowed = (labels, ids, current) => Object.entries(labels).filter(([id]) => ids.includes(id) || id === current);
  function fresh(key, id) {
    const next = ability(key, defaults, id);
    if (!modes.includes(next.targeting.mode) && modes.length) {
      next.targeting = target(modes[0], !!next.effects.healing);
      if (modes[0] === 'self') next.rangeMeters = 0;
    }
    return next;
  }
  const builtinTypes = Object.entries(service.types).filter(([id]) => id !== 'ability');
  const choices = service.passiveChoices?.(actor) || [];
  const copyPassive = ({ name, when, changes }) => ({ name, when, changes: structuredClone(changes) });
  const duration = (path, rounds) => `<div class="rc-duration-field">
    ${select('持续方式', path + 'durationMode', { timed: '按战斗轮计时', indefinite: '直到解除' }, rounds === null ? 'indefinite' : 'timed')}
    ${rounds === null ? '' : amount('持续轮数', path + 'rounds', rounds)}</div>`;
  let card,
    lastBuiltin,
    query = '',
    filter = '',
    template = '';
  const lists = new Map();
  const drawer = (type) => {
    if (!lists.has(type)) lists.set(type, service.catalog(type));
    return lists.get(type);
  };
  const el = (key) => root.querySelector(`[data-ac="${key}"]`);
  const fields = (key) => root.querySelector(`[data-ac-part="${key}"]`);
  const templates = new Map();
  function choose(type) {
    if (card && card.type !== 'ability') lastBuiltin = card.type;
    if (card) templates.set(card.type, { card, template });
    if (type === 'ability' && (!modes.length || !templatesForRule.length)) {
      card = null;
      root.textContent = '当前规则未声明可制作的目标或判定方式';
      return;
    }
    query = '';
    filter = '';
    template = templates.get(type)?.template || (type === 'ability' ? templatesForRule[0]?.[0] : '');
    card =
      templates.get(type)?.card ||
      (type === 'ability' ? fresh(template) : { mode: 'active', type, ref: drawer(type)[0]?.ref || '' });
    render();
  }
  function options(keep) {
    const matches = drawer(card.type).filter(
      (item) =>
        (!filter || item.automation === filter || item.preset === filter) &&
        (!query || (item.name + ' ' + item.ref).toLowerCase().includes(query.toLowerCase()))
    );
    // Old sheets can carry valid preset aliases outside the current index.
    // Preserve the imported reference until the user explicitly picks a new one.
    if (keep && card.ref && !matches.some((m) => m.ref === card.ref)) {
      matches.unshift({ ref: card.ref, name: '已导入 · ' + card.ref });
    }
    if (!keep || !card.ref) {
      card.ref = matches[0]?.ref || '';
      delete card.castingSourceId;
    }
    const subset = matches.slice(0, 200);
    if (card.ref && !subset.some((m) => m.ref === card.ref)) subset.push(matches.find((m) => m.ref === card.ref));
    el('ref').innerHTML = opts(
      subset.map((i) => [
        i.ref,
        i.name +
          (i.automation ? ' · ' + automationLabels[i.automation] : '') +
          (presetLabels[i.preset] && i.automation === 'assisted' ? ' · ' + presetLabels[i.preset] : ''),
      ]),
      card.ref
    );
    el('ref').disabled = !matches.length;
    fields('count').textContent = matches.length
      ? `共 ${matches.length} 项${matches.length > 200 ? '，先显示前 200 项，可继续搜索' : ''}`
      : '没有匹配项，请换个关键词';
    sources();
  }
  function sources() {
    if (card.type !== 'spell' || definition) return;
    const choices = service.spellSources(actor, card.ref);
    fields('source').innerHTML = !choices.length
      ? ''
      : select(
          '登记到施法职业',
          'castingSourceId',
          [
            ['', choices.length === 1 ? choices[0].name + '（自动匹配）' : '仅添加动作，稍后登记'],
            ...(choices.length === 1 && !card.castingSourceId ? [] : choices.map((s) => [s.id, s.name])),
          ],
          card.castingSourceId || ''
        );
  }
  function effectRows() {
    const { effects: e, check: c } = card;
    const control = (key, i) =>
      `<button type="button" data-ac-remove="${key}" data-n="${i}" aria-label="删除效果 ${i + 1}">×</button>`;
    const add = (key, label) => `<button type="button" data-ac-add="${key}">＋ ${label}</button>`;
    const damage = (e.damage || [])
      .map(
        (d, i) => `<div class="rc-effect">
      ${text('伤害骰或数值', 'effects.damage.' + i + '.formula', d.formula)}
      ${select(
        '伤害类型',
        'effects.damage.' + i + '.damageType',
        service.elements.map((s) => [s, s]),
        d.damageType
      )}
      ${control('damage', i)}
      ${c.kind === 'attack' ? toggle('重击时倍增', 'effects.damage.' + i + '.multiplyOnCrit', d.multiplyOnCrit) : ''}
    </div>`
      )
      .join('');
    const statuses = ['applyStatuses', 'removeStatuses']
      .map((k) =>
        (e[k] || [])
          .map((s, i) => {
            const prefix = 'effects.' + k + '.' + i + '.';
            const apply = k === 'applyStatuses';
            return `<div class="rc-effect${apply ? ' rc-duration' : ''}">
        ${select(apply ? '附加状态' : '解除状态', prefix + 'statusId', service.statuses, s.statusId)}
        ${select(
          '触发时机',
          prefix + 'trigger',
          triggers(c.kind).map((t) => [t, ACTION_TRIGGER_LABELS[t]]),
          s.trigger
        )}
        ${apply ? duration(prefix, s.rounds) : ''}${control(k, i)}
      </div>`;
          })
          .join('')
      )
      .join('');
    const mod = e.modifier;
    const timed = mod
      ? `<div class="rc-stack rc-timed">
      <div class="rc-row"><strong>赋予被动</strong>${control('modifier', 0)}</div>
      ${choices.length ? select('复用已保存的被动', 'passiveCopy', [['', '保留当前设置'], ...choices.map((p, i) => [String(i), p.name + ' · ' + service.conditions[p.when]])], '') : ''}
      <div class="rc-pair">
        <label>被动名称<input data-ac="effects.modifier.name" maxlength="36" autocomplete="off" value="${esc(mod.name || '')}" placeholder="默认与技能同名"></label>
        ${select('被动生效条件', 'effects.modifier.when', service.conditions, mod.when || 'always')}
      </div>
      <div class="rc-pair">${select(
        '触发时机',
        'effects.modifier.trigger',
        triggers(c.kind).map((t) => [t, ACTION_TRIGGER_LABELS[t]]),
        mod.trigger
      )}
        ${duration('effects.modifier.', mod.rounds)}</div>
      ${select(
        '被动赋予谁',
        'effects.modifier.recipient',
        [
          ['target', '生效的目标'],
          ['caster', '施放者自己（每次施放至多一次）'],
        ],
        mod.recipient || 'target'
      )}
      <span class="rc-small">复制的被动随技能保存，之后可独立调整。持续轮数仅在战斗中扣减。</span>
      ${mod.changes
        .map((change, i) => {
          const path = 'effects.modifier.changes.' + i + '.';
          return `<div class="rc-change">
          ${select('影响属性', path + 'target', service.modifierTargets, change.target)}
          ${amount('数值', path + 'value', change.value)}
          ${select('加值类型', path + 'bonusType', service.bonuses(change.target), change.bonusType)}
          ${mod.changes.length > 1 ? control('change', i) : ''}
        </div>`;
        })
        .join('')}
      ${mod.changes.length < 6 ? add('change', '一项属性') : ''}
    </div>`
      : '';
    return `<div class="rc-panel rc-stack">
      ${mod || statuses ? '<span class="rc-small">只有参战时才扣轮数。战斗外持续生效，GM 可随时解除。</span>' : ''}
      ${damage}${e.healing !== undefined ? `<div class="rc-row"><div class="rc-trigger">${text('治疗骰或数值', 'effects.healing', e.healing)}</div>${control('healing', 0)}</div>` : ''}
      ${statuses}${timed}<div class="rc-buttons">
        ${e.healing === undefined && (e.damage?.length || 0) < 12 ? add('damage', '伤害') : ''}
        ${!e.damage && e.healing === undefined && c.kind === 'none' ? add('healing', '治疗') : ''}
        ${!mod && (e.applyStatuses?.length || 0) < 12 ? add('modifier', '赋予被动') : ''}
        ${(e.applyStatuses?.length || 0) < (mod ? 11 : 12) ? add('applyStatuses', '状态') : ''}
        ${(e.removeStatuses?.length || 0) < 12 ? add('removeStatuses', '解除') : ''}
      </div></div>`;
  }
  function scalingFields() {
    const targets = Object.entries(service.scalingLabels).filter(([key]) =>
      key === 'dc' ? card.check.kind === 'save' : !!card.effects[key]
    );
    if (card.scaling) {
      for (const key of Object.keys(card.scaling)) {
        if (!targets.some(([name]) => name === key)) delete card.scaling[key];
      }
      if (!Object.keys(card.scaling).length) delete card.scaling;
    }
    if (!targets.length) return '';
    const fields = targets.map(([key, label]) => {
      const row = card.scaling?.[key] || {};
      const path = 'scale.' + key + '.';
      return `<div class="rc-scale rc-stack"><strong>${label}</strong>
        <div class="rc-pair">
          ${select('属性调整值', path + 'ability', [['', '不加'], ...Object.entries(service.scalingAbilities)], row.ability || '')}
          ${select('等级加值', path + 'level', [['', '不加'], ...Object.entries(service.scalingLevels)], row.level || '')}
        </div>
        ${row.level ? amount('等级加值上限（留空不限）', path + 'levelCap', row.levelCap) : ''}
        ${key !== 'dc' ? toggle('按等级追加骰子', path + 'addDice', row.dice) : ''}
        ${
          row.dice
            ? `<div class="rc-dice">
          ${amount('每几级加一颗', path + 'dice.perLevels', row.dice.perLevels)}
          ${amount('骰子面数', path + 'dice.sides', row.dice.sides)}
          ${amount('最多追加几颗', path + 'dice.maxDice', row.dice.maxDice)}
        </div><span class="rc-small">只计算完整的等级段。仅使用追加骰子时，上方基础值填 0。</span>`
            : ''
        }
      </div>`;
    });
    return `<details class="rc-panel" data-scaling ${card.scaling ? 'open' : ''}>
      <summary>跟随属性与等级（可选）</summary>
      <div class="rc-stack"><span class="rc-small">施放时读取使用者的当前数值，加到上面填写的基础值上。</span>
      ${fields.join('')}</div></details>`;
  }
  function abilityFields() {
    const { targeting: t, check: c, cost } = card;
    const pools = service.resources(actor);
    const resources = !layout ? pools : !ruleset.capabilities?.resources ? [] :
      layout.resources.filter(item => pools.some(row => row.id === item.id)).map(item => ({id:item.id,name:item.label}));
    const bind = definition && !layout;
    const unmatched = cost && !resources.some(r=>r.id===cost.resourceId);
    return `<div class="rc-pair">
      ${definition ? '' : text('技能名称', 'name', card.name)}
      ${select('套用模板', 'template', [['', '保留当前设置'], ...templatesForRule], template)}
    </div>
    <div class="rc-pair">
      ${select(aliases.target || '目标', 'targeting.mode', allowed(ACTION_TARGETING_LABELS,modes,t.mode), t.mode)}
      ${t.mode === 'self' ? '' : amount('距离（米）', 'rangeMeters', card.rangeMeters, 'any')}
      ${t.maxTargets != null ? amount('最多目标数', 'targeting.maxTargets', t.maxTargets) : ''}
      ${t.sizeMeters != null ? amount(t.mode === 'circle' ? '半径（米）' : '长度（米）', 'targeting.sizeMeters', t.sizeMeters, 'any') : ''}
      ${t.widthMeters != null ? amount('宽度（米）', 'targeting.widthMeters', t.widthMeters, 'any') : ''}
      ${t.angleDeg != null ? amount('角度（度）', 'targeting.angleDeg', t.angleDeg) : ''}
    </div>
    ${t.mode === 'self' ? '' : `<div class="rc-buttons">${toggle('包含友方', 'targeting.includeAllies', t.includeAllies)}${toggle('包含自己', 'targeting.includeSelf', t.includeSelf)}</div>`}
    <div class="rc-pair">
      ${select(aliases.check || '判定方式', 'check.kind', allowed(checks,kinds,c.kind), c.kind)}
      ${
        c.kind === 'attack'
          ? select('攻击类型', 'check.attackType', attacks, c.attackType) +
            amount('额外命中修正', 'check.bonus', c.bonus) +
            `<div class="rc-pair">${amount('威胁起点', 'check.critThreatMin', c.critThreatMin)}${amount('倍率', 'check.critMultiplier', c.critMultiplier)}</div>`
          : c.kind === 'save'
            ? select('豁免类型', 'check.saveAbility', ACTION_SAVE_LABELS, c.saveAbility) +
              amount('难度 DC', 'check.dc', c.dc) +
              select('豁免成功', 'check.saveOutcome', { half: '伤害减半', negates: '效果无效' }, c.saveOutcome)
            : ''
      }
    </div>
    ${effectRows()}
    ${scalingFields()}
    ${
      bind || resources.length || cost
        ? `<div class="rc-pair">
      ${select(
        aliases.resource || '消耗角色资源',
        'resource',
        [
          ['', '无消耗'],
          ...resources.map((r) => [r.id, r.name]),
          ...(bind ? [['@bind', '按编号指定，学习时核对']] : []),
          ...(!bind && unmatched
            ? [[cost.resourceId, '缺少 · ' + cost.resourceId]]
            : []),
        ],
        bind && unmatched ? '@bind' : cost?.resourceId || ''
      )}
      ${cost ? amount('每次消耗', 'cost.amount', cost.amount) : ''}
      ${bind && unmatched ? text('卡包资源编号', 'cost.resourceId', cost.resourceId) : ''}
    </div>`
        : ''
    }`;
  }
  function render() {
    root.innerHTML =
      (card.type === 'ability' || definition ? '' : select('动作类型', 'type', builtinTypes, card.type, !!original)) +
      (card.type === 'ability'
        ? abilityFields()
        : `<div class="rc-stack rc-panel">
        <div class="${card.type === 'spell' ? 'rc-pair' : ''}">
          <label>搜索内置规则<input type="search" data-ac="search" autocomplete="off" placeholder="输入名称或 ID" value="${esc(query)}"></label>
          ${card.type === 'spell' ? select('结算方式', 'filter', { '': '全部', ...presetLabels, ...automationLabels }, filter) : ''}
        </div>
        ${select('选择' + service.types[card.type], 'ref', [], '')}
        <span data-ac-part="count" class="rc-small"></span>
        <div data-ac-part="source"></div></div>`);
    if (card.type !== 'ability') options(true);
  }
  root.addEventListener('input', (e) => {
    const input = e.target;
    const key = input.dataset.ac;
    if (!key) return;
    const value =
      input.type === 'number' ? input.valueAsNumber : input.type === 'checkbox' ? input.checked : input.value;
    if (key === 'type') choose(value);
    else if (key === 'passiveCopy') {
      if (value !== '') Object.assign(card.effects.modifier, copyPassive(choices[Number(value)]));
      render();
    } else if (key === 'filter' || key === 'search') {
      if (key === 'filter') filter = value;
      else query = value.trim();
      options(false);
    } else if (key === 'ref') {
      card.ref = value;
      delete card.castingSourceId;
      sources();
    } else if (key === 'castingSourceId') {
      if (value) card.castingSourceId = value;
      else delete card.castingSourceId;
    } else if (key === 'template') {
      template = value;
      if (value) {
        card = fresh(value, card.id);
        render();
      }
    } else if (key.startsWith('scale.')) {
      const [, target, field, sub] = key.split('.');
      const scaling = (card.scaling ||= {});
      const row = (scaling[target] ||= {});
      if (field === 'addDice') {
        if (value) row.dice = { perLevels: 1, sides: 6, maxDice: 10 };
        else delete row.dice;
      } else if (field === 'dice') row.dice[sub] = value;
      else if (input.value) row[field] = value;
      else delete row[field];
      if (field === 'level' && !value) delete row.levelCap;
      if (!Object.keys(row).length) delete scaling[target];
      if (!Object.keys(scaling).length) delete card.scaling;
      if (field === 'addDice' || field === 'level') {
        render();
        root.querySelector('[data-scaling]').open = true;
        el(key)?.focus({ preventScroll: true });
      }
    } else if (key === 'resource') {
      if (value) card.cost = { type: 'resource', resourceId: definition && value==='@bind' ? '' : value,
        amount: card.cost?.amount ?? 1 };
      else delete card.cost;
      render();
    } else if (key === 'targeting.mode') {
      card.targeting = target(value, !!card.effects.healing);
      card.rangeMeters = value === 'self' ? 0 : card.rangeMeters || 1.5;
      render();
    } else if (key === 'check.kind') {
      if (card.effects.healing !== undefined && value !== 'none') {
        input.value = 'none';
        return onChange('治疗技能无需判定。请先移除治疗效果。');
      }
      card.check = defaultCheck(value);
      if (value === 'save' && !card.effects.damage) card.check.saveOutcome = 'negates';
      for (const op of [...(card.effects.applyStatuses || []), ...(card.effects.removeStatuses || [])])
        op.trigger = triggers(value)[0];
      if (card.effects.modifier) card.effects.modifier.trigger = triggers(value)[0];
      for (const d of card.effects.damage || []) d.multiplyOnCrit = value === 'attack';
      render();
    } else {
      // Paths come only from controls rendered above, never from a JSON field.
      const path = key.split('.');
      const last = path.pop();
      const parent = path.reduce((v, k) => v[k], card);
      if (last === 'durationMode') {
        parent.rounds = value === 'indefinite' ? null : 3;
        render();
      } else if (last === 'name' && parent === card.effects.modifier && !value.trim()) delete parent.name;
      else parent[last] = value;
      if (last === 'target') {
        if (!service.bonuses(value).some(([k]) => k === parent.bonusType)) parent.bonusType = 'untyped';
        render();
      }
    }
    onChange();
  });
  root.addEventListener('click', (e) => {
    const { acAdd, acRemove, n } = e.target.dataset;
    if (!acAdd && !acRemove) return;
    const effects = card.effects;
    if (acRemove === 'modifier') delete effects.modifier;
    else if (acRemove === 'change') effects.modifier.changes.splice(Number(n), 1);
    else if (acAdd === 'modifier') effects.modifier = modifier(card.check.kind, defaults);
    else if (acAdd === 'change') effects.modifier.changes.push({ ...defaults.modifier });
    else if (acRemove) {
      if (acRemove !== 'healing') effects[acRemove].splice(Number(n), 1);
      if (!effects[acRemove].length || acRemove === 'healing') delete effects[acRemove];
      if (!effects.damage && card.check.kind === 'save') card.check.saveOutcome = 'negates';
    } else if (acAdd === 'healing') effects.healing = '1d8';
    else {
      const kind = card.check.kind;
      (effects[acAdd] ||= []).push(
        acAdd === 'damage'
          ? defaultDamage(kind, defaults.damage)
          : status(defaults.condition, kind, acAdd === 'removeStatuses')
      );
    }
    render();
    onChange();
  });
  return {
    get() {
      if (!card) throw new Error(root.textContent || '请选择主动类型');
      return card;
    },
    selectLayer(custom) {
      if (!card || (card.type === 'ability') !== custom)
        choose(custom ? 'ability' : lastBuiltin || builtinTypes[0][0]);
    },
    show(entry) {
      if (entry) {
        card = structuredClone(entry);
        query = filter = template = '';
        render();
      } else if (!card) choose(Object.keys(service.types)[0]);
    },
  };
}
