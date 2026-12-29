import { normalizeAttackArea } from '../engine/state.js';
import { playableFloors, groundLevel } from '../engine/support.js';

export const modes = {breach:'局部开口',remove:'整件移除',minor:'轻度破损',severe:'严重破损',repair:'修复',
  to_rubble:'化为废墟',obliterate:'完全摧毁',pit:'挖坑',deepen:'加深已有坑',none:'无破坏'};

export const bridgeOptions = { auto:'随圆心判断', only:'只拆桥面', protect:'保留桥水，只破坏岸上地物', include:'桥岸一起破坏' };

export function mayEditEnvironment(api) {
  const caps = api.multiplayer?.getCapabilities?.();
  const connection = api.multiplayer?.getConnectionState?.() || api.multiplayer?.getStatus?.();
  // An intentional disconnect forgets the session and resets capabilities to
  // offline defaults. A hosted world still cannot accept edits in that state.
  if ((api.world?.requiresConnection || connection?.retainsServerState) && !connection?.connected) return false;
  if (caps?.canManageStructure === false) return false;
  const role = caps?.role || connection?.session?.role;
  if (role === 'player' || role === 'spectator') return false;
  return caps?.connected || connection?.connected ? role === 'gm' : !role || role === 'offline' || role === 'gm';
}

// Both preview and host rebuild the same ordinary area from a small set of
// authoring inputs. No supplied scene event, token list or attack template is trusted.
export function environmentArea(edit, map, id) {
  if (!edit || typeof edit !== 'object' || !/^env-[a-z0-9-]{1,72}$/i.test(id)) throw new Error('无效的环境编辑编号。');
  const { origin, shape, mode, floorId, layers, distance, width, angle, heading, depth, residue } = edit;
  const floors = playableFloors(map);
  const index = floors.findIndex(f => f.id === floorId);
  if (index < 0) throw new Error('请选择有效的操作楼层。');
  const bridge = edit.bridge || 'auto';
  if (typeof bridge!=='string' || !Object.hasOwn(bridgeOptions,bridge) ||
      bridge!=='auto' && (mode!=='progressive' || layers!==1 || floors[index]!==groundLevel(floors)))
    throw new Error('桥岸分选仅用于地表层的单层破坏。');
  const scale = Number(map.metersPerUnit || 1);
  const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
  if (!between(origin?.x, 0, map.width) || !between(origin?.y, 0, map.height)) throw new Error('请选择地图内的位置。');
  if (!['progressive', 'to_rubble', 'obliterate'].includes(mode)) throw new Error('请选择有效的破坏方式。');
  if (!['circle', 'sector', 'rectangle'].includes(shape) || !between(distance, 0.05, 1000)
      || !between(width, 0.05, 1000) || !between(angle, 1, 359) || !between(heading, -360, 360)) {
    throw new Error('长度和宽度应为 0.05 至 1000 米，夹角应为 1 至 359 度。');
  }
  if (!Number.isInteger(layers) || !between(layers, 1, index + 1)) throw new Error('破坏层数超出当前楼层。');
  if (!between(depth, 0, 1000)) throw new Error('坑深应为 0 至 1000 米。');
  if (!['', 'fire', 'bludgeoning', 'force', 'acid', 'cold', 'lightning'].includes(residue)) throw new Error('残渣类型无效。');
  const name = { progressive: '分层破坏', to_rubble: '化为废墟', obliterate: '完全摧毁' }[mode];
  return normalizeAttackArea({ id, name: '环境编辑 · ' + name, shape, origin,
    radius: distance / scale, range: distance / scale, length: distance / scale, width: width / scale,
    angleDeg: angle, headingDeg: heading, sourceFloorId: floorId, destructionEnabled: true,
    destructionVersion: 2, destructionMode: mode, destructionLayers: layers, damageType: residue,
    ...(bridge==='auto' ? {} : {bridgePolicy:bridge}),
    ...(mode === 'obliterate' ? { pitDepthMeters: depth } : {}),
  });
}
