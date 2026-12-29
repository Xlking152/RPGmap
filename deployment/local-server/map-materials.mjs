import { attachPrefabs, prefabImages } from './map-prefabs.mjs';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectEditorImage } from '../../src/map-editor/image-source.js';

// A small, fixed selection of the existing public library. Neither repository
// filenames nor paths supplied by clients are accepted by the asset endpoint.
const props = new Set([
  'cf-l4-wood-plank-floor','L4-04A','L4-04B','L4-05A','L4-05B','L4-05E','L4-05F',
  'cf-l4-tavern-roof-cutout','cf-l4-bookshelf-oak','cf-l4-nightstand-candle',
  'se-l4-song-roof-grey-tile-cutout','se-l4-song-bed-carved','se-l4-song-wardrobe-bookshelf',
  'se-l4-song-brazier-bronze','se-l4-song-baxian-table','se-l4-song-tea-counter',
  'se-l4-song-lantern-stand','se-l4-song-woven-mat-round','se-l4-song-screen-altar',
]);

export async function collectEditorMaterials(root) {
  const base = resolve(root, '素材库');
  const { resources } = JSON.parse(await readFile(resolve(base, '资源索引.json'), 'utf8'));
  const items = [];
  for (const entry of resources) {
    if (!(['L0','L1','L2'].includes(entry.layer) && entry.seamlessTile)
        && !props.has(entry.id) && !prefabImages.has(entry.id)) continue;
    const file = resolve(root, entry.file);
    if (!file.startsWith(base + sep)) throw new Error('素材索引路径无效。');
    const { asset } = inspectEditorImage(await readFile(file));
    if (asset.id !== 'img-' + entry.sha256 || asset.width !== entry.width || asset.height !== entry.height) {
      throw new Error('请核实素材索引中的尺寸与内容指纹 ' + entry.id);
    }
    const { id, layer, material, purpose, seamlessTile, theme } = entry;
    items.push({ id, layer, material, purpose, seamlessTile, theme, asset });
  }
  // The picker and exported projects use the same pixels as the runtime.
  // Client input is never interpreted as a filename. Stamps and hinged
  // sprites are deliberately excluded from the list of paintable surfaces.
  for (const [file,layer,material,purpose] of [
    ['wall-stone','L4','stone','旧石砌墙顶'],
    ['wall-wood','L4','wood','铁箍橡木墙'],
    ['wall-brick','L4','brick','风化红砖墙'],
    ['wall-metal','L4','metal','铆接铁甲墙'],
    ['debris','L1','stone','碎石与断梁'],
    ['bedrock','L0','cliff','深坑岩床'],
    ['mire','L2','ground','泥泞车辙'],
    ['ashlar','L2','stone','粗凿方石'],
    ['embers','L2','ground','燃烧余烬'],['pitch','L2','ground','油面反光'],
    ['frost','L2','ground','青冰'],['torrent','L2','water','流动水幕'],
  ]) {
    const { asset } = inspectEditorImage(await readFile(resolve(root,'src/render/map-art',file+'.webp')));
    items.push({ id:'map-'+file, layer, material, purpose, seamlessTile:true, theme:'写实', asset });
  }
  for(const [key,id,purpose] of [
    ['door','door','橡木双扇门'],['leaf','leaf','橡木单侧门扇'],['sill','sill','橡木门槛'],
    ['shutters','shutters','木窗板'],['window','glass','透光玻璃窗'],
  ]){
    const {asset}=inspectEditorImage(await readFile(resolve(root,'src/render/map-art/oak-'+key+'.webp')));
    items.push({id:'oak-'+id,layer:'L4',theme:'neutral-nature',material:'wood',purpose,seamlessTile:false,asset});
  }
  return attachPrefabs(items);
}

let catalogue;
async function loadMaterials() {
  const directory = fileURLToPath(new URL('.', import.meta.url));
  if (directory.endsWith(sep + 'local-server' + sep)) return collectEditorMaterials(resolve(directory, '../..'));
  return JSON.parse(await readFile(resolve(directory,'editor-materials.json'), 'utf8'));
}

export async function editorMaterials(id) {
  catalogue ??= loadMaterials().catch(error => { catalogue = null; throw error; });
  const list = await catalogue;
  if (!id) return list.map(({asset, ...item}) => ({ ...item, imageId:asset.id,width:asset.width,height:asset.height }));
  return list.find(entry => entry.id === id)?.asset || null;
}
