import { MAX_TEMPORARY_COST } from '../../actions/attack-temporary-cost.js';
import { contentImageAttributes } from '../../content/references.js';
import { templatePortraitUrl } from '../rule-icon-url.js';
import { esc, icon, button } from './dialog.js';
import { art } from './view.js';

const signed = n => n > 0 ? '+' + n : String(n);
const pretty = formula => esc(String(formula || '—').replace(/(\d)([+-])(?=\d)/g, (_,d,op) => `${d} ${op === '+' ? '+' : '−'} `));
const attackConfig = m => m.ruleset.catalogue.compendium.battle?.attack || {};
const label = (name, subtitle) => `<span class="ba-copy"><b>${esc(name)}</b><small>${esc(subtitle)}</small></span>`;
const personName = (token, actor) => token?.name || actor?.name || '目标';
const atkButton = (action, title, symbol, css = 'bd-plain', text = '') =>
  button(`data-attack="${action}" class="${css}"`, title, symbol, text);

function portrait(m, self) {
  const token = self ? m.ctx.token : m.target;
  const actor = self ? m.ctx.actor : m.defender;
  const src = token && (token.texture?.src || token.img || self && m.ctx.derived.form?.avatarDataUrl ||
    actor?.img || actor?.prototypeToken?.texture?.src || actor && templatePortraitUrl(actor, m.ruleset));
  const fallback = token ? esc(personName(token, actor).slice(0, 1)) : icon('crosshair', 21);
  return `<span class="ba-face${self || m.ally ? ' is-friendly' : token ? ' is-foe' : ''}">
    ${src ? `<img alt="" draggable="false" ${contentImageAttributes(src, esc)}>` : fallback}</span>`;
}

function targetButton(m, compact = false) {
  const name = m.target ? personName(m.target, m.defender) : '选择目标';
  const sub = m.target ? (compact ? `距离 ${m.distance}` : m.ally ? '友方目标' : '敌对目标') : '在地图上点选';
  return `<button type="button" data-attack="target" title="在地图上${m.target ? '更换' : '选择'}目标" class="ba-target${m.ally ? ' is-friendly' : m.target ? ' is-foe' : ''}">
    ${portrait(m, false)}${label(name, sub)}${icon('chevron-down', 14)}</button>`;
}

function versus(m) {
  const { token, actor, derived } = m.ctx;
  const { className, level } = actor.system.identity || {};
  const sub = derived.form?.name || [className || actor.system.classes?.[0]?.name, level && level + ' 级'].filter(Boolean).join(' · ') || '攻击者';
  return `<div class="ba-duel">
    <div class="ba-source">${portrait(m, true)}${label(personName(token, actor), sub)}</div>
    <div class="ba-distance"><div>${icon('swords', 21)}</div>${esc(m.distance || (m.range ? '射程 ' + m.range : '待选目标'))}</div>
    ${targetButton(m)}
  </div>`;
}

function equipment(m, row, size) {
  if (!row) return icon('swords', size * .7);
  const { item, action } = row;
  const key = item?.id || action.id;
  const id = m.ruleset.catalogue.compendium.canonicalId?.(key) || key;
  return art({ artId: id, name: action.name, item: action, icon: item?.icon || action.icon,
    category: item ? 'items' : 'actions' }, m.ruleset, size);
}

