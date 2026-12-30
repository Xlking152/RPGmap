// Build review copies, never overwrite registered sources or previous exports.
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {importScene,writeScene} from './map-import.mjs';
import {inspectEditorImage} from '../src/map-editor/image-source.js';
import {inspectMapArchive} from '../src/packages/map-archive.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import plan from '../素材库/classic-fantasy/p4/配图.json' with {type:'json'};

const out=process.argv[2];
assert.ok(out,'node scripts/map-p4-art.mjs output/new-directory');
await mkdir(out);
for(const [id,sets] of Object.entries(plan.maps)){
  const {project,report,spec}=await importScene(id);
  const dir=join(out,id);
  project.version='1.1.0';
  const used=new Set();
  for(const [key,targets] of Object.entries(sets)){
    const asset=key.startsWith('p2-')?await editorMaterials(key):
      inspectEditorImage(await readFile(new URL('../素材库/classic-fantasy/p4/'+key+'.webp',import.meta.url))).asset;
    const label=plan.tiles[key]?.[0]??(key==='hearth'?'酒馆织毯':key);
    if(!project.images.some(i=>i.id===asset.id))project.images.push({...asset,label});
    for(const name of targets){
      const ref=report.objects.find(r=>r.id===name);
      assert.ok(ref?.replaceable && !used.has(name),id+' '+name);
      used.add(name);
      const object=project.objects.find(o=>o.id===ref.editorId);
      object.texture=asset.id;
    }
  }
  const result=await writeScene(id,dir,project);
  assert.ok(result.inherited && !result.warning && result.changes===used.size,id);
  const readback=inspectMapArchive(await readFile(join(dir,id+'-'+project.version+'.rpgmap')));
  assert.equal(readback.manifest.appearanceSource,spec.fingerprint);
  console.log(id,result.changes,result.objects,result.lights);
}