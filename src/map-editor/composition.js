// Only the geometry and asset bindings actually published with a map travel
// in its assembly record. Never include the author's library, earlier drafts,
// local filenames, unplaced rooms, revision history or a second copy of art.
import { inspectEditorImage } from './image-source.js';
import { validateProject } from './project.js';
import { fixedStairs } from './stair-links.js';

const art = ['texture','alternate','ruin','leaf','underlay'];
export function usedImages(project, candidates) {
  const ids = new Set(Object.values(project.finishes || {}));
  for (const layer of project.backgrounds || []) ids.add(layer.assetId);
  for (const object of project.objects) for (const key of art) if (object[key]) ids.add(object[key]);
  return [...new Map(candidates.filter(a => ids.has(a.id)).map(a => [a.id,a])).values()];
}

export function mapComposition(input, assets, parents = new Map()) {
  const { format, schemaVersion, id, version, name, grid, theme, floors, finishes, backgrounds, softEdges } = input;
  const published = new Set([...assets.keys()].map(path => path.split('/').at(-1).split('.')[0]));
  const objects = input.objects.map(({locked, ...object}) => {
    for (const key of art) if (object[key] && !published.has(object[key])) delete object[key];
    return object;
  });
  const labels=new Map((input.blueprints||[]).map(b=>[b.id+'@'+b.version,b.name]));
  const owners = {}, fixed=fixedStairs(input);
  for (const item of objects) {
    const owner = parents.get(item.id);
    if (!owner) continue;
    const {id,name,blueprintId,version,mirror,turn,angle} = owner;
    const title=labels.get(blueprintId+'@'+version)||owner.title;
    owners[item.id] = {id,name,blueprintId,version,mirror,turn,angle,...(title&&title!==name&&{title}),
      ...(item.kind==='stair' && (owner.fixedArt || fixed.has(item.id)) && {fixedArt:true})};
  }
  return { schema:1, layout:{ format, schemaVersion, id, version, name, grid, theme, floors, finishes, backgrounds, softEdges, objects }, owners };
}

// Validate again even on installed packages. The inventory authenticates the
// individual assets. The caller also compares a fresh assembly to the actual
// installed map before accepting these local coordinates as design evidence.
export function readComposition(manifest, files) {
  const c = manifest.composition;
  if (c?.schema !== 1 || c.layout?.id !== manifest.id || !c.owners || Array.isArray(c.owners) ||
      typeof c.owners !== 'object' || c.layout.images || c.layout.blueprints || c.layout.links || c.layout.instances)
    throw Error('该版本缺少可核对的地图结构记录。请在原工程副本上匹配，不能按名字或距离套用。');
  const images=[];
  for (const [path,bytes] of files) {
    const match=/^assets\/(img-[0-9a-f]{64})\.[a-z]+$/.exec(path);
    if (!match) continue;
    const {asset}=inspectEditorImage(bytes);
    if (match[1]!==asset.id) throw Error('地图贴图内容与其编号不符。');
    images.push({...asset,label:asset.id});
  }
  const project = validateProject({...c.layout, images});
  const ids=new Set(project.objects.map(o=>o.id)), owners=new Map();
  for (const [key,o] of Object.entries(c.owners)) {
    if (!ids.has(key) || !o || ![o.id,o.blueprintId].every(s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,79}$/.test(s))
      || typeof o.name!=='string' || o.name.length>96 || (o.title!==undefined&&(typeof o.title!=='string'||o.title.length>96))
      || (o.fixedArt!==undefined && typeof o.fixedArt!=='boolean')
      || !Number.isSafeInteger(o.version) || o.version<1
      || (o.mirror!=null&&typeof o.mirror!=='boolean') || ![0,1,2,3].includes(o.turn??0) || !Number.isFinite(o.angle??0))
      throw Error('地图中的楼栋关联无效。请重新导出原工程。');
    owners.set(key,o);
  }
  const versions=new Map(Object.entries(c.adopted||{}));
  for (const [id,version] of versions) if (c.sceneRevision!==true || !/^[a-z][a-z0-9-]{0,79}$/.test(id) ||
    typeof version!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))
    throw Error('地图物件的来源版本无效。');
  return {project,owners,versions};
}
