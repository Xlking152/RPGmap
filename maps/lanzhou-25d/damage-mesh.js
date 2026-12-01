import * as THREE from 'three';
import { polygonDifference, polygonIntersection, normalizePolygonGeometry } from '../../src/engine/geometry.js';
import { mapWallCourses } from './wall-masonry.js';

const EPS = 1e-7;
const xy = point => new THREE.Vector2(point.x ?? point[0], point.y ?? point[1]);
const bounds = points => new THREE.Box2().setFromPoints(points);
const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

// One pass for a convex area (including circles); only reflex sectors need ears.
function convexCuts(rings) {
  const pieces = [];
  for (const ring of rings) {
    const pts = ring.map(xy);
    if (pts[0].equals(pts.at(-1))) pts.pop();
    if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
    const convex = pts.every((p, i) => cross(pts[(i + pts.length - 1) % pts.length], p, pts[(i + 1) % pts.length]) >= -EPS);
    for (const vertices of convex ? [pts] : THREE.ShapeUtils.triangulateShape(pts, []).map(t => t.map(i => pts[i]))) {
      if (THREE.ShapeUtils.isClockWise(vertices)) vertices.reverse();
      pieces.push({ vertices, box: bounds(vertices) });
    }
  }
  return pieces;
}

function subtractConvex(vertices, cut) {
  if (!bounds(vertices.map(v => v.point)).intersectsBox(cut.box)) return [vertices];
  const outside = [];
  let inside = vertices;
  for (let i = 0; i < cut.vertices.length && inside.length >= 3; i++) {
    const a = cut.vertices[i], b = cut.vertices[(i + 1) % cut.vertices.length];
    const distances = inside.map(v => cross(a, b, v.point));
    if (distances.every(d => d >= -EPS)) continue;
    if (distances.every(d => d <= EPS)) { outside.push(inside); return outside; }
    const next = [], spill = [];
    for (let j = 0; j < inside.length; j++) {
      const k = (j + 1) % inside.length, v = inside[j], end = inside[k];
      const d = distances[j], f = distances[k];
      if (d >= -EPS) next.push(v);
      if (d <= EPS) spill.push(v);
      if ((d > EPS && f < -EPS) || (d < -EPS && f > EPS)) {
        const t = d / (d - f);
        const middle = { point: v.point.clone().lerp(end.point, t), data: v.data.map((n, index) => n + (end.data[index] - n) * t) };
        next.push(middle); spill.push(middle);
      }
    }
    if (spill.length >= 3) outside.push(spill);
    inside = next;
  }
  return outside;
}

// Keep original local-space UV, normals and Blender vertex colours at cut edges.
export function cutModelGeometry(geometry, matrixWorld, rings) {
  return cutByPieces(geometry, matrixWorld, convexCuts(rings));
}

function cutByPieces(geometry, matrixWorld, cuts) {
  const attrs = Object.entries(geometry.attributes);
  const outputs = attrs.map(() => []);
  const position = geometry.attributes.position;
  const verts = Array.from({ length: position.count }, (_, index) => {
    const p = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(matrixWorld);
    return { point: new THREE.Vector2(p.x, p.z), data: attrs.flatMap(([, attr]) =>
      Array.from({ length: attr.itemSize }, (_, k) => attr.getComponent(index, k))) };
  });
  let triangles = 0;
  const result = new THREE.BufferGeometry();
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: geometry.index?.count ?? position.count, materialIndex: 0 }];
  for (const group of groups) {
    const start = triangles * 3;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      let parts = [[0, 1, 2].map(d => verts[geometry.index?.getX(i + d) ?? i + d])];
      for (const cut of cuts) parts = parts.flatMap(piece => subtractConvex(piece, cut));
      for (const polygon of parts) for (let j = 2; j < polygon.length; j++) {
        for (const v of [polygon[0], polygon[j - 1], polygon[j]]) {
          let offset = 0;
          attrs.forEach(([, attr], n) => { for (let k = 0; k < attr.itemSize; k++) outputs[n].push(v.data[offset++]); });
        }
        triangles++;
      }
    }
    if (geometry.groups.length && triangles * 3 > start) result.addGroup(start, triangles * 3 - start, group.materialIndex);
  }
  attrs.forEach(([name, attr], i) => result.setAttribute(name, new THREE.Float32BufferAttribute(outputs[i], attr.itemSize)));
  result.computeBoundingSphere();
  return result;
}

