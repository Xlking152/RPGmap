import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Quaternion,
  RingGeometry,
  Scene,
  ShadowMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';
import { createDieGeometry, getPolyhedronData } from './geometry.js';
import { DiceTextureAtlas } from './texture-atlas.js';
import { PHYSICS_FIXED_DT, simulateDiceRoll } from './physics.js';
import { createDiceAudioSynthesizer } from './audio.js';
import {
  computeGlbFaceFixQuaternion,
  createGlbDiceLoader,
  resolveGlbTargetFaceNormal,
} from './glb-loader.js';

const HOLD_AFTER_SETTLE_SEC = 2.2;
const GHOST_HOLD_AFTER_SETTLE_SEC = 0.85;
const FADE_OUT_SEC = 0.6;
const DROPPED_FINAL_OPACITY = 0.34;
const DROPPED_FADE_SEC = 0.35;
const GHOST_BASE_OPACITY = 0.44;
const CRIT_EFFECT_DURATION_SEC = 0.85;
const CRIT_PARTICLE_COUNT = 18;

function spawnCritEffect(scene, position, isSuccess) {
  const colorHex = isSuccess ? 0xfbbf24 : 0xf43f5e;
  const ringColorHex = isSuccess ? 0xfde68a : 0xfb7185;

  const ringGeo = new RingGeometry(0.45, 0.72, 28);
  const ringMat = new MeshBasicMaterial({
    color: ringColorHex,
    transparent: true,
    opacity: 0.88,
    side: DoubleSide,
    depthWrite: false,
  });
  const ringMesh = new Mesh(ringGeo, ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.set(position[0], 0.04, position[2]);
  scene.add(ringMesh);

  const positions = new Float32Array(CRIT_PARTICLE_COUNT * 3);
  const velocities = new Float32Array(CRIT_PARTICLE_COUNT * 3);
  for (let i = 0; i < CRIT_PARTICLE_COUNT; i += 1) {
    const angle = (Math.PI * 2 * i) / CRIT_PARTICLE_COUNT + (i % 3) * 0.14;
    const speed = isSuccess ? (1.4 + (i % 4) * 0.45) : (1.1 + (i % 3) * 0.4);
    positions[i * 3] = position[0] + Math.cos(angle) * 0.25;
    positions[i * 3 + 1] = Math.max(0.25, position[1] * 0.6);
    positions[i * 3 + 2] = position[2] + Math.sin(angle) * 0.25;

    velocities[i * 3] = Math.cos(angle) * speed;
    velocities[i * 3 + 1] = isSuccess ? (2.2 + (i % 5) * 0.35) : (0.9 + (i % 4) * 0.25);
    velocities[i * 3 + 2] = Math.sin(angle) * speed;
  }

  const pointsGeo = new BufferGeometry();
  pointsGeo.setAttribute('position', new BufferAttribute(positions, 3));
  const pointsMat = new PointsMaterial({
    color: colorHex,
    size: isSuccess ? 0.22 : 0.18,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  const points = new Points(pointsGeo, pointsMat);
  scene.add(points);

  return {
    ringMesh,
    ringGeo,
    ringMat,
    points,
    pointsGeo,
    pointsMat,
    velocities,
    isSuccess,
    ageSec: 0,
    disposed: false,
  };
}

function updateCritEffect(fx, dtSec) {
  if (fx.disposed) return true;
  fx.ageSec += dtSec;
  const t = Math.min(1, fx.ageSec / CRIT_EFFECT_DURATION_SEC);
  const scale = 1 + t * (fx.isSuccess ? 2.8 : 2.1);
  fx.ringMesh.scale.set(scale, scale, 1);
  fx.ringMat.opacity = Math.max(0, (1 - t) * 0.88);

  const posAttr = fx.pointsGeo.getAttribute('position');
  const arr = posAttr.array;
  const gravity = fx.isSuccess ? -2.2 : -4.8;
  for (let i = 0; i < CRIT_PARTICLE_COUNT; i += 1) {
    fx.velocities[i * 3 + 1] += gravity * dtSec;
    arr[i * 3] += fx.velocities[i * 3] * dtSec;
    arr[i * 3 + 1] = Math.max(0.05, arr[i * 3 + 1] + fx.velocities[i * 3 + 1] * dtSec);
    arr[i * 3 + 2] += fx.velocities[i * 3 + 2] * dtSec;
  }
  posAttr.needsUpdate = true;
  fx.pointsMat.opacity = Math.max(0, (1 - t) * 0.95);
  return t >= 1;
}

function disposeCritEffect(scene, fx) {
  if (!fx || fx.disposed) return;
  fx.disposed = true;
  scene.remove(fx.ringMesh);
  scene.remove(fx.points);
  fx.ringGeo.dispose();
  fx.ringMat.dispose();
  fx.pointsGeo.dispose();
  fx.pointsMat.dispose();
}

export function createDice3dEngine({ container, documentNode = document } = {}) {
  const host = container || documentNode.body;
  if (!host) throw new Error('Missing container for 3D dice overlay');

  const win = documentNode.defaultView || globalThis;
  const renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(win.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  const canvas = renderer.domElement;
  canvas.dataset.dice3dOverlay = 'true';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '1150',
    display: 'none',
  });
  host.append(canvas);

  const scene = new Scene();

  // 高俯角顶视透视相机，兼顾 3D 立体感与地图覆层读数清晰度
  const camera = new PerspectiveCamera(34, 16 / 9, 0.5, 100);
  camera.position.set(0, 23, 8.5);
  camera.lookAt(0, 0, 0);

  const ambientLight = new AmbientLight(0xffffff, 1.35);
  scene.add(ambientLight);

  const dirLight = new DirectionalLight(0xfffbeb, 1.65);
  dirLight.position.set(8, 22, 10);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  dirLight.shadow.camera.near = 4;
  dirLight.shadow.camera.far = 45;
  dirLight.shadow.camera.left = -16;
  dirLight.shadow.camera.right = 16;
  dirLight.shadow.camera.top = 12;
  dirLight.shadow.camera.bottom = -12;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);

  const floorGeo = new PlaneGeometry(60, 60);
  const floorMat = new ShadowMaterial({ opacity: 0.28 });
  const floorMesh = new Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = 0;
  floorMesh.receiveShadow = true;
  scene.add(floorMesh);

  const geometryCache = new Map();
  const atlas = new DiceTextureAtlas();
  const audio = createDiceAudioSynthesizer({ windowNode: win });
  const glbLoader = createGlbDiceLoader();

  let degraded = false;
  let disposed = false;
  let rafId = 0;
  let activeRoll = null;
  let viewportBounds = { halfWidth: 9.5, halfDepth: 5.5 };

  const tmpPosA = new Vector3();
  const tmpPosB = new Vector3();
  const tmpQuatA = new Quaternion();
  const tmpQuatB = new Quaternion();

  function getCachedGeometry(dieType) {
    if (!geometryCache.has(dieType)) {
      geometryCache.set(dieType, createDieGeometry(dieType));
    }
    return geometryCache.get(dieType);
  }

  function resize() {
    if (disposed || degraded) return;
    const width = Math.max(320, win.innerWidth || host.clientWidth || 1280);
    const height = Math.max(240, win.innerHeight || host.clientHeight || 720);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);

    // 根据视口比例推算安全桌面物理边界（保留边缘留白，避免贴边被侧边栏遮挡）
    const halfDepth = 5.4;
    const halfWidth = Math.max(5.5, Math.min(11.5, halfDepth * camera.aspect * 0.78));
    viewportBounds = { halfWidth, halfDepth };
  }

  function clearActiveRoll({ settle = true } = {}) {
    if (!activeRoll) return;
    const current = activeRoll;
    activeRoll = null;
    if (rafId) {
      win.cancelAnimationFrame?.(rafId);
      rafId = 0;
    }
    for (const actor of current.actors) {
      scene.remove(actor.mesh);
      for (const m of actor.materials) m?.dispose?.();
    }
    for (const fx of current.critEffects) {
      disposeCritEffect(scene, fx);
    }
    current.critEffects.length = 0;
    if (settle && !current.settledCalled) {
      current.settledCalled = true;
      try { current.onSettled?.(); } catch {}
    }
    if (!disposed) {
      canvas.style.display = 'none';
    }
  }

  function handleContextLost(event) {
    event?.preventDefault?.();
    degraded = true;
    clearActiveRoll({ settle: true });
    canvas.style.display = 'none';
  }

  canvas.addEventListener('webglcontextlost', handleContextLost, false);
  win.addEventListener?.('resize', resize);
  resize();

  function applyActorQuaternion(actor, quat) {
    actor.mesh.quaternion.copy(quat);
    if (actor.qFixQuat) {
      actor.mesh.quaternion.multiply(actor.qFixQuat);
    }
  }

  function animateFrame(nowMs) {
    if (disposed || degraded || !activeRoll) {
      rafId = 0;
      return;
    }

    const roll = activeRoll;
    const elapsedSec = Math.max(0, (nowMs - roll.startMs) / 1000);
    const frameDeltaSec = Math.min(0.05, Math.max(0.001, (nowMs - roll.lastFrameMs) / 1000));
    roll.lastFrameMs = nowMs;
    const dt = roll.dt;
    let allLanded = true;

    // 同步触发与当前时间点匹配的物理碰撞音效
    if (roll.soundEnabled && roll.collisions.length) {
      while (roll.collisionCursor < roll.collisions.length && roll.collisions[roll.collisionCursor].time <= elapsedSec) {
        const ev = roll.collisions[roll.collisionCursor];
        roll.collisionCursor += 1;
        audio.playImpact(ev);
      }
    }

    for (const actor of roll.actors) {
      const localSec = elapsedSec - actor.startDelay;
      if (localSec < 0) {
        actor.mesh.visible = false;
        allLanded = false;
        continue;
      }
      actor.mesh.visible = true;

      const frames = actor.frames;
      const lastIdx = frames.length - 1;
      const rawIndex = localSec / dt;
      if (rawIndex >= lastIdx) {
        const last = frames[lastIdx];
        actor.mesh.position.set(last.pos[0], last.pos[1], last.pos[2]);
        tmpQuatA.set(last.quat[0], last.quat[1], last.quat[2], last.quat[3]);
        applyActorQuaternion(actor, tmpQuatA);

        // 暴击落地轻量光环 + 星尘粒子特效（低配/幽灵/弃骰时自动跳过）
        if (!actor.critEffectSpawned && !roll.lowSpecMode && !actor.ghost && !actor.dropped && (actor.critSuccess || actor.critFail)) {
          actor.critEffectSpawned = true;
          roll.critEffects.push(spawnCritEffect(scene, last.pos, Boolean(actor.critSuccess)));
        }

        // dropped 骰落地后平滑淡化
        if (actor.dropped && !actor.ghost) {
          const sinceLanded = localSec - lastIdx * dt;
          const dropT = Math.min(1, Math.max(0, sinceLanded / DROPPED_FADE_SEC));
          actor.baseOpacity = 0.92 + (DROPPED_FINAL_OPACITY - 0.92) * dropT;
        }
      } else {
        allLanded = false;
        const i0 = Math.floor(rawIndex);
        const i1 = Math.min(lastIdx, i0 + 1);
        const alpha = rawIndex - i0;
        const f0 = frames[i0];
        const f1 = frames[i1];
        tmpPosA.set(f0.pos[0], f0.pos[1], f0.pos[2]);
        tmpPosB.set(f1.pos[0], f1.pos[1], f1.pos[2]);
        actor.mesh.position.lerpVectors(tmpPosA, tmpPosB, alpha);

        tmpQuatA.set(f0.quat[0], f0.quat[1], f0.quat[2], f0.quat[3]);
        tmpQuatB.set(f1.quat[0], f1.quat[1], f1.quat[2], f1.quat[3]);
        tmpQuatA.slerp(tmpQuatB, alpha);
        applyActorQuaternion(actor, tmpQuatA);
      }
    }

    // 更新并回收暴击光环/星尘粒子特效
    for (let i = roll.critEffects.length - 1; i >= 0; i -= 1) {
      const fx = roll.critEffects[i];
      if (updateCritEffect(fx, frameDeltaSec)) {
        disposeCritEffect(scene, fx);
        roll.critEffects.splice(i, 1);
      }
    }

    if (allLanded && !roll.settledCalled) {
      roll.settledCalled = true;
      roll.settledAtSec = elapsedSec;
      try { roll.onSettled?.(); } catch {}
    }

    // 落地停留后整体淡出并释放本轮材质（幽灵骰停留更短，落地即渐隐消散）
    const holdSec = roll.ghost ? GHOST_HOLD_AFTER_SETTLE_SEC : HOLD_AFTER_SETTLE_SEC;
    let fadeFactor = 1;
    if (roll.settledAtSec !== null) {
      const holdElapsed = elapsedSec - roll.settledAtSec;
      if (holdElapsed >= holdSec + FADE_OUT_SEC) {
        clearActiveRoll({ settle: true });
        return;
      }
      if (holdElapsed > holdSec) {
        fadeFactor = Math.max(0, 1 - (holdElapsed - holdSec) / FADE_OUT_SEC);
      }
    }

    for (const actor of roll.actors) {
      const targetOpacity = actor.baseOpacity * fadeFactor;
      if (Math.abs(actor.lastOpacity - targetOpacity) > 0.005) {
        actor.lastOpacity = targetOpacity;
        for (const mat of actor.materials) {
          if (mat && typeof mat.opacity === 'number') {
            mat.opacity = targetOpacity;
          }
        }
      }
    }

    renderer.render(scene, camera);
    rafId = win.requestAnimationFrame(animateFrame);
  }

  function playRoll(items, {
    onSettled,
    appearance = null,
    ghost = false,
    soundEnabled = true,
    lowSpecMode = false,
  } = {}) {
    if (disposed || degraded || !Array.isArray(items) || !items.length) {
      onSettled?.();
      return false;
    }

    // 新掷骰到达时立即结算上一轮未完成的动画，避免旧卡片卡在“滚动中”
    clearActiveRoll({ settle: true });
    resize();

    const sim = simulateDiceRoll(items, {
      bounds: viewportBounds,
      dt: PHYSICS_FIXED_DT,
    });
    if (!sim.results.length) {
      onSettled?.();
      return false;
    }

    const isGhostRoll = Boolean(ghost || sim.results.every(item => item.ghost));
    const fallbackAppearance = appearance?.tier === 'glb' && appearance?.proceduralFallback
      ? appearance.proceduralFallback
      : appearance;

    const actors = sim.results.map(item => {
      const itemGhost = Boolean(isGhostRoll || item.ghost);
      const geo = getCachedGeometry(item.dieType);
      const materials = atlas.createMaterialsForDie(item.dieType, item.faceRemap, {
        dropped: item.dropped,
        critSuccess: item.critSuccess,
        critFail: item.critFail,
        ghost: itemGhost,
        appearance: fallbackAppearance,
      });
      const mesh = new Mesh(geo, materials);
      mesh.castShadow = !itemGhost;
      mesh.receiveShadow = false;
      mesh.visible = item.startDelay <= 0;
      const first = item.frames[0];
      if (first) {
        mesh.position.set(first.pos[0], first.pos[1], first.pos[2]);
        mesh.quaternion.set(first.quat[0], first.quat[1], first.quat[2], first.quat[3]);
      }
      scene.add(mesh);
      const baseOpacity = itemGhost
        ? GHOST_BASE_OPACITY
        : (item.dropped ? 0.92 : (fallbackAppearance?.material?.type === 'glass' ? 0.84 : 1.0));
      return {
        item,
        mesh,
        materials,
        qFixQuat: null,
        frames: item.frames,
        startDelay: item.startDelay || 0,
        dropped: Boolean(item.dropped),
        critSuccess: Boolean(item.critSuccess),
        critFail: Boolean(item.critFail),
        critEffectSpawned: false,
        ghost: itemGhost,
        baseOpacity,
        lastOpacity: baseOpacity,
      };
    });

    const nowMs = win.performance?.now?.() ?? Date.now();
    const rollRecord = {
      actors,
      critEffects: [],
      dt: sim.dt,
      collisions: Array.isArray(sim.collisions) ? sim.collisions : [],
      collisionCursor: 0,
      soundEnabled: Boolean(soundEnabled),
      lowSpecMode: Boolean(lowSpecMode),
      ghost: isGhostRoll,
      startMs: nowMs,
      lastFrameMs: nowMs,
      settledCalled: false,
      settledAtSec: null,
      onSettled,
    };

    // L2 .glb 模型异步热替换：2000ms 超时或损坏时无缝保持 proceduralFallback，绝不阻塞掷骰
    if (!isGhostRoll && appearance?.tier === 'glb' && appearance?.models && typeof appearance.models === 'object') {
      for (const actor of actors) {
        const modelSpec = appearance.models[actor.item.dieType];
        if (!modelSpec?.url) continue;
        void glbLoader.instantiateDieModel(modelSpec, { ghost: actor.ghost }).then(loaded => {
          if (!loaded || disposed || degraded || activeRoll !== rollRecord) {
            if (loaded?.materials) {
              for (const m of loaded.materials) m?.dispose?.();
            }
            return;
          }
          const poly = getPolyhedronData(actor.item.dieType);
          const landedNormal = poly.faceNormals[actor.item.landedFaceIndex];
          const targetNormal = resolveGlbTargetFaceNormal(modelSpec.faceNormals, actor.item.targetLabel, actor.item.value);
          if (targetNormal && landedNormal) {
            const [qx, qy, qz, qw] = computeGlbFaceFixQuaternion(targetNormal, landedNormal);
            actor.qFixQuat = new Quaternion(qx, qy, qz, qw);
          }
          const prevMesh = actor.mesh;
          const prevMats = actor.materials;
          loaded.object.position.copy(prevMesh.position);
          loaded.object.visible = prevMesh.visible;
          scene.remove(prevMesh);
          for (const m of prevMats) m?.dispose?.();
          actor.mesh = loaded.object;
          actor.materials = loaded.materials;
          actor.lastOpacity = -1;
          scene.add(loaded.object);
        });
      }
    }

    canvas.style.display = 'block';
    activeRoll = rollRecord;

    renderer.render(scene, camera);
    rafId = win.requestAnimationFrame(animateFrame);
    return true;
  }

  function dispose() {
    if (disposed) return;
    clearActiveRoll({ settle: true });
    disposed = true;
    win.removeEventListener?.('resize', resize);
    canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    for (const geo of geometryCache.values()) geo.dispose?.();
    geometryCache.clear();
    glbLoader.clearCache();
    floorGeo.dispose?.();
    floorMat.dispose?.();
    atlas.dispose();
    audio.dispose();
    renderer.dispose?.();
    canvas.remove();
  }

  return Object.freeze({
    playRoll,
    isDegraded: () => degraded,
    dispose,
  });
}
