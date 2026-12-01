import { cityArtFingerprint, cityArtVersion } from './art-reference.js';

export const mapViewAdapter = Object.freeze({
  supports(map) {
    return map?.id === 'northern-song-lanzhou-1104' && map.width === 6000 && map.height === 5000
      && map.metersPerUnit === 1 && map.version === cityArtVersion && map.fingerprint === cityArtFingerprint
      && Boolean(map.artAssets?.city25d);
  },
  async load() {
    return (await import('./game-view.js')).createGameMap25d;
  },
});
