import { encodeEntityData, escapeEntityHtml as html } from '../sheet-renderer.js';
import { spellMetamagic } from '../../rulesets/pf1e/spells.js';
import { spellAdjustments } from '../../rulesets/pf1e/casting-benefits.js';
import { METAMAGIC, metamagicLabel } from '../../rulesets/pf1e/metamagic.js';
import { freePreparations, spellLevelFor } from '../../rulesets/pf1e/casting.js';

const mode = { prepared: '每日准备', hybrid: '准备后自发施法', spontaneous: '自发施法' };
const ability = { int: '智力', cha: '魅力', wis: '感知' };
function button(title, operation, disabled = false) {
  return `<button type="button" class="small-button" data-actor-operation="${encodeEntityData(operation)}"${disabled ? ' disabled' : ''}>${html(title)}</button>`;
}
function migration(casting, manage) {
  const rows = casting.spellSlots.filter(slot => slot.max > 0);
  return `<section class="sheet-panel-card" data-casting-migration>
    <h3>待分配的旧法术位</h3>
    <p>请 GM 按职业填写施法等级、各环剩余数和上限。分配总数须与原卡一致。分配后在各职业登记已学法术。</p>
    <div class="sheet-spell-meta">${rows.map(slot => `<span>${slot.level} 环 · ${slot.current}/${slot.max}</span>`).join('')}</div>
    ${manage ? casting.candidates.map(source => `<fieldset data-casting-source="${html(source.id)}">
      <legend>${html(source.name)}</legend><label class="sheet-inline-mini">施法等级
        <input type="number" min="0" required data-casting-cl="${html(source.id)}"></label>
      <div class="sheet-spellslot-grid">${rows.map(row => `<label class="sheet-spellslot-pill" data-allocate-rank="${row.level}">
        ${row.level} 环<input type="number" min="0" max="${row.current}" value="0" data-current="${html(source.id)}-${row.level}" class="sheet-spellslot-max-input" aria-label="剩余"> /
        <input type="number" min="0" max="${row.max}" value="0" data-max="${html(source.id)}-${row.level}" class="sheet-spellslot-max-input" aria-label="上限">
      </label>`).join('')}</div></fieldset>`).join('') +
      '<button type="button" class="small-button" data-casting-allocate>确认分配</button>' : ''}
  </section>`;
}

export function castingAllocations(container) {
  return Array.from(container.querySelectorAll('[data-casting-source]'), block => ({
    castingSourceId: block.dataset.castingSource,
    casterLevel: block.querySelector('[data-casting-cl]').valueAsNumber,
    spellSlots: Object.fromEntries(Array.from(block.querySelectorAll('[data-allocate-rank]'), row =>
      [row.dataset.allocateRank, { current: row.querySelector('[data-current]').valueAsNumber,
        max: row.querySelector('[data-max]').valueAsNumber }])),
  }));
}

function slots(source, pool, interactive, manage) {
  const spec = { castingSourceId: source.id, ...(pool !== source ? { poolId: pool.id } : {}) };
  return `<div class="sheet-spellslot-grid">${pool.spellSlots.filter(slot => slot.max || manage).map(slot => {
    const { level, current, max, dc } = slot;
    const step = { type: 'spellSlot.step', level, ...spec };
    const cap = { type: 'spellSlot.set-max', level, ...spec };
    return `<div class="sheet-spellslot-pill${current === 0 && max > 0 ? ' spent' : ''}" data-spell-level="${level}">
      <span>${level} 环 · DC ${dc}</span>
      <strong class="sheet-spellslot-count">${current} / ${max}</strong>
      ${manage ? `<input type="number" min="0" value="${max}" class="sheet-spellslot-max-input" data-actor-operation="${encodeEntityData(cap)}" aria-label="${level} 环上限">`
        : interactive ? `<span class="sheet-spellslot-btns">${button('−', { ...step, amount: -1 }, !current)}${button('+', { ...step, amount: 1 }, current >= max)}</span>` : ''}
    </div>`;
  }).join('')}</div>`;
}

