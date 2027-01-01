import { sameSceneSource } from './scene-inheritance.mjs';
import coast from '../../素材库/港口与哨堡灯具.json' with {type:'json'};
import free from '../../素材库/营地与溪桥灯具.json' with {type:'json'};
import iron from '../../素材库/锻铁烛台.json' with {type:'json'};
import votive from '../../素材库/青焰供灯.json' with {type:'json'};
import { primaryFloorId } from '../../src/engine/floors.js';
import { mapArchiveAssetUrl } from '../../src/packages/map-archive.js';
import { lampImages, lampStates } from './lamp-art.mjs';
import { contactShadow } from './stair-art.mjs';

export const fixtureSheets=[iron,votive,...coast];

export function attachedLampSources(map) {
  return fixtureBindings(row=>sameSceneSource(map,row));
}

export function fixtureBindings(matches) {
  const independent=free.packages.find(matches);
  if (independent && free.policy==='appearance-only') return [{sheet:free,source:independent}];
  return fixtureSheets.flatMap(sheet=>{
    if (sheet.schemaVersion!==1 || sheet.kind!=='light' || sheet.policy!=='appearance-only' ||
        sheet.source!=='attached-feature') return [];
    const source=sheet.packages.find(matches);
    return source ? [{sheet,source}] : [];
  });
}

// The original groups are L4 in both SVGs, even though v4.4.0 already
// projects the props onto L5. Preserve the group's identity and damage mask.
function originalFixture(map,sheet,row,url) {
  const {objectId,lightId,floorId,pointMeters:[cx,cy],rectMeters:[x,y,w,h]}=row;
  const [prop,extra]=map.features.filter(f=>f.id===objectId);
  const [light,duplicate]=map.lights.filter(l=>l.id===lightId || l.attachedFeatureId===objectId);
  if (!prop || extra || prop.assetId!==sheet.assetId || prop.category!=='prop' ||
      (sheet.ruinAssetId && prop.ruinAssetId!==sheet.ruinAssetId) ||
      (prop.floorId || primaryFloorId(map))!==floorId || prop.center?.[0]!==cx || prop.center[1]!==cy ||
      !light || duplicate || light.id!==lightId || light.attachedFeatureId!==objectId ||
      light.fixtureAssetId!==sheet.assetId || light.floorId!==floorId || light.x!==cx || light.y!==cy) return;

  const marker='data-feature-id="'+objectId+'"';
  const floor=prop.floorId ? ' data-floor-id="'+floorId+'"' : '';
  const filter=sheet.shadow.archiveFilter;
  const shade=filter ? ' filter="url(#'+filter+')"' : '';
  const head='<g id="feature-'+objectId+'" '+marker+' data-layer="L4"'+floor+shade+'>';
  const original=head+'<image href="'+url+'" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+
    '" preserveAspectRatio="xMidYMid meet"/></g>';
  if (!map.svg.includes(original) || map.svg.indexOf(marker)!==map.svg.lastIndexOf(marker)) return;
  return {row,original,head};
}

// Verify against the original package, then apply each set to the current
// view. A missing companion in one set must not disable unrelated fixtures.
export async function attachedLightArt(map,svg,{sheet,source},catalogue,read) {
  if (sheet===free) return standaloneArt(map,source,catalogue,read);
  const {assetId,archivePath,sha256,shadow}=sheet;
  if (map.manifest.files.find(f=>f.path===archivePath)?.sha256!==sha256 || !source.lights.length) return;
  const url=mapArchiveAssetUrl(map,archivePath);
  const groups=source.lights.map(row=>originalFixture(map,sheet,row,url));
  if (groups.some(g=>!g)) return;
  const art=await lampImages(assetId,sheet,catalogue,read);
  if (!art) return;

  const prefix=(sheet===iron?'iron':assetId)+'-'+map.id+'-';
  if (!svg.includes('</defs>') || svg.includes('id="'+prefix)) return;
  // The votives already have a shadow on their L4 group. Reuse it as-is.
  const originalShadow=shadow.archiveFilter;
  if (originalShadow && !svg.includes('<filter id="'+originalShadow+'"')) return;
  const shade=originalShadow ? '' : ' filter="url(#'+prefix+'shadow)"';
  const [,,width,height]=source.lights[0].rectMeters;
  const image=(state,asset)=>{
    const href=asset ? 'data:image/webp;base64,'+asset.data : url;
    return '<image id="'+prefix+state+'" width="'+width+'" height="'+height+'" href="'+href+'"/>';
  };
  const defs=(originalShadow?'':contactShadow(prefix+'shadow',shadow))+image('lit',art.on)+image('off',art.unlit);
  svg=svg.replace('</defs>',()=>defs+'</defs>');
  for (const {row,original,head} of groups) {
    const [x,y,w,h]=row.rectMeters;
    if (w!==width || h!==height) return;
    const frame=state=>'<use href="#'+prefix+state+'" x="'+x+'" y="'+y+'"'+shade+'/>';
    const states=lampStates(row,frame('lit'),frame('off'),assetId);
    svg=svg.replace(original,()=>head+states+'</g>');
  }
  return svg;
}

// These four lights were never attached to a feature. Keep that behaviour
// even where a matching campfire image already exists in the archive.
async function standaloneArt(map,source,catalogue,read) {
  let svg=map.svg;
  const marker='</g>\n  <g id="layer-labels"';
  const pairs=new Map();
  for(const row of source.lights){
    const {assetId,lightId,floorId,pointMeters:[cx,cy],rectMeters:[x,y,w,h],original}=row;
    const [l,extra]=map.lights.filter(l=>l.id===lightId);
    if(!l||extra||l.attachedFeatureId||l.floorId!==floorId||l.x!==cx||l.y!==cy) continue;
    if(!pairs.has(assetId)) pairs.set(assetId,await lampImages(assetId,free.pairs[assetId],catalogue,read).catch(()=>null));
    const pair=pairs.get(assetId);
    if(!pair) continue;
    const image=a=>'<image href="data:image/webp;base64,'+a.data+'" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"/>';
    const states=lampStates(row,image(pair.on),image(pair.unlit));
    if(original){
      const group=original.replace(/assets\/[^"]+/,p=>mapArchiveAssetUrl(map,p));
      if(svg.split(group).length===2) svg=svg.replace(group,()=>group.slice(0,group.indexOf('<image'))+states+'</g>');
    }else if(svg.includes(marker)&&svg.includes('id="std-shadow-low"')){
      svg=svg.replace(marker,()=>'<g filter="url(#std-shadow-low)">'+states+'</g>'+marker);
    }
  }
  return svg;
}
