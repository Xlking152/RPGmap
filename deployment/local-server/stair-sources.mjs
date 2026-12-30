import { mapFileHash, packageFingerprintFromHashes } from '../../src/packages/map-archive.js';
import { deriveId } from '../../src/map-editor/blueprint-geometry.js';
import { fixtureMarkup } from '../../src/map-editor/fixture-art.js';
import { designVersion } from './design-files.mjs';
import sheet from '../../素材库/百户朱漆楼梯.json' with {type:'json'};
import loft from '../../素材库/百户夹楼.json' with {type:'json'};

// Keep the decision beside the immutable package. The public descriptor must
// never contain the editor layout, owner table, or a GM's adoption history.
const sources = new WeakMap();
export const stairSources = map => sources.get(map);
export const stairSlots = ['texture','alternate'];
export const originalPair = s => Object.fromEntries(stairSlots.map(slot =>
  [slot,'img-'+s.assets[s.slots[slot].sourceId].sha256]));

export function flightTag(s,id,slot) {
  return slot==='texture'
    ? `<g id="feature-${id}" data-feature-id="${id}" data-layer="L4" data-floor-id="${s.slots.texture.floorId}">`
    : `<g data-landing-for="${id}" pointer-events="none">`;
}

function receipt(path,text) {
  const bytes=Buffer.from(text);
  return {path,size:bytes.length,sha256:mapFileHash(bytes)};
}

// The two registered receipts differ in the owner table. A GM who selected
// only the beds never adopted the rest of each household's new master.
function approvedLoft(s,m,hash) {
  const receipt=s.normalizedLoft, c=m.composition;
  if (!receipt || s.mapId!==loft.mapId || s.blueprint.id!==loft.blueprintId) return false;
  if (hash===receipt.export) return m.version===loft.projectVersion && c.layout.version===m.version &&
    c.sceneRevision===undefined && c.adopted===undefined;
  if (hash!==receipt.adopted || c.sceneRevision!==true || !/^design-[0-9a-f]{32}$/.test(m.version) ||
      ![s.packages[0].version,receipt.priorArtVersion].includes(c.layout.version) || !c.adopted) return false;
  // The digest already authenticates every ID, object and owner. Check the
  // separate per-object adoption journal before accepting this scene edition.
  const beds=new Set(Object.keys(c.owners).filter(id=>{
    const o=c.owners[id];
    return o.blueprintId===loft.blueprintId && o.version===loft.version;
  }));
  return beds.size===s.instances.length && [...beds].every(id=>c.adopted[id]===loft.projectVersion) &&
    Object.entries(c.adopted).every(([id,v])=>beds.has(id) ||
      v===receipt.priorArtVersion && s.instances.some(row=>row.objectId===id));
}

// A direct v1/v2 -> v3 adoption has no separate local-bed publication.
// The original city also needs the stone stair in this batch, unless a
// previous GM operation already applied it. Match the unmodified receipt
// before normalising any of its art or owner versions.
function directStair(s,{manifest:m,data,svg},beds,origin,matches) {
  const {lot,projectVersion:last}=loft.override;
  const {directStone,priorArtVersion}=s.normalizedLoft;
  const c=m.composition, journal=c.adopted;
  if (origin>=3 || !directStone || !journal || matches.length!==beds.size-1 ||
      Object.keys(journal).length!==beds.size+(origin===0?1:0) ||
      ![...beds.keys()].every(id=>journal[id]===last)) return;
  const id=s.instances.find(row=>row.lot===lot)?.objectId;
  const stone=c.layout.objects.find(o=>o.id===id);
  if (!stone || c.owners[id]?.fixedArt || origin===0 && ![priorArtVersion,last].includes(journal[id]) ||
      !stairSlots.every(slot=>stone[slot]==='img-'+directStone[slot])) return;
  if (m.version===designVersion(c,{...data,version:c.layout.version},svg)) return id;
}

