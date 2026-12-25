import { METAMAGIC, adjustedFee, metamagicCost, metamagicSets, metamagicLabel, selectedMetamagic } from './metamagic.js';
import { MAX_ACTOR_ACTIONS } from '../../actions/model.js';
import { castingDefinition, starterLevels } from './casting-lists.js';
import { castingBenefits, concentrationBonus, spellAdjustments } from './casting-benefits.js';
import { hasFeat } from './gear.js';
import * as catalog from './spells.js';

const ranks = Array.from({ length: 10 }, (_, index) => index);
const count = value => Number.isSafeInteger(Number(value)) ? Math.max(0, Number(value)) : 0;
const valid = id => typeof id === 'string' && Boolean(id.trim()) && id.length <= 160;
const array = value => Array.isArray(value) ? value : [];
const ids = value => [...new Set(array(value).filter(valid))].slice(0, MAX_ACTOR_ACTIONS);
const table = row => Object.fromEntries(ranks.map(level => [level, count(row?.[level])]));
const maxOf = slot => slot.maxOverride ?? slot.max;
function requireRule(value, code, message) {
  if (!value) throw Object.assign(new Error(message), { code });
}

// A spell's text, dice and suggested cost in an editable action are never
// used as a class list. Only the built-in lists and the trusted packaged
// registry contribute ranks.
export function spellLevelFor(source, spellId) {
  const starter = starterLevels(spellId);
  const meta = catalog.pf1eSpellMetadata?.(spellId);
  const levels = meta?.spellLevels;
  if (!(starter || levels) || !source) return null;
  const def = castingDefinition(source);
  const key = def && levels?.[def.name] != null ? def.name : def?.spellListKey || source.spellListKey;
  if (meta?.minClassLevels?.[key] > count(source.progressionLevel)) return null;
  const keys = source.classId === 'hunter' && levels?.猎人 == null ? ['德鲁伊', '游侠'] : [key];
  const matches = keys.map(key => starter?.[key] ?? levels?.[key]).filter(level => Number.isInteger(level) && level >= 0 && level <= 9);
  if (!matches.length) return null;
  const rank = Math.min(...matches);
  if (['hunter','warpriest','omdura'].includes(source.classId) && rank > 6) return null;
  if (source.classId === 'vampire-hunter' && (rank < 1 || rank > 4)) return null;
  return rank;
}

function slotTable(base, runtime) {
  return Object.fromEntries(ranks.map(level => {
    const slot = base?.[level] ?? {};
    const max = count(slot.max ?? slot);
    const value = runtime?.[level] ?? slot;
    const maxOverride = value.maxOverride == null ? null : count(value.maxOverride);
    return [level, { max, current: Math.min(maxOverride ?? max, count(value.current ?? slot.current ?? max)), maxOverride }];
  }));
}

function normalizeSource(raw, system) {
  const def = castingDefinition(raw);
  const classId = def?.id || raw.classId || raw.id;
  const source = {
    id: raw.id || classId, classId,
    name: valid(raw.name) ? raw.name : def?.name || classId,
    spellListKey: def?.spellListKey || raw.spellListKey || raw.name,
    type: def?.type || (['spontaneous','prepared','hybrid'].includes(raw.type) ? raw.type : 'prepared'),
    tradition: def?.tradition || (['arcane','divine','psychic','alchemy'].includes(raw.tradition) ? raw.tradition : 'arcane'),
    ability: ['int','wis','cha'].includes(raw.ability) ? raw.ability : def?.ability || 'int',
    casterLevel: count(raw.casterLevel), progressionLevel: count(raw.progressionLevel ?? raw.casterLevel),
    concentrationMisc: Number.isInteger(raw.concentrationMisc) ? raw.concentrationMisc : 0,
    spellSlots: slotTable(raw.spellSlots),
    spellbook: ids(raw.spellbook), knownSpellIds: ids(raw.knownSpellIds),
    preparedSlots: [], pools: [],
    period: count(raw.period), nextSlot: count(raw.nextSlot) % 1000000000,
    ...(raw.legacy ? { legacy: true } : {}),
    ...(raw.preparedLimit ? { preparedLimit: table(raw.preparedLimit) } : {}),
    ...(raw.knownLimit ? { knownLimit: table(raw.knownLimit) } : {}),
  };
  for (const pool of array(raw.pools).slice(0, 16)) {
    if (!valid(pool?.id) || source.pools.some(item => item.id === pool.id)) continue;
    source.pools.push({ id: pool.id, name: valid(pool.name) ? pool.name : pool.id,
      spellIds: ids(pool.spellIds), spellSlots: slotTable(pool.spellSlots) });
  }
  for (const slot of array(raw.preparedSlots).slice(0, 256)) {
    if (!valid(slot?.id) || !valid(slot.spellId) || !ranks.includes(slot.level)
      || source.preparedSlots.some(item => item.id === slot.id)) continue;
    source.preparedSlots.push({ id: slot.id, spellId: slot.spellId, level: slot.level,
      ...(slot.metamagic !== undefined && { metamagic: Array.isArray(slot.metamagic)
        ? slot.metamagic.slice(0,Object.keys(METAMAGIC).length + 1).map(k => typeof k === 'string' && k.length < 20 ? k : '?') : ['?'] }),
      ...(slot.heighten === true && { heighten: true }), ...(valid(slot.poolId) ? { poolId: slot.poolId } : {}), ...(slot.spent ? { spent: true } : {}) });
  }
  if (source.legacy) {
    const learned = learnedIds(system, source);
    source.knownSpellIds = learned;
    if (source.type !== 'spontaneous') source.spellbook = [...learned];
  }
  return source;
}

