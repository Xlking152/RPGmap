import { intersectionArea,polygonBounds,boundsOverlap } from '../engine/geometry.js';
import { primaryFloorId,listRoofAutoHideZones } from '../engine/floors.js';

// Pull artwork out of the parsed XML before it joins the live document. The
// geometry, masks and stable feature nodes remain available to simulation.
// Only existing, archive-validated SVG hrefs can ever be restored here.
export function prepareRoomDetails(svg,map,view,allowRoomWarm,nodes) {
  const details = Array.isArray(map.interiorDetails) ? map.interiorDetails : [];
  const planes = Array.isArray(map.artworkPlanes) ? map.artworkPlanes.filter(p=>p?.scope==='inside') : [];
  if (!details.length && !planes.length) return;
  const entries=new Map(), byId=new Map(map.features.map(f => [f.id,f]));
  nodes??=new Map([...svg.querySelectorAll('[data-feature-id]')].map(n => [n.getAttribute('data-feature-id'),n]));
  const images=[];
  const street=primaryFloorId(map);
  const capture = (image,users) => {
    const href=image.getAttribute('href');
    if (!href || href[0]==='#') return;
    image.removeAttribute('href');
    const asset={image,href,count:0};
    images.push(asset);
    for (const row of users) (row.images??=[]).push(asset);
  };
  for (const record of details) {
    const node=nodes.get(record?.id), feature=byId.get(record?.id);
    const ring=feature?.geometry?.points;
    if (!node || !ring?.length || entries.has(feature.id) || !record.zone) continue;
    const saved=node.ownerDocument.createDocumentFragment();
    const entry={node,saved,zone:record.zone,ring,bounds:polygonBounds(ring),floorId:feature.floorId || street};
    entries.set(feature.id,entry);
    for (const img of node.querySelectorAll('image')) capture(img,[entry]);
  }
  if (planes.length) {
    const zones=new Map(listRoofAutoHideZones(map).map(z => [z.id,z.polygon]));
    const layers=new Map(planes.map(p=>['art-plane-'+p.id,p]));
    for (const node of svg.querySelectorAll('[data-plane][data-room-zone]')) {
      const ref=node.getAttribute('data-plane'), zone=node.getAttribute('data-room-zone');
      const plane=layers.get(ref),ring=zones.get(zone);
      if (!plane || !ring) continue;
      entries.set(node,{node,zone,ring,bounds:polygonBounds(ring),floorId:plane.floorId || street,
        saved:node.ownerDocument.createDocumentFragment()});
    }
    const users=new Map();
    for (const use of svg.querySelectorAll('use[href^="#art-plane-"]')) {
      const ref=use.getAttribute('href').slice(1);
      if (!users.has(ref)) users.set(ref,new Set());
      const parent=use.closest('[data-room-zone],[data-feature-id]');
      users.get(ref).add(entries.get(parent) || entries.get(parent?.getAttribute('data-feature-id')));
    }
    for (const image of svg.querySelectorAll('image[id^="art-plane-"]')) {
      const rows=users.get(image.id);
      if (rows && !rows.has(undefined)) capture(image,[...rows]);
    }
  }
  if (!entries.size) return;
  // A pattern can be shared by many rooms or also by the street. Never
  // defer a shared exterior asset, and install each texture only once.
  const uses=new Map();
  for (const shape of svg.querySelectorAll('[fill^="url(#art-pattern-"]')) {
    const id=shape.getAttribute('fill').slice(5,-1);
    if (!uses.has(id)) uses.set(id,new Set());
    const owner=shape.closest('[data-room-zone],[data-feature-id]');
    uses.get(id).add(entries.get(owner) || entries.get(owner?.getAttribute('data-feature-id')));
  }
  for (const image of svg.querySelectorAll('pattern[id] image')) {
    const users=uses.get(image.parentElement.id);
    if (users && !users.has(undefined)) capture(image,[...users]);
  }
  const floors = new Map(), onScreen=new Set(), eligible=new Set(), warm=new Map();
  function park(row) {
    if (onScreen.delete(row)) {
      for (const asset of row.images || []) {
        if (!--asset.count) asset.image.removeAttribute('href');
      }
    }
    while (row.node.firstChild) row.saved.append(row.node.firstChild);
    row.node.setAttribute('data-detail','deferred');
  }
  for (const row of entries.values()) {
    park(row);
    if (!floors.has(row.floorId)) floors.set(row.floorId,[]);
    floors.get(row.floorId).push(row);
  }
  const win=view?.getContainer?.().ownerDocument.defaultView;
  let requested, mode='visible', released=0;
  try {
    if (win?.localStorage.getItem('rpgmap.diagnostics.enabled')==='true')
      requested=win.localStorage.getItem('rpgmap.diagnostics.rooms') || 'visible';
  } catch {}
  const urls=new Set(images.map(a=>a.href));
  const levels=(map.floors || []).slice().sort((a,b)=>a.floorIndex-b.floorIndex).map(f=>f.id);
  let apertures=new Map(),active,adjacent;
  // Diagnostic groups may only change scheduling. They cannot grant an
  // observer access, attach hidden SVG art or mutate authoritative state.
  const allowed=()=>requested && allowRoomWarm?.();
  const policy=()=>(requested==='prefetch'||requested==='full') && allowed() ? requested : 'visible';
  function releaseExcept(keep) {
    for (const [url,job] of warm) {
      if (keep?.has(url)) continue;
      warm.delete(url);
      job.img.removeAttribute('src');
      released++;
    }
  }
  function schedule(bounds) {
    mode=policy();
    if (mode==='visible') return releaseExcept();
    if (mode==='full' && warm.size===urls.size) return;
    const wanted=mode==='full' ? urls : new Set();
    if (mode==='prefetch' && bounds) {
      // Reserve nearby interiors and one storey in the direction of travel.
      // Never walk the entire building stack on a camera move.
      nearby: for (const id of [active,adjacent]) {
        for (const row of floors.get(id) || []) {
          if (!boundsOverlap(bounds,row.bounds,4.5/(map.metersPerUnit||1))) continue;
          for (const asset of row.images || []) {
            wanted.add(asset.href);
            if (wanted.size===8) break nearby;
          }
        }
      }
    }
    releaseExcept(wanted);
    for (const url of wanted) {
      if (warm.has(url)) continue;
      const img=new win.Image(),job={img};
      warm.set(url,job);
      img.fetchPriority='low';
      img.src=url;
      // A retired decode only updates its retired record, never the new view.
      img.decode().then(()=>job.ready=true,()=>job.failed=true);
    }
  }
  let release;
  function refresh(event) {
    if (!active) return;
    let bounds;
    if (view?.getBounds) {
      if (view.getZoom && !Number.isFinite(view.getZoom())) return;
      const b=view.getBounds();
      bounds={minX:b.getWest(),maxX:b.getEast(),minY:map.height-b.getNorth(),maxY:map.height-b.getSouth()};
      if (bounds.maxX<=0 || bounds.maxY<=0 || bounds.minX>=map.width || bounds.minY>=map.height) {
        win?.clearTimeout?.(release);
        for (const row of onScreen) park(row);
        mode=policy();
        releaseExcept();
        return;
      }
    }
    const visible=row=>!bounds || boundsOverlap(row.bounds,bounds);
    // Acquire new references before releasing old ones. A shared pattern
    // stays alive even when its last visible user changes in this frame.
    for (const row of eligible) {
      if (onScreen.has(row) || !visible(row)) continue;
      onScreen.add(row);
      for (const asset of row.images || []) {
        if (!asset.count++) asset.image.setAttribute('href',asset.href);
      }
      row.node.append(row.saved);
      row.node.setAttribute('data-detail','mounted');
    }
    // During continuous pan retain only recently seen, still authorised
    // details just outside the view. Never delay a floor or access change.
    let gap=0;
    win?.clearTimeout?.(release);
    if (event?.type==='move' && bounds && win?.setTimeout) {
      gap=Math.min((bounds.maxX-bounds.minX)/4,512/2**view.getZoom());
      release=win.setTimeout(refresh,150);
    }
    for (const row of onScreen) if (!eligible.has(row) || (bounds && !boundsOverlap(row.bounds,bounds,gap))) park(row);
    schedule(bounds);
  }
  function update({activeFloorId,hiddenZoneIds,peekPolygons,roofMode,revealed,breaches=[]}) {
    if (active!==activeFloorId) {
      const next=levels.indexOf(activeFloorId);
      adjacent=levels[next+(next<levels.indexOf(active)?-1:1)];
      active=activeFloorId;
    }
    if (revealed) apertures=revealed;
    const cuts=new Map();
    const outline=poly=>({poly,bounds:polygonBounds(poly)});
    for (const peek of peekPolygons) {
      if (!cuts.has(peek.zoneId)) cuts.set(peek.zoneId,[]);
      cuts.get(peek.zoneId).push(outline(peek.rings));
    }
    const holes=breaches.filter(h=>!h.belowFloorId || h.belowFloorId===active).map(h=>outline(h.polygon));
    eligible.clear();
    for (const id of [active,...apertures.keys()]) {
      const lower=apertures.get(id)?.map(outline);
      for (const row of floors.get(id) || []) {
        const exposed=polys=>polys?.some(p=>boundsOverlap(row.bounds,p.bounds) &&
          intersectionArea(row.ring,p.poly)>1e-7);
        const visible=id===active ? roofMode!=='show-roof' &&
          (hiddenZoneIds.has(row.zone) || exposed(cuts.get(row.zone)) || exposed(holes)) : exposed(lower);
        if (visible) eligible.add(row);
      }
    }
    refresh();
  }
  function reset() {
    win?.clearTimeout?.(release);
    active=undefined;
    eligible.clear();
    apertures=new Map();
    for (const row of onScreen) park(row);
    releaseExcept();
    mode='visible';
  }
  view?.on?.('move resize',refresh);
  return {
    update,reset,
    access(){ if (mode!==policy()) refresh(); },
    dispose(){ win?.clearTimeout?.(release); view?.off?.('move resize',refresh); },
    target(id){ const row=entries.get(id); return row && !onScreen.has(row) ? row.saved : null; },
    diagnostics(){
      const activeUrls=[...new Set(images.filter(a=>a.count).map(a=>a.href))];
      const jobs=[...warm.values()];
      return {mode,total:entries.size,mounted:onScreen.size,assets:urls.size,active:activeUrls.length,
        warmed:warm.size,ready:jobs.filter(j=>j.ready).length,failed:jobs.filter(j=>j.failed).length,released,
        ...(allowed()?{activeUrls,warmUrls:[...warm.keys()]}:{})};
    },
  };
}
