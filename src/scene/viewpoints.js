import { worldToLatLng } from '../engine/geometry.js';
import { readConnectionState } from '../multiplayer/connection-state.js';

// Camera history belongs to this authenticated session, never to Scene data.
export function createViewpointNavigation(api) {
  let previous = null;
  function list() {
    const status = readConnectionState(api);
    if (status?.connected !== true || status.session?.role !== 'gm' || status.session.identityStatus === 'pending'
      || api.world.isSceneTransitionPending?.() || !api.mapPackage.viewpoints?.length) {
      previous = null;
      return [];
    }
    return api.mapPackage.viewpoints;
  }
  return {
    list,
    reset() { previous = null; },
    get canReturn() { return previous !== null; },
    jump(id) {
      const target = list().find(item => item.id === id);
      if (!target) return false;
      const { lat, lng } = api.map.getCenter();
      const camera = { center: [lat, lng], zoom: api.map.getZoom() };
      const [x0, y0, x1, y1] = target.bounds;
      api.map.fitBounds([
        worldToLatLng({ x: x0, y: y1 }, api.mapPackage.height),
        worldToLatLng({ x: x1, y: y0 }, api.mapPackage.height),
      ], { padding: [24, 24], animate: false });
      previous = camera;
      return true;
    },
    back() {
      if (!list().length || !previous) return false;
      api.map.setView(previous.center, previous.zoom, { animate: false });
      previous = null;
      return true;
    },
  };
}
