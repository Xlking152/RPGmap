import { movementTurnKey } from './model.js';

const key = (role, userId, sessionId) => JSON.stringify([role, userId || null, sessionId || userId || null]);
const turn = state => movementTurnKey(state.preferences.combatSystem?.combat);
const stamp = token => JSON.stringify([token.actorId, token.floorId, token.placement, token.x, token.y,
  token.elevationMeters ?? 0, token.movement, token.diameterMeters, token.sizeProfileVersion, token.locked === true]);

// Stacking is legal. Only a newly occupied return point invalidates an undo.
function otherOccupants(scene, point, party) {
  return scene.tokens.filter(t => !party.includes(t.id) && t.placement === 'map'
    && (t.floorId ?? null) === (point.floorId ?? null)
    && (t.elevationMeters ?? 0) === (point.elevationMeters ?? 0)
    && Math.hypot(t.x-point.x,t.y-point.y) <= 1e-6).map(t => t.id);
}

// Receipts belong to the authority, never to replicated Token documents. Keep
// only the last committed route per session and drop it on a later relevant edit.
export function createMovementHistory() {
  const records = new Map();
  let sequence = 0;
  return {
    clear() { records.clear(); },
    exportReceipt(source,sessionId) {
      return structuredClone(records.get(key(source.role,source.userId,sessionId)));
    },
    restoreReceipt(source,sessionId,record) {
      if(record)records.set(key(source.role,source.userId,sessionId),structuredClone(record));
    },
    nextId() { return globalThis.crypto?.randomUUID?.() || `move-${Date.now()}-${++sequence}`; },
    latest(role, userId, sessionId) {
      const record = records.get(key(role, userId, sessionId));
      return record ? structuredClone(record.address) : null;
    },
    commit(before, applied, source, sessionId) {
      const operations = applied.operations;
      if (operations.every(op => op.type === 'scene.fog.explore' || op.type === 'chat.append' ||
          (op.type==='scene.settings.patch' && Object.keys(op.payload?.patch||{}).every(k=>k==='gridVisible')))) return;
      if (operations.length !== 1 || !['token.movePath', 'token.undoMove'].includes(operations[0].type)) {
        records.clear();
        return;
      }
      const result = applied.results[0];
      const id = key(source.role, source.userId, sessionId);
      const { sceneId, tokenId, tokenIds, moveId } = result;
      for (const [owner, receipt] of records) {
        if (owner === id || (receipt.address.sceneId === sceneId
          && receipt.address.tokenIds.some(value => tokenIds.includes(value)))) records.delete(owner);
      }
      if (!moveId || result.action !== 'token.movePath') return;
      const world = before.preferences.worldV2;
      const scene = world.scenes.find(s => s.id === sceneId);
      const after = applied.state.preferences.worldV2.scenes.find(s => s.id === sceneId);
      const members = result.motion.map(motion => {
        const token = scene.tokens.find(item => item.id === motion.tokenId);
        return {
          id: motion.tokenId, stack: otherOccupants(scene, token, tokenIds), previous: structuredClone(token.movement),
          stamp: stamp(after.tokens.find(item => item.id === motion.tokenId)),
          waypoints: structuredClone([motion.from, ...motion.waypoints.slice(0, -1)].reverse()),
          movementMode: motion.movementMode,
        };
      });
      records.set(id, { address: { sceneId, tokenId, tokenIds: [...tokenIds], moveId }, members,
        worldId: world.id, map: JSON.stringify(scene.mapPackage), turn: turn(before) });
      if (records.size > 128) records.delete(records.keys().next().value);
    },
    read(state, scene, payload, source, sessionId) {
      const receipt = records.get(key(source.role, source.userId, sessionId));
      const world = state.preferences.worldV2;
      if (!receipt || !payload.moveId || receipt.address.moveId !== payload.moveId
        || receipt.address.tokenId !== payload.tokenId || receipt.address.sceneId !== scene.id
        || receipt.worldId !== world.id || receipt.map !== JSON.stringify(scene.mapPackage)
        || receipt.turn !== turn(state)) return null;
      for (const member of receipt.members) {
        const current = scene.tokens.find(token => token.id === member.id);
        if (!current || current.locked || stamp(current) !== member.stamp) return null;
        const origin = member.waypoints.at(-1);
        if (!origin || otherOccupants(scene, {floorId:current.floorId, ...origin}, receipt.address.tokenIds)
            .some(id => !member.stack?.includes(id))) return null;
      }
      return structuredClone(receipt.members);
    },
  };
}