function choice(m) {
  const { weapon, attack, damage, blocked, targetError } = m;
  const bonus = attack?.total != null ? '命中 ' + signed(attack.total) : attack?.formula;
  const summary = blocked || m.turn?.warning || [bonus, damage.length && '伤害 ' + damage.map(d => d.formula).join(' + ')].filter(Boolean).join('　');
  const options = m.weapons.slice(0, 3).map(row => equipment(m, row, 32)).join('');
  const top = (symbol, name, hint) => `<span class="ba-cover"><span class="ba-symbol">${icon(symbol, 27)}</span>${label(name,hint)}${icon('arrow-out', 19)}</span>`;
  return `${versus(m)}<div class="ba-modes">
    <button type="button" data-attack="quick" ${blocked || targetError ? 'disabled' : ''}>
      ${top('bolt', '快速攻击', m.review ? '按当前配置提交审批' : '直接按当前配置结算')}
      <span class="ba-summary">${equipment(m, weapon, 36)}${label(weapon?.action.name || '未配置武器', summary)}</span>
    </button>
    <button type="button" data-attack="custom">
      ${top('sliders', '自定义攻击', '调整本次攻击使用的规则')}
      <span class="ba-summary"><span class="ba-stack">${options || icon('swords', 28)}</span>
        ${label(m.cards.length ? '武器与修正' : '攻击方式与修正', m.cards.length ? '选择武器、专长和战斗情境' : '选择攻击方式和临时修正')}</span>
    </button>
  </div>`;
}

function select(field, title, options, current, disabledReason = '') {
  if (!options?.length) return '';
  const option = (o, i) => `<option value="${esc(o.value)}"${(current ?? options[0].value) === o.value ? ' selected' : ''}
    ${disabledReason && i === 1 ? `disabled title="${esc(disabledReason)}"` : ''}>${esc(o.label)}</option>`;
  return `<label class="ba-select">${esc(title)}<select data-attack-field="${field}" ${disabledReason ? `title="${esc(disabledReason)}"` : ''}>${options.map(option).join('')}</select></label>`;
}

function weaponSection(m, d) {
  const config = attackConfig(m);
  const extraCount = Math.max(0, m.weapons.length - 3);
  const more = extraCount ? `<button type="button" class="bd-plain" data-attack="weapons" aria-expanded="${d.expandWeapons}">
      ${d.expandWeapons ? '收起' : '更多武器 ' + extraCount}${icon(d.expandWeapons ? 'chevron-up' : 'chevron-down',15)}</button>` : '';
  const options = d.expandWeapons ? m.weapons : m.weapons.slice(0, 3);
  if (m.weapon && !options.includes(m.weapon)) options[2] = m.weapon;
  const controls = options.map(row => {
    const { name, check, effects } = row.action;
    const selected = row.ref === m.weapon?.ref;
    const type = row.ref === 'unarmed' ? '徒手' : check.attackType?.startsWith('ranged') ? '远程' : '近战';
    const damageType = effects.damage[0]?.damageType;
    const hint = row.ref === 'unarmed' && !row.primary && damageType ? damageType :
      [...new Set([row.primary ? '默认' : type, damageType || type])].join(' · ');
    return `<button type="button" data-attack-weapon="${esc(row.ref)}" aria-pressed="${selected}" title="${esc(name)}">
      ${equipment(m, row, 37)}${label(name, hint)}${selected ? icon('circle-check', 15) : ''}</button>`;
  }).join('');
  const actionOptions = [{ value: 'single', label: '单次攻击' }, { value: 'full', label: '全回合攻击' },
    ...(m.followOptions || []).map(option => ({ value: 'follow:' + option.id, label: option.label }))];
  const sequence = d.followMode ? 'follow:' + d.followMode : d.fullAttack ? 'full' : 'single';
  const { hand, weaponDamageType, mounted, offhandActionId } = d.modifiers;
  const extra = d.fullAttack && m.offhands?.length && (!hand || hand === 'main')
    ? select('offhandActionId', '副手武器', [{ value:'', label:'不使用副手' }, ...m.offhands], offhandActionId) : '';
  const damage = m.damageTypes?.length > 1 ? m.damageTypes.map(value => ({ value, label: value })) : [];
  const controlsText = [
    select('hand', '持用方式', m.hands, hand),
    m.fullAttack && select('sequence', '攻击动作', actionOptions, sequence, m.fullAttack.reason),
    select('weaponDamageType', '伤害类型', damage, weaponDamageType),
    select('mounted', '骑乘状态', m.mounted, mounted),
    extra,
  ].filter(Boolean).join('');
  return `<div class="ba-line"><h3>${esc(config.weaponTitle || '本次武器')}</h3><small class="ba-default">保留角色的默认装备</small>${more}</div>
    <div class="ba-weapons">${controls || '当前角色没有可用攻击'}</div>
    ${controlsText ? `<div class="ba-fields">${controlsText}</div>` : ''}
    ${m.follow ? followSection(m) : ''}
    ${!d.fullAttack && m.fullAttack?.reason && !m.blocked ? `<small class="ba-reason">全回合攻击不可用 · ${esc(m.fullAttack.reason)}</small>` : ''}`;
}

