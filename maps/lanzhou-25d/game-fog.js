import { DataTexture, NearestFilter, RedFormat, UnsignedByteType, Vector2 } from 'three';
import { readRuntimeState } from '../../src/engine/state-access.js';
import { readConnectionState } from '../../src/multiplayer/connection-state.js';
import { visionIgnoresOcclusion } from '../../src/spatial/kernel.js';
import { computeVisibilityRowsAsync } from '../../src/vision/visibility.js';
import { sceneVisionContext } from '../../src/vision/context.js';
import { FOG_CELL_SIZE_METERS } from '../../src/vision/fog.js';

const UNKNOWN = 0;
const EXPLORED = 54;
const VAGUE = 145;
const PRECISE = 255;

export function canReadGameView(connection, serverRuntime) {
  if (!serverRuntime && !connection?.connected && !connection?.retainsServerState) return true;
  return connection?.connected === true && connection.session?.identityStatus === 'active'
    && !connection.applyingRemote && !connection.resuming;
}

export function stampMaskRows(buffer, columns, rows, entries, value) {
  for (const [rowKey, spans] of entries) {
    const row = Number(rowKey);
    if (!Number.isInteger(row) || row < 0 || row >= rows) continue;
    for (const [first, last] of spans) {
      const start = Math.max(0, first);
      const end = Math.min(columns - 1, last);
      for (let column = start; column <= end; column++) {
        const index = row * columns + column;
        if (buffer[index] < value) buffer[index] = value;
      }
    }
  }
}

export function createGameFog(api, { serverRuntime, onChange, onError }) {
  const map = api.mapPackage;
  const cell = FOG_CELL_SIZE_METERS / map.metersPerUnit;
  const columns = Math.ceil(map.width / cell), rows = Math.ceil(map.height / cell);
  const pixels = new Uint8Array(columns * rows);
  const texture = new DataTexture(pixels, columns, rows, RedFormat, UnsignedByteType);
  texture.magFilter = texture.minFilter = NearestFilter;
  const uniforms = {
    mapFog: { value: texture },
    mapFogSize: { value: new Vector2(columns * cell, rows * cell) },
    mapFogEnabled: { value: true },
  };
  const materials = new WeakSet();
  let controller = null;
  let key = '', previousFog = null;
  let mode = 'blocked';
  let disposed = false;

  function attach(root) {
    root.traverse(object => {
      if (!object.material) return;
      for (const material of [object.material].flat()) {
        if (materials.has(material)) continue;
        materials.add(material);
        const compile = material.onBeforeCompile;
        material.onBeforeCompile = function (shader, renderer) {
          compile.call(this, shader, renderer);
          Object.assign(shader.uniforms, uniforms);
          shader.vertexShader = `varying vec2 rpgMapPoint;\n${shader.vertexShader}`.replace('#include <worldpos_vertex>', `
            vec4 rpgWorld = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              rpgWorld = instanceMatrix * rpgWorld;
            #endif
            rpgMapPoint = (modelMatrix * rpgWorld).xz;
            #include <worldpos_vertex>`);
          shader.fragmentShader = `varying vec2 rpgMapPoint;
            uniform sampler2D mapFog;
            uniform vec2 mapFogSize;
            uniform bool mapFogEnabled;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', `
            if (mapFogEnabled) {
              float visibility = texture2D(mapFog, rpgMapPoint / mapFogSize).r;
              outgoingLight = mix(vec3(0.008, 0.012, 0.016), outgoingLight, visibility);
            }
            #include <opaque_fragment>`);
        };
        material.customProgramCacheKey = () => 'rpgmap-25d-fog-v1';
        material.needsUpdate = true;
      }
    });
  }

  function mark(next) {
    mode = next;
    uniforms.mapFogEnabled.value = next !== 'full';
    texture.needsUpdate = true;
    onChange(next);
  }

  function refresh() {
    if (disposed) return;
    const state = readRuntimeState(api);
    const world = state.preferences?.worldV2;
    const scene = world?.scenes?.find(entry => entry.id === world.activeSceneId);
    const connection = readConnectionState(api);
    const authorized = canReadGameView(connection, serverRuntime);
    const audience = authorized ? api.vision.readMapAudience() : null;
    const source = audience?.source || null;
    const gm = connection?.connected ? connection.session?.role === 'gm' : !serverRuntime;
    let spatial = null;
    const full = authorized && scene && gm && !audience;
    const active = authorized && scene && audience;
    if (active && source) spatial = sceneVisionContext(map, scene);
    const nextKey = full ? 'full' : !active ? 'blocked' : JSON.stringify([
      world.id, scene.id, audience.partyIds || [], source, spatial?.geometryVersion, spatial?.lightVersion,
    ]);
    const explored = active ? scene.fog?.exploredByParty : null;
    if (nextKey === key && explored === previousFog) return;
    key = nextKey;
    previousFog = explored;
    controller?.abort();
    controller = null;
    if (full) { mark('full'); return; }
    pixels.fill(UNKNOWN);
    if (active) for (const id of audience.partyIds || []) {
      stampMaskRows(pixels, columns, rows, Object.entries(explored?.[id]?.rows || {}), EXPLORED);
    }
    mark(active ? 'history' : 'blocked');
    if (!spatial) return;

    const request = new AbortController();
    controller = request;
    computeVisibilityRowsAsync({ source, map, occluders: spatial.occluders, lights: spatial.lights,
      ignoresOcclusion: visionIgnoresOcclusion(source) }, { signal: request.signal }).then(result => {
      if (disposed || request.signal.aborted) return;
      if (Number(source.vagueGroundRangeMeters ?? source.vagueRangeMeters) > 0)
        stampMaskRows(pixels, columns, rows, result.vague, VAGUE);
      stampMaskRows(pixels, columns, rows, result.precise, PRECISE);
      mark('masked');
    }).catch(error => { if (!request.signal.aborted && !disposed) onError(error); });
  }

  function level(x, y) {
    if (mode === 'full') return PRECISE;
    if (x < 0 || x >= map.width || y < 0 || y >= map.height || !Number.isFinite(x + y)) return UNKNOWN;
    return pixels[Math.floor(y / cell) * columns + Math.floor(x / cell)];
  }

  return { attach, refresh, level, precise: (x, y) => level(x, y) === PRECISE,
    visible: (x, y) => level(x, y) >= VAGUE, destroy() { disposed = true; controller?.abort(); texture.dispose(); } };
}
