import { bindLamps, capitalArt } from './capital-art.mjs';
import {decorateScene} from './decorate.mjs';
import { roomLayer, placeFurniture } from './rooms.mjs';
import { finishScene, finishLandscape, textureStreetLinks } from './surfaces.mjs';
import { basename, resolve } from 'node:path';
import { assembleStandardMap } from '../../src/map-package/standard-assembly.js';
import { mapFileHash, buildMapArchive, inspectMapArchive, buildRegionBundleArchive, inspectRegionBundleArchive } from '../../src/packages/map-archive.js';
import { projectFromScene, applyScene } from '../../deployment/local-server/paired-scene.mjs';
import { assembleCity } from './city.mjs';
import { localFile, openDesign, openLibrary, projectRoot, resolveFiles, slug } from './library.mjs';

function sceneFiles(files,extra=new Map()) {
  const get=path=>extra.get(path)??files.get(path);
  return {
    exists:path=>!!get(path),readBaked:get,
    load(name,assets) {
      const path='assets/'+basename(name);
      const bytes=get(path);
      if (!bytes) return null;
      assets.set(path,bytes);
      return path;
    },
  };
}

export async function openMap(id,{root=projectRoot,library,sourceCommit,readSource,studio=true,pack='default'}={}) {
  library??=await openLibrary(root,{studio,pack});
  const dir=resolve(root,'maps/studio',slug(id));
  const read=readSource??(name=>localFile(dir,name));
  const json=async name=>JSON.parse(await read(name));
  const spec=await json('map.json');
  if (spec.id!==id || spec.schema!==1) throw Error('工程编号或格式不一致');
  const edition=spec.edition.split('.');
  if (studio) {
    // Give unaffected scene packages identical versions and bytes.
    const affected=spec.type!=='scene'||[...Object.values(spec.bindings),
      ...(await json('design.json')).images.map(i=>i.key),...(id==='forest-ambush-bridge'?['l1-rampart']:[])].some(k=>library.changed(k));
    if (!affected) library={...library,revision:0};
    edition[2]=String(Number(edition[2])+library.revision);
    spec.edition=edition.join('.');
  }
  const history=!studio&&spec.type!=='scene'
    ?JSON.parse(await localFile(resolve(root,'maps/compatibility'),'scenery.json')):null;
  const restore=history?.recipes[id].restore??{};
  const unalias=s=>history?Object.entries(restore).reduce((text,[file,[old]])=>text.replaceAll(file,old),
    s.replaceAll('assets/library/','assets/legacy/')):s;
  const bindings=Object.entries(spec.bindings).map(([p,key])=>[unalias(p),restore[p]?.[1]??key]);
  if (history) for (const [at,path,key] of history.recipes[id].drops) bindings.splice(at,0,[path,key]);
  const slots=studio?new Map(Object.entries(spec.slots??{})):new Map();
  const material=key=>slots.get(key)??key;
  const files=await resolveFiles(Object.fromEntries(bindings.map(([p,k])=>[p,material(k)])),library);
  // Stable logical IDs in the layout, current image hashes in the archive.
  const names=new Map();
  if (studio) for (const [path,bytes] of [...files]) {
    const next=path.replace(/img-[a-f0-9]{64}\./,'img-'+mapFileHash(bytes)+'.');
    if (next===path) continue;
    names.set(path,next);
    files.delete(path);
    files.set(next,bytes);
  }
  const update=text=>text.replace(/assets\/[\w./-]+/g,p=>names.get(p)??p);
  const designs=new Map();
  const layout=async prefix=>{
    const data=JSON.parse(unalias(update((await read(prefix+'layout.json')).toString())));
    let svg=unalias(update((await read(prefix+'layout.svg')).toString()));
    if (history&&(spec.type==='city'||prefix==='capital/')) {
      const {offsets}=history.recipes[id];
      for(let i=offsets.length-1;i>=0;i--)svg=svg.slice(0,offsets[i])+history.decor[i]+svg.slice(offsets[i]);
    }
    return {data,svg};
  };
  const design=async name=>{
    const draft=await json(name+'.json');
    if (studio&&id==='m7-layout-capital') bindLamps(name,draft,spec.bindings);
    if (slots.size) {
      const refs=JSON.stringify({...draft,images:[]});
      draft.images=draft.images.filter(i=>refs.includes(i.id)).map(i=>({...i,key:material(i.key)}));
    }
    return openDesign(draft,library);
  };

  if (spec.type==='scene') {
    const source=await json('layout.json');
    const index=structuredClone(library.index);
    for(const row of index.resources) if(slots.has(row.id)) {
      // Keep the logical role and placement. Use the selected library image
      // when the editor validates and opens the original locked shape.
      row.sha256=mapFileHash(await library.read(material(row.id)));
    }
    const {data}=await assembleStandardMap(source,{files:sceneFiles(files),assetIndex:index,archivedSurface:true});
    const identity=studio?{id,studio:true,version:source.version,fingerprint:mapFileHash(JSON.stringify(source))}:spec.reference;
    const base=projectFromScene(identity,source,index,{files,data});
    const project=await design('design');
    if (studio) {
      for(const image of project.images) {
        const original=base.project.images.find(i=>i.id===image.id);
        if(original) image.label=original.label;
      }
      if (project.id!==base.project.id) throw Error('工程布局或来源不符 '+id);
      project.version=spec.edition;
      base.project.sourceDigest=base.report.sourceDigest=project.sourceDigest=mapFileHash(JSON.stringify([id,base.project.sourceDigest,'studio',library.revision]));
    }
    designs.set(id,project);
    const compile=async (version,edits,preview=false)=>{
      const input=edits.get(id)??project;
      const edit=applyScene(base,{...input,version},{preview});
      const parts=await assembleStandardMap(edit.source,{
        files:sceneFiles(files,edit.files),assetIndex:index,archivedSurface:true,
      });
      if (studio) {
        await decorateScene(parts,library,slots);
        parts.svg=await finishScene(parts.svg,parts.assets,library);
      }
      const metadata={author:'RPGmap',...(edit.source.appearanceSource&&{appearanceSource:edit.source.appearanceSource})};
      return {...parts,metadata,source:edit.source};
    };
    return {spec,designs,base,index,files,compile};
  }
  if (spec.type==='city') {
    for (const name of spec.plans) designs.set(name,await design(slug(name)));
    return {spec,designs,async assemble(version,edits) {
      const base=await layout('');
      base.data.version=version;
      if (studio && spec.arrival && !version.startsWith('0.3.')) base.data.spawnPoints.unshift(spec.arrival);
      const plans=spec.plans.map(k=>edits.get(k)??designs.get(k));
      const built=await assembleCity({...base,assets:new Map(files)},plans,spec.lanes,studio);
      if (studio) {
        built.svg=await finishLandscape(built.data,built.svg,built.assets,library,{city:true,room:true});
        if (id==='m7-layout-capital') {
          const path=key=>update(bindings.find(([,k])=>k===key)[0]);
          built.svg=textureStreetLinks(capitalArt(built,path));
        }
      }
      return buildMapArchive({...built,metadata:{sourceCommit}});
    }};
  }
  if (spec.type!=='region') throw Error('未知地图工程类型');
  const layers=new Map();
  for (const {sceneKey} of spec.scenes) {
    const part=await layout(slug(sceneKey)+'/');
    layers.set(sceneKey,part);
    if (studio&&sceneKey.startsWith('room-')) designs.set(sceneKey,roomLayer(part,files,spec.edition));
  }
  return {spec,designs,async assemble(version,edits) {
    const scenes=[];
    for (const entry of spec.scenes) {
      const {bindings,...fields}=entry;
      const {data,svg:base}=layers.get(entry.sceneKey);
      const svg=edits.has(entry.sceneKey)?placeFurniture(base,designs.get(entry.sceneKey),edits.get(entry.sceneKey)):base;
      data.version=version;
      const art=studio ? await finishLandscape(data,svg,files,library,{city:entry.sceneKey==='capital',room:entry.sceneKey.startsWith('room-')}) : svg;
      scenes.push({...fields,data,svg:art,assets:await resolveFiles(bindings,library)});
    }
    return buildRegionBundleArchive({id,version,title:spec.title,scenes,assets:files,
      metadata:{author:spec.author,description:spec.description}});
  }};
}

