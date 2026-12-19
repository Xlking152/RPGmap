import { BufferGeometry, Float32BufferAttribute } from 'three';
import { getDice3dSpec } from '../../contracts/dice3d.js';

const PHI = (1 + Math.sqrt(5)) / 2;

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize(v) {
  const len = length(v) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function scale(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function centroid(vertices, face) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const idx of face) {
    x += vertices[idx][0];
    y += vertices[idx][1];
    z += vertices[idx][2];
  }
  const n = face.length || 1;
  return [x / n, y / n, z / n];
}

function orientFaceOutward(vertices, face) {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];
  const n = cross(sub(b, a), sub(c, a));
  const center = centroid(vertices, face);
  if (dot(n, center) < 0) {
    return [...face].reverse();
  }
  return [...face];
}

function computeFaceNormal(vertices, face) {
  const a = vertices[face[0]];
  const b = vertices[face[1]];
  const c = vertices[face[2]];
  return normalize(cross(sub(b, a), sub(c, a)));
}

function buildTetrahedron(radius) {
  const raw = [
    [1, 1, 1],
    [-1, -1, 1],
    [-1, 1, -1],
    [1, -1, -1],
  ];
  const vertices = raw.map(v => scale(normalize(v), radius));
  // 面 i 严格对立于顶点 i：当面 i 朝下贴地时，顶点 i 朝上成为顶峰
  const rawFaces = [
    [1, 2, 3],
    [0, 3, 2],
    [0, 1, 3],
    [0, 2, 1],
  ];
  const faces = rawFaces.map(face => orientFaceOutward(vertices, face));
  return { vertices, faces };
}

function buildCube(radius) {
  const s = radius / Math.sqrt(3);
  const vertices = [
    [-s, -s, -s], // 0
    [s, -s, -s],  // 1
    [s, s, -s],   // 2
    [-s, s, -s],  // 3
    [-s, -s, s],  // 4
    [s, -s, s],   // 5
    [s, s, s],    // 6
    [-s, s, s],   // 7
  ];
  // 6 面顺序：+Y(1), +Z(2), +X(3), -X(4), -Z(5), -Y(6)（对面和为 7）
  const rawFaces = [
    [3, 7, 6, 2], // +Y
    [4, 5, 6, 7], // +Z
    [1, 2, 6, 5], // +X
    [0, 4, 7, 3], // -X
    [0, 3, 2, 1], // -Z
    [0, 1, 5, 4], // -Y
  ];
  const faces = rawFaces.map(face => orientFaceOutward(vertices, face));
  return { vertices, faces };
}

function buildOctahedron(radius) {
  const r = radius;
  const vertices = [
    [0, r, 0],  // 0: +Y
    [0, -r, 0], // 1: -Y
    [r, 0, 0],  // 2: +X
    [0, 0, r],  // 3: +Z
    [-r, 0, 0], // 4: -X
    [0, 0, -r], // 5: -Z
  ];
  const rawFaces = [
    [0, 3, 2],
    [0, 2, 5],
    [0, 5, 4],
    [0, 4, 3],
    [1, 2, 3],
    [1, 5, 2],
    [1, 4, 5],
    [1, 3, 4],
  ];
  const faces = rawFaces.map(face => orientFaceOutward(vertices, face));
  return { vertices, faces };
}

function buildPentagonalTrapezohedron(radius) {
  // 严格共面五角偏方面体：d / h = (1 - cos(36°)) / (1 + cos(36°))
  const h = radius;
  const cos36 = Math.cos(Math.PI / 5);
  const d = h * ((1 - cos36) / (1 + cos36));
  const ringR = radius * 0.96;

  const vertices = [
    [0, h, 0],  // 0: top apex
    [0, -h, 0], // 1: bottom apex
  ];
  // 2..6: upper ring
  for (let k = 0; k < 5; k += 1) {
    const angle = (k * 2 * Math.PI) / 5;
    vertices.push([ringR * Math.cos(angle), d, ringR * Math.sin(angle)]);
  }
  // 7..11: lower ring
  for (let k = 0; k < 5; k += 1) {
    const angle = ((k + 0.5) * 2 * Math.PI) / 5;
    vertices.push([ringR * Math.cos(angle), -d, ringR * Math.sin(angle)]);
  }

  const rawFaces = [];
  for (let k = 0; k < 5; k += 1) {
    const u0 = 2 + k;
    const u1 = 2 + ((k + 1) % 5);
    const l0 = 7 + k;
    rawFaces.push([0, u0, l0, u1]);
  }
  for (let k = 0; k < 5; k += 1) {
    const l0 = 7 + k;
    const l1 = 7 + ((k + 1) % 5);
    const u1 = 2 + ((k + 1) % 5);
    rawFaces.push([1, l0, u1, l1]);
  }
  const faces = rawFaces.map(face => orientFaceOutward(vertices, face));
  return { vertices, faces };
}

