import { inspectMapArchive, mapFileHash, readMapArchiveFiles, writeMapArchiveFiles } from '../../src/packages/map-archive.js';

import { designDependencies, sceneEdition } from '../../src/scene/design-references.js';

function check(ok) {
  if (!ok) throw Object.assign(Error('地图修正历史、关联版本或资源校验失败。'),{code:'invalid_map_design'});
}
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export const matchesDesign=(ref,other)=>!!ref&&!!other&&ref.id===other.id&&ref.version===other.version&&ref.fingerprint===other.fingerprint;
// The data passed here still carries its published layout version.
export function designVersion(composition,data,svg) {
  return 'design-'+mapFileHash(Buffer.from(JSON.stringify([composition,data,svg]))).slice(0,32);
}

// The publication a correction came from is provenance only. Retain the
// original, each effective version and (for legacy imports) its matched layout.
// No unapproved branch or authoring library is needed for a later reversal.
export function designReferences(scene,{preset=false}={}) {
  const history=scene.mapDesign?.history;
  if (!preset&&!scene.mapDesign&&!sceneEdition(scene.mapPackage)) return [];
  const refs=new Map(), operations=new Set();
  const validRef=ref=>ref && typeof ref.id==='string' && /^editor-[a-z0-9-]+$/.test(ref.id) && ref.id===scene.mapPackage?.id &&
    typeof ref.version==='string' && /^(?:\d{1,5}\.\d{1,5}\.\d{1,5}|design-[a-f0-9]{32})$/.test(ref.version) && validHash(ref.fingerprint);
  function add(ref) {
    check(validRef(ref));
    const existing=refs.get(ref.version);
    check(!existing||matchesDesign(existing,ref));
    refs.set(ref.version,{id:ref.id,version:ref.version,fingerprint:ref.fingerprint});
  }
  if (!scene.mapDesign) {
    add(scene.mapPackage);
    return [...refs.values()];
  }
  check(Array.isArray(history)&&history.length);
  let last=scene.mapDesign.base;
  add(last);
  for (const [index,h] of history.entries()) {
    check(h && typeof h.id==='string' && h.id && !operations.has(h.id) && h.number===index+1 && matchesDesign(h.before,last) &&
      Array.isArray(h.ids) && h.ids.length && new Set(h.ids).size===h.ids.length &&
      h.ids.every(s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,79}$/.test(s)) &&
      Array.isArray(h.names) && h.names.every(s=>typeof s==='string') &&
      validRef(h.source) && sceneEdition(h.after) && validHash(h.request) && h.receipt?.id===h.id &&
      Number.isSafeInteger(h.revision) && h.revision>=1 && h.revision===h.receipt.revision && h.number===h.receipt.number &&
      typeof h.receipt.backupId==='string' && h.receipt.backupId && h.ids.length===h.receipt.objects &&
      matchesDesign(h.after,h.receipt.after) &&
      (!h.undo || operations.has(h.undo)));
    operations.add(h.id);
    if (h.layoutBefore) add(h.layoutBefore);
    add(h.after);
    last=h.after;
  }
  check(matchesDesign(last,scene.mapPackage));
  return [...refs.values()];
}

export function requiredDesigns(world) {
  const refs=new Map();
  const byVersion=new Map();
  const {scenes,presets}=designDependencies(world);
  const entries=[...scenes.flatMap(s=>designReferences(s)),
    ...presets.flatMap(p=>designReferences({mapPackage:p.data.map},{preset:true}))];
  for (const ref of entries) {
    const key=ref.id+'@'+ref.version;
    check(!byVersion.has(key)||byVersion.get(key)===ref.fingerprint);
    check(!refs.has(ref.fingerprint)||matchesDesign(refs.get(ref.fingerprint),ref));
    byVersion.set(key,ref.fingerprint);
    refs.set(ref.fingerprint,ref);
  }
  return [...refs.values()];
}

// ONE copy per image even when dozens of editions refer to it. All names
// in the inner ZIP are derived from an inventory fingerprint or file hash.
export async function packDesignFiles(maps,refs) {
  const parts=new Map();
  for (const ref of refs) {
    const {files,manifest,fingerprint}=await maps.verifiedMap(ref);
    parts.set('maps/'+fingerprint+'.json',files.get('manifest.json'));
    for (const record of manifest.files) parts.set('blobs/'+record.sha256,files.get(record.path));
  }
  check(parts.size && parts.size<=4096 && [...parts.values()].reduce((n,b)=>n+b.length,0)<=512*1024*1024);
  const bytes=writeMapArchiveFiles(parts);
  check(bytes.length<=256*1024*1024);
  return bytes;
}

export function unpackDesignFiles(bytes,refs) {
  const parts=readMapArchiveFiles(bytes,{validateFile:name=>check(/^(?:maps\/[a-f0-9]{64}\.json|blobs\/[a-f0-9]{64})$/.test(name))});
  const used=new Set(), packages=[];
  // The ZIP reader already limits the total size of all distinct entries.
  // Reused images count once, just as on export.
  for (const ref of refs) {
    const root='maps/'+ref.fingerprint+'.json';
    const raw=parts.get(root);
    check(raw);
    used.add(root);
    let manifest;
    try {manifest=JSON.parse(raw.toString('utf8'))}
    catch {check(false)}
    check(manifest && typeof manifest==='object');
    check(manifest.id===ref.id && manifest.version===ref.version && Array.isArray(manifest.files) && manifest.files.length<=4095);
    const files=new Map([['manifest.json',raw]]);
    let total=raw.length;
    for (const record of manifest.files) {
      check(validHash(record?.sha256) && typeof record.path==='string' && !files.has(record.path));
      const key='blobs/'+record.sha256, part=parts.get(key);
      check(part && record.size===part.length && (total+=part.length)<=512*1024*1024);
      if (!used.has(key))check(mapFileHash(part)===record.sha256);
      used.add(key);
      files.set(record.path,part);
    }
    // Validate one reconstructed version at a time. Keep references to the
    // deduplicated file buffers, not a separate archive for each revision.
    check(inspectMapArchive(writeMapArchiveFiles(files,{compress:total>240*1024*1024})).fingerprint===ref.fingerprint);
    packages.push({ref,files});
  }
  check(used.size===parts.size);
  return packages;
}

// Validate every part, including collisions with local immutable versions,
// before publishing any file. Repeated imports can reuse identical packages.
export async function installDesignFiles(maps,bytes,refs) {
  const packages=unpackDesignFiles(bytes,refs);
  const needed=[];
  for (const item of packages) {
    try {check(matchesDesign(item.ref,maps.get(item.ref)))}
    catch(e) {if(e.code!=='map_package_not_found')throw e;needed.push(item);continue}
    await maps.verifiedMap(item.ref);
  }
  for (const {ref,files} of needed) {
    await maps.install(writeMapArchiveFiles(files));
    await maps.verifiedMap(ref);
  }
}
