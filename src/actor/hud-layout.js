// Persist references only. A shortcut never contains actor data, a roll formula
// or an operation. Every activation looks the reference up in the live actor.
export const HUD_SLOT_COUNT = 4;
export const HUD_MACRO_LIMIT = 8;
export const HUD_PIN_LIMIT = 10;
export const HUD_OPERATIONS = Object.freeze(['hud.slot','hud.bars','hud.setPins','hud.setMacros']);
export const HUD_GROUP_LIMIT = 48;
export const HUD_CONDITION_LIMIT = 5;
export const HUD_BAR_LIMIT = 96;
export const HUD_COMPARISONS = ['>=', '<=', '>', '<', '==', '!='];

const record = v => v && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => record(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
const id = v => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
const check = v => id(v) && /^(ability|skill|save):.+/.test(v);
const reference = v => check(v) || v === 'primary' || (id(v) && /^(action|item|feature|form):.+/.test(v));
export const barId = v => id(v) && (v === 'hp' || /^(resource|slot):.+/.test(v));
export const barColor = v => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);

// A stored skill id always wins, even if another row has the same display
// name or shares a standard skill. Only absent ids may use a ruleset alias.
export function hudSkillIndex(skills, checks) {
  const owners = new Map(skills.map(row => [row.id, row]));
  const keys = new Map();
  for (const row of skills) {
    const key = row.standardId;
    if (key && (!owners.has(key) || owners.get(key) === row) && !keys.has(key)) keys.set(key, row);
  }
  const reference = row => 'skill:' + (keys.get(row.standardId) === row ? row.standardId : row.id);
  const resolve = ref => {
    if (typeof ref !== 'string' || !ref.startsWith('skill:')) return ref;
    const exact = owners.get(ref.slice(6));
    if (exact) return reference(exact);
    return checks?.canonicalRef?.(ref) || ref;
  };
  return {reference, resolve};
}

function condition(value) {
  if (!record(value) || !id(value.id)) return null;
  const {field, id: key, op} = value;
  if (field === 'resource') {
    if (!exact(value,['field','id','op','value']) || !barId(key) || !HUD_COMPARISONS.includes(op)
        || !Number.isFinite(value.value) || Math.abs(value.value)>1e9) return null;
    return {field, id:key, op, value:value.value};
  }
  if (!exact(value,['field','id','op']) || !['status','form'].includes(field) || !['is','not'].includes(op)) return null;
  return {field, id:key, op};
}

export function normalizeHudSlot(value) {
  if (!record(value) || !id(value.label) || value.label.length>32) return null;
  const {type,label,refs} = value;
  if (type === 'check') {
    if (!exact(value,['type','label','match','conditions','then','otherwise']) ||
        !['all','any'].includes(value.match) || !Array.isArray(value.conditions) ||
        !value.conditions.length || value.conditions.length>HUD_CONDITION_LIMIT ||
        !check(value.then) || !check(value.otherwise)) return null;
    const conditions = value.conditions.map(condition);
    if (conditions.includes(null)) return null;
    return {type,label,match:value.match,conditions,then:value.then,otherwise:value.otherwise};
  }
  if (!['group','single'].includes(type) || !exact(value,['type','label','refs']) || !Array.isArray(refs) ||
      !refs.length || refs.length>(type==='group'?HUD_GROUP_LIMIT:1) || refs.length!==new Set(refs).size ||
      !refs.every(ref=>reference(ref) || (type==='group' && typeof ref==='string' && /^script:[0-3]$/.test(ref)))) return null;
  return {type,label,refs:[...refs]};
}

function bars(entries) {
  if (!Array.isArray(entries) || entries.length>HUD_BAR_LIMIT) return null;
  const seen=new Set();
  const out=[];
  for (const entry of entries) {
    if (!exact(entry,['id','color','sheet','hud'])) return null;
    const {id,color,sheet,hud}=entry;
    if (!barId(id) || seen.has(id) || !barColor(color) || typeof sheet!=='boolean' || typeof hud!=='boolean'
        || (id==='hp' && (!sheet || !hud || out.length))) return null;
    seen.add(id);
    out.push({id,color,sheet,hud});
  }
  return out;
}

function pins(values) {
  const ids=new Set();
  for (const value of Array.isArray(values)?values:[]) {
    const key=String(value || '').trim();
    if (key) ids.add(key);
    if (ids.size===HUD_PIN_LIMIT) break;
  }
  return [...ids];
}

function macros(values) {
  return Array.isArray(values) ? values.slice(0,HUD_MACRO_LIMIT).map(m=>record(m)?{...m}:null) : [];
}

export function normalizeHudPreferences(source) {
  const result={};
  if (Array.isArray(source.hudPins)) result.hudPins=pins(source.hudPins);
  if (Array.isArray(source.hudMacros)) result.hudMacros=macros(source.hudMacros);
  if (Array.isArray(source.hudSlots)) {
    result.hudSlots=Array.from({length:HUD_SLOT_COUNT},(_,i)=>normalizeHudSlot(source.hudSlots[i]));
  }
  if (Array.isArray(source.hudBars)) result.hudBars=bars(source.hudBars) || [];
  return result;
}

export function validHudLayoutOperation(op) {
  if (op?.type==='hud.slot') {
    return exact(op,['type','index','slot','before']) && Number.isInteger(op.index) && op.index>=0 && op.index<HUD_SLOT_COUNT &&
      [op.slot,op.before].every(v=>v===null || Boolean(normalizeHudSlot(v))) && !op.slot?.refs?.includes(`script:${op.index}`);
  }
  return op?.type==='hud.bars' && exact(op,['type','entries','before']) && Boolean(bars(op.entries) && bars(op.before));
}

// Compare the edited slot only. Other slots may change while this editor is open.
export function applyHudLayoutOperation(system,op) {
  // Legacy actor operations retain their original truncation and return shapes.
  if (op?.type==='hud.setPins') {
    system.hudPins=pins(op.pins);
    return {changed:true,value:[...system.hudPins]};
  }
  if (op?.type==='hud.setMacros') {
    system.hudMacros=macros(op.macros);
    return {changed:true,value:system.hudMacros};
  }
  if (!validHudLayoutOperation(op)) return {changed:false,blocked:'invalid_hud_operation'};
  const single=op.type==='hud.slot';
  const current=single ? system.hudSlots?.[op.index] ?? null : system.hudBars || [];
  const before=single ? normalizeHudSlot(op.before) : bars(op.before);
  if (JSON.stringify(current)!==JSON.stringify(before)) return {changed:false,blocked:'document_field_conflict',message:'配置已更新，请重新打开后再编辑'};
  const value=single ? normalizeHudSlot(op.slot) : bars(op.entries);
  if (single) {
    system.hudSlots ||= Array(HUD_SLOT_COUNT).fill(null);
    system.hudSlots[op.index]=value;
  } else system.hudBars=value;
  return {changed:true,value};
}
