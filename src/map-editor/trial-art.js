import { openingIcon } from '../interaction/opening-art.js';
import { guardMapPress } from '../interaction/action-press.js';
import { renderUiIcon } from '../ui/icons.js';

export function drawTrial({trial,canvas,defs,board,box,scale,svg,dot,trace,damageFill,guides}) {
  const ray=(points,fill) => trace('polygon',points.map(p => Array.isArray(p) ? p : [p.x,p.y]),{fill,'pointer-events':'none'});
  for (const ring of [...trial.holes,...trial.pits]) board.append(ray(ring,damageFill('crater')));
  if (trial.light) {
    board.append(svg('rect',{...box,'pointer-events':'none',fill:'#0e1c31a1'}));
    for (const [i,l] of trial.lights.entries()) {
      const id='lit-'+i;
      defs.append(svg('clipPath',{id},[ray(l.polygon,'white')]));
      board.append(ray(l.polygon,l.color+'4a'),dot([l.x,l.y],l.brightRadiusUnits,
        {fill:l.color+'78','clip-path':'url(#'+id+')','pointer-events':'none'}));
    }
  }
  for (const [i,t] of trial.tokens.entries()) {
    if (t.floorId!==trial.floorId) continue;
    const r=Math.max(t.diameterMeters/2,8/scale);
    const attrs={'data-pawn':t.id,cursor:'pointer'};
    board.append(dot([t.x,t.y],r,{...attrs,stroke:t.id===trial.token ? '#ffce5e' : 'white','stroke-width':3,
      fill:t.id===trial.token ? '#00594e' : '#364e67'}),svg('text',{...attrs,x:t.x,y:t.y,
      'text-anchor':'middle',dy:'.35em',fill:'white','font-size':r*1.18,'font-weight':650},[String(i+1)]));
  }
  if (trial.role) {
    canvas.append(svg('rect',{...box,fill:'#192733'}));
    defs.append(svg('clipPath',{id:'trial-los'},[ray(trial.los || [],'white')]));
    board.setAttribute('clip-path','url(#trial-los)');
  }
  drawControls({trial,scale,svg,guides,dot,trace});
}

// The buttons are HTML controls in map space. Their hit areas stay the
// same size at any zoom. Only the rehearsal endpoint can move a pawn.
function drawControls({trial,scale,svg,guides,dot,trace}) {
  if (!['walk','toggle','vault'].includes(trial.action)) return;
  guardMapPress(guides);
  const placed=[];
  const pawn=trial.tokens.find(t=>t.id===trial.token);
  for (const {x,y,id,kind,open,locked,climb,broken,to} of trial.controls || []) {
    const rim=kind==='rim';
    // Reserve the entire open menu, including the vault/close buttons.
    const width=to && !broken && !climb ? (rim ? 68 : 100) : 36;
    let dy=rim ? -54 : -16;
    while (placed.some(p=>(x-p.x)*scale<p.width && (p.x-x)*scale<width && Math.abs((y-p.y)*scale+dy-p.dy)<34)) dy+=36;
    placed.push({x,y,dy,width});
    const node=svg('foreignObject',{transform:'translate('+x+' '+y+') scale('+1/scale+')',x:-16,y:dy,
      width:150,height:32,'pointer-events':'none',class:'trial-use'});
    node.onpointerdown=e=>e.stopPropagation();
    const button=(label,icon,cmd)=>{
      const b=document.createElement('button');
      b.type='button';
      b.title=label;
      b.setAttribute('aria-label',label);
      b.dataset.trialAction=cmd;
      b.innerHTML=icon;
      b.onclick=e=>{ if (e.detail<2) trial.interact(cmd,id); };
      node.append(b);
      return b;
    };
    const vault=kind==='window' && to;
    const state=locked?'locked':broken?'broken':open?'open':'closed';
    const label=locked?'门已上锁':rim?(climb?'爬出':'跳入')+' · 高差 '+Number(Math.abs(to.elevationMeters-pawn.elevationMeters).toFixed(2))+' m':
      broken?'翻过破窗':vault?'翻窗或关闭窗板':(open?'关':'开')+(kind==='window'?'窗':'门');
    const icon=rim?renderUiIcon(climb?'arrow-up':'chevron-down'):openingIcon(kind,state);
    const main=button(label,icon,rim?'rim':broken?'vault':'toggle');
    main.disabled=!!locked;
    if (to) {
      if (!broken && !climb) {
        const options=rim?[button('确认'+label,renderUiIcon('check'),'rim')]:
          [button('翻窗',renderUiIcon('arrow-out'),'vault'),button('关窗板',openingIcon('window','closed'),'toggle')];
        main.dataset.trialAction=rim?'jump':'window';
        const expand=yes=>{
          for(const option of options) option.hidden=!yes;
          main.setAttribute('aria-expanded',yes);
        };
        expand(false);
        main.onclick=e=>{if(e.detail<2)expand(options[0].hidden)};
        node.onfocusout=e=>{if(!node.contains(e.relatedTarget))expand(false)};
        node.onkeydown=e=>{
          if(e.key==='Escape'&&!options[0].hidden){
            e.stopPropagation(); e.preventDefault(); expand(false); main.focus(); node.onmouseleave();
          }
        };
      }
      const dest=[to.x,to.y], preview=svg('g',{'pointer-events':'none',stroke:'#3debd0',display:'none'},[
        trace('polyline',[[x,y],dest],{fill:'none','stroke-width':2,'stroke-dasharray':'3 3'}),
        dot(dest,9/scale,{fill:'#00675991','stroke-width':2/scale})]);
      guides.append(preview);
      node.onmouseenter=node.onfocusin=()=>preview.removeAttribute('display');
      node.onmouseleave=()=>preview.setAttribute('display','none');
      node.addEventListener('focusout',e=>{if(!node.contains(e.relatedTarget))node.onmouseleave()});
    }
    guides.append(node);
  }
}