function followSection(m) {
  const { target, defender, following, follow } = m;
  const first = target ? personName(target, defender) : '首个目标';
  const later = following.map((row,i) => `<button type="button" data-attack="unfollow" data-index="${i}" title="移除这个目标">
    ${i + 2} · ${esc(row?.name || '不可见')}${icon('x',13)}</button>`).join('');
  const canAdd = target && following.length + 1 < follow.max;
  return `<div class="ba-follow"><span>攻击顺序</span>
    <button type="button" data-attack="target" title="重新选择首个目标及攻击顺序">1 · ${esc(first)}${icon('crosshair',13)}</button>
    ${later}${canAdd ? atkButton('follow', '添加后续目标', 'plus','bd-plain','后续目标') : ''}</div>`;
}

function resourceOverrides(m,d) {
  const { cost,override } = m;
  if (!m.ctx.gm || (!cost && !d.modifiers.resourceCost) || cost?.blocked || d.fullAttack || d.followMode) return '';
  const check = (key,name,active) => `<label><input type="checkbox" data-attack-override="${key}" ${active ? 'checked' : ''}>${name}</label>`;
  const ammo = cost?.type === 'ammo';
  const modified = Object.values(override).some(Boolean) || override.consumeResource === false;
  return `<details class="ba-gm-cost" ${d.costOpen ? 'open' : ''}>
    <summary>${icon('settings',15)}GM 本次消耗${modified ? ' · 已修改' : ''}${icon('chevron-down',14)}</summary>
    <div>${ammo ? `<label>消耗数量<input type="number" min="1" max="99" step="1" data-attack-input="perShotOverride"
      placeholder="${esc(cost.amount)}" value="${esc(d.inputs.perShotOverride)}"></label>` : ''}
      ${check('noCost', '不扣资源', override.consumeResource === false)}
      ${ammo ? check('forceInfiniteAmmo', '无限弹药', override.forceInfiniteAmmo) : ''}
      ${check('forceConsume', '不足时放行', override.forceConsume)}
    </div></details>`;
}

function ruleCard(m, card) {
  const cls = !card.enabled ? ' is-locked' : '';
  const img = card.artId ? art({ artId: card.artId, name: card.name, category: 'features' }, m.ruleset, 36)
    : icon(card.kind === '情境' ? 'users-round' : card.kind === '专长' ? 'award' : card.enabled ? 'swords' : 'shield', 21);
  const hint = card.reason || card.detail;
  return `<button type="button" role="switch" aria-checked="${card.checked}" aria-label="${esc(card.name)}" aria-describedby="ba-rule-${esc(card.key)}"
    data-attack-card="${esc(card.key)}" class="ba-rule${cls}" ${card.enabled ? '' : 'disabled'} title="${esc([card.detail,card.reason].filter(Boolean).join(' · '))}">
    <span class="ba-rule-icon">${img}</span>
    <span class="ba-copy"><span class="ba-rule-name"><b>${esc(card.name)}</b><span class="ba-tag">${esc(card.kind)}</span>
    ${!card.enabled ? icon('lock', 13) : ''}</span><small id="ba-rule-${esc(card.key)}">${esc(hint)}</small></span>
    <span class="ba-switch" aria-hidden="true"></span></button>`;
}