function learnedIds(system, source) {
  return ids(system.actions.filter(a => a?.category === 'spell' && spellLevelFor(source, a.id) != null).map(a => a.id));
}

function legacyCandidates(system) {
  const classes = system.classes.length ? system.classes : String(system.identity.className || '')
    .split(/[\/／、,+，]/).map(name => ({ name, level: count(name.match(/\d+/)?.[0]) || system.identity.level }));
  const result = [];
  for (const cls of classes) {
    const def = castingDefinition(cls);
    if (def && !result.some(source => source.id === def.id)) result.push({ ...def, progressionLevel: count(cls.level) });
  }
  return result;
}

// Keep the existing 3.x/4.0 single-class fields as a compatibility view.
// They do not become a second spendable pool on a multiclass character.
export function syncCasting(system) {
  const casting = system.spellcasting;
  if (casting.migrationRequired) return;
  const first = casting.sources?.[0];
  if (!first) return;
  casting.primarySourceId = first.id;
  casting.casterLevel = first.casterLevel;
  casting.ability = first.ability;
  casting.concentrationMisc = first.concentrationMisc;
  for (const level of ranks) {
    const slot = first.spellSlots[level];
    casting.spellSlots[level] = { max: slot.max, current: Math.min(slot.max, slot.current) };
    system.runtime.spellSlots[level] = { current: slot.current, maxOverride: slot.maxOverride };
  }
}

export function normalizeCasting(system, raw) {
  const casting = system.spellcasting;
  const sources = [];
  for (const entry of array(raw.sources).slice(0, 20)) {
    if (!valid(entry?.id) || sources.some(item => item.id === entry.id)) continue;
    sources.push(normalizeSource(entry, system));
  }
  if (!sources.length) {
    const candidates = legacyCandidates(system);
    if (!candidates.length || raw.sources?.length === 0) return system;
    if (candidates.length > 1) {
      casting.migrationRequired = true;
      casting.candidates = candidates;
      return system;
    }
    const [def] = candidates;
    sources.push(normalizeSource({ ...def, legacy: true, casterLevel: casting.casterLevel || def.progressionLevel,
      ability: casting.ability || def.ability, concentrationMisc: casting.concentrationMisc,
      spellSlots: slotTable(casting.spellSlots, system.runtime.spellSlots) }, system));
  } else if (sources.length === 1 && raw.primarySourceId === sources[0].id) {
    const source = sources[0];
    source.spellSlots = slotTable(casting.spellSlots, system.runtime.spellSlots);
    source.casterLevel = casting.casterLevel;
    source.ability = casting.ability || source.ability;
    source.concentrationMisc = casting.concentrationMisc;
  }
  casting.sources = sources;
  syncCasting(system);
  return system;
}

export function derivedCasting(system, abilities, concentration = concentrationBonus(system), negativeLevels = 0) {
  const { sources, migrationRequired, candidates } = system.spellcasting;
  if (migrationRequired) return { migrationRequired, candidates, sources: [] };
  if (!sources) return {};
  return { sources: sources.map(source => {
    const abilityMod = abilities[source.ability]?.mod || 0;
    const dc = Object.fromEntries(ranks.map(level => [level, 10 + level + abilityMod]));
    const rows = slots => ranks.map(level => ({ level, key: String(level), max: maxOf(slots[level]),
      current: slots[level].current, dc: dc[level] }));
    const benefits = castingBenefits(system, source);
    const casterLevel = Math.max(0,(benefits.casterLevel ?? source.casterLevel) - negativeLevels);
    return { ...source, ...benefits, casterLevel, canHeighten: Boolean(hasFeat({ system }, '法术升阶')), abilityMod, dc, concentration: casterLevel + abilityMod + source.concentrationMisc + concentration,
      spellSlots: rows(source.spellSlots), pools: source.pools.map(pool => ({ ...pool, spellSlots: rows(pool.spellSlots) })) };
  }) };
}

