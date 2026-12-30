import { openingFrame } from '../engine/opening-frame.js';
import { guidedDoor, positionPanel } from './opening-motion.js';

// Map geometry stays in its own SVG group so floor visibility, masks and
// destruction apply to the leaf, frame and shutters as a single object.
const NS = 'http://www.w3.org/2000/svg';

export function openingIcon(kind, state) {
  const open = state === 'open';
  const detail = state === 'locked'
    ? '<path d="M7 10V7a5 5 0 0 1 10 0v3"/><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M12 14v3"/>'
    : kind === 'window'
    ? (state === 'broken' ? '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="m12 4-2 5 4 2-4 3 2 6M3 12h6m6 0h6"/>'
      : open ? '<path d="M7 4h10v16H7zM7 4 2 7v10l5 3m10-16 5 3v10l-5 3M7 12h10"/>'
      : '<rect x="3" y="4" width="18" height="16" rx="1" fill="currentColor" fill-opacity=".24"/><path d="M12 4v16M6 8h3m6 0h3M6 12h3m6 0h3M6 16h3m6 0h3"/>')
    : open ? '<path d="M4 21V4h12v17M4 4l7-2v20l-7-1M8 12v1m5 8h8M17 9l4 3-4 3m-3-3h7"/>'
      : '<path d="M5 21V3h14v18" fill="currentColor" fill-opacity=".24"/><path d="M3 21h18m-6-9v1M8 6h8v3H8z"/>';
  // Keep the static wrapper with the icon paths in the existing UI catalogue.
  return '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + detail + '</svg>';
}

function paint(parent, tag, attributes) {
  const node = parent.ownerDocument.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}

const oak = {
  step: new URL('../render/map-art/oak-step.webp', import.meta.url).href,
  door: new URL('../render/map-art/oak-door.webp', import.meta.url).href,
  sill: new URL('../render/map-art/oak-sill.webp', import.meta.url).href,
  leaf: new URL('../render/map-art/oak-leaf.webp', import.meta.url).href,
  shutters: new URL('../render/map-art/oak-shutters.webp', import.meta.url).href,
  glass: new URL('../render/map-art/oak-window.webp', import.meta.url).href,
};

export function drawOpening(node, points, kind, open, widthEdgeFirst = false, skin) {
  const frame = openingFrame(points, widthEdgeFirst);
  if (!frame) return;
  const { dx, dy, start, face, width, depth } = frame;
  const transform = 'rotate(' + Math.atan2(dy, dx) * 180 / Math.PI + ') translate(' + start + ' ' + face + ')';
  const group = paint(node, 'g', { 'data-opening-art': '', transform, 'pointer-events': 'none' });
  const art = kind === 'door' ? open ? 'sill' : 'door' : open ? 'glass' : 'shutters';
  const panel = (key, attrs, href=oak[key], parent=group) => paint(parent, 'image', {
    'data-joinery': key, href, preserveAspectRatio: 'none', ...attrs,
  });
  if (kind === 'broken') return panel(kind,{width,height:depth},skin.broken);
  if (skin?.lift || skin?.slide) {
    // The jamb or lintel occludes the moving panel. Guides stay fixed.
    const size = {width,height:depth};
    const track = paint(group,'svg',{...size,overflow:'hidden'});
    const moving = panel('gate',{x:width/12,y:0,width:width*5/6,height:depth},skin.closed,track);
    if (skin.slide) moving.setAttribute('data-slide','');
    positionPanel(moving,open);
    return panel('guides',size,skin.open);
  }
  // A thick reveal must not stretch the wood grain or change the hinge arc.
  // The wood itself only spans the central part of a very deep wall.
  const height = Math.min(depth, width * .43), y = (depth - height) / 2;
  if (!skin?.broken && (art === 'sill' || height < depth)) {
    panel('step', { x: 0, y: 0, width, height: depth });
  }
  const main = panel(art, { x: 0, y, width, height }, open ? skin?.open : skin?.closed);
  if (art === 'sill') {
    // Rotate a real crop of the closed leaf about each jamb, in map units.
    // The clear span and the hit geometry still belong to the original door.
    for (const side of [1, -1]) {
      const x = width * (side === 1 ? .092 : .908), bevel = width * .075;
      panel('leaf', {
        transform: 'translate(' + x + ' ' + (y + height * (skin?.broken ? .5 : .68)) + ') scale(' + side + ' 1) rotate(82)',
        x: 0, y: -bevel / 2, width: width * .398, height: bevel,
      },skin?.leaf);
    }
  }
  return main;
}

// The saved mark is in map coordinates. Cut it at the centre seam and
// project each half into its leaf, retaining the intact path for closing.
export function projectDoorWear(node, feature, mark) {
  const body = mark.firstElementChild;
  mark.querySelector('[data-leaf-wear]')?.remove();
  body.removeAttribute('display');
  const art = node.querySelector('[data-opening-art]');
  const leaves = art?.querySelectorAll('[data-joinery="leaf"]');
  if (leaves?.length !== 2) return;
  const { dx, dy, start, face, width, depth } = openingFrame(feature.geometry.points, feature.interaction?.widthEdgeFirst);
  const local = paint(mark,'g',{'data-leaf-wear':'',transform:art.getAttribute('transform')});
  for (const [i,leaf] of leaves.entries()) {
    const mirror = i ? ' scale(-1 1)' : '';
    const wide = Number(leaf.getAttribute('width'));
    const half = paint(local,'svg',{
      transform:leaf.getAttribute('transform') + mirror, overflow:'hidden',
      x:i ? -wide : 0, y:leaf.getAttribute('y'), width:wide, height:leaf.getAttribute('height'),
      viewBox:[start+i*width/2,face,width/2,depth].join(' '), preserveAspectRatio:'none',
    });
    const moving = body.cloneNode(true);
    moving.setAttribute('transform','rotate(' + -Math.atan2(dy,dx)*180/Math.PI + ')');
    half.append(moving);
  }
  body.setAttribute('display','none');
}

