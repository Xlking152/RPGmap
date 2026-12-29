import { openingFrame } from '../engine/opening-frame.js';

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
  return '<svg xmlns="' + NS + '" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + detail + '</svg>';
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
  const panel = (key, attrs) => paint(group, 'image', {
    'data-joinery': key, href: !skin || key==='step' ? oak[key] : key==='leaf' ? skin.leaf : open ? skin.open : skin.closed, preserveAspectRatio: 'none', ...attrs,
  });
  // A thick reveal must not stretch the wood grain or change the hinge arc.
  // The wood itself only spans the central part of a very deep wall.
  const height = Math.min(depth, width * .43), y = (depth - height) / 2;
  if (art === 'sill' || height < depth) {
    panel('step', { x: 0, y: 0, width, height: depth });
  }
  const main = panel(art, { x: 0, y, width, height });
  if (art === 'sill') {
    // Rotate a real crop of the closed leaf about each jamb, in map units.
    // The clear span and the hit geometry still belong to the original door.
    for (const side of [1, -1]) {
      const x = width * (side === 1 ? .092 : .908), bevel = width * .075;
      panel('leaf', {
        transform: 'translate(' + x + ' ' + (y + height * .68) + ') scale(' + side + ' 1) rotate(82)',
        x: 0, y: -bevel / 2, width: width * .398, height: bevel,
      });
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

export function syncOpeningArt(node, feature, state, artAssets) {
  if (node.namespaceURI !== NS || node.localName !== 'g') return;
  const kind = state.shuttered !== undefined ? 'window' : 'door';
  const open = kind === 'window' ? !state.shuttered : state.open;
  const status = state.destroyed ? 'broken' : open ? 'open' : 'closed';
  if (node.dataset.openingState === status) return;
  node.dataset.openingState = status;
  node.querySelector('[data-opening-art]')?.remove();
  delete node.dataset.openingSkin;
  const scar = node.querySelector('[data-damage-mark]');
  const marks = kind === 'door' && scar ? Array.from(node.querySelectorAll('[data-damage-mark]')) : [];
  for (const mark of marks) projectDoorWear(node, feature, mark);
  if (state.destroyed) return;
  const assets = artAssets?.[kind === 'window' ? 'windows' : 'doors']?.[feature.id];
  const closed = feature.interaction?.closedAsset || assets?.closed;
  const opened = feature.interaction?.openAsset || assets?.open;
  const images = Array.from(node.querySelectorAll('image')).filter(image => {
    const href = image.getAttribute('href') || image.getAttribute('xlink:href');
    return href === closed || href === opened;
  });
  const target = open ? opened : closed;
  // The legacy assembler tiled a stock door image across some wide gates.
  // Replace the complete stock pair only. Mixed or custom pairs keep their art.
  const stock = feature.assetId === 'L4-05C' && localTexture(closed) && localTexture(opened)
    && closed.endsWith('/l4_05c_door_closed.webp')
    && opened.endsWith('/l4_05d_door_open.webp') && images.length > 0;
  if (!stock && images.length && localTexture(target)) {
    for (const image of images) {
      if (image.getAttribute('href') !== target) image.setAttribute('href', target);
    }
  } else {
    const pair = artAssets?.joinery?.[feature.id];
    const skin = localTexture(pair?.closed) && localTexture(pair?.open) && (kind==='window' || localTexture(pair.leaf)) ? pair : null;
    const image = drawOpening(node, feature.geometry?.points, kind, open, feature.interaction?.widthEdgeFirst,skin);
    if (!image) return;
    const art = image.parentNode;
    // Cosmetic chips, if present, sit above the moving assembly.
    if (scar) node.insertBefore(art, scar);
    node.dataset.openingSkin = skin ? 'package' : 'oak';
    if (open) for (const mark of marks) projectDoorWear(node, feature, mark);
    const fallback = () => {
      if (art.parentNode !== node) return;
      art.remove();
      if (stock) for (const image of images) image.setAttribute('href',target);
      for (const mark of node.querySelectorAll('[data-damage-mark]')) projectDoorWear(node, feature, mark);
      delete node.dataset.openingSkin;
    };
    for (const part of art.querySelectorAll('image')) part.addEventListener('error',fallback,{ once:true });
  }
}
