import assert from 'node:assert/strict';
import { cp, lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { waitFor } from './p8-chrome.mjs';
import { collectEditorMaterials } from '../deployment/local-server/map-materials.mjs';

// Exercise the same collection step as desktop staging. Substitute the test
// wood only in a copy of the source library, then emit ONE catalogue for both
// old worlds. Neither the map files nor the server code are regenerated.
export async function alternateLibrary(dir,resources,{slots,recipeId},substitute) {
  const target = path.join(dir,'resources');
  const catalog = JSON.parse(await readFile(path.join(resources,'server/editor-materials.json'),'utf8'));
  for (const part of ['app','server','bundled-rules']) {
    await cp(path.join(resources,part),path.join(target,part),{recursive:true});
  }
  const index = JSON.parse(await readFile('素材库/资源索引.json','utf8'));
  const byId = new Map(index.resources.map(r=>[r.id,r.file]));
  for (const part of ['src/render/map-art','scripts/index-map-assets.mjs','素材库/manifest.json',
    ...[...index.themes,...index.layers,'废墟'].map(name=>path.join('素材库',name))]) {
    const dest=path.resolve(dir,part);
    assert.ok(dest.startsWith(dir+path.sep));
    await cp(part,dest,{recursive:true,filter:async file=>!(await lstat(file)).isSymbolicLink()});
  }
  for (const {assetId} of Object.values(slots)) {
    const dest = path.resolve(dir,byId.get(assetId));
    assert.ok(dest.startsWith(path.join(dir,'素材库')+path.sep));
    await cp(byId.get(assetId.replace(recipeId,substitute)),dest);
  }
  await import(pathToFileURL(path.join(dir,'scripts/index-map-assets.mjs')).href);
  const changed = await collectEditorMaterials(dir);
  assert.deepEqual(changed.filter((r,i)=>r.asset.id!==catalog[i].asset.id).map(r=>r.id).sort(),
    Object.values(slots).map(s=>s.assetId).sort());
  await writeFile(path.join(target,'server/editor-materials.json'), JSON.stringify(changed));
  return { target, changed };
}

// Move the visible token by mouse through the same preview and host commit
// used at the table. The host snaps endpoints, so check the actual positions.
export async function dragStair(b,x,y,floor,z) {
  // A GM relocation can commit before its marker finishes crossing the
  // map. Only press once the drawn token has reached the saved start.
  const [sx,sy,tx,ty]=await waitFor(()=>b.invoke((a,x,y)=>{
    const t=a.tokens.get('p8-0'),p=a.renderer.getVisualTokenPoint('p8-0');
    if(a.renderer.isTokenMoving('p8-0') || p?.x!==t.x || p?.y!==t.y)return;
    const root=a.map.getContainer(), rect=root.getBoundingClientRect();
    const box=root.querySelector('.rpg-token-v2-core[data-token-id="p8-0"]').getBoundingClientRect();
    const sx=box.left+box.width/2, sy=box.top+box.height/2;
    if(document.elementFromPoint(sx,sy)?.closest('[data-token-id]')?.dataset.tokenId!=='p8-0')throw Error('Token obscured');
    const pos=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    return [sx,sy,rect.x+pos.x,rect.y+pos.y];
  },x,y),'token at rest before drag',5000);
  const pressed={button:'left',buttons:1};
  await b.mouse('mouseMoved',sx,sy);
  await b.mouse('mousePressed',sx,sy,{...pressed,clickCount:1});
  for(let i=1;i<=6;i++) {
    await b.mouse('mouseMoved',sx+(tx-sx)*i/6,sy+(ty-sy)*i/6,pressed);
    await delay(36);
  }
  await b.mouse('mouseReleased',tx,ty,{button:'left',buttons:0,clickCount:1});
  const result=await waitFor(()=>b.invoke((a,x,y,f)=>{
    const t=a.tokens.get('p8-0');
    const p=a.renderer.getVisualTokenPoint('p8-0');
    if(t.x===x && t.y===y && t.floorId===f && a.floors.getActiveFloorId()===f &&
        p?.x===x && p?.y===y && !a.renderer.isTokenMoving('p8-0'))
      return [t.x,t.y,t.floorId,t.elevationMeters];
  },x,y,floor),'walk '+[x,y,floor],5000);
  assert.deepEqual(result,[x,y,floor,z]);
  return result;
}