function temporaryPayment(m,d) {
  const options = m.resourceOptions || [];
  const selected = d.modifiers.resourceCost;
  const matches = row => row.id === selected?.resourceId && row.scope === selected.scope;
  const stale = selected && !options.some(matches);
  const available = options.map(row => `<option value="${esc(row.id)}"${matches(row) ? ' selected' : ''}>${esc(row.name)} · ${esc(row.current)} / ${esc(row.max)}</option>`).join('');
  return `<div class="ba-payment">
    <label>关联资源<select data-attack-resource ${options.length || stale ? '' : 'disabled'}>
      ${stale ? '<option selected disabled>原资源已变化</option>' : ''}
      <option value="">${options.length || stale ? '不额外消耗' : '暂无可用资源池'}</option>${available}</select></label>
    ${selected ? `<label>消耗数量<input data-attack-input="amount" type="number" required min="1" max="${MAX_TEMPORARY_COST}" step="1"
        value="${esc(d.inputs.amount ?? selected.amount)}"></label>` : ''}
    <output data-attack-balance>${balance(m)}</output>
  </div>`;
}

function balance(m) {
  const cost = m.temporaryCost;
  if (!cost?.label) return '';
  if (cost.free) return '本次免扣';
  if (!cost.sufficient) return cost.code === 'insufficient_resource' ? `还差 ${esc(cost.totalAmount - cost.current)}` : '无法扣除';
  return `余量 ${esc(cost.current)} → ${esc(cost.afterCurrent)}`;
}

function paymentPreview(m) {
  const cost = m.temporaryCost;
  if (!cost?.label) return '';
  const base = cost.totalAmount - cost.amount;
  const effect = cost.free ? 'GM 本次免扣' : !cost.sufficient ? '无法提交'
    : m.review ? '提交预扣，驳回退还' : '确认时扣除';
  const detail = base ? `武器 ${base} + 临时修正 ${cost.amount}` : '临时修正';
  return `<section class="ba-payment-preview${cost.sufficient ? '' : ' is-short'}">
    <div>${icon('layers',16)}<b>${esc(cost.label)}</b><strong>${cost.free ? '免扣' : '× ' + esc(cost.totalAmount)}</strong></div>
    <div><span>${esc(detail)}</span><b>${balance(m)}</b></div>
    <small>${esc(effect)}${!cost.free && cost.sufficient && cost.deducted < cost.amount ? ' · 临时实际扣除 ' + esc(cost.deducted) : ''}</small>
  </section>`;
}

function temporary(m, d) {
  if (!d.temporary) return '';
  const input = (key, title) => `<label>${title}<input type="number" min="-99" max="99" step="1" placeholder="0"
    data-attack-input="${key}" value="${esc(d.inputs[key] ?? d.modifiers[key])}"></label>`;
  return `<div class="ba-temporary"><div class="ba-adjust-fields">
    <label>修正名称<input type="text" maxlength="60" data-attack-input="label" placeholder="临时修正" value="${esc(d.inputs.label ?? d.modifiers.label)}"></label>
    ${m.pool ? '' : input('checkBonus', '命中')}${input('damageBonus', '伤害')}
    ${atkButton('remove', '移除临时修正', 'x')}</div>${temporaryPayment(m,d)}</div>`;
}

function moreOptions(m,d) {
  const critical = m.criticalFeats;
  const choices = critical?.options?.map(name => `<label><input type="checkbox" data-attack-feat="${esc(name)}"
    ${(d.modifiers.criticalFeats ?? critical.selected)?.includes(name) ? 'checked' : ''}>${esc(name)}</label>`).join('');
  const more = m.cards.filter(c => c.advanced);
  if (!more.length && !choices) return '';
  const count = more.filter(c => c.checked).length + ((d.modifiers.criticalFeats ?? critical?.selected)?.length || 0);
  const render = card => ruleCard(m, card) + (card.key === 'movingOpportunity' && card.checked
    ? `<label class="ba-movement">目标移出第几格<input type="number" data-attack-input="movementSquare" required
         min="1" step="1" value="${esc(d.inputs.movementSquare ?? d.modifiers.movementSquare)}"></label>` : '');
  return `<button type="button" class="ba-more" data-attack="more" aria-expanded="${d.advanced}">
    ${icon(d.advanced ? 'chevron-up' : 'chevron-down', 16)}其他情境与特性${count ? ' · 已选 ' + count : ''}</button>
    ${d.advanced ? more.map(render).join('') + (choices ? `<div class="ba-critical">重击专长（最多 ${critical.max} 项）${choices}</div>` : '') : ''}`;
}

