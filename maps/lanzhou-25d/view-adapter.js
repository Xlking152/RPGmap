export const mapViewAdapter = Object.freeze({
  supports(map) {
    return map?.id === 'northern-song-lanzhou-1104' && map.width === 6000 && map.height === 5000
      && map.metersPerUnit === 1 && ['1.1.0', '1.1.1', '1.1.2'].includes(map.version);
  },
  async load() {
    return (await import('./game-view.js')).createGameMap25d;
  },
});
