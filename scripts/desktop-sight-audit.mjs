import assert from 'node:assert/strict';

// Temporary SVG sentinels are placed in the actual map, below the fog. Read
// their transformed pixel centers on each animation frame, including snaps.
async function zoomAudit({game,owner,tokenId}) {
  await owner.call('Page.bringToFront');
  const pause=ms=>new Promise(ok=>setTimeout(ok,ms));
  await game(owner,async (a,id)=>{
    await a.vision.setSource(id);
    a.map.setView([a.mapPackage.height-2406,3399.75],5,{animate:false});
  },tokenId);
  await pause(950);
  const {x,y,w}=await game(owner,a=>{
    const map=a.map, fog=document.querySelector('.rpgmap-vision-fog-perception');
    const svg=document.querySelector('[data-feature-id="residence-17-gate"]').ownerSVGElement;
    const pane=map.getContainer(),r=pane.getBoundingClientRect();
    const state={frames:0,mid:0,counts:{},failures:[],views:[],outside:0};
    const probes=[
      ['door',3399.75,2402.25],['wall',3403,2403],['unknown',3445,2407],['north',3401,2359],
      ['gate',3399.6,2404.53],['front',3403.09,2404.84],['window',3396.61,2404.27]
    ].map(([label,x,y],i)=>{
      const n=document.createElementNS('http://www.w3.org/2000/svg','circle');
      n.setAttribute('cx',x);n.setAttribute('cy',y);n.setAttribute('r',i<4 ? .21 : .01);
      n.setAttribute('fill',i<4?'#ff00ff':'transparent');svg.append(n);
      return [label,n];
    });
    const sample=()=>{
      const box=fog.getBoundingClientRect(),style=getComputedStyle(fog);
      const mid=pane.classList.contains('leaflet-zoom-anim')||pane.querySelector('.leaflet-zoom-anim');
      if(mid)state.mid++;
      state.frames++;
      const z=map.getZoom();
      if(z!==state.views.at(-1))state.views.push(z);
      for(const [label,node] of probes) {
        const b=node.getBoundingClientRect(),cx=b.x+b.width/2,cy=b.y+b.height/2;
        if(cx<r.x+1||cx>r.right-1||cy<r.y+1||cy>r.bottom-1)continue;
        const x=Math.floor((cx-box.x)*fog.width/box.width),y=Math.floor((cy-box.y)*fog.height/box.height);
        let alpha=0;
        if(x>=0&&x<fog.width&&y>=0&&y<fog.height)alpha=fog.getContext('2d').getImageData(x,y,1,1).data[3];
        else {
          state.outside++;
          if(style.boxShadow.startsWith('rgb(14, 19, 23)')&&Math.max(box.x-cx,cx-box.right,box.y-cy,cy-box.bottom)<parseFloat(style.boxShadow.split(' ').at(-1)))alpha=255;
        }
        if(!b.width||!box.width||style.visibility==='hidden'||style.opacity!=='1'||!node.isConnected)alpha=0;
        const hidden=['door','wall','unknown','north'].includes(label);
        state.counts[label]=(state.counts[label]||0)+1;
        if((hidden&&alpha!==255||!hidden&&alpha===255&&!mid&&map.getZoom()===5)&&state.failures.length<8)
          state.failures.push({label,z,alpha,frame:state.frames,cx,cy,x,y,shadow:style.boxShadow,mid:!!mid});
      }
      state.handle=requestAnimationFrame(sample);
    };
    window.stopProbe=()=>{cancelAnimationFrame(state.handle);delete state.handle;probes.forEach(([,node])=>node.remove());return state};
    sample();
    return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};
  });
  for(const [position,dy] of [[0,150],[0,-150],[0,430],[.41,450],[.41,-450],[0,-430],[0,290],[0,-290]]) {
    await owner.call('Input.dispatchMouseEvent',{type:'mouseWheel',x:Math.round(x+position*w),y:Math.round(y),deltaY:dy,deltaX:0});
    await pause(430);
  }
  await game(owner,a=>{a.map.setView([a.mapPackage.height-2406,3399.75],4,{animate:false})});await pause(300);for(const n of [1,-1]){
    await game(owner,(a,d)=>a.map.panBy([d,0],{animate:true,duration:.32})&&true,Math.round(n*w*.45));
    await pause(410);
  }
  const result=await owner.evaluate('window.stopProbe()');
  assert.deepEqual(result.failures,[]);
  assert.ok(result.views.length>=5 && result.mid>0 && ['door','wall','unknown','gate','front','window'].every(k=>result.counts[k]>0),JSON.stringify(result));
  return result;
}

export async function checkSight({game,owner,gm,tokenId,findings}) {
  const zoom=await zoomAudit({game,owner,gm,tokenId});
  await game(owner,a=>{a.map.setView([a.mapPackage.height-2406,3399.75],5,{animate:false})});
  const states=[];
  for(const action of ['open','close','damage','restore']){
    const result=await game(gm,async(a,action)=>{
      const featureId='residence-17-gate';
      if(['open','close'].includes(action))await a.world.performOperations([{type:'scene.door.use',payload:{sceneId:a.world.getActiveScene().id,featureId,action}}]);
      else await a.interaction[action](featureId);
      return a.interaction.stateForFeature(featureId).destroyed;
    },action);
    await new Promise(ok=>setTimeout(ok,750));
    const state=await game(owner,a=>{
      const fog=document.querySelector('.rpgmap-vision-fog-perception'),b=fog.getBoundingClientRect(),m=a.map.getContainer().getBoundingClientRect();
      const p=a.map.latLngToContainerPoint([a.mapPackage.height-2402.25,3399.75]);
      const alpha=fog.getContext('2d').getImageData((p.x+m.x-b.x)*fog.width/b.width,(p.y+m.y-b.y)*fog.height/b.height,1,1).data[3];
      const gate=a.interaction.stateForFeature('residence-17-gate');
      return {alpha,open:gate.open,destroyed:gate.destroyed};
    });
    states.push({action,result,state});
  }

  assert.deepEqual(states.map(s=>s.state.alpha===255),[false,true,false,true]);
  assert.deepEqual(states.map(s=>s.state.destroyed),[false,false,true,false]);
  findings.push({test:'player zoom, near faces and blocked interior through door state changes',passed:true,zoom,states});
}
