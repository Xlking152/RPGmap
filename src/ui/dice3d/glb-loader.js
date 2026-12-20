import { Box3, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const GLB_LOAD_TIMEOUT_MS = 2000;
export const GLB_MAX_BYTES = 2 * 1024 * 1024;

function normalizeVec3(v) {
  const x = Number(v?.[0]) || 0;
  const y = Number(v?.[1]) || 0;
  const z = Number(v?.[2]) || 0;
  const len = Math.hypot(x, y, z);
  if (len < 1e-8) return [0, 1, 0];
  return [x / len, y / len, z / len];
}

/**
 * 纯四元数乘法：qA * qB，格式 [x, y, z, w]。
 */
export function multiplyQuaternions(qA, qB) {
  const [ax, ay, az, aw] = qA;
  const [bx, by, bz, bw] = qB;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/**
 * 计算从局部目标面法线 targetNormal 旋转到物理静止朝上面法线 landedNormal 的局部修正四元数 q_fix。
 * 叠加到每帧渲染姿态 q_render(t) = q_sim(t) * q_fix 后，
 * 静止帧中 .glb 的目标面法线将 100% 精准对齐到物理静止朝上面方向，且全程无“落地硬拧”跳变。
 */
export function computeGlbFaceFixQuaternion(targetNormal, landedNormal) {
  const from = normalizeVec3(targetNormal);
  const to = normalizeVec3(landedNormal);
  const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];

  if (dot > 1 - 1e-6) {
    return [0, 0, 0, 1];
  }
  if (dot < -1 + 1e-6) {
    // 180 度翻转：选择与 from 正交的单位旋转轴
    const ref = Math.abs(from[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const ax = from[1] * ref[2] - from[2] * ref[1];
    const ay = from[2] * ref[0] - from[0] * ref[2];
    const az = from[0] * ref[1] - from[1] * ref[0];
    const alen = Math.hypot(ax, ay, az) || 1;
    return [ax / alen, ay / alen, az / alen, 0];
  }

  const cx = from[1] * to[2] - from[2] * to[1];
  const cy = from[2] * to[0] - from[0] * to[2];
  const cz = from[0] * to[1] - from[1] * to[0];
  const qw = 1 + dot;
  const qlen = Math.hypot(cx, cy, cz, qw) || 1;
  return [cx / qlen, cy / qlen, cz / qlen, qw / qlen];
}

/**
 * 根据 manifest.faceNormals 与目标面标签解析对应的局部法线向量。
 */
export function resolveGlbTargetFaceNormal(faceNormals, targetLabel, targetValue = null) {
  if (!faceNormals || typeof faceNormals !== 'object') return null;
  const keys = [];
  if (targetLabel !== undefined && targetLabel !== null && String(targetLabel).trim()) {
    keys.push(String(targetLabel).trim());
  }
  if (targetValue !== undefined && targetValue !== null) {
    keys.push(String(targetValue));
  }
  for (const key of keys) {
    const vec = faceNormals[key];
    if (Array.isArray(vec) && vec.length === 3 && vec.every(n => Number.isFinite(Number(n)))) {
      return normalizeVec3(vec);
    }
  }
  return null;
}

/**
 * L2 自定义 .glb 骰子模型加载器（带缓存、2000ms 超时与静默降级）。
 */
export function createGlbDiceLoader({ timeoutMs = GLB_LOAD_TIMEOUT_MS, fetchImpl = null } = {}) {
  const loader = new GLTFLoader();
  const templateCache = new Map();
  const inflight = new Map();
  const failedUrls = new Set();

  async function loadTemplate(url) {
    if (!url || typeof url !== 'string') return null;
    if (templateCache.has(url)) return templateCache.get(url);
    if (failedUrls.has(url)) return null;
    if (inflight.has(url)) return inflight.get(url);

    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') return null;

    const task = (async () => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), Math.max(200, Number(timeoutMs) || GLB_LOAD_TIMEOUT_MS)) : null;
      try {
        const res = await doFetch(url, {
          method: 'GET',
          ...(controller ? { signal: controller.signal } : {}),
        });
        if (!res || !res.ok) return null;
        const buf = await res.arrayBuffer();
        if (!buf || !buf.byteLength || buf.byteLength > GLB_MAX_BYTES) return null;

        const gltf = await new Promise((resolve, reject) => {
          loader.parse(buf, '', resolve, reject);
        });
        const root = gltf?.scene || gltf?.scenes?.[0] || null;
        if (!root) return null;

        // 归一化中心到原点，确保与物理刚体质心一致
        const box = new Box3().setFromObject(root);
        if (!box.isEmpty()) {
          const center = box.getCenter(new Vector3());
          root.position.sub(center);
        }
        templateCache.set(url, root);
        return root;
      } catch {
        failedUrls.add(url);
        return null;
      } finally {
        if (timer) clearTimeout(timer);
        inflight.delete(url);
      }
    })();

    inflight.set(url, task);
    return task;
  }

  /**
   * 克隆并配置 .glb 骰子实例；若加载失败/超时返回 null（由调用方无缝降级为 proceduralFallback）。
   */
  async function instantiateDieModel(modelSpec, { ghost = false } = {}) {
    if (!modelSpec?.url) return null;
    const template = await loadTemplate(modelSpec.url);
    if (!template) return null;

    const instance = template.clone(true);
    const scale = Number.isFinite(Number(modelSpec.scale)) && Number(modelSpec.scale) > 0
      ? Number(modelSpec.scale)
      : 1;
    instance.scale.setScalar(scale);

    const materials = [];
    instance.traverse(node => {
      if (!node.isMesh) return;
      node.castShadow = !ghost;
      node.receiveShadow = false;
      const srcMats = Array.isArray(node.material) ? node.material : [node.material];
      const cloned = srcMats.map(mat => {
        if (!mat?.clone) return mat;
        const copy = mat.clone();
        copy.transparent = true;
        if (ghost) {
          copy.opacity = 0.44;
          copy.depthWrite = false;
        }
        materials.push(copy);
        return copy;
      });
      node.material = Array.isArray(node.material) ? cloned : cloned[0];
    });

    return { object: instance, materials };
  }

  function clearCache() {
    templateCache.clear();
    failedUrls.clear();
  }

  return Object.freeze({
    instantiateDieModel,
    preloadUrl: loadTemplate,
    clearCache,
  });
}