function choose(casting, id) {
  requireRule(!casting.migrationRequired, 'casting_migration_required', '旧存档的法术位尚未分配，请 GM 在角色卡确认');
  const list = casting.sources || [];
  const source = !id && list.length === 1 ? list[0] : list.find(item => item.id === id);
  requireRule(source, id ? 'casting_source_invalid' : 'casting_source_required', id ? '所选施法职业不存在' : '请选择施法职业');
  return source;
}

// The native rank, slot paid and effective rank are independent. The UI may
// suggest alternatives, but a request without slotLevel can only use the native rank.
function ranksFor(op, base, canHeighten, metamagic, benefits) {
  const slotLevel = op.slotLevel === undefined ? base : op.slotLevel;
  const fee = adjustedFee(metamagic,base,benefits,op.heighten ? slotLevel : null);
  requireRule(ranks.includes(slotLevel) && slotLevel >= base &&
    [op.heighten, op.prepareOnCast].every(v => v === undefined || typeof v === 'boolean'),
    'invalid_spell_slot_level', '法术位必须是本环或更高环位');
  requireRule(slotLevel >= base + fee, 'metamagic_level', '使用此超魔组合须至少 ' + (base + fee) + ' 环法术位');
  requireRule(!op.heighten || (slotLevel > base + fee && canHeighten), 'heighten_unavailable', '请先启用法术升阶专长并选择高环位');
  return { slotLevel, effectiveLevel: op.heighten ? slotLevel - fee : base };
}

// A free regular slot must remain after honoring all unspent reservations.
// Domain/school slots are isolated even if they have the same rank.
export function freePreparations(source, level, pool = source) {
  const held = source.preparedSlots.filter(s => s.level === level && s.poolId === (pool === source ? undefined : pool.id));
  const slot = pool.spellSlots[level];
  if (source.type === 'hybrid') return Math.max(0, (source.preparedLimit?.[level] ?? maxOf(slot)) - held.length);
  return Math.max(0, Math.min(maxOf(slot) - held.length, slot.current - held.filter(s => !s.spent).length));
}