function buildIcosahedron(radius) {
  const raw = [
    [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
    [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
    [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
  ];
  const vertices = raw.map(v => scale(normalize(v), radius));
  const rawFaces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const faces = rawFaces.map(face => orientFaceOutward(vertices, face));
  return { vertices, faces };
}

function buildDodecahedron(radius) {
  // 正十二面体与正二十面体互为对偶：
  // 20 个顶点 = 正二十面体 20 个面的单位法线方向 * radius
  // 12 个五边形面 = 围绕正二十面体 12 个顶点的 5 个相邻面按极角排序
  const ico = buildIcosahedron(1);
  const vertices = ico.faces.map(face => scale(normalize(centroid(ico.vertices, face)), radius));
  const faces = [];

  for (let icoVertexIndex = 0; icoVertexIndex < ico.vertices.length; icoVertexIndex += 1) {
    const axis = normalize(ico.vertices[icoVertexIndex]);
    const adjacent = [];
    for (let f = 0; f < ico.faces.length; f += 1) {
      if (ico.faces[f].includes(icoVertexIndex)) adjacent.push(f);
    }
    const ref = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const tangentU = normalize(cross(ref, axis));
    const tangentV = cross(axis, tangentU);
    adjacent.sort((ia, ib) => {
      const va = vertices[ia];
      const vb = vertices[ib];
      return Math.atan2(dot(va, tangentV), dot(va, tangentU))
        - Math.atan2(dot(vb, tangentV), dot(vb, tangentU));
    });
    faces.push(orientFaceOutward(vertices, adjacent));
  }
  return { vertices, faces };
}

const POLYHEDRON_CACHE = new Map();

/**
 * 纯数学多面体定义（零 DOM/WebGL 依赖），供 physics.js 与单元测试共用。
 */
export function getPolyhedronData(dieType) {
  if (POLYHEDRON_CACHE.has(dieType)) return POLYHEDRON_CACHE.get(dieType);
  const spec = getDice3dSpec(dieType);
  if (!spec || spec.composite) {
    throw new Error(`Unsupported 3D die type: ${dieType}`);
  }

  let raw;
  switch (spec.geometry) {
    case 'tetrahedron':
      raw = buildTetrahedron(spec.radius);
      break;
    case 'box':
      raw = buildCube(spec.radius);
      break;
    case 'octahedron':
      raw = buildOctahedron(spec.radius);
      break;
    case 'pentagonal-trapezohedron':
      raw = buildPentagonalTrapezohedron(spec.radius);
      break;
    case 'dodecahedron':
      raw = buildDodecahedron(spec.radius);
      break;
    case 'icosahedron':
      raw = buildIcosahedron(spec.radius);
      break;
    default:
      throw new Error(`Unknown geometry kind: ${spec.geometry}`);
  }

  const faceNormals = raw.faces.map(face => computeFaceNormal(raw.vertices, face));
  const faceCenters = raw.faces.map(face => centroid(raw.vertices, face));

  const data = Object.freeze({
    dieType: spec.id,
    geometry: spec.geometry,
    faceCount: raw.faces.length,
    readMode: spec.readMode,
    radius: spec.radius,
    vertices: raw.vertices,
    faces: raw.faces,
    faceNormals,
    faceCenters,
  });
  POLYHEDRON_CACHE.set(dieType, data);
  return data;
}

/**
 * 构建带每面独立材质分组（materialIndex = faceIndex）与居中平面 UV 的 Three.js BufferGeometry。
 */
export function createDieGeometry(dieType) {
  const data = getPolyhedronData(dieType);
  const positions = [];
  const normals = [];
  const uvs = [];
  const geometry = new BufferGeometry();

  let vertexOffset = 0;

  for (let faceIndex = 0; faceIndex < data.faces.length; faceIndex += 1) {
    const face = data.faces[faceIndex];
    const normal = data.faceNormals[faceIndex];
    const center = data.faceCenters[faceIndex];

    // 为当前面构建稳定的切线坐标系 (tangentU, tangentV)
    // d10/d100 将顶部顶点方向对齐为 +V，保证数字始终朝向尖端
    let tangentV;
    if (data.geometry === 'pentagonal-trapezohedron') {
      const apex = data.vertices[face[0]];
      const toApex = sub(apex, center);
      const proj = sub(toApex, scale(normal, dot(toApex, normal)));
      tangentV = normalize(proj);
    } else if (data.geometry === 'tetrahedron') {
      const v0 = data.vertices[face[0]];
      const toV0 = sub(v0, center);
      const proj = sub(toV0, scale(normal, dot(toV0, normal)));
      tangentV = normalize(proj);
    } else {
      const ref = Math.abs(normal[1]) < 0.92 ? [0, 1, 0] : [0, 0, -1];
      const u = normalize(cross(ref, normal));
      tangentV = normalize(cross(normal, u));
    }
    const tangentU = normalize(cross(tangentV, normal));

    // 将面的各顶点投影到 (u, v) 平面并归一化到 [0.08, 0.92]
    const local2d = face.map(idx => {
      const rel = sub(data.vertices[idx], center);
      return [dot(rel, tangentU), dot(rel, tangentV)];
    });
    let maxExtent = 0.0001;
    for (const [u, v] of local2d) {
      maxExtent = Math.max(maxExtent, Math.abs(u), Math.abs(v));
    }
    const uvScale = 0.42 / maxExtent;
    const faceUvs = local2d.map(([u, v]) => [0.5 + u * uvScale, 0.5 + v * uvScale]);

    const startVertex = vertexOffset;
    // 扇形三角化（凸多边形始终有效）
    for (let i = 1; i < face.length - 1; i += 1) {
      const triIndices = [0, i, i + 1];
      for (const localIdx of triIndices) {
        const vert = data.vertices[face[localIdx]];
        const uv = faceUvs[localIdx];
        positions.push(vert[0], vert[1], vert[2]);
        normals.push(normal[0], normal[1], normal[2]);
        uvs.push(uv[0], uv[1]);
        vertexOffset += 1;
      }
    }
    const groupVertexCount = vertexOffset - startVertex;
    geometry.addGroup(startVertex, groupVertexCount, faceIndex);
  }

  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();
  return geometry;
}
