import { healthBand, healthBandColor } from '../../health/injury.js';
import { barColor, barId } from '../../actor/hud-layout.js';
import { steppedResourceValue } from '../../actor/resource-step.js';
import { renderUiIcon } from '../icons.js';

const colors=['#85bff5','#cd9aff','#f5bf71','#f69099','#59dadf','#dce989','#e69ad2'];
function colorFor(raw,index) {
  if (barColor(raw)) return raw;
  if (typeof raw==='string' && /^#[0-9a-f]{3}$/i.test(raw)) return '#'+[...raw.slice(1)].map(c=>c+c).join('');
  return colors[index%colors.length];
}

// Values come from the rule projection, including form, wounds and effect
// modifiers. A saved bar only overrides presentation, never current/max.
export function resourceMeters(actor,derived={},battle) {
  const system=actor?.system || {};
  const prefs=new Map((system.hudBars || []).map((entry,i)=>[entry.id,{...entry,rank:i}]));
  const rows=new Map();
  function add(id,name,data,color,defaults,glyph) {
    if (!barId(id) || rows.has(id) || data?.current==null || data.max==null ||
        !Number.isFinite(+data.current) || !Number.isFinite(+data.max)) return;
    const saved=prefs.get(id);
    const raw=data.calculations?.current?.baseValue;
    const lockedSteps=id.startsWith('resource:') && Number.isFinite(raw)
      ? [-1,1].filter(step=>{
        const next=steppedResourceValue(raw,data,step);
        return next===null || (step<0 && next===raw && data.current>0);
      }) : [];
    rows.set(id,{id,name:name || id,glyph,current:+data.current,max:+data.max,lockedSteps,
      ...(id==='hp' && { band:healthBand(data) }),
      color:barColor(saved?.color)?saved.color:color,
      sheet:id==='hp' || (saved?.sheet ?? defaults.sheet), hud:id==='hp' || (saved?.hud ?? defaults.hud),
      rank:id==='hp'?-1:saved?.rank ?? (prefs.size+rows.size)});
  }
  add('hp','生命值',derived.health,'#80d8bc',{},'pulse');
  const custom=new Map((system.runtime?.customResources || []).map(r=>[r.id,r]));
  (derived.resources || []).forEach((r,i)=>{
    if (r.id==='hp') return;
    const raw=custom.get(r.id) || derived.form?.resourceBases?.[r.id] || system.resources?.find?.(d=>d.id===r.id) || r;
    // A newly imported form may still have zeroed native pools. Keep them
    // discoverable until the player sets the initial values or hides them.
    const visible=r.max>0 || r.current!==0 || r.custom || Object.hasOwn(derived.form?.resourceBases || {}, r.id);
    add('resource:'+r.id,r.name,r,colorFor(raw.color,i),
      {sheet:Boolean(visible),hud:Boolean(visible && raw.showInHud!==false)},['sparkles','flame','gem','bolt'][i%4]);
  });
  for (const source of battle?.unranked ? [] : derived.spellcasting?.sources || []) {
    for (const slot of source.spellSlots || []) {
      if (!slot.level || (!slot.max && !slot.current)) continue;
      add(`slot:${source.id}:${slot.level}`,`${source.name} · ${slot.level} 环`,slot,
        colorFor(null,slot.level-1),{sheet:false,hud:false},'wand');
    }
  }
  return [...rows.values()].sort((a,b)=>a.rank-b.rank);
}

export function meterMarkup(r,esc,cls,glyph) {
  const pct=r.max>0 ? Math.max(0,Math.min(100,r.current/r.max*100)) : 0;
  // The warning temporarily overrides the paint only, never the saved color.
  const warning=r.id==='hp' && ['重伤','濒死','倒地'].includes(r.band) ? r.band : '';
  const color=healthBandColor(warning,r.color);
  const label=warning?`<span style="display:flex;gap:.4em;align-items:center"><span style="overflow:hidden">${esc(r.name)}</span><strong style="color:var(--bar)">${warning}</strong></span>`:`<span>${esc(r.name)}</span>`;
  return `<div class="${cls}" data-meter-id="${esc(r.id)}" style="--bar:${esc(color)}" title="${esc(r.name)}${warning?' · '+warning:''} · ${r.current} / ${r.max}">
    ${glyph ?? renderUiIcon(r.glyph,{size:15})}${label}
    <b>${r.current} <small>/ ${r.max}</small></b>
    <i><span style="width:${pct}%"></span></i></div>`;
}
