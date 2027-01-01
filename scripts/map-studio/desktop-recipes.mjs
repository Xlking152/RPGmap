import {openLibrary,localFile,projectRoot} from './library.mjs';
import {openMap} from './build.mjs';
import {STUDIO_MAPS} from '../studio-catalogue.mjs';
import {mapFileHash,inspectMapArchive} from '../../src/packages/map-archive.js';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';

// Capture only inputs actually consumed by the current and inherited paired
// editor. Reuse the installed archive by hash, never another scene's files.
export async function desktopRecipes(dir) {
  const extra={},maps=[];
  const library=await openLibrary();
  if(library.revision!==0)throw Error('发行素材必须采用已登记的默认修订');
  for(const bundle of STUDIO_MAPS.slice(1)) {
    const {id}=bundle;
    const archive=inspectMapArchive(await readFile(join(dir,bundle.filename)));
    if(archive.fingerprint!==bundle.fingerprint)throw Error('内置场景指纹不符 '+id);
    const local=new Set([...archive.files.values()].map(b=>mapFileHash(b)));
    const keys={},source={};
    for(const studio of [true,false]){
      const stock=studio?library:await openLibrary(undefined,{studio:false});
      const read=async key=>{
        const bytes=await stock.read(key);
        const hash=mapFileHash(bytes);
        if(keys[key]&&keys[key]!==hash)throw Error('制作素材冲突 '+key);
        keys[key]=hash;
        if(!local.has(hash))extra[hash]=Buffer.from(bytes).toString('base64');
        return bytes;
      };
      const readSource=async name=>source[name]??=(await localFile(join(projectRoot,'maps/studio',id),name)).toString();
      const scene=await openMap(id,{studio,library:{...stock,read},readSource});
      await scene.compile(scene.spec.edition,new Map());
    }
    maps.push({bundle,keys,source});
  }
  return {maps,index:library.index,roof:await library.roof(),extra};
}