export function resolveCasting(casting, op, canHeighten, knownMetamagic, featureSource) {
  const { castingSourceId, preparedSlotId, spellId, heighten = false, prepareOnCast = false } = op;
  const source = choose(casting, castingSourceId);
  const level = spellLevelFor(source, spellId);
  requireRule(level != null, 'spell_class_forbidden', '该法术不在所选职业的法术表中');
  const known = source.type === 'spontaneous' ? source.knownSpellIds : source.spellbook;
  requireRule(known.includes(spellId), 'spell_not_known', '请先在该职业的法术书或已知法术中登记');
  canHeighten ??= Boolean(source.canHeighten);
  const allowed = catalog.spellMetamagic(spellId, knownMetamagic ?? source.metamagic);
  const modifiers = selectedMetamagic(op.metamagic, allowed);
  const benefits = spellAdjustments(spellId,featureSource || source);
  const { slotLevel, effectiveLevel } = ranksFor(op, level, canHeighten, modifiers,benefits);
  const preparedCaster = !source.legacy && source.type === 'prepared';
  const needsPreparation = !source.legacy && source.type !== 'spontaneous';
  const bonusDc = benefits.dc;
  const matching = source.preparedSlots.filter(s => s.spellId === spellId && !s.spent &&
    (!s.poolId || source.pools.some(p => p.id === s.poolId && p.spellIds.includes(spellId))));
  // Converting a preparation is opt-in: simply running out of slots never
  // selects another spell. Specialist and domain slots remain protected.
  const spare = preparedCaster && benefits.sacrifice ? source.preparedSlots.filter(s=>
    !s.poolId && !s.spent && s.level > 0 && s.spellId !== spellId) : [];
  const convert = spare.some(s=>s.id === preparedSlotId);
  function option(rank, raised, fill, meta, fee, exchange) {
    const canFill = preparedCaster && rank > level && freePreparations(source, rank) > 0;
    const choices = exchange || (!needsPreparation || fill ? [] : matching.filter(s =>
      (s.level === rank && !!s.heighten === raised && JSON.stringify(s.metamagic || []) === JSON.stringify(meta)) ||
      (source.type === 'hybrid' && s.level === level && !s.heighten && !s.poolId && !s.metamagic?.length)));
    const poolFor = s => s?.poolId ? source.pools.find(p => p.id === s.poolId) : null;
    const current = s => (poolFor(s) || source).spellSlots[rank].current;
    const selected = Boolean(exchange) === convert && rank === slotLevel && raised === heighten && fill === prepareOnCast && meta.join() === modifiers.join();
    const requested = selected && preparedSlotId;
    const prepared = requested ? choices.find(s => s.id === requested) : choices.find(s => current(s) > 0) || choices[0];
    const blocked = Boolean(requested && !prepared || (fill ? !canFill : needsPreparation && !prepared));
    const available = !blocked && (!rank || current(prepared) > 0);
    const effective = raised ? rank - fee : level;
    const flags = { slotLevel: rank, ...(meta.length && { metamagic: meta }), ...(raised && { heighten: true }), ...(fill && { prepareOnCast: true }) };
    const payment = exchange && (catalog.pf1eSpellMetadata(prepared?.spellId)?.name || prepared?.spellId);
    const label = rank + ' 环' + (rank === level ? ' · 本环' + (meta.length ? ' · ' + metamagicLabel(meta) : '') : (fill ? ' · 补准备' : '') + (meta.length ? ' · ' + metamagicLabel(meta) : '') + (raised ? ' · 升阶' : rank > level + fee ? ' · 代付' : ''))
      + (payment ? ' · ' + benefits.sacrifice + ' · 消耗「' + payment + '」' : '')
      + (metamagicCost(meta) > fee ? ' · 超魔减免 ' + (metamagicCost(meta)-fee) + ' 环' : '')
      + (source.dc ? ' · DC ' + (source.dc[effective] + bonusDc) : '') + (!available ? ' · 不可用' : fill ? ' · 空位 ' + freePreparations(source, rank) : rank ? ' · 余 ' + current(prepared) : '');
    return { selected, choices:exchange ? choices.map(s=>({...s,exchangeName:catalog.pf1eSpellMetadata(s.spellId)?.name || s.spellId})) : choices, prepared,
      pool:poolFor(prepared), blocked, flags,
      view:{ ...flags,effectiveLevel:effective,available,selected,label,
        ...(exchange && prepared && {preparedSlotId:prepared.id,exchangeName:payment}) } };
  }
  const slotOptions = [];
  let match;
  const sets = metamagicSets(allowed, 9 - level + benefits.discount, modifiers, matching);
  for (const rank of ranks.slice(level)) for (const meta of sets) {
    for (const raised of canHeighten ? [false, true] : [false]) {
      const fee = adjustedFee(meta,level,benefits,raised ? rank : null);
      if (rank < level + fee + Number(raised)) continue;
      const payments = spare.filter(s=>s.level === rank);
      if (payments.length) {
        const alt = option(rank,raised,false,meta,fee,payments);
        if (alt.selected) match = alt;
        if (alt.view.available || alt.selected) slotOptions.push(alt.view);
      }
      for (const fill of rank > level && preparedCaster ? [false, true] : [false]) {
        const entry = option(rank, raised, fill, meta, fee);
        if (entry.selected) match = entry;
        if (entry.view.available || entry.selected || rank === level) slotOptions.push(entry.view);
      }
    }
  }
  requireRule(match, 'invalid_spell_preparation', '仅可用准备型职业的高环空位补准备');
  const { choices, prepared, pool, blocked, flags } = match;
  const selection = { castingSourceId: source.id, ...(prepared ? { preparedSlotId: prepared.id } : {}),
    ...(convert && prepared && {replacedSpellId:prepared.spellId}),
    ...(pool ? { poolId: pool.id } : {}), period: source.period, ...((slotLevel > level || modifiers.length) && flags) };
  return { source, level, slotLevel, effectiveLevel, selection, choices, blocked, pool, slotOptions };
}

export function restCasting(system) {
  let restored = 0;
  for (const source of system.spellcasting.sources || []) {
    let changed = false;
    for (const pool of [source, ...source.pools]) for (const slot of Object.values(pool.spellSlots)) {
      if (slot.current !== maxOf(slot)) {
        restored += maxOf(slot) - slot.current;
        slot.current = maxOf(slot);
        changed = true;
      }
    }
    for (const slot of source.preparedSlots) if (slot.spent) {
      changed = true;
      delete slot.spent;
    }
    if (changed) source.period++;
  }
  syncCasting(system);
  return restored;
}

