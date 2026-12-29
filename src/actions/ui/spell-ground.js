import { escapeHtml as esc } from '../../ui/html.js';
import { selectSpellRank } from './spell-rank.js';

// Positions, time and payment come from the referee's preview. A player
// submits only an aim and the two editable dimensions of the spell.
const n = value => Number(Number(value).toFixed(2));
const position = p => '('+n(p.x)+', '+n(p.y)+')';
const side = {through:'穿墙',near:'近侧',far:'远侧'};

const landingText=t=>(t.avoided?'避险至 ':'坠至 ')+position(t)+' · 高度 '+n(t.elevationMeters)+' m';

function landings(rows, review) {
  if (!rows?.length) return '';
  const toggle = review ? 'data-ground-avoid' : 'data-ground-safe';
  return (review?'<b>勾选避险，未选坠坑。批准时复核落点。</b> ':'<b>勾选避险</b> ')+rows.map(t=>{
    const result = landingText(t);
    return '<label><input type="checkbox" '+toggle+'="'+esc(t.tokenId)+'"'+(t.avoided?' checked':'')+'> '+
      esc(t.name)+' · '+(review?'<span aria-live="polite" data-landing="'+result+'">'+result+'</span>':result)+'</label>';
  }).join('');
}

export function describeAvoidance(box) {
  const label=box.nextElementSibling;
  label.textContent=box.checked===box.defaultChecked ? label.dataset.landing : box.checked?'移至坑外':'坠入坑底';
}

// Evaders share a finite rim. Changing one choice can move other pawns,
// so only the latest complete plan may unlock the approval button.
const previews=new WeakMap();
export async function previewAvoidance(card,request,preview) {
  const boxes=[...card.querySelectorAll('input[data-ground-avoid]')];
  boxes.forEach(describeAvoidance);
  const apply=card.querySelector('[data-action-resolve=apply]');
  if (!apply || !request || !preview) return;
  const key={};
  previews.set(card,key);
  const {resolutionId,...aim}=request;
  aim.groundAvoidIds=boxes.filter(b=>b.checked).map(b=>b.dataset.groundAvoid);
  apply.dataset.approveLabel ||= apply.textContent;
  apply.disabled=true;
  apply.textContent='核对落点…';
  try {
    const {ground,errors}=await preview(aim);
    if (previews.get(card)!==key || !card.isConnected) return;
    if (errors?.length || ground?.conflicts?.length) throw Error(errors?.[0] || ground.conflicts[0].message);
    const rows=boxes.map(b=>ground?.landings?.find(l=>l.tokenId===b.dataset.groundAvoid));
    if (rows.length!==ground?.landings?.length || rows.some((r,i)=>!r || r.avoided!==boxes[i].checked))
      throw Error('受影响的角色已变化，请驳回后重新瞄准。');
    boxes.forEach((b,i)=>{b.nextElementSibling.textContent=landingText(rows[i])});
    apply.disabled=false;
  } catch (e) {
    if (previews.get(card)===key && card.isConnected) boxes[0].nextElementSibling.textContent=e.message;
  } finally {
    if (previews.get(card)===key) {
      apply.textContent=apply.dataset.approveLabel;
      previews.delete(card);
    }
  }
}

export function groundFields({spell,locked,headingDeg},preview) {
  const g=preview.ground;
  let html=spell.allowLegacy ? '<select data-ground-mode aria-label="施放方式"><option value="map">地图施法</option><option value="legacy"'+
    (spell.ground?'':' selected')+'>原有施法</option></select>' : '';
  if (!g || !spell.ground) return html;
  if (g.maxLengthMeters) {
    html+='<label>墙长 <input type="number" data-ground-length aria-label="墙长（米）" min="0.1" step="any" required max="'+
      n(g.maxLengthMeters)+'" value="'+n(g.lengthMeters)+'"> / '+n(g.maxLengthMeters)+' m</label>';
    if (g.hotSide) html+='<button type="button" data-ground-hot="'+(g.hotSide==='left'?'right':'left')+
      '" title="切换热侧">热侧 · '+(g.hotSide==='left'?'左':'右')+' ⇄</button>';
  }
  if (locked) {
    html+='<label>方向 <input type="number" data-ground-angle min="0" max="360" step="any" required title="正北为 0°，顺时针旋转" value="'+n(headingDeg)+'"> °</label>';
    if (preview.gm) html+=landings(g.landings,false);
  }
  return html;
}

export function changeGround(session,target) {
  const {spell}=session;
  if (spell.allowLegacy && target.matches('[data-ground-mode]')) {
    spell.ground=target.value==='map' ? {} : null;
    // A manual variant may require selected targets or a different slot.
    // Rebuild the available payments along with the new, unlocked template.
    selectSpellRank(spell);
    for (const k of ['effectChoice','areaId','terrainEnabled','excluded','groundAvoidIds','guard','remote'])
      delete spell[k];
    session.selectedTargetIds.clear();
    session.allyOverridden=false;
    session.locked=false;
    return 'preview';
  }
  if (!spell.ground) return false;
  if (target.matches('[data-ground-safe]')) {
    const id=target.dataset.groundSafe;
    const ids=spell.groundAvoidIds ||= new Set();
    if (target.checked) ids.add(id); else ids.delete(id);
  } else if (target.matches('[data-ground-length],[data-ground-angle]')) {
    if (!target.reportValidity()) return false;
    if (target.matches('[data-ground-angle]')) session.headingDeg=target.valueAsNumber%360;
    else spell.ground.lengthMeters=target.valueAsNumber;
    spell.groundAvoidIds=null;
  } else return false;
  return true;
}

export function groundReport(g,gm,pending) {
  if (!g) return '';
  const rows=[g.summary];
  if (pending && g.resource) rows.push('批准后消耗 '+g.resource.spellLevel+' 环法术位 ×'+g.resource.amount);
  if (gm) {
    if (g.point) rows.push([g.floorId,position(g.point),n(g.headingDeg)+'°'].join(' · '));
    if (pending) {
      for (const t of g.affected || []) rows.push([t.name,side[g.groups?.[t.tokenId]]].filter(Boolean).join(' · '));
      rows.push(...(g.warnings || []));
    }
  }
  return '<div class="chat-action-terrain">'+rows.filter(Boolean).map(row=>'<div>'+esc(row)+'</div>').join('')+
    (pending && gm ? landings(g.landings,true) : '')+'</div>';
}
