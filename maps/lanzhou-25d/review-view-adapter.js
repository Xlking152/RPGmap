export const mapViewAdapter = Object.freeze({
  supports(map) {
    return map?.id === 'northern-song-lanzhou-1104' && map.width === 6000 && map.height === 5000
      && map.metersPerUnit === 1 && ['1.1.0', '1.1.1', '1.1.2'].includes(map.version);
  },
  async load() {
    const [{ createGameMap25d }, { reviewArt }] = await Promise.all([import('./game-view.js'), import('./review-art.js')]);
    return options => createGameMap25d({ ...options, art: reviewArt });
  },
});