function migrate(system, allocations) {
  const casting = system.spellcasting;
  requireRule(casting.migrationRequired && array(allocations).length === casting.candidates.length,
    'casting_migration_invalid', '请分配旧存档的每个施法职业');
  const sources = casting.candidates.map(def => {
    const entry = allocations.find(item => item?.castingSourceId === def.id);
    requireRule(entry && Number.isInteger(entry.casterLevel) && entry.casterLevel >= 0,
      'casting_migration_invalid', '请指定每个职业的施法等级');
    for (const row of Object.values(entry.spellSlots || {})) {
      requireRule(Number.isInteger(row?.max) && row.max >= 0 && Number.isInteger(row.current)
        && row.current >= 0 && row.current <= row.max, 'casting_migration_invalid', '剩余法术位不可超过上限');
    }
    return normalizeSource({ ...def, casterLevel: entry.casterLevel, spellSlots: entry.spellSlots }, system);
  });
  const original = slotTable(casting.spellSlots, system.runtime.spellSlots);
  for (const level of ranks) {
    const sum = key => sources.reduce((total, source) => total + source.spellSlots[level][key], 0);
    requireRule(sum('max') === maxOf(original[level]) && sum('current') === original[level].current,
      'casting_migration_totals', level + ' 环分配的总上限和剩余数必须与原存档一致');
  }
  casting.sources = sources;
  delete casting.migrationRequired;
  delete casting.candidates;
  syncCasting(system);
  return { changed: true };
}

function manageSpell(system, source, pool, op) {
  if (op.type === 'casting.unprepare') {
    const index = source.preparedSlots.findIndex(s => s.id === op.preparedSlotId);
    requireRule(index >= 0 && !source.preparedSlots[index].spent, 'prepared_slot_spent', '无法清除已用或不存在的准备位');
    source.preparedSlots.splice(index, 1);
    return;
  }
  let level = spellLevelFor(source, op.spellId);
  requireRule(level != null, 'spell_class_forbidden', '该法术不在所选职业的法术表中');
  const spontaneous = source.type === 'spontaneous';
  const known = spontaneous ? source.knownSpellIds : source.spellbook;
  if (op.type === 'casting.forget') {
    requireRule(!source.preparedSlots.some(slot => slot.spellId === op.spellId), 'spell_prepared', '请先取消该法术的准备');
    requireRule(known.includes(op.spellId), 'spell_not_known', '未登记此法术');
    known.splice(known.indexOf(op.spellId), 1);
    delete source.legacy;
    return;
  }
  requireRule(system.actions.some(a => a?.id === op.spellId && a.category === 'spell'), 'spell_not_learned', '请先在动作中学习该法术');
  if (op.type === 'casting.learn') {
    requireRule(!known.includes(op.spellId), 'spell_already_known', '已登记此法术');
    requireRule(known.length < MAX_ACTOR_ACTIONS && (!spontaneous || !source.knownLimit ||
      known.filter(id => spellLevelFor(source, id) === level).length < source.knownLimit[level]),
    'spells_known_full', '已达该职业已知法术数上限');
    known.push(op.spellId);
    return;
  }
  requireRule(!spontaneous && known.includes(op.spellId), 'spell_not_known', '请先登记到该职业的法术书');
  requireRule(!op.poolId || pool.spellIds.includes(op.spellId), 'spell_pool_forbidden', '该法术不能使用所选专属位');
  requireRule(!op.prepareOnCast, 'invalid_spell_preparation', '补准备仅用于施放时的空位确认');
  const featureSource = castingBenefits(system, source);
  const modifiers = selectedMetamagic(op.metamagic, catalog.spellMetamagic(op.spellId, featureSource.metamagic));
  level = ranksFor(op, level, hasFeat({ system }, '法术升阶'), modifiers,spellAdjustments(op.spellId,featureSource)).slotLevel;
  const prepared = source.preparedSlots.filter(slot => slot.level === level && slot.poolId === op.poolId);
  const hybrid = source.type === 'hybrid';
  const capacity = hybrid && source.preparedLimit ? source.preparedLimit[level] : maxOf(pool.spellSlots[level]);
  requireRule(source.preparedSlots.length < 256 && prepared.length < capacity &&
    (hybrid || level === 0 || prepared.filter(s => !s.spent).length < pool.spellSlots[level].current),
  'prepared_slots_full', '该环已无可用准备位');
  requireRule(!(hybrid || level === 0) || !prepared.some(slot => slot.spellId === op.spellId),
    'spell_already_prepared', '该法术准备一次即可重复使用');
  let id;
  do { id = 'prep-' + ++source.nextSlot; } while (source.preparedSlots.some(s => s.id === id));
  source.preparedSlots.push({ id, spellId: op.spellId, level, ...(modifiers.length && { metamagic:modifiers }), ...(op.heighten && { heighten: true }), ...(op.poolId ? { poolId: op.poolId } : {}) });
  delete source.legacy;
  return id;
}