function localTexture(path) {
  // Runtime package URLs have already been rewritten by the installed map
  // store. Do not turn arbitrary strings in imported JSON into network loads.
  return typeof path === 'string' && /^\/api\/packages\/maps\/[^/]+\/[^/]+\/files\/assets\/[^?#\\]+$/i.test(path)
    && !/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path);
}

// Hosted overrides live only in the displayed SVG. Authored packages keep
// their own joinery and may reference only the local package file route.
export function openingSkin(node, feature, artAssets) {
  const pair = artAssets?.joinery?.[feature.id];
  if (pair) {
    const broken = localTexture(pair.broken) ? pair.broken : null;
    if (localTexture(pair.closed) && localTexture(pair.open) && (pair.lift !== undefined || pair.slide !== undefined
        ? guidedDoor(pair) && feature.interaction?.kind === 'door' && broken && !pair.leaf
        : feature.interaction?.kind==='window' || localTexture(pair.leaf))) {
      return {...pair,broken};
    }
  } else if (node?.getAttribute) {
    const skin = {};
    for (const k of ['lift','slide']) if (node.getAttribute('data-door-'+k) === '1') skin[k] = true;
    if (skin.lift && skin.slide) return;
    for (const key of ['closed','open','leaf','broken']) {
      if ((skin.lift || skin.slide) && key==='leaf') continue;
      const data = node.getAttribute('data-door-'+key);
      if (!data) return;
      skin[key] = 'data:image/webp;base64,'+data;
    }
    return skin;
  }
}

export function syncOpeningArt(node, feature, state, artAssets, snapshot = false) {
  if (node.namespaceURI !== NS || node.localName !== 'g') return;
  const door = state.shuttered === undefined;
  const open = door ? state.open : !state.shuttered;
  const status = state.destroyed ? 'broken' : open ? 'open' : 'closed';
  if (node.dataset.openingState === status) return;
  node.dataset.openingState = status;
  const previous = node.querySelector('[data-opening-art]');
  const gate = previous?.querySelector('[data-joinery="gate"]');
  if (gate && !state.destroyed && !snapshot) {
    // Keep the same panel for smooth reversals. Load and repair use the
    // saved terminal position directly, with no fictitious opening.
    positionPanel(gate,open);
    return;
  }
  previous?.remove();
  delete node.dataset.openingSkin;
  const scar = node.querySelector('[data-damage-mark]');
  const marks = door && scar ? node.querySelectorAll('[data-damage-mark]') : [];
  for (const mark of marks) projectDoorWear(node, feature, mark);
  if (state.destroyed) return;
  const assets = artAssets?.[door ? 'doors' : 'windows']?.[feature.id];
  const interaction = feature.interaction;
  const closed = interaction?.closedAsset || assets?.closed;
  const opened = interaction?.openAsset || assets?.open;
  const images = [...node.querySelectorAll('image')].filter(image =>
    [closed,opened].includes(image.getAttribute('href') || image.getAttribute('xlink:href')));
  const target = open ? opened : closed;
  // The legacy assembler tiled a stock door image across some wide gates.
  // Replace the complete stock pair only. Mixed or custom pairs keep their art.
  const stock = feature.assetId === 'L4-05C' && localTexture(closed) && localTexture(opened)
    && closed.endsWith('/l4_05c_door_closed.webp')
    && opened.endsWith('/l4_05d_door_open.webp') && images.length > 0;
  function showOriginal(href) {
    for (const image of images) if (image.getAttribute('href') !== href) image.setAttribute('href',href);
  }
  const skin = openingSkin(node,feature,artAssets);
  // The original temple screen shares a parapet image with the wall.
  // Only the verified presentation may replace that non-stock pair.
  if (!stock && !skin?.slide && images.length && localTexture(target)) {
    showOriginal(target);
  } else {
    const image = drawOpening(node,feature.geometry?.points,door ? 'door' : 'window',open,interaction?.widthEdgeFirst,skin);
    if (!image) return;
    const art = image.parentNode;
    // Cosmetic chips, if present, sit above the moving assembly.
    if (scar) node.insertBefore(art, scar);
    node.dataset.openingSkin = skin ? 'package' : 'oak';
    if (open) for (const mark of marks) projectDoorWear(node, feature, mark);
    const fallback = () => {
      if (art.parentNode !== node) return;
      art.remove();
      const href = node.dataset.openingState === 'open' ? opened : closed;
      if (localTexture(href)) showOriginal(href);
      for (const mark of node.querySelectorAll('[data-damage-mark]')) projectDoorWear(node, feature, mark);
      delete node.dataset.openingSkin;
    };
    for (const part of art.querySelectorAll('image')) part.addEventListener('error',fallback,{ once:true });
  }
}
