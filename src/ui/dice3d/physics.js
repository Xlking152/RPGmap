import {
  Body,
  ContactMaterial,
  ConvexPolyhedron,
  Material,
  Plane,
  Quaternion,
  SAPBroadphase,
  Vec3,
  World,
} from 'cannon-es';
import { getDice3dSpec } from '../../contracts/dice3d.js';
import { getPolyhedronData } from './geometry.js';

export const PHYSICS_FIXED_DT = 1 / 60;
export const PHYSICS_MAX_STEPS = 240;

const LINEAR_SLEEP_SQ = 0.04 * 0.04;
const ANGULAR_SLEEP_SQ = 0.08 * 0.08;
const SETTLE_CONSECUTIVE_FRAMES = 6;
const MIN_SIM_STEPS = 18;

function createSeededRandom(seed) {
  let state = (Math.trunc(Number(seed)) >>> 0) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 纯四元数旋转三维向量：v' = q * v * q^-1
 */
export function rotateVectorByQuaternion(vec, quat) {
  const [vx, vy, vz] = vec;
  const [qx, qy, qz, qw] = quat;
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

/**
 * 根据静止帧姿态四元数 [x, y, z, w] 判定落地后的有效面索引：
 * - d4 按底面法线（最小世界 Y，贴地底面）判定；
 * - 其余标准多面体按朝上面法线（最大世界 Y）判定。
 */
export function detectLandedFaceIndex(dieType, quaternion) {
  const poly = getPolyhedronData(dieType);
  const quat = Array.isArray(quaternion)
    ? quaternion
    : [quaternion.x, quaternion.y, quaternion.z, quaternion.w];

  let bestIndex = 0;
  let bestScore = -Infinity;
  const isBottom = poly.readMode === 'bottom';

  for (let i = 0; i < poly.faceNormals.length; i += 1) {
    const worldNormal = rotateVectorByQuaternion(poly.faceNormals[i], quat);
    const score = isBottom ? -worldNormal[1] : worldNormal[1];
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
}

/**
 * 构造面材质重映射双射数组 remap，使落地检测面 100% 展示目标权威点数，
 * 同时保持其余面的数字唯一性，避免“落地硬拧”穿帮。
 */
export function buildFaceMaterialRemap(dieType, landedFaceIndex, targetFaceIndex) {
  const spec = getDice3dSpec(dieType);
  if (!spec || spec.composite) {
    throw new Error(`Unsupported 3D die type: ${dieType}`);
  }
  const count = spec.faceCount;
  const remap = Array.from({ length: count }, (_, idx) => idx);
  const landed = ((Math.trunc(landedFaceIndex) % count) + count) % count;
  const target = ((Math.trunc(targetFaceIndex) % count) + count) % count;
  if (landed !== target) {
    remap[landed] = target;
    remap[target] = landed;
  }
  return remap;
}

const SHAPE_CACHE = new Map();

function getConvexShape(dieType) {
  if (SHAPE_CACHE.has(dieType)) return SHAPE_CACHE.get(dieType);
  const poly = getPolyhedronData(dieType);
  const vertices = poly.vertices.map(([x, y, z]) => new Vec3(x, y, z));
  const faces = poly.faces.map(face => [...face]);
  const shape = new ConvexPolyhedron({ vertices, faces });
  SHAPE_CACHE.set(dieType, shape);
  return shape;
}

function createPhysicsWorld(bounds) {
  const world = new World();
  world.gravity.set(0, -34, 0);
  world.broadphase = new SAPBroadphase(world);
  world.allowSleep = false;

  const floorMaterial = new Material('floor');
  const wallMaterial = new Material('wall');
  const diceMaterial = new Material('dice');

  world.addContactMaterial(new ContactMaterial(floorMaterial, diceMaterial, {
    friction: 0.42,
    restitution: 0.36,
  }));
  world.addContactMaterial(new ContactMaterial(wallMaterial, diceMaterial, {
    friction: 0.2,
    restitution: 0.55,
  }));
  world.addContactMaterial(new ContactMaterial(diceMaterial, diceMaterial, {
    friction: 0.3,
    restitution: 0.45,
  }));

  // 水平地面 y = 0（法线 +Y）
  const floor = new Body({ mass: 0, material: floorMaterial });
  floor.addShape(new Plane());
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);

  // 视口四面空气墙
  const halfW = Math.max(5, Number(bounds?.halfWidth) || 9.5);
  const halfD = Math.max(4, Number(bounds?.halfDepth) || 6.0);

  const walls = [
    { pos: [-halfW, 0, 0], euler: [0, Math.PI / 2, 0] },
    { pos: [halfW, 0, 0], euler: [0, -Math.PI / 2, 0] },
    { pos: [0, 0, -halfD], euler: [0, 0, 0] },
    { pos: [0, 0, halfD], euler: [0, Math.PI, 0] },
  ];
  for (const w of walls) {
    const wall = new Body({ mass: 0, material: wallMaterial });
    wall.addShape(new Plane());
    wall.position.set(w.pos[0], w.pos[1], w.pos[2]);
    wall.quaternion.setFromEuler(w.euler[0], w.euler[1], w.euler[2]);
    world.addBody(wall);
  }

  return { world, diceMaterial, halfW, halfD };
}

function createDieBody(item, index, count, { diceMaterial, halfW, halfD, rand, wave }) {
  const shape = getConvexShape(item.dieType);
  const body = new Body({
    mass: 1.2,
    material: diceMaterial,
    shape,
    linearDamping: 0.14,
    angularDamping: 0.18,
  });

  // 从右侧/右上角分排抛入视口中央，避免初始穿模
  const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(count))));
  const row = Math.floor(index / cols);
  const col = index % cols;
  const spawnX = halfW * 0.62 - col * 1.45 + (rand() - 0.5) * 0.45;
  const spawnZ = (row - (Math.ceil(count / cols) - 1) / 2) * 1.65 + (rand() - 0.5) * 0.5;
  const spawnY = 4.2 + (wave > 0 ? 1.0 : 0) + (index % 3) * 0.9 + rand() * 0.8;

  body.position.set(
    Math.max(-halfW + 1.4, Math.min(halfW - 1.4, spawnX)),
    spawnY,
    Math.max(-halfD + 1.4, Math.min(halfD - 1.4, spawnZ)),
  );

  // 随机初始姿态
  const q = new Quaternion();
  q.setFromEuler(rand() * Math.PI * 2, rand() * Math.PI * 2, rand() * Math.PI * 2);
  body.quaternion.copy(q);

  // 朝向视口左中部的初速度 + 翻滚角速度
  const vx = -(8.5 + rand() * 5.5);
  const vy = -(1.0 + rand() * 2.5);
  const vz = (rand() - 0.5) * 6.5 - spawnZ * 0.45;
  body.velocity.set(vx, vy, vz);
  body.angularVelocity.set(
    (rand() - 0.5) * 18,
    (rand() - 0.5) * 18,
    (rand() - 0.5) * 18,
  );
  return body;
}