export function renderCastingList(actor, sc, { editable, runtimeInteractive, canManage }) {
  const canEdit = runtimeInteractive && !editable;
  const manage = canEdit && canManage;
  if (sc.migrationRequired) return migration(sc, manage);
  const actions = actor.system.actions.filter(a => a?.category === 'spell');
  const names = new Map(actions.map(a => [a.id, a.name]));
  return sc.sources.map(source => {
    const spontaneous = source.type === 'spontaneous';
    const known = spontaneous ? source.knownSpellIds : source.spellbook;
    const pools = source.pools;
    const sourceId = { castingSourceId: source.id };
    const configureField = field => encodeEntityData({ ...sourceId, type: 'casting.configure', field });
    const spells = actions.map(action => ({ action, level: spellLevelFor(source, action.id) }))
      .filter(item => item.level != null).sort((a,b) => a.level - b.level);
    const configure = manage ? [...pools, ...['domain','school','other'].filter(id =>
      !pools.some(p => p.id === id)).map((id) => ({ id, name: { domain: '领域位', school: '学派位', other: '其他专属位' }[id], spellIds: [] }))] : [];
    return `<section class="sheet-panel-card sheet-spellslots-card" data-sheet-spellslots data-casting-source="${html(source.id)}">
      <div class="sheet-card-head"><h3>${html(source.name)} · 法术位 (0–9 环)</h3>
        <div class="sheet-spell-meta"><span>${mode[source.type]}</span><span>CL ${source.casterLevel} · ${ability[source.ability]} · 专注 ${source.concentration}</span></div>
      </div>
      ${editable && canManage ? `<div class="sheet-spell-meta">
        <label class="sheet-inline-mini">施法等级<input type="number" min="0" value="${source.casterLevel}" data-actor-operation="${configureField('casterLevel')}"></label>
        <label class="sheet-inline-mini">专注杂项<input type="number" value="${source.concentrationMisc}" data-actor-operation="${configureField('concentrationMisc')}"></label>
        <label class="sheet-inline-mini">施法属性<select data-actor-operation="${configureField('ability')}">
          ${Object.entries(ability).map(([id, name]) => `<option value="${id}"${id === source.ability ? ' selected' : ''}>${name}</option>`).join('')}
        </select></label>
      </div>` : ''}
      ${slots(source, source, canEdit, editable && canManage)}
      ${pools.map(pool => `<strong>${html(pool.name)}</strong>${slots(source, pool, canEdit, editable && canManage)}`).join('')}
      ${source.legacy && !spontaneous ? '<small>沿用原卡已学法术，首次准备后只可施放准备清单内的法术。</small>' : ''}
      ${spontaneous ? '' : `<details open><summary>每日准备 · ${source.preparedSlots.filter(slot => !slot.spent).length} 可用</summary>
        ${source.preparedSlots.map(slot => `<div class="sheet-spell-meta">
          <span>${slot.level} 环${slot.metamagic ? ' · ' + html(metamagicLabel(slot.metamagic)) : ''}${slot.heighten ? ' · 升阶' : ''} · ${html(names.get(slot.spellId) || slot.spellId)} ${html(pools.find(p => p.id === slot.poolId)?.name || '')}</span>
          ${slot.spent ? '<small>已使用</small>' : canEdit ? button('取消准备', { ...sourceId, type: 'casting.unprepare', preparedSlotId: slot.id }) : ''}
        </div>`).join('') || '<small>在下方登记并准备法术。每点一次准备一份，长休恢复已用法术位。</small>'}</details>`}
      <details${!known.length || !spontaneous && !source.preparedSlots.length ? ' open' : ''}>
        <summary>${spontaneous ? '已知法术' : '法术书'} · ${known.length} / ${spells.length}</summary>
        ${spells.map(({ action, level }) => {
          const id = action.id;
          const isKnown = known.includes(id);
          const prepare = { ...sourceId, spellId: id, type: 'casting.prepare' };
          const allowed = !spontaneous && isKnown && canEdit ? spellMetamagic(id, source.metamagic) : [];
          const {perfect,discount} = allowed.length ? spellAdjustments(id,source) : {};
          const sameRank = allowed.some(k=>!METAMAGIC[k][1]) || perfect || discount;
          const higher = !spontaneous && isKnown && canEdit ? [source, ...pools.filter(p => p.spellIds.includes(id))].flatMap(pool =>
            pool.spellSlots.filter(row => row.level > level && freePreparations(source, row.level, pool)).map(row => {
              const operation = { ...prepare, slotLevel: row.level, ...(source !== pool && { poolId: pool.id }) };
              const label = (source === pool ? '' : pool.name + ' · ') + row.level + ' 环';
              return button(label + '准备', operation) +
                (source.canHeighten ? button(label + '升阶', { ...operation,heighten:true }) : '');
            })).join('') : '';
          const choices = allowed.length ? `<div data-prepare-options>
            <small>超魔费用计入所选环位，剩余环级可升阶。${perfect ? '完全法术可免一项。' : ''}${discount ? '魔法裔减免 1 环。' : ''}</small>
            ${allowed.map(key => `<label><input type="checkbox" data-prepare-meta value="${key}">${html(METAMAGIC[key][0])} +${METAMAGIC[key][1]}</label>`).join('')}
            ${sameRank ? [source,...pools.filter(p=>p.spellIds.includes(id))].map(p=>button(level + ' 环准备' + (p === source ? '' : ' · ' + p.name),{...prepare,...(p !== source && {poolId:p.id})})).join('') : ''}
            ${higher}
          </div>` : higher;
          const limit = spontaneous ? source.knownLimit?.[level] : source.preparedLimit?.[level];
          return `<div class="sheet-spell-meta">
            <span>${level} 环 · ${html(action.name)}${isKnown ? ' ✓' : ''}${limit != null ? ' · 本环上限 ' + limit : ''}</span>
            ${!canEdit ? '' : !isKnown ? button(spontaneous ? '登记已知' : '记入法术书', { ...sourceId, spellId: id, type: 'casting.learn' })
              : (spontaneous ? '' : button('准备', prepare) + pools.filter(p => p.spellIds.includes(id)).map(p =>
                button('准备 · ' + p.name, { ...prepare, poolId: p.id })).join('')) +
                ((higher || sameRank) ? `<details><summary>${allowed.length ? '高环与超魔准备' : '高环准备'}</summary>${choices}</details>` : '') +
              (manage ? button('移出', { ...sourceId, spellId: id, type: 'casting.forget' }) : '')}
          </div>`;
        }).join('') || '<small>请先从合集学习本职业法术。</small>'}
      </details>
      ${configure.length ? `<details><summary>GM · 专属位设置</summary>${configure.map(pool => `<details data-casting-pool="${html(pool.id)}">
        <summary>${html(pool.name)}</summary>
        <small>勾选可用法术，保存后在编辑模式调整上限。</small>
        ${spells.map(({ action }) => `<label><input type="checkbox" data-pool-key="${html(source.id)}-${html(pool.id)}" value="${html(action.id)}"${pool.spellIds.includes(action.id) ? ' checked' : ''}>${html(action.name)}</label>`).join('')}
        <button type="button" class="small-button" data-casting-save="${html(pool.name)}">保存专属位</button>
      </details>`).join('')}</details>` : ''}
    </section>`;
  }).join('');
}
