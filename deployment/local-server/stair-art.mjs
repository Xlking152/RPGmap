import { drawFixture } from '../../src/map-editor/fixture-art.js';
import { mapArchiveAssetUrl } from '../../src/packages/map-archive.js';
import { flightTag, stairSlots } from './stair-sources.mjs';

export function contactStyle({direction:[dx,dy], offsetY, blur, opacity, color}) {
  return {dx:dx*offsetY/dy,dy:offsetY,stdDeviation:blur,'flood-color':color,'flood-opacity':opacity};
}

export function contactShadow(id, shadow) {
  const attrs=Object.entries(contactStyle(shadow)).map(([k,v])=>k+'="'+v+'"').join(' ');
  return `<filter id="${id}" x="-40%" y="-40%" width="180%" height="180%">`+
    `<feDropShadow ${attrs}/></filter>`;
}

// Decorative margins surround the two landings in the oak artwork. Project
// their anchors onto the existing portal, without widening the travel lane.
export function stairPlacement({ portal: p, art, slots }) {
  const [low, high] = [art.lowAnchor[0], art.highAnchor[0]];
  const along = t => [p.x + (p.targetX-p.x)*t, p.y + (p.targetY-p.y)*t];
  return {
    kind: 'stair', width: art.widthMeters,
    start: along(-low/(high-low)), end: along((1-low)/(high-low)),
    texture: slots.texture.assetId, alternate: slots.alternate.assetId,
  };
}

// Called only with a shipped binding and an inspected, canonical WebP URL.
// Keep the shadow outside the image transform and under the floor/damage mask.
export function renderStairArt(sheet, slot, href) {
  const { art, states, slots } = sheet;
  const { objectId, assetId } = slots[slot];
  const flight = stairPlacement(sheet);
  const down = slot === 'alternate';
  let frame;
  drawFixture(flight, null, (_, attrs) => { frame = attrs; }, down, () => href);
  const { transform, ...attrs } = frame;
  let image = '<image '+Object.entries(attrs).map(([k,v]) => k+'="'+v+'"').join(' ')+'/>';

  const filter = objectId+'-contact';
  const defs = [contactShadow(filter,art.shadow)];

  // Only the portion inside the upper hall is visible. Clip in the local
  // image frame so the opening follows the flight, leaving the slab intact.
  if (down && art.upperOpening) {
    const x = frame.width * art.highAnchor[0] - art.upperOpening.fromHighMeters;
    const opening = `x="${x}" y="${frame.y}" width="${frame.width-x}" height="${frame.height}"`;
    const clip = objectId+'-opening', shade = objectId+'-depth';
    defs.push(`<clipPath id="${clip}"><rect ${opening}/></clipPath>`,
      `<linearGradient id="${shade}"><stop offset="0" stop-color="#1c1006" stop-opacity=".82"/>`+
      '<stop offset=".42" stop-color="#1c1006" stop-opacity=".24"/><stop offset=".8" stop-opacity="0"/></linearGradient>');
    image = `<g clip-path="url(#${clip})">${image}<rect ${opening} fill="url(#${shade})"/></g>`;
  }
  return `<g data-interior-decor="${objectId}" data-landing-for="${states.flightId}" data-asset-id="${assetId}">`+
    `<defs>${defs.join('')}</defs><g filter="url(#${filter})"><g transform="${transform}">${image}</g></g></g>`;
}

// Editor flights have already been aligned with the portal. Keep their
// actual transforms (including fractional lengths) and room/landing masks.
// Only two WebPs are embedded, independent of the number of houses.
export function renderLinkedStairs(map,sheet,links,images) {
  const prefix='appearance-'+sheet.recipeId;
  if (!map.svg.includes('<defs>') || map.svg.includes('id="'+prefix+'-')) return;
  const filter=prefix+'-contact';
  const definitions=contactShadow(filter,sheet.art.shadow)+images.map((asset,i)=>
    `<image id="${prefix}-${i}" href="data:image/webp;base64,${asset.data}" width="1" height="1" preserveAspectRatio="none"/>`).join('');
  const replacements=new Map();
  for (const {objectId:id,start,end} of links) {
    const item={kind:'stair',start,end,width:sheet.shape.width,texture:'texture',alternate:'alternate'};
    for (const [i,slot] of stairSlots.entries()) {
      const tag=flightTag(sheet,id,slot);
      const {assetId,sourceId}=sheet.slots[slot];
      const url=mapArchiveAssetUrl(map,sheet.assets[sourceId].archivePath);
      drawFixture(item,null,(_,attrs)=>{
        const image='<image '+Object.entries(attrs).map(([k,v])=>k+'="'+v+'"').join(' ')+'/>';
        const {transform,x,y,width,height}=attrs;
        replacements.set(tag+image+'</g>',tag+`<g filter="url(#${filter})">`+
          `<use href="#${prefix}-${i}" data-asset-id="${assetId}" transform="${transform} translate(${x} ${y}) scale(${width} ${height})"/></g></g>`);
      },i===1,()=>url);
    }
  }
  const groups=/<g (?:id="feature-[\w-]+" data-feature-id|data-landing-for)="[^"]+"[^>]*><image [^>]+\/><\/g>/g;
  const svg=map.svg.replace(groups,group=>{
    const replacement=replacements.get(group);
    if (!replacement) return group;
    replacements.delete(group);
    return replacement;
  });
  if (!replacements.size) return svg.replace('<defs>',()=>'<defs>'+definitions);
}