function simulateWave(items, { bounds, rand, maxSteps, dt, wave, obstacles = [] }) {
  const { world, diceMaterial, halfW, halfD } = createPhysicsWorld(bounds);

  // 将前一波已静止的骰子作为静态障碍物加入，防止二段爆骰落点重叠
  for (const obs of obstacles) {
    const staticBody = new Body({
      mass: 0,
      shape: getConvexShape(obs.dieType),
    });
    staticBody.position.set(obs.finalPosition[0], obs.finalPosition[1], obs.finalPosition[2]);
    staticBody.quaternion.set(
      obs.finalQuaternion[0],
      obs.finalQuaternion[1],
      obs.finalQuaternion[2],
      obs.finalQuaternion[3],
    );
    world.addBody(staticBody);
  }

  const bodies = items.map((item, index) => {
    const body = createDieBody(item, index, items.length, { diceMaterial, halfW, halfD, rand, wave });
    body._dice3dKind = 'die';
    world.addBody(body);
    return body;
  });

  const tracks = items.map(() => []);
  const collisions = [];
  const lastCollisionByPair = new Map();
  let settledFrames = 0;
  let stepsExecuted = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    world.step(dt);
    stepsExecuted = step + 1;
    const simTime = stepsExecuted * dt;

    // 采集有效碰撞事件（桌面撞击 vs 骰子互撞）与相对速度，供 WebAudio 合成器回放
    if (collisions.length < 32 && Array.isArray(world.contacts)) {
      for (let c = 0; c < world.contacts.length; c += 1) {
        const contact = world.contacts[c];
        const bi = contact?.bi;
        const bj = contact?.bj;
        if (!bi || !bj) continue;
        const relVel = Math.abs(contact.getImpactVelocityAlongNormal?.() || 0);
        if (relVel < 1.15) continue;
        const pairKey = bi.id < bj.id ? `${bi.id}:${bj.id}` : `${bj.id}:${bi.id}`;
        const prevTime = lastCollisionByPair.get(pairKey) ?? -1;
        if (simTime - prevTime < 0.06) continue;
        lastCollisionByPair.set(pairKey, simTime);
        const kind = bi._dice3dKind === 'die' && bj._dice3dKind === 'die' ? 'dice' : 'table';
        collisions.push({ time: simTime, kind, speed: Number(relVel.toFixed(2)) });
        if (collisions.length >= 32) break;
      }
    }

    let allSettled = true;
    for (let i = 0; i < bodies.length; i += 1) {
      const b = bodies[i];
      tracks[i].push({
        pos: [b.position.x, b.position.y, b.position.z],
        quat: [b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w],
      });
      if (
        b.velocity.lengthSquared() > LINEAR_SLEEP_SQ
        || b.angularVelocity.lengthSquared() > ANGULAR_SLEEP_SQ
        || b.position.y > 2.2
      ) {
        allSettled = false;
      }
    }

    if (step + 1 >= MIN_SIM_STEPS && allSettled) {
      settledFrames += 1;
      if (settledFrames >= SETTLE_CONSECUTIVE_FRAMES) break;
    } else {
      settledFrames = 0;
    }
  }

  const simulated = items.map((item, index) => {
    const frames = tracks[index];
    const last = frames[frames.length - 1];
    const landedFaceIndex = detectLandedFaceIndex(item.dieType, last.quat);
    const faceRemap = buildFaceMaterialRemap(item.dieType, landedFaceIndex, item.targetFaceIndex);
    return {
      ...item,
      frames,
      stepsExecuted,
      finalPosition: last.pos,
      finalQuaternion: last.quat,
      landedFaceIndex,
      faceRemap,
    };
  });

  return { results: simulated, collisions };
}

