import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDesignSync } from '../../deployment/local-server/design-sync.mjs';
import { ManagedWorldStore, writeManagedJson } from '../../deployment/local-server/managed-worlds.mjs';
import { MapPackageStore } from '../../deployment/local-server/package-store.mjs';
import { assertWorldState } from '../../deployment/local-server/world-schema.mjs';
import { infiniteHorrorRuleset as ruleset } from '../../src/rulesets/infinite-horror/index.js';
import { assembleProject, buildProjectArchive } from '../../src/map-editor/export.js';
import { newProject } from '../../src/map-editor/project.js';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';
import { buildMapArchive } from '../../src/packages/map-archive.js';
import { projectWorldV2ToRuntimeState } from '../../src/world/model.js';
import { exportRuntimeState } from '../../src/engine/runtime-state.js';

const texture={...inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#395476"/></svg>')).asset,label:'蓝石'};
export const artwork='assets/'+texture.id+'.svg';
export const pin=({id,version,fingerprint})=>({id,version,fingerprint});
export const rule={id:ruleset.id,version:ruleset.version};
export const worldOf=snapshot=>snapshot.state.preferences.worldV2;
export const sceneOf=snapshot=>worldOf(snapshot).scenes.find(s=>s.id===worldOf(snapshot).activeSceneId);
export const project=(revision=0)=>({...newProject(),id:'editor-p7-files',name:'山门',version:'1.0.'+revision,
  images:[texture],objects:[{id:'wall',kind:'wall',material:'stone',thickness:1,texture:texture.id,
    start:[5,5],end:[25+revision,5]}]});

// Each host owns an isolated on-disk package directory, catalogue and backups.
export async function stores(t,root){
  if(!root){
    root=await mkdtemp(join(tmpdir(),'rpgmap-p7-files-'));
    t.after(()=>rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:80}));
  }
  const maps=await new MapPackageStore({root:join(root,'packages','maps')}).initialize();
  const rulesets={async get({id,version}){return id===rule.id&&version===rule.version?ruleset:null}};
  const worlds=await new ManagedWorldStore({root,maps,rulesets,validateState:assertWorldState}).initialize();
  const publish=(state,world)=>{
    const scene=world.scenes.find(s=>s.id===world.activeSceneId);
    const options={mapPackage:maps.mapForScene(scene),ruleset};
    return exportRuntimeState(projectWorldV2ToRuntimeState(state,world,options),options);
  };
  const sync=createDesignSync({maps,
    backup:sceneId=>worlds.backup({worldId:active.worldId,sceneId,snapshot:active,reason:'before-map-design'}),
    commit:async(snapshot,scene,entry)=>{
      const world=structuredClone(worldOf(snapshot));
      world.scenes=world.scenes.map(s=>s.id===scene.id?scene:s);
      const updated={...snapshot,state:publish(snapshot.state,world),revision:entry.revision};
      await worlds.validateDependencies(updated.state);
      await writeManagedJson(join(worlds.worldDirectory(snapshot.worldId),'world.json'),updated);
    }});
  let active;
  async function change(snapshot,patch){
    const scene=sceneOf(snapshot);
    const request={kind:'preview',worldId:snapshot.worldId,sceneId:scene.id,scope:'structure',
      current:pin(maps.mapForScene(scene)),...patch};
    const preview=await sync(snapshot,request);
    assert.ok(preview.confirm,JSON.stringify(preview.groups));
    active=snapshot;
    try{
      await sync(snapshot,{...request,confirm:preview.confirm});
    }finally{active=null;}
    return worlds.readSnapshot(snapshot.worldId);
  }
  return {root,maps,worlds,publish,change};
}

export async function revised(t,{legacy=false}={}){
  const host=await stores(t),{maps,worlds,change}=host;
  const original=project();
  const base=pin(await maps.install(legacy?buildMapArchive(await assembleProject(original)):await buildProjectArchive(original)));
  const {id}=await worlds.create({name:'城下之盟',ruleset:rule,mapPackage:base});
  const initial=await worlds.readSnapshot(id);
  const one=await change(initial,{project:project(1),...(legacy?{original}:{})});
  const two=await change(one,{project:project(2)});
  return {...host,base,initial,one,two,worldId:id};
}
