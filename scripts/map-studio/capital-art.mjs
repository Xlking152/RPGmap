// Only migrate checked-in studio sources. Historical exports and user-supplied
// editor documents retain their own shapes, texture references and overrides.
const pairs = [
  ['tea-prop-2','tea-house-lantern-light','kit-palace'],
  ['tea-prop-4','tea-house-brazier-light','kit-coals'],
  ['tea-prop-5','street-lantern-west','kit-palace'],
  ['tea-prop-6','street-lantern-east','kit-palace'],
];

export function bindLamps(name,draft,bindings) {
  const image = key => {
    let slot=draft.images.find(i=>i.key===key);
    if (!slot) {
      const path=Object.keys(bindings).find(p=>bindings[p]===key);
      const id=path?.match(/^assets\/(img-[a-f0-9]{64})\.webp$/)?.[1];
      if (!id) throw Error('缺少灯具素材 '+key);
      const label=(key.startsWith('kit-palace')?'朱木宫灯':'赤铜炭盆')+(key.endsWith('-off')?' · 熄灭':' · 点亮');
      draft.images.push(slot={id,key,label});
    }
    return slot.id;
  };
  if (/^ward-\d+$/.test(name)) {
    for (const lamp of draft.objects) {
      if (lamp.kind!=='light'||lamp.texture||!/-lamp-[01]$/.test(lamp.id)) continue;
      const key=lamp.id.endsWith('-0')?'kit-coals':'kit-palace';
      // Leave the original editor footprint (0.42 m) intact.
      lamp.texture=image(key);
      lamp.alternate=image(key+'-off');
    }
  }
  if (name==='south-market') {
    for (const [prop,,key] of pairs) {
      const fixture=draft.objects.find(i=>i.id===prop);
      const old=draft.images.find(i=>i.id===fixture?.texture);
      if (!['se-l4-song-lantern-stand','se-l4-song-brazier-bronze'].includes(old?.key)) continue;
      fixture.texture=image(key);
      if (!draft.objects.some(o=>o.texture===old.id||o.alternate===old.id)) draft.images.splice(draft.images.indexOf(old),1);
    }
  }
}

function switchable(light,image,on,off,free=false) {
  const at=free?' data-lamp-at="'+[light.floorId,light.x,light.y].join()+'"':'';
  const draw=(path,visible)=>'<g'+(visible?'':' display="none"')+'>'+image.replace(on,path)+'</g>';
  return '<g data-lamp-for="'+light.id+'"'+at+'>'+draw(on,light.state==='lit')+draw(off,light.state!=='lit')+'</g>';
}

export function capitalArt({data,svg},path) {
  const lights=new Map(data.lights.map(light=>[light.id,light]));
  for (const part of ['lantern','coals']) {
    const id='residence-17-light-'+part;
    if (lights.get(id)?.attachedFeatureId!=='residence-17-'+part) throw Error('住宅灯具不匹配 '+id);
    svg=svg.replace('data-lamp-for="light-west-copy-'+part+'"','data-lamp-for="'+id+'"');
  }
  // Two rotated houses use local drawing coordinates. Confirm the transformed
  // centre against the actual world light instead of relying on document order.
  svg=svg.replace(/<circle cx="(8|12)" cy="(4\.2|11\.8)" r="\.18" fill="#fbce7c" stroke="#573221" stroke-width="\.07"\/>/g,
    (_,x,y,offset)=>{
      const parent=[...svg.slice(0,offset).matchAll(/<g transform="translate\((\d+) (\d+)\) rotate\((-?\d+)\) translate\(-10 -8\)">/g)].at(-1);
      if (!parent) throw Error('缺少灯具所在楼面');
      const [,cx,cy,deg]=parent,angle=deg*Math.PI/180;
      const X=+cx+(x-10)*Math.cos(angle)-(y-8)*Math.sin(angle);
      const Y=+cy+(x-10)*Math.sin(angle)+(y-8)*Math.cos(angle);
      const light=data.lights.find(i=>i.floorId==='L4-1'&&Math.hypot(i.x-X,i.y-Y)<.001);
      if (!light) throw Error('未匹配楼面灯具 '+[X,Y]);
      const key=x==='8'?'kit-coals':'kit-palace',on=path(key);
      const image='<image href="'+on+'" x="'+(x-.45)+'" y="'+(y-.45)+'" width=".9" height=".9"/>';
      return switchable(light,image,on,path(key+'-off'),true);
    });
  // These four props have their own destructible feature. Keep both feature
  // nodes and draw a single fixture, only while the stock pairing still fits.
  for (const [prop,id,key] of pairs) {
    const light=lights.get('light-'+id),feature=data.features.find(f=>f.id===prop);
    if (!light||!feature||feature.floorId!==light.floorId||
        Math.hypot(feature.center[0]-light.x,feature.center[1]-light.y)>.001) continue;
    const marker=new RegExp('(<g [^>]*data-feature-id="'+id+'"[^>]*>)<circle [^>]+/><path [^>]+/>');
    if (!marker.test(svg)) continue;
    const drawing=new RegExp('(<g [^>]*data-feature-id="'+prop+'"[^>]*><g [^>]*>)(<image [^>]+/>)');
    const match=svg.match(drawing),on=path(key);
    if (match?.[2].includes('href="'+on+'"')) {
      svg=svg.replace(marker,'$1').replace(drawing,(_,tag,img)=>tag+switchable(light,img,on,path(key+'-off')));
    }
  }
  return svg;
}