function rulesSection(m, d) {
  if (!m.weapon) return '';
  const add = !d.temporary && !d.fullAttack && !d.followMode ? atkButton('add', '添加临时修正', 'plus', 'bd-plain', '临时修正') : '';
  const cards = m.cards.filter(c => !c.advanced).map(c => ruleCard(m, c)).join('');
  return `<section class="ba-rules">
    <div class="ba-line"><h3>本次规则卡</h3>${add}</div>${temporary(m, d)}
    ${cards || `<div class="ba-rule ba-basis"><span class="ba-rule-icon">${icon('dices',22)}</span>
      ${label(m.pool ? '规则检定' : '命中检定', m.pool ? '使用当前招式的骰池，可临时调整伤害' : '使用招式的默认公式，可临时调整命中和伤害')}</div>`}
    ${moreOptions(m,d)}${resourceOverrides(m,d)}</section>`;
}

function damagePanel(row, source = '') {
  const summary = row.parts?.map(p => `${p.label} ${signed(p.value)}`).join(' · ');
  const kind = row.type ? String(row.type).replace(/伤害$/, '') + '伤害' : '伤害';
  return `<div class="ba-damage"><b>${esc([source, kind].filter(Boolean).join(' · '))}</b>
    <strong>${pretty(row.formula)}</strong><small>${esc(summary || row.label)}</small></div>`;
}

function preview(m, d) {
  const { attack, cost, fullAttack: series } = m;
  const parts = attack?.parts?.filter(p => Number.isFinite(p.value)).map(p =>
    `<span><span>${esc(p.label)}</span><b>${esc(signed(p.value))}</b></span>`).join('');
  const strikes = d.fullAttack && series?.bonuses?.map((n, i) =>
    (series.offhand ? series.hands[i] === 'off' ? '副' : '主' : '') + signed(n)).join(' / ');
  const offhand = d.fullAttack && series?.offhand;
  const samePool = cost?.type === 'resource' && m.temporaryCost?.resourceId === cost.resourceId;
  const costText = samePool || !cost ? '' : m.override?.consumeResource === false ? '本次不扣资源' : cost && !cost.blocked
    ? `${cost.label} × ${cost.amount} · ${cost.infinite ? '无限' : '剩余 ' + cost.current}` : '';
  const actionLabel = m.follow ? m.follow.label : d.fullAttack ? '整轮 · 标准 + 移动'
    : m.turn?.kind === 'opportunity' && m.turn.limit != null ? `借机攻击 · 剩余 ${m.turn.remaining}/${m.turn.limit}`
    : m.turn?.label || (d.modifiers.opportunity ? '借机攻击' : attackConfig(m).singleLabel);
  const reach = m.target && !m.targetError ? `<span class="ba-reach">${icon('check',15)}可触及</span>` : '';
  return `<div class="ba-line"><h3>本次预览</h3><small>${icon('dices',16)}未掷骰</small></div>
    <div class="ba-defender">${targetButton(m,true)}${reach}</div>
    ${attack ? `<div class="ba-hit"><b>${esc(attack.label || '命中检定')}</b><strong>${pretty(attack.formula)}</strong>
      ${parts ? `<div class="ba-math">${parts}</div>` : ''}
      ${strikes ? `<div class="ba-order">攻击顺序　${esc(strikes)}</div>` : ''}</div>` : ''}
    ${m.damage.map(row => damagePanel(row, offhand ? '主手' : '')).join('')}
    ${offhand ? offhand.damage.map(row => damagePanel(row, offhand.name)).join('') : ''}
    ${paymentPreview(m)}
    <div class="ba-basics">${actionLabel ? `<span>${icon('timer',16)}${esc(actionLabel)}</span>` : ''}
      ${m.critical ? `<span>${icon('crosshair',16)}${esc(m.critical.startsWith('不') ? m.critical : '重击 ' + m.critical)}</span>` : ''}
      ${costText ? `<span>${icon('backpack',16)}${esc(costText)}</span>` : ''}</div>
    ${!m.target ? '<small class="ba-note">选择目标后核对距离和目标相关修正</small>' : ''}
    ${m.target?.audienceRestricted ? '<small class="ba-note">预览仅含可见修正，结算时计入目标效果。</small>' : ''}`;
}