export function castingOperation(system, op, context = {}) {
  const casting = system.spellcasting;
  const player = context.source?.role === 'player' || context.role === 'player';
  if (op.type === 'casting.migrate') {
    requireRule(!player, 'casting_gm_only', '仅 GM 可分配旧法术位');
    return migrate(system, op.allocations);
  }
  const source = choose(casting, op.castingSourceId);
  if (op.type === 'casting.configure') {
    requireRule(!player, 'casting_gm_only', '仅 GM 可调整施法职业属性');
    requireRule(['casterLevel','concentrationMisc','ability'].includes(op.field), 'casting_invalid_field', '不支持的施法字段');
    if (op.field === 'ability') {
      requireRule(['int','wis','cha'].includes(op.value), 'casting_invalid_ability', '请选择智力、感知或魅力');
      source.ability = op.value;
    } else {
      requireRule(Number.isSafeInteger(Number(op.value)), 'casting_invalid_value', '请输入整数');
      source[op.field] = op.field === 'casterLevel' ? count(op.value) : Number(op.value);
    }
    syncCasting(system);
    return { changed: true, value: source[op.field] };
  }
  if (op.type === 'casting.pool') {
    requireRule(!player && valid(op.poolId), 'casting_gm_only', '仅 GM 可配置专属法术位');
    const existing = source.pools.find(p => p.id === op.poolId);
    requireRule(existing || source.pools.length < 16, 'casting_pool_limit', '专属位数量过多');
    const pool = existing || { id: op.poolId, spellSlots: slotTable(), spellIds: [] };
    if (valid(op.name)) pool.name = op.name;
    if (op.spellIds) pool.spellIds = ids(op.spellIds).filter(id => spellLevelFor(source, id) != null);
    if (op.maxByLevel) changeMax(pool, table(op.maxByLevel));
    if (!existing) source.pools.push(pool);
    return { changed: true };
  }
  const pool = op.poolId ? source.pools.find(p => p.id === op.poolId) : source;
  requireRule(pool, 'casting_pool_invalid', '指定的专属法术位不存在');
  if (['casting.learn', 'casting.forget', 'casting.prepare', 'casting.unprepare'].includes(op.type)) {
    return { changed: true, value: manageSpell(system, source, pool, op) };
  }
  const level = Number(op.level);
  if (!ranks.includes(level)) return { changed: false, blocked: 'invalid_spell_level' };
  const slot = pool.spellSlots[level];
  let value;
  if (op.type === 'casting.spend' || op.type === 'casting.refund') {
    const refund = op.type === 'casting.refund';
    if (source.period !== op.period) return { changed: false, blocked: 'casting_period_changed' };
    const prepared = source.preparedSlots.find(s => s.id === op.preparedSlotId);
    if (!refund) {
      const benefits = castingBenefits(system,source);
      const resolved = resolveCasting(casting, op, Boolean(hasFeat({ system }, '法术升阶')), benefits.metamagic || [], benefits);
      requireRule(!resolved.blocked && resolved.slotLevel === level && resolved.selection.poolId === op.poolId &&
        resolved.selection.replacedSpellId === op.replacedSpellId &&
        resolved.selection.preparedSlotId === op.preparedSlotId && slot.current >= 1,
      'spell_slot_conflict', '法术位已变化，请重新预览');
    } else if (slot.current >= maxOf(slot) || op.preparedSlotId && source.type === 'prepared' &&
      (!prepared?.spent || prepared.level !== level || prepared.spellId !== (op.replacedSpellId || op.spellId) || prepared.poolId !== op.poolId)) {
      return { changed: false, blocked: 'spell_slot_conflict' };
    }
    if (prepared && source.type === 'prepared') {
      if (refund) delete prepared.spent;
      else prepared.spent = true;
    }
    slot.current += refund ? 1 : -1;
  } else if (op.type === 'spellSlot.set-max') {
    slot.maxOverride = op.value === '' || op.value == null ? null : count(op.value);
    value = maxOf(slot);
    slot.current = Math.min(slot.current, value);
  } else if (op.type === 'spellSlot.step' || op.type === 'spellSlot.set-current') {
    const delta = Number.isSafeInteger(Number(op.amount)) ? Number(op.amount) : 0;
    slot.current = Math.max(0, Math.min(maxOf(slot), op.type === 'spellSlot.step' ? slot.current + delta : count(op.value)));
  } else return { changed: false, blocked: 'unknown_casting_operation' };
  syncCasting(system);
  return { changed: true, value: value ?? slot.current };
}

