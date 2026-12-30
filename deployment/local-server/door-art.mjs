import { isDeepStrictEqual } from 'node:util';
import { inheritsScene, sameSceneSource } from './scene-inheritance.mjs';
import crypt from '../../素材库/密室石门.json' with {type:'json'};
import portcullis from '../../素材库/山隘升降闸.json' with {type:'json'};
import veil from '../../素材库/神殿嵌石屏.json' with {type:'json'};
import { primaryFloorId } from '../../src/engine/floors.js';
import { mapArchiveAssetUrl, mapFileHash } from '../../src/packages/map-archive.js';

// Only the archived stock pair on this particular wall may opt in. Both
// source images are shared by other doors which have their own artwork.
export function officialDoorSource(map) {
  const door = [crypt, portcullis, veil].find(row => row.mapId === map.id);
  if (!door || door.schemaVersion !== 1 || door.policy !== 'appearance-only' || door.kind !== 'door' ||
      !sameSceneSource(map,door) ||
      !map.features?.length || !map.svg || !map.manifest?.files?.length) return;
  const {objectId, hostFeatureId, original, floorId, pointMeters, rectMeters:[x,y,w,h]} = door;
  const [f, duplicate] = map.features.filter(f => f.id === objectId);
  const [wall, extra] = map.features.filter(f => f.id === hostFeatureId);
  if (!f || duplicate || f.category !== 'door' || f.assetId !== original.closed.id ||
      f.interaction?.kind !== 'door' || f.interaction.hostFeatureId !== hostFeatureId ||
      f.interaction.widthEdgeFirst || (f.interaction.initialState?.open!==false && !(inheritsScene(map)&&f.interaction.initialState?.open===true)) ||
      !wall || extra || wall.category !== 'wall' || map.artAssets?.joinery?.[objectId] ||
      (f.floorId || primaryFloorId(map)) !== floorId || f.floorId !== wall.floorId ||
      !isDeepStrictEqual(f.center,pointMeters) ||
      !isDeepStrictEqual(f.geometry?.points,[[x,y],[x+w,y],[x+w,y+h],[x,y+h]]) ||
      f.destructible?.material !== original.material || f.destructible.maxHp !== original.maxHp ||
      f.capabilities?.vision?.blockingHeightMeters !== original.blockingHeightMeters ||
      f.capabilities?.navigation?.blockingHeightMeters !== original.blockingHeightMeters) return;
  for (const state of ['closed','open']) {
    const {archivePath,sha256} = original[state];
    const url = mapArchiveAssetUrl(map,archivePath);
    if (map.manifest.files.find(r => r.path === archivePath)?.sha256 !== sha256 ||
        f.interaction[state+'Asset'] !== url || map.artAssets?.doors?.[objectId]?.[state] !== url) return;
  }
  const marker = 'data-feature-id="'+objectId+'"';
  const start = map.svg.indexOf('<g id="feature-'+objectId+'" '+marker);
  const end = map.svg.indexOf('</g></g>',start);
  if (start < 0 || end < start || map.svg.indexOf(marker) !== map.svg.lastIndexOf(marker)) return;
  const group = map.svg.slice(start,end+8);
  const path = original.closed.archivePath;
  const source = group.replace(mapArchiveAssetUrl(map,path),path);
  if (mapFileHash(Buffer.from(source)) === original.groupSha256) return {door,group};
}

// Keep the trusted archive and its JSON identical. The presentation adds
// only verified WebP bytes, never an untrusted URL or executable markup.
export async function officialDoorArt(svg, {door,group}, catalogue, read) {
  const {closed:texture,open:alternate,leaf,broken:ruin} = door.states;
  const rows = [];
  for (const [state,id] of Object.entries(door.states)) {
    const [entry,duplicate] = catalogue.filter(r => r.id === id);
    if (!entry || duplicate || (state !== 'closed' && !entry.companion)) return;
    rows.push({state,entry});
  }
  const [recipe,other] = rows[0].entry.prefabs?.filter(p => p.id === texture) || [];
  if (other || recipe?.item?.kind !== 'door' ||
      recipe.item.lift !== door.lift || recipe.item.slide !== door.slide ||
      !isDeepStrictEqual(recipe.files,{texture,alternate,...(leaf && {leaf}),ruin}) ||
      new Set(rows.map(r => r.entry.imageId)).size !== rows.length) return;
  const images = await Promise.all(rows.map(({state,entry}) => read(entry,door.pixels[state])));
  if (!images.every(Boolean)) return;
  const attrs = (door.lift ? ' data-door-lift="1"' : door.slide ? ' data-door-slide="1"' : '') +
    rows.map(({state},i) => ' data-door-'+state+'="'+images[i].data+'"').join('');
  return svg.replace(group, () => group.replace('>', () => attrs+'>'));
}
