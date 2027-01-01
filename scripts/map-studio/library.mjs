import { readFile, realpath, lstat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';
import { mapFileHash } from '../../src/packages/map-archive.js';

export const projectRoot = resolve(import.meta.dirname, '../..');

export function slug(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/i.test(value)) throw Error('无效的工程或场景编号');
  return value;
}

// The CLI resolves only catalogue paths. A supplied project has no file access.
export async function localFile(directory, name) {
  if (typeof name !== 'string' || /[\\:\0]/.test(name) || name.split('/').some(p=>!p || p==='.' || p==='..'))
    throw Error('素材或工程路径无效');
  const file = resolve(directory,name);
  if (!file.startsWith(resolve(directory)+sep) || await realpath(file)!==file || !(await lstat(file)).isFile())
    throw Error('拒绝链接或越界路径');
  return readFile(file);
}

export async function availablePacks(root=projectRoot) {
  const packs=JSON.parse(await localFile(resolve(root,'素材库'),'地图共用/材质包.json'));
  const versions=new Set([0]);
  for(const [id,item] of Object.entries(packs)) {
    if(slug(id)==='default'||!Number.isSafeInteger(item.revision)||item.revision<1||item.revision>9999||
        versions.has(item.revision)||!item.replace||Array.isArray(item.replace)||!Object.keys(item.replace).length)
      throw Error('材质包标识、修订或绑定无效 '+id);
    versions.add(item.revision);
  }
  return packs;
}

export async function openLibrary(root=projectRoot,{studio=true,pack='default'}={}) {
  const directory = resolve(root,'素材库');
  const index = JSON.parse(await localFile(directory,'资源索引.json'));
  const registered = new Map(index.resources.filter(e=>e.file.startsWith('素材库/')).map(e=>[e.id,e]));
  const extras = JSON.parse(await localFile(directory,'地图共用/索引.json'));
  const {revision:globalRevision,replace}=studio?JSON.parse(await localFile(directory,'地图共用/替换.json')):{revision:0,replace:{}};
  if (!Number.isSafeInteger(globalRevision)||globalRevision<0||globalRevision>9999||!replace||typeof replace!=='object'||Array.isArray(replace)||
      (!globalRevision&&Object.keys(replace).length)) throw Error('替换素材请递增素材库修订号');
  const cache = new Map();
  const packs=pack==='default'?{}:await availablePacks(root);
  const selected=pack==='default'?null:Object.hasOwn(packs,slug(pack))&&packs[pack];
  if (selected===false||(!studio&&selected)) throw Error('未登记的材质包 '+pack);
  const revision=globalRevision+(selected?.revision??0)*10000;
  const overrides=new Map(Object.entries({...replace,...selected?.replace}));
  async function original(key) {
    if (cache.has(key)) return cache.get(key);
    const entry = registered.get(key);
    const extra = Object.hasOwn(extras,key) ? extras[key] : null;
    if (entry && extra) throw Error('素材键重复 '+key);
    const file = entry ? entry.file.slice(4) : extra?.file;
    if (!file) throw Error('素材库未登记 '+key);
    const bytes = await localFile(directory,file);
    const digest = mapFileHash(bytes);
    if (digest !== (entry ?? extra).sha256) throw Error('素材指纹不匹配 '+key);
    cache.set(key,bytes);
    return bytes;
  }
  // A revision redirects one slot, never a transitive chain. Preserve the
  // archive names used by geometry and imported editor documents.
  for (const [key,target] of overrides) {
    if (typeof target!=='string'||overrides.has(target)) throw Error('拒绝循环或间接素材替换 '+key);
    const a=inspectEditorImage(await original(key)).asset;
    const bytes=await original(target);
    const b=inspectEditorImage(bytes).asset;
    if (a.type!==b.type||a.width!==b.width||a.height!==b.height) throw Error('素材类型或尺寸不匹配 '+key);
    // projectFromScene verifies the photo bytes against this in-memory
    // index before assigning a texture to a locked terrain object.
    const row=registered.get(key);
    if (row) Object.assign(row,{sha256:mapFileHash(bytes),bytes:bytes.length});
  }
  const roof=async()=>JSON.parse(await localFile(directory,'酒馆屋顶.json'));
  return {index,revision,pack,roof,changed:key=>overrides.has(key),read:key=>original(overrides.get(key)??key)};
}

export async function resolveFiles(bindings,library) {
  const files=new Map();
  for (const [file,key] of Object.entries(bindings)) {
    if (!/^assets\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.(?:webp|png|svg|jpg)$/i.test(file))
      throw Error('无效的归档素材名 '+file);
    files.set(file,await library.read(key));
  }
  return files;
}

// Expand a checked-in design into an ordinary, portable editor document.
// User-supplied editor documents keep their own images and explicit overrides.
export async function openDesign(design,library) {
  const refs=new Map(), images=new Map();
  for (const {id,key,label} of design.images) {
    if (!/^img-[0-9a-f]{64}$/.test(id) || refs.has(id)) throw Error('工程图源编号冲突');
    const {asset}=inspectEditorImage(await library.read(key));
    refs.set(id,asset.id);
    if (!images.has(asset.id)) images.set(asset.id,{...asset,label});
  }
  const bound=JSON.parse(JSON.stringify(design),(_,v)=>refs.get(v)??v);
  bound.images=[...images.values()];
  return bound;
}
