// Local Chrome GM proof helpers for old campaigns. The same UI driver is
// used for the individual dark-view checks and the full-floor contact sheets.
import assert from 'node:assert/strict';
import {waitFor} from './p8-chrome.mjs';
import {waitImages} from './p8-cases.mjs';

export const state=b=>b.invoke(a=>{
  const s=a.world.getActiveScene();
  return {world:a.world.get().id,scene:s.id,ref:s.mapPackage,lights:s.lights,
    doors:s.featureStates,events:s.sceneEvents,fields:s.fields,tokens:s.tokens,history:s.mapDesign?.history||[]};
});

export async function panel(b,{interior=true}={}) {
  if(!await b.evaluate('document.querySelector("[data-vision-lights]")?.getClientRects().length'))
    await b.hit('[data-vision-tool]');
  if(interior)await b.hit('[data-roof-mode="reveal-interior"]');
  await waitImages(b);
}

// Click exactly one visible light and its own toolbar, not a similarly
// named button elsewhere in the app. Compare every neighbour after commit.
export async function toggle(b,{lightId},proof,trace) {
  const before=await state(b);
  const target=before.lights.find(l=>l.id===lightId);
  const on=target.state==='extinguished';
  target.state=on?'lit':'extinguished';
  await b.hit('[data-vision-lights]');
  await b.hit('.rpgmap-light-token-dot[data-light-id="'+lightId+'"]');
  const at=await waitFor(()=>b.invoke((_,id,label)=>{
    const selected=document.querySelectorAll('.rpgmap-light-token-dot.selected');
    if(selected.length!==1 || selected[0].dataset.lightId!==id) return;
    const button=[...document.querySelectorAll('[data-rpgmap-light-toolbar] button')]
      .find(e=>e.textContent===label && !e.disabled);
    if(!button)return;
    button.scrollIntoView({block:'nearest'});
    const r=button.getBoundingClientRect();
    if (r.width && r.height) return [r.x+r.width/2,r.y+r.height/2];
  },lightId,on?'开启':'关闭'),'single-light control '+lightId);
  if(proof)await b.screen(proof);
  // The application coalesces vision updates in requestAnimationFrame. A
  // callback registered before that work can see unfinished DOM. Sample at
  // layout delivery (after the RAF callbacks), before Chrome paints the pair.
  if(trace)await b.invoke((a,id)=>new Promise(resolve=>{
    const root=a.map.getContainer();
    const changes=[],early=[];
    const probe=document.createElement('div');
    probe.style.cssText='position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;contain:strict;width:1px;height:1px';
    document.body.append(probe);
    let handle;
    function sample(list) {
      const slot=root.querySelector('[data-lamp-for="'+id+'"]');
      const [on,off]=[...slot.children].map(g=>g.getAttribute('display')!=='none');
      const spill=!!root.querySelector('[data-scene-light-spill="'+id+'"]');
      const picture=on===off?'ambiguous':on?'lit':'off';
      const pair=picture+'/'+(spill?'lit':'off');
      if(list.at(-1)!==pair)list.push(pair);
    }
    const observer=new ResizeObserver(()=>{sample(changes);resolve(true)});
    observer.observe(probe);
    function tick(){
      sample(early);
      probe.style.width=probe.style.width==='1px'?'2px':'1px';
      handle=requestAnimationFrame(tick);
    }
    window.endInnLampTrace=()=>{
      cancelAnimationFrame(handle);
      observer.disconnect();
      probe.remove();
      return {early,changes};
    };
    handle=requestAnimationFrame(tick);
  }),lightId);
  await b.click(...at);
  await waitFor(()=>b.invoke((a,id,v)=>a.world.getActiveScene().lights.find(l=>l.id===id)?.state===v &&
    document.querySelector('.rpgmap-light-token-dot[data-light-id="'+id+'"]')?.dataset.state===v,
  lightId,target.state),'save and render '+lightId);
  await b.hit('[data-vision-lights]');
  await b.mouse('mouseMoved',35,44);
  await waitImages(b);
  if(trace) {
    const {changes,early}=await b.invoke(async()=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const result=window.endInnLampTrace();
      delete window.endInnLampTrace;
      return result;
    });
    const order=['off/off','lit/lit'];
    assert.deepEqual(changes,on?order:order.reverse(),lightId+' artwork/spill '+changes.join(', '));
    trace.push({beforePaint:changes,earlyCallback:early});
  }
  const after=await state(b);
  assert.deepEqual(after,before,'Only the chosen light may change: '+lightId);
  return after;
}