/**
 * 离线同步模拟整批 3D 骰子抛掷轨迹，并完成落地朝上面材质重映射校准。
 * 支持常规波次（wave 0）与爆骰二段延迟波次（wave 1），同时输出碰撞音效时间表。
 */
export function simulateDiceRoll(items, {
  bounds = { halfWidth: 9.5, halfDepth: 6.0 },
  seed = Date.now(),
  dt = PHYSICS_FIXED_DT,
  maxSteps = PHYSICS_MAX_STEPS,
} = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return {
      dt,
      totalDuration: 0,
      results: [],
      collisions: [],
    };
  }

  const rand = createSeededRandom(seed);
  const wave0Items = list.filter(item => (item.wave || 0) === 0);
  const wave1Items = list.filter(item => (item.wave || 0) > 0);

  const wave0Sim = wave0Items.length
    ? simulateWave(wave0Items, { bounds, rand, maxSteps, dt, wave: 0 })
    : { results: [], collisions: [] };
  const wave0Results = wave0Sim.results;

  const wave0MaxSteps = wave0Results.reduce((max, r) => Math.max(max, r.frames.length), 0);
  const wave1StartDelay = wave0Items.length ? Math.min(1.1, Math.max(0.45, wave0MaxSteps * dt * 0.55)) : 0;

  const wave1Sim = wave1Items.length
    ? simulateWave(wave1Items, { bounds, rand, maxSteps, dt, wave: 1, obstacles: wave0Results })
    : { results: [], collisions: [] };
  const wave1Results = wave1Sim.results;

  const allResults = [
    ...wave0Results.map(r => ({ ...r, startDelay: 0 })),
    ...wave1Results.map(r => ({ ...r, startDelay: wave1StartDelay })),
  ];

  const collisions = [
    ...wave0Sim.collisions,
    ...wave1Sim.collisions.map(ev => ({ ...ev, time: ev.time + wave1StartDelay })),
  ].sort((a, b) => a.time - b.time);

  const totalDuration = allResults.reduce(
    (max, r) => Math.max(max, r.startDelay + r.frames.length * dt),
    0,
  );

  return {
    dt,
    totalDuration,
    results: allResults,
    collisions,
  };
}
