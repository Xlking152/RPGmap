// Only a loaded room needs the one-use player rejoin record.
export { pendingPlayerMap } from '../multiplayer/session.js';
import { startMapRuntimeBase } from './map-runtime-base.js';
import { createMemoryStorage } from '../app/storage-adapter.js';
import { hostedRuntimeAdapters } from '../adapters/hosted-runtime.js';
import { createHostedWorldSystem } from '../world/hosted-system.js';
import { createHostedMovementSystem } from '../movement/index.js';
import { createContentSystemBase } from '../content/runtime-base.js';

export function startHostedMapRuntime(options = {}) {
  return startMapRuntimeBase({ ...options, serverRuntime: true,
    runtimeAdapters: hostedRuntimeAdapters, storageAdapter: createMemoryStorage(),
    createWorldSystem: createHostedWorldSystem,
    createMovementSystem: createHostedMovementSystem,
    createContentSystem: () => createContentSystemBase({ serverRuntime: true, worldId: options.worldId }),
  });
}
