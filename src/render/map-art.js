// Only application-owned art is resolved here. A project may supply its
// own materials through the existing verified map package path.
const fire = new URL('./map-art/embers.webp', import.meta.url).href;
export const mapArt = Object.freeze({
  fire, fireWall: fire,
  waterWall: new URL('./map-art/torrent.webp', import.meta.url).href,
  ice: new URL('./map-art/frost.webp', import.meta.url).href,
  oil: new URL('./map-art/pitch.webp', import.meta.url).href,
  difficult: new URL('./map-art/mire.webp', import.meta.url).href,
  stoneWall: new URL('./map-art/ashlar.webp', import.meta.url).href,
  rubble: new URL('./map-art/debris.webp', import.meta.url).href,
  crater: new URL('./map-art/bedrock.webp', import.meta.url).href,
  impacts: new URL('./map-art/impacts.webp', import.meta.url).href,
  edges: new URL('./map-art/edges.webp', import.meta.url).href,
});

// Request only materials whose geometry survived viewport and sight culling.
// A decoded image is shared across all instances and animation frames of this
// layer. Errors keep a readable matte finish and never start a retry loop.
export function materialImages(doc, redraw) {
  const images = new Map();
  const ImageClass = doc.defaultView?.Image;
  return {
    get(key) {
      const url = mapArt[key];
      if (!ImageClass || typeof url !== 'string') return null;
      if (!images.has(url)) {
        const image = new ImageClass();
        image.decoding = 'async';
        images.set(url, image);
        image.onload = () => {
          image.onload = null;
          if (images.get(url) === image) redraw();
        };
        image.src = url;
      }
      const image = images.get(url);
      return image.complete && image.naturalWidth ? image : null;
    },
    clear() {
      for (const image of images.values()) image.onload = null;
      images.clear();
    },
  };
}
