import { newId, rectangle, round } from './project.js';
import { usedImages } from './assets.js';

// Recipes stay outside the saved project. Resolve only the selected states,
// then commit geometry, image records and the objects in a single edit.
export const prefabs=rows=>rows.flatMap(r=>r.prefabs || []);

export function matchPrefab(choices,theme,key) {
  return choices.find(r=>r.match?.[theme]===key) || choices.find(r=>r.match?.any===key);
}

export async function preparePrefab(rows,store,recipe) {
  const byId=new Map(rows.map(r=>[r.id,r]));
  const art={}, images=[];
  for(const [key,id] of Object.entries(recipe.files)) {
    const entry=byId.get(id);
    if(!entry) throw Error('缺少预制素材 '+id);
    const image=await store.material(entry);
    if(image.id!==entry.imageId) throw Error('预制素材已变化，请重新选择。');
    images.push(image);
    art[key]=image.id;
  }
  return {recipe,images,art};
}

// Retire only a previous catalogue set. Never discard unrelated imported
// pictures, images still shared with another fixture, or undo history.
export function replacePrefabArt(p,target,ready,previous) {
  if (target.kind!==ready.recipe.item.kind || !ready.art.alternate || target.locked)
    throw Error('无法更换此外观。');
  const old=new Set(previous ? Object.keys(previous.files).map(k=>target[k]) : []);
  const change=prefabPatch(p,ready,[]);
  const item={...target,...ready.art};
  if(item.kind==='door') {
    for(const k of ['lift','slide']) {
      if(ready.recipe.item[k]) item[k]=true;
      else delete item[k];
    }
    if(!ready.art.leaf) delete item.leaf;
    if(!ready.art.ruin) delete item.ruin;
  }
  if(previous && target.label===previous.name) item.label=ready.recipe.name;
  const objects=p.objects.map(o=>o.id===item.id ? item : o);
  const images=change.images || p.images || [];
  const used=new Set(usedImages({...p,objects,images}));
  return {objects,images:images.filter(a=>!old.has(a.id)||used.has(a))};
}

export function footprint([x,y],[w,h]) {
  return rectangle([round(x-w/2),round(y-h/2)],[round(x+w/2),round(y+h/2)]);
}

export function prefabPatch(project,{recipe,images,art},placements) {
  const ids=new Set(project.images?.map(i=>i.id));
  const add=images.filter(i=>!ids.has(i.id) && ids.add(i.id));
  const objects=placements.map(({at,...geometry})=>{
    const o={id:newId(recipe.item.kind),label:recipe.name,...recipe.item,...art,...geometry};
    if(at) {
      if(recipe.stamp) o.points=footprint(at,recipe.stamp);
      else o.at=at;
    }
    return o;
  });
  return {objects:[...project.objects,...objects],...(add.length && {images:[...project.images||[],...add]})};
}