function wallSolid(outline, cuts, height) {
  let contours = normalizePolygonGeometry(outline);
  for (const cut of cuts) contours = polygonDifference(contours, cut);
  if (!contours.length) {
    const empty = new THREE.BufferGeometry();
    empty.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    return empty;
  }
  const shapes = contours.map(rings => {
    const points = ring => ring.slice(0, -1).map(([x, z]) => new THREE.Vector2(x, -z));
    const shape = new THREE.Shape(points(rings[0]));
    shape.holes = rings.slice(1).map(ring => new THREE.Path(points(ring)));
    return shape;
  });
  const geometry = new THREE.ExtrudeGeometry(shapes, { depth: height, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  return mapWallCourses(geometry);
}

export function createDamageMeshes(features) {
  const models = new Map(features.filter(m => ['building', 'wall', 'bridge'].includes(m.userData.feature?.category)).map(m => [m.userData.feature.id, m]));
  const active = new Map();
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const shale = new THREE.MeshStandardMaterial({ color: '#927e66', roughness: .99, flatShading: true });
  function restore(id) {
    const data = active.get(id);
    if (!data) return;
    for (const [mesh, original] of data.originals) { mesh.geometry.dispose(); mesh.geometry = original; }
    data.rubble?.removeFromParent();
    data.rubble?.dispose();
    models.get(id).userData.partialHits = 0;
    active.delete(id);
  }
  return {
    sync(derived, onAdded) {
      const table = new Map(), destroyed = new Set(derived.destroyedObjectIds || []);
      for (const hit of derived.clipHits || []) {
        if (!models.has(hit.featureId) || destroyed.has(hit.featureId)) continue;
        if (!table.has(hit.featureId)) table.set(hit.featureId, []);
        table.get(hit.featureId).push(hit);
      }
      let changed = false;
      for (const id of active.keys()) if (!table.has(id)) { restore(id); changed = true; }
      for (const [id, hits] of table) {
        const key = JSON.stringify(hits.map(h => [h.eventId, h.polygon]));
        if (active.get(id)?.key === key) continue;
        restore(id);
        const model = models.get(id), outline = model.userData.feature.geometry.points;
        const originals = new Map(), cuts = hits.map(h => h.polygon);
        const pieces = convexCuts(cuts);
        model.updateWorldMatrix(true, true);
        model.traverse(mesh => {
          if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
          // Planks, awnings and roof sections outside the strike keep their shared source geometry.
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const volume = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
          const area = new THREE.Box2(new THREE.Vector2(volume.min.x, volume.min.z), new THREE.Vector2(volume.max.x, volume.max.z));
          const localCuts = pieces.filter(piece => area.intersectsBox(piece.box));
          if (!localCuts.length) return;
          originals.set(mesh, mesh.geometry);
          mesh.geometry = mesh.userData.wallBodyHeight ? wallSolid(outline, cuts, mesh.userData.wallBodyHeight)
            : cutByPieces(mesh.geometry, mesh.matrixWorld, localCuts);
        });
        const stones = [];
        for (const cut of cuts) for (const [ring] of polygonIntersection(outline, cut)) {
          const pts = ring.slice(0, -1).map(xy);
          const faces = THREE.ShapeUtils.triangulateShape(pts, []);
          for (let i = 0, step = Math.max(1, Math.ceil(faces.length / 5)); i < faces.length; i += step) {
            const [a,b,c] = faces[i].map(n => pts[n]);
            const radius = Math.min(3, Math.sqrt(Math.abs(cross(a,b,c))) * .17);
            if (radius < .3) continue;
            const p = a.clone().add(b).add(c).multiplyScalar(1 / 3);
            const position = new THREE.Vector3(p.x, 1 + radius * .42, p.y);
            const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(i * .11, p.x, i * .23));
            const world = new THREE.Matrix4().compose(position, rotation, new THREE.Vector3(radius, radius * .49, radius * .76));
            stones.push(model.matrixWorld.clone().invert().multiply(world));
          }
        }
        let rubble;
        if (stones.length) {
          rubble = new THREE.InstancedMesh(rock, shale, stones.length);
          stones.forEach((matrix, i) => rubble.setMatrixAt(i, matrix));
          rubble.name = 'BreachFragments'; rubble.raycast = () => {}; rubble.receiveShadow = true;
          model.add(rubble); onAdded?.(rubble);
        }
        model.userData.partialHits = hits.length;
        active.set(id, { key, originals, rubble }); changed = true;
      }
      return changed;
    },
    dispose() { for (const id of active.keys()) restore(id); rock.dispose(); shale.dispose(); },
  };
}
