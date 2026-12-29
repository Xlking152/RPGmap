// Shared by the map canvas, a scratch rehearsal and the live scene. Each
// caller supplies only the floors its viewer is allowed to inspect.
export function floorStrip(doc,go,follow) {
  if (doc.head && !doc.getElementById('map-floor-rail')) {
    const style=doc.createElement('style');
    style.id='map-floor-rail';
    style.textContent=`
      .rpgmap-floor-pill:not([hidden]) { position:relative; display:flex; flex-direction:column; gap:3px; padding:4px; pointer-events:auto; border-radius:14px; background:#f9f9f3eb; box-shadow:0 3px 18px #0f2c3026; border:1px solid #183a3a2c }
      .rpgmap-floor-pill .rpgmap-floor-btn { position:relative; min-width:42px; max-width:88px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; padding:5px 8px; height:31px; font:650 12px/1.2 system-ui; background:transparent; border:none; color:#28453f; border-radius:10px; cursor:pointer; display:block }
      .rpgmap-floor-pill .rpgmap-floor-btn:hover { background:#e1ede9 }
      .rpgmap-floor-pill .rpgmap-floor-btn.active { background:#116e69; color:white }
      .rpgmap-floor-pill [data-occupied]::after { position:absolute; content:""; width:5px; height:5px; border-radius:50%; right:3px; top:4px; background:#e39938 }
      .rpgmap-floor-pill select { position:absolute; right:calc(100% + 6px); top:34%; width:128px; padding:6px; background:white; color:#163c37; border:1px solid #16464240; border-radius:7px }
      .map-editor-stage > .rpgmap-floor-pill { position:absolute; top:50%; right:14px; transform:translateY(-50%) }
    `;
    doc.head.append(style);
  }
  const bar = doc.createElement('div');
  bar.className='rpgmap-floor-pill';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','楼层切换');
  const win=doc.defaultView;
  let rows=[],active,acc=0,last=0,signature,pending,frame;
  function cancel() {
    if (frame!=null) win.cancelAnimationFrame(frame);
    frame=pending=undefined;
  }
  // Resolve every notch against the queued target, but render only the
  // latest storey for this frame. A click or changed permissions supersede it.
  function queue(dir) {
    if (!win?.requestAnimationFrame) return move(dir);
    const target=rows[rows.findIndex(f=>f.id===(pending??active))+dir];
    if (!target) return;
    pending=target.id;
    if (frame==null) frame=win.requestAnimationFrame(()=>{
      const id=pending;
      frame=pending=undefined;
      if (bar.isConnected && id!==active) go(id);
    });
  }
  const move = dir => {
    cancel();
    const target = rows[rows.findIndex(f => f.id===active)+dir];
    if (target) go(target.id);
  };
  bar.addEventListener?.('wheel',e => {
    e.stopPropagation(); e.preventDefault();
    if (!e.deltaY) return;
    if (e.timeStamp-last>200 || Math.sign(acc)!==Math.sign(e.deltaY)) acc=0;
    last=e.timeStamp;
    acc+=e.deltaY*(e.deltaMode ? 40 : 1);
    if (Math.abs(acc)>=32) { queue(-Math.sign(acc)); acc=0; }
  },{passive:false});
  bar.addEventListener?.('keydown',e => {
    if (e.target.tagName==='SELECT') { e.stopPropagation(); return; }
    if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation(); move(e.key==='ArrowUp' ? 1 : -1);
  });
  function button(label,title,fn,selected=false) {
    const b=doc.createElement('button');
    b.className='rpgmap-floor-btn'+(selected ? ' active' : '');
    b.type='button'; b.title=title; b.textContent=label; b.onclick=()=>{cancel();fn();};
    b.setAttribute('aria-label',title);
    bar.append(b);
    return b;
  }
  function update(list,id,pin) {
    const next=JSON.stringify([id,pin,list.map(f => [f.id,f.label])]);
    if (signature===next) return;
    cancel();
    signature=next;
    const focus = doc.activeElement && bar.contains?.(doc.activeElement);
    rows=list; active=id;
    bar.replaceChildren();
    bar.hidden=rows.length<2;
    if (bar.hidden) return;
    const index=rows.findIndex(f => f.id===id);
    const start=Math.max(0,Math.min(index-2,rows.length-5));
    const jump=doc.createElement('select');
    jump.setAttribute('aria-label','直达楼层'); jump.hidden=true;
    for (const f of [...rows].reverse()) {
      const opt=doc.createElement('option');
      opt.value=f.id; opt.textContent=f.label || f.id;
      jump.append(opt);
    }
    jump.value=id;
    jump.onchange=() => {cancel();const target=jump.value; jump.hidden=true; jump.value=id; go(target);};
    jump.onblur=() => {jump.hidden=true;};
    if (rows.length>5) button('⌃','上一层',() => move(1)).disabled=index===rows.length-1;
    let current;
    for (const f of rows.slice(start,start+5).reverse()) {
      const title=f.label || f.id;
      const selected=f.id===id;
      const b=button(title,selected ? title+' · 直达楼层' : title,() => {
        if (!selected) return go(f.id);
        jump.hidden=false; jump.focus();
        try { jump.showPicker?.(); } catch {}
      },selected);
      b.dataset.floorId=f.id;
      if (pin===f.id) b.dataset.occupied='true';
      if (selected) { b.setAttribute('aria-current','true'); current=b; }
    }
    if (rows.length>5) button('⌄','下一层',() => move(-1)).disabled=index===0;
    if (pin && follow) button('◎','回到角色',follow);
    bar.append(jump);
    if (focus) current?.focus?.({preventScroll:true});
  }
  return {bar,update,cancel};
}
