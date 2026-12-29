import { readConnectionState } from '../multiplayer/connection-state.js';

export function isMapGm(api) {
  const mp = readConnectionState(api);
  return mp?.connected ? (mp.session?.role ?? mp.role) === 'gm' : !mp?.retainsServerState;
}

// One gate survives marker redraws, including the inverse action generated
// by an immediate state patch (a double click must not close a newly opened door).
export function mapActionGate(api) {
  let pending = false, last, until;
  return async (key, run) => {
    const mp = readConnectionState(api);
    const phase = api.movementUi?.getState?.()?.phase;
    if (pending || (last === key && performance.now() < until)
      || (!mp?.connected && mp?.retainsServerState) || (phase && phase !== 'idle')
      || api.actions?.isAiming?.() || api.world?.isSceneTransitionPending?.()
      || !['pan', 'inspect', 'select'].includes(api.getTool?.() || 'pan')) return;
    pending = true;
    last = key;
    until = performance.now() + 350;
    try { await run(); }
    catch (error) { api.showToast?.(error.message, 'error'); }
    finally { pending = false; }
  };
}