// The same furnished city can come from a full export, or a GM adopting
// individual beds. Check each real owner against its own publication first.
// Only the temporary receipt shares a common owner version. All bed shapes,
// IDs, SVG, gameplay data and assets remain part of the exact digest.
function loftLayout(s,archive,owners,matches) {
  const m=archive.manifest;
  const r=s.normalizedLoft, c=m.composition, base=c.layout.version;
  if (!r?.layouts || s.mapId!==loft.mapId || s.blueprint.id!==loft.blueprintId) return;
  const {lot,localVersion:local,projectVersion:last,version}=loft.override;
  const editions=[s.packages[0].version,r.priorArtVersion,loft.projectVersion,local,last];
  const origin=editions.indexOf(base), journal=c.adopted || {};
  if (origin<0) return;
  if (c.sceneRevision===true) {
    if (!/^design-[0-9a-f]{32}$/.test(m.version) ||
        c.adopted!==undefined && (!c.adopted || typeof c.adopted!=='object' || Array.isArray(c.adopted))) return;
  } else if (origin<3 || c.sceneRevision!==undefined || c.adopted!==undefined || m.version!==base) return;

  const beds=new Map(s.instances.map(row=>[deriveId(row.ownerId,loft.sourceId),row.lot]));
  const direct=directStair(s,archive,beds,origin,matches);
  for (const [id,v] of Object.entries(journal)) {
    if (editions.indexOf(v)<=origin) return;
    if (v===r.priorArtVersion) {
      if (!s.instances.some(row=>row.objectId===id)) return;
    } else if ((!beds.has(id) && id!==direct) || v===local && beds.get(id)!==lot) return;
  }
  const sources=new Set();
  let selected;
  for (const [id,n] of beds) {
    if (n===lot) selected=journal[id] || base;
    else sources.add(journal[id] || base);
  }
  if (sources.size!==1) return;
  const accepted=[];
  if (sources.has(last)) {
    if (selected===last && !(direct && journal[direct]===last)) accepted.push(r.layouts.uniform);
    if (selected===local || base===last || direct) accepted.push(r.layouts.retained);
  } else if (selected===local && sources.has(base===local?local:loft.projectVersion)) accepted.push(r.layouts.local);
  // Undoing the local move from a scene opened directly on the v2 export.
  else if (base===loft.projectVersion && !Object.keys(journal).length) accepted.push(r.export);
  if (!accepted.length) return;
  const normalized={...owners};
  for (const [id,owner] of Object.entries(owners)) if (owner.blueprintId===loft.blueprintId) {
    const v=journal[id] || base;
    if (owner.version!==(v===last?version:editions.indexOf(v)>=2?loft.version:loft.fromVersion)) return;
    normalized[id]={...owner,version:loft.version};
  }
  return {owners:normalized,accepted};
}

// Verify an edited derivative against the *original* distribution receipt.
// Only the two art slots of registered flights and the edition identifiers
// may differ. Restoring those on a throwaway copy must reproduce everything
// else, including owner mappings, SVG, rules and the complete asset inventory.
export function resolveStairSources(archive,s=sheet) {
  const {manifest:m,data,fingerprint}=archive;
  let {svg}=archive;
  if (m.id!==s.mapId || s.schemaVersion!==1 || s.kind!=='stair' || s.policy!=='appearance-only') return;
  const base=s.packages[0];
  const c=m.composition;
  if (c?.schema!==1 || c.layout?.id!==m.id || !Array.isArray(c.layout.objects) || !c.owners) return;
  if (fingerprint===base.fingerprint && m.version===base.version) return s.instances;
  const pair=originalPair(s), extra=new Set(), matches=[];
  const byId=new Map(s.instances.map(row=>[row.objectId,row]));
  const files=new Map(m.files.map(f=>[f.path,f]));
  const owners={...c.owners};
  const objects=c.layout.objects.map(o=>{
    const row=byId.get(o.id);
    if (!row || o.kind!=='stair') return o;
    byId.delete(o.id);
    const {fixedArt,...owner}=owners[o.id] || {};
    owners[o.id]=owner;
    let unchanged=!fixedArt;
    for (const slot of stairSlots) {
      if (o[slot]===pair[slot]) continue;
      unchanged=false;
      if (!!o.texture!==!!o.alternate) return o;
      const file=o.texture && m.files.find(f=>'img-'+f.sha256===o[slot] && f.path.startsWith('assets/'+o[slot]+'.'));
      if (o.texture && !file) return o;
      // Removing the pair is also a local edit. Only accept the editor's
      // exact vector fallback, never strip arbitrary hand-drawn SVG here.
      const points=!o.texture && data.features.find(f=>f.id===o.id)?.geometry?.points;
      const down=slot==='alternate', tag=flightTag(s,o.id,slot);
      const current=fixtureMarkup(o,points,down,()=>file.path);
      const original=fixtureMarkup({...o,...pair},null,down,()=>s.assets[s.slots[slot].sourceId].archivePath);
      svg=svg.replace(tag+current+'</g>',()=>tag+original+'</g>');
      if (file) extra.add(file.path);
    }
    if (unchanged) matches.push(row);
    return {...o,...pair};
  });
  if (!matches.length) return;
  const version=base.version;
  const json=JSON.stringify({...data,version});
  // An author may have reused art that is already present elsewhere.
  for (const path of extra) if (!svg.includes(path) && !json.includes(path)) files.delete(path);
  files.set('map.json',receipt('map.json',json));
  files.set('map.svg',receipt('map.svg',svg));
  const layout=data.version===m.version && loftLayout(s,archive,owners,matches);
  const composition={schema:c.schema,layout:{...c.layout,version,objects},owners:layout?.owners || owners};
  const normalized={...m,version,composition,files:[...files.values()]};
  const hashes=normalized.files.map(f=>[f.path,f.sha256]);
  const hash=packageFingerprintFromHashes(normalized,hashes);
  if (layout ? layout.accepted.includes(hash) : hash===base.fingerprint || data.version===m.version && approvedLoft(s,m,hash))
    return matches;
}

export function rememberStairSources(map,archive) {
  if (map.id!==sheet.mapId) return;
  // A malformed optional authoring record cannot invalidate a playable map.
  try {
    const links=resolveStairSources(archive);
    if (links?.length) sources.set(map,links);
  } catch { /* unrecognised provenance keeps the embedded art */ }
}