function changeMax(pool, maxByLevel) {
  for (const level of ranks) {
    const slot = pool.spellSlots[level];
    const spent = maxOf(slot) - slot.current;
    slot.max = count(maxByLevel[level]);
    slot.current = Math.max(0, maxOf(slot) - spent);
  }
}

function advanceSource(system, source, def, nextLevel, created) {
  const oldLevel = source.progressionLevel;
  const slots = def.spellSlotsByLevel || {};
  const bonus = def.bonusSlotsByLevel || {};
  const maxima = pool => Object.fromEntries(ranks.map(rank => [rank, pool.spellSlots[rank].max]));
  const mod = Math.floor(((system.attributes[source.ability] || 10) - 10) / 2);
  const capacity = (pool, row, rank) => {
    if (row?.[rank] == null) return 0;
    const extra = pool === source && rank && mod >= rank ? 1 + Math.floor((mod - rank) / 4) : 0;
    return count(row[rank]) + extra;
  };
  const adjust = (pool, rows) => {
    if (!rows[nextLevel]) return;
    changeMax(pool, Object.fromEntries(ranks.map(rank => [rank,
      pool.spellSlots[rank].max + capacity(pool, rows[nextLevel], rank) - capacity(pool, rows[oldLevel], rank)])));
  };
  const bonusPool = source.pools.find(pool => pool.id === 'class-bonus');
  const history = { castingSourceId: source.id, created, oldLevel, casterLevel: source.casterLevel,
    maxima: maxima(source),
    ...(bonusPool && { bonus:maxima(bonusPool) }),
    ...(source.knownLimit && { knownLimit:source.knownLimit }),
    ...(source.preparedLimit && { preparedLimit:source.preparedLimit }) };
  const effective = level => count(level + Number(def.spellcasting?.casterLevelOffset || 0));
  source.progressionLevel = nextLevel;
  source.casterLevel = count(source.casterLevel + effective(nextLevel) - effective(oldLevel));
  // A separate pool can be reconstructed only when the old regular slots
  // exactly match the class table and ability, without overrides or other pools.
  // Ambiguous legacy totals may already include the domain slots.
  const splitBonus = !bonusPool && !source.legacy && !source.pools.length &&
    (oldLevel === 0 || (slots[oldLevel] && ranks.every(rank =>
      source.spellSlots[rank].maxOverride == null &&
      source.spellSlots[rank].max === capacity(source, slots[oldLevel], rank))));
  adjust(source, slots);
  if (def.spellsKnownByLevel?.[nextLevel]) source.knownLimit = table(def.spellsKnownByLevel[nextLevel]);
  if (def.spellsPreparedByLevel?.[nextLevel]) source.preparedLimit = table(def.spellsPreparedByLevel[nextLevel]);
  if (bonus[nextLevel]) {
    const pool = bonusPool || { id: 'class-bonus', name: def.id === 'cleric' ? '领域位' : '职业奖励位',
      spellIds: [], spellSlots: slotTable() };
    if (!bonusPool) source.pools.push(pool);
    if (splitBonus) changeMax(pool, bonus[nextLevel]);
    else adjust(pool, bonus);
  }
  return history;
}