function mobileSummary(m,d) {
  const name = m.target ? personName(m.target, m.defender) : '选择目标';
  const stat = m.attack?.total != null ? '命中 ' + signed(m.attack.total) : m.attack?.formula;
  return `<button type="button" data-attack="target" aria-label="在地图上选择目标">${icon('crosshair',15)}<b>${esc(name)}</b></button>
    <small>${esc(stat)}</small>
    <button type="button" data-attack="mobile-preview" aria-pressed="${d.mobilePreview}">
      ${icon(d.mobilePreview ? 'sliders' : 'dices',16)}${d.mobilePreview ? '修改配置' : '本次预览'}${icon('chevron-right',14)}</button>`;
}

export function attackBody(m,d) {
  const custom = d.page === 'custom';
  const badge = attackConfig(m).badge || m.ruleset.title || m.ruleset.id;
  const head = `<header>${custom ? atkButton('back', '返回选择', 'left') : ''}${icon('swords',23)}
    <strong>${custom ? '自定义攻击' : '普通攻击'}</strong><span class="ba-tag">${esc(badge)}</span>
    <span class="bd-grow"></span>${atkButton('cancel', '关闭 (Esc)', 'x')}</header>`;
  const content = custom
    ? `<div class="ba-work"><div class="ba-config">${weaponSection(m,d)}${rulesSection(m,d)}</div>
      <aside class="ba-preview" aria-label="本次预览" aria-live="polite">${preview(m,d)}</aside></div>`
    : choice(m);
  const note = custom ? '仅对本次攻击生效' : m.target ? '选择一种方式发起本次攻击' : '先选择攻击方式，再在地图上点选目标';
  return `${head}${custom ? `<div class="ba-mobile">${mobileSummary(m,d)}</div>` : ''}<div class="ba-body">${content}</div>
    <div class="bd-error" role="alert"></div>
    <footer><span class="bd-note">${icon(custom ? 'rotate-ccw' : 'mouse-pointer-2',16)}${note}</span><span class="bd-grow"></span>
    ${custom ? `${atkButton('back','返回选择',null,'ba-back','返回选择')}
      <button type="button" data-attack="confirm" class="bd-accept">${icon(m.target ? 'swords' : 'crosshair',17)}
        ${!m.target ? '选择目标' : m.follow && !m.following.length ? '选择后续目标' : m.review ? '提交审批' : '确认攻击'}</button>` : atkButton('cancel','取消',null,'ba-back','取消')}</footer>`;
}

export function updateAttackStatus(root, model, error, busy, previewOnly = false, draft) {
  const confirm = root.querySelector('[data-attack="confirm"]');
  const previewBox = root.querySelector('.ba-preview');
  if (previewOnly && previewBox) {
    previewBox.innerHTML = preview(model,draft);
    const payment = root.querySelector('[data-attack-balance]');
    if (payment) payment.innerHTML = balance(model);
    root.querySelector('.ba-mobile').innerHTML = mobileSummary(model,draft);
  }
  if (confirm) confirm.disabled = busy || !!model.blocked || !!model.target && !!model.targetError || !!root.querySelector('input:invalid');
  const text = busy ? '正在提交本次攻击…' : error || model.blocked || model.targetError || model.turn?.warning || '';
  const notice = root.querySelector('.bd-error');
  if (notice.textContent !== text) notice.textContent = text;
}