export async function buildMap(id,options={}) {
  const {spec,designs,assemble,compile}=await openMap(id,options);
  const edits=options.edits??new Map();
  for (const [name,edit] of edits) {
    if (!designs.has(name)||designs.get(name).id!==edit.id) throw Error('工程与区块不匹配 '+name);
  }
  const version=options.version??(options.studio===false?spec.version:spec.edition);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('请指定三段式地图版本');
  const parts=compile&&await compile(version,edits);
  const bytes=parts ? buildMapArchive({...parts,metadata:{...parts.metadata,sourceCommit:options.sourceCommit}}) : await assemble(version,edits);
  const archive=spec.type==='region'?inspectRegionBundleArchive(bytes):inspectMapArchive(bytes);
  if (archive.manifest.id!==id||archive.manifest.version!==version) throw Error('导出地图标识不符');
  if (version===spec.version && archive.fingerprint!==spec.fingerprint ||
      version===spec.reference?.version && archive.fingerprint!==spec.reference.fingerprint ||
      edits.size && version===spec.edition && archive.fingerprint!==(await buildMap(id,{...options,edits:undefined})).archive.fingerprint)
    throw Object.assign(Error(id+' 内容已变更，请指定未用的新版本。'),{code:'new_map_version_required',actual:archive.fingerprint});
  return {spec,designs,bytes,archive,parts};
}