export function advanceCasting(system, classDef, preview, plan = {}, context = {}) {
  const casting = system.spellcasting;
  const spec = classDef?.spellcasting || {};
  const level = preview.nextClassLevel;
  if (spec.advanceWhen && !spec.advanceWhen[level - 1]) return [];
  if (!spec.advanceWhen && !spec.ability && !preview.delta.casterLevel) return [];
  requireRule(!casting.migrationRequired, 'casting_migration_required', '请先让 GM 分配原有法术位');
  const sources = casting.sources ||= [];
  if (spec.advanceWhen) {
    const selected = plan.castingSourceIds || [plan.castingSourceId];
    const traditions = spec.traditions || ['any'];
    requireRule(Array.isArray(selected) && selected.length === traditions.length && new Set(selected).size === selected.length &&
      selected.every(valid), 'casting_source_required', '请明确选择原有施法职业');
    const definitions = context.classDefinitions || context.classes || [];
    const targets = selected.map(id => choose(casting, id));
    const needs = [...traditions];
    for (const source of targets) {
      const i = needs.includes(source.tradition) ? needs.indexOf(source.tradition) : needs.indexOf('any');
      requireRule(i !== -1 && (!spec.requiredClassId || source.classId === spec.requiredClassId),
        'casting_source_invalid', '该职业不能获得本次进阶施法提升');
      needs.splice(i, 1);
    }
    const history = targets.map(source => {
      const def = definitions.find(d => d.id === source.classId);
      requireRule(def?.spellSlotsByLevel, 'casting_table_missing', '找不到所选原职业的施法表');
      return advanceSource(system, source, def, source.progressionLevel + 1, false);
    });
    syncCasting(system);
    return history;
  }
  const existing = sources.find(s => s.classId === preview.classId);
  const source = existing || normalizeSource({ ...spec, name: preview.className, id: preview.classId,
    spellListKey: classDef.spellListKey }, system);
  if (!existing) sources.push(source);
  const history = advanceSource(system, source, classDef, source.progressionLevel + 1, !existing);
  if (sources.length > 1) {
    const legacy = sources.filter(item => item.legacy).map(item => item.id);
    if (legacy.length) history.legacyBefore = legacy;
    for (const item of sources) delete item.legacy;
  }
  syncCasting(system);
  return [history];
}

export function previewCasting(system, classDef, preview, plan, context) {
  const model = structuredClone(system);
  if (preview.abilityBump && Object.hasOwn(model.attributes, preview.abilityBump)) model.attributes[preview.abilityBump]++;
  return advanceCasting(model, classDef, preview, plan, context).map(entry => {
    const source = choose(model.spellcasting, entry.castingSourceId);
    const spellSlotsDelta = {};
    for (const rank of ranks) {
      const delta = source.spellSlots[rank].max - entry.maxima[rank];
      if (delta) spellSlotsDelta[rank] = delta;
    }
    return { castingSourceId: source.id, name: source.name, ability: source.ability,
      before: entry.casterLevel, after: source.casterLevel, spellSlotsDelta };
  });
}

export function revertCasting(system, history) {
  const casting = system.spellcasting;
  for (const entry of history) {
    const source = choose(casting, entry.castingSourceId);
    if (entry.created) {
      casting.sources = casting.sources.filter(item => item.id !== source.id);
      const remaining = casting.sources[0];
      if (casting.sources.length === 1 && entry.legacyBefore?.includes(remaining.id)
          && !remaining.preparedSlots.length) {
        const known = remaining.type === 'spontaneous' ? remaining.knownSpellIds : remaining.spellbook;
        if (JSON.stringify(known) === JSON.stringify(learnedIds(system, remaining))) remaining.legacy = true;
      }
      if (!casting.sources.length) {
        delete casting.primarySourceId;
        casting.ability = null;
        casting.casterLevel = 0;
        for (const rank of ranks) {
          casting.spellSlots[rank] = { max: 0, current: 0 };
          system.runtime.spellSlots[rank] = { maxOverride: null, current: 0 };
        }
      }
      continue;
    }
    source.casterLevel = entry.casterLevel;
    source.progressionLevel = entry.oldLevel;
    for (const key of ['knownLimit','preparedLimit']) {
      if (entry[key]===undefined) delete source[key];
      else source[key]=entry[key];
    }
    changeMax(source, entry.maxima);
    const bonus = source.pools.find(p => p.id === 'class-bonus');
    if (bonus && entry.bonus) changeMax(bonus, entry.bonus);
    else if (bonus) source.pools = source.pools.filter(pool => pool !== bonus);
    const available = new Map();
    source.preparedSlots = source.preparedSlots.filter(slot => {
      const key = JSON.stringify([slot.poolId, slot.level]);
      const pool = slot.poolId ? source.pools.find(p => p.id === slot.poolId) : source;
      if (!pool) return false;
      const left = available.get(key) ?? (source.type === 'hybrid' && source.preparedLimit
        ? source.preparedLimit[slot.level] : maxOf(pool.spellSlots[slot.level]));
      available.set(key, left - 1);
      return left > 0;
    });
  }
  syncCasting(system);
}
