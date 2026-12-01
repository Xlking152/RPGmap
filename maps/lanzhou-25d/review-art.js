// Only the standalone authoring preview and explicitly enabled legacy review builds use these URLs.
export const reviewArt = Object.freeze({
  architecture: new URL('./assets/architecture.glb', import.meta.url).href,
  villager: new URL('./assets/villager.glb', import.meta.url).href,
  cart: new URL('./assets/horse-cart.glb', import.meta.url).href,
  roof: new URL('./assets/roof-tile-grey-v1.webp', import.meta.url).href,
  soil: new URL('../lanzhou/assets/loess-terrain-v2.webp', import.meta.url).href,
  street: new URL('../lanzhou/assets/street-stone-v3.webp', import.meta.url).href,
});
