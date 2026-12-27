import { readRuntimeState } from '../../engine/state-access.js';
import { readConnectionState } from '../../multiplayer/connection-state.js';

export function checkCardApproval(expected, current) {
  if (expected !== current) throw Error('角色审批模式已变化，请重新预览');
}

export function canPlayerLearn(api,ctx) {
  const connection = readConnectionState(api), session = connection?.session;
  if (!connection?.connected || session?.identityStatus && session.identityStatus !== 'active') return false;
  if (ctx.token) return Boolean(api.multiplayer?.canControlToken?.(ctx.token.id));
  // A sheet may belong to any owned PC. The default actor is just a
  // selection fallback, never proof of ownership on modern controllers.
  if (ctx.actor.type !== 'pc') return false;
  const level = api.multiplayer?.getActorAccessLevel?.(ctx.actor.id);
  if (level !== undefined) return level === 'owner';
  return api.multiplayer?.canControlActor?.(ctx.actor.id) ?? session?.defaultActorId === ctx.actor.id;
}

// Each card dialog is a sibling on document.body, including nested previews
// and downloads. A closed catalogue alone does not revoke those snapshots.
export function captureCardContext(api) {
  const snapshot = () => {
    const state = readRuntimeState(api);
    const world = state.preferences?.worldV2 || api.world?.get?.();
    const {connected,session} = readConnectionState(api) || {};
    return [api.ruleset, world?.id, Boolean(state.audienceProjection), Boolean(connected),
      session?.id, session?.userId, session?.role, session?.identityStatus];
  };
  const initial = snapshot();
  return () => snapshot().every((value,index) => value === initial[index]);
}

export function bindCardDialog(node,api) {
  const off = [];
  if (api?.on) {
    const current = captureCardContext(api);
    const dispose = () => { node.close(); node.remove(); };
    const check = () => { if (node.open && !current()) dispose(); };
    off.push(api.on('app:destroy',dispose));
    for (const event of ['multiplayer:capabilities','state:import','state:commit','world:ready']) {
      off.push(api.on(event,check));
    }
  }
  function closed() {
    // Switching between modal and floating modes queues a close event.
    if (node.open) return;
    node.removeEventListener('close',closed);
    for (const remove of off) if (typeof remove === 'function') remove();
    node.remove();
  }
  node.addEventListener('close',closed);
}
