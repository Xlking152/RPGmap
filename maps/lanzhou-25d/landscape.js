import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { planNeighborhood } from './neighborhood.js';
import { createDamageMeshes } from './damage-mesh.js';
import { mapWallCourses } from './wall-masonry.js';
import { buildingKit, buildingHeight } from './districts.js';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const mix = (a, b, amount) => a + (b - a) * amount;
const UP = new THREE.Vector3(0, 1, 0);

function randomSource(seed = 1904) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function polygonShape(points) {
  const shape = new THREE.Shape();
  points.forEach(([x, z], index) => index ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  shape.closePath();
  return shape;
}

function insidePolygon(x, z, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i], [bx, bz] = points[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

function featureFrame(feature) {
  const points = feature.geometry.points;
  const [a, b, c] = points;
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const depth = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const center = feature.center || points.reduce((sum, point) => [sum[0] + point[0] / points.length, sum[1] + point[1] / points.length], [0, 0]);
  return { x: center[0], z: center[1], width, depth, angle: -Math.atan2(b[1] - a[1], b[0] - a[0]) };
}

function sampleRoad(road) {
  const result = [];
  for (const points of road.curves || []) {
    const curve = new THREE.CubicBezierCurve3(...points.map(([x, z]) => new THREE.Vector3(x, 0, z)));
    const sampled = curve.getPoints(Math.max(24, Math.ceil(curve.getLength() / 24)));
    for (const point of sampled) {
      if (!result.length || Math.hypot(result.at(-1)[0] - point.x, result.at(-1)[1] - point.z) > 0.1) result.push([point.x, point.z]);
    }
  }
  return result;
}

function nearestRouteDistance(x, z, routes) {
  let minimum = Infinity;
  for (const points of Object.values(routes)) for (let index = 1; index < points.length; index++) {
    const a = points[index - 1], b = points[index];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    minimum = Math.min(minimum, Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t));
  }
  return minimum;
}

function canvasTexture(draw, size = 512) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return null;
  draw(context, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

function makeSoilTexture() {
  return canvasTexture((context, size) => {
    const random = randomSource(2299);
    context.fillStyle = '#c2ba96';
    context.fillRect(0, 0, size, size);
    for (let index = 0; index < 24000; index++) {
      const shade = Math.floor(115 + random() * 90);
      context.fillStyle = `rgba(${shade + 18},${shade + 12},${shade},${random() * 0.2})`;
      const radius = random() * 2 + 0.5;
      context.fillRect(random() * size, random() * size, radius, radius);
    }
    for (let index = 0; index < 450; index++) {
      context.strokeStyle = 'rgba(83,104,58,0.2)';
      const x = random() * size, y = random() * size;
      context.beginPath(); context.moveTo(x, y); context.lineTo(x + random() * 9, y - 3 - random() * 7); context.stroke();
    }
  });
}

function makeWaterTexture() {
  return canvasTexture((context, size) => {
    const random = randomSource(556);
    context.fillStyle = '#809d92'; context.fillRect(0, 0, size, size);
    for (let index = 0; index < 1400; index++) {
      const x = random() * size, y = random() * size;
      context.strokeStyle = index % 3 ? 'rgba(208,223,194,0.13)' : 'rgba(45,84,82,0.14)';
      context.lineWidth = 1 + random() * 2;
      context.beginPath(); context.moveTo(x, y);
      context.bezierCurveTo(x + 10, y - 2, x + 28, y + 2, x + 12 + random() * 38, y); context.stroke();
    }
  });
}

/** The preview is a renderer of map coordinates, not a second World authority. */
export async function buildLandscape(scene, map, architecture, art = map.artAssets?.city25d) {
  if (!scene?.add || !Array.isArray(map?.features)) throw new TypeError('Landscape requires a Scene and MapPackage data');
  const width = Number(map.width) || 6000, depth = Number(map.height) || 5000;
  const root = new THREE.Group(); root.name = 'LanzhouLandscape';
  const features = [], routes = Object.create(null);
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const random = randomSource();
  const ownedGeometry = geometry => { geometries.add(geometry); return geometry; };
  const material = options => {
    const result = new THREE.MeshStandardMaterial({ roughness: 0.94, ...options });
    materials.add(result); return result;
  };
  const trackTexture = texture => { if (texture) textures.add(texture); return texture; };
  const assetModels = new Map();
  architecture?.traverse(object => { if (object.name) assetModels.set(object.name.toLowerCase(), object); });

  // The historical footprint stays flat; relief belongs to the perimeter hills.
  function heightAt(x, z) {
    const edgeNorth = depth * 0.12 + 64 * Math.sin(x / 530) + 35 * Math.sin(x / 230);
    const north = clamp((edgeNorth - z) / (depth * 0.125), 0, 1);
    const edgeSouth = depth * 0.735 + 95 * Math.sin(x / 510) + 50 * Math.sin(x / 1100);
    const south = clamp((z - edgeSouth) / (depth - edgeSouth), 0, 1);
    const ridges = 0.87 + 0.1 * Math.sin(x / 185 + z / 180) + 0.07 * Math.sin(x / 87 - z / 170);
    return (north ** 1.55 * (300 + 95 * Math.sin(x / 750) ** 2)
      + south ** 1.55 * (430 + 140 * Math.sin(x / 640 + 1) ** 2)) * ridges;
  }

  function softenPrint(texture, tint, opacity) {
    // Keep the generated mineral texture in the midtones; paths must not outshine actors.
    const canvas = document.createElement('canvas');
    canvas.width = texture.image.width; canvas.height = texture.image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(texture.image, 0, 0);
    ctx.fillStyle = tint; ctx.globalAlpha = opacity; ctx.fillRect(0, 0, canvas.width, canvas.height);
    texture.image = canvas; texture.needsUpdate = true;
  }
  let soil = null, streetTexture = null;
  if (typeof document !== 'undefined' && art) {
    const loader = new THREE.TextureLoader();
    const loadPrint = async (url, tint, opacity) => {
      const texture = await loader.loadAsync(url).catch(() => null);
      if (!texture) return null;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      if (tint) softenPrint(texture, tint, opacity);
      return trackTexture(texture);
    };
    let tile;
    [tile, soil, streetTexture] = await Promise.all([
      loadPrint(art.roof),
      loadPrint(art.soil, '#c5b398', .56),
      loadPrint(art.street, '#c7bb9f', .62),
    ]);
    if (tile) {
      architecture?.traverse(mesh => {
        if (mesh.material?.name === 'KilnGreyTile') { mesh.material.map = tile; mesh.material.needsUpdate = true; }
      });
    }
  }
  // Painting the procedural earth is useful only when the real landscape art could not load.
  soil ??= trackTexture(makeSoilTexture());
  const groundMaterial = material({ color: '#dedfd0', map: soil, vertexColors: true });
  const groundGeometry = ownedGeometry(new THREE.PlaneGeometry(width, depth, 160, 130));
  groundGeometry.rotateX(-Math.PI / 2); groundGeometry.translate(width / 2, 0, depth / 2);
  const groundPositions = groundGeometry.attributes.position, groundUV = groundGeometry.attributes.uv;
  const groundColors = [];
  const lowColor = new THREE.Color('#c9cdb6'), highColor = new THREE.Color('#a4a78c');
  const tint = new THREE.Color();
  for (let index = 0; index < groundPositions.count; index++) {
    const x = groundPositions.getX(index), z = groundPositions.getZ(index), elevation = heightAt(x, z);
    groundPositions.setY(index, elevation);
    groundUV.setXY(index, x / 440, z / 440);
    const variation = Math.sin(x / 310 + Math.sin(z / 470) * 2) * Math.cos(z / 380) * 0.065;
    tint.copy(lowColor).lerp(highColor, clamp(elevation / 510 + variation, 0, 1));
    tint.multiplyScalar(0.98 + 0.02 * Math.sin(x / 100 + z / 151));
    groundColors.push(tint.r, tint.g, tint.b);
  }
  groundGeometry.setAttribute('color', new THREE.Float32BufferAttribute(groundColors, 3));
  groundGeometry.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.name = 'LoessTerrain'; ground.receiveShadow = true; root.add(ground);

  function polygonMesh(points, meshMaterial, elevation = 0, extrusion = 0) {
    const geometry = extrusion > 0
      ? new THREE.ExtrudeGeometry(polygonShape(points), { depth: extrusion, bevelEnabled: false })
      : new THREE.ShapeGeometry(polygonShape(points));
    ownedGeometry(geometry); geometry.rotateX(-Math.PI / 2);
    const positions = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    if (uv) for (let index = 0; index < positions.count; index++) uv.setXY(index, positions.getX(index) / 180, positions.getZ(index) / 180);
    const mesh = new THREE.Mesh(geometry, meshMaterial);
    mesh.position.y = elevation; mesh.receiveShadow = true; mesh.castShadow = extrusion > 0;
    return mesh;
  }

  function ribbon(points, span, meshMaterial, { elevation = 2, shift = 0, terrain = true, worldUV = false } = {}) {
    const positions = [], uv = [], indices = [];
    let distance = 0;
    for (let index = 0; index < points.length; index++) {
      const before = points[Math.max(0, index - 1)], after = points[Math.min(points.length - 1, index + 1)];
      const dx = after[0] - before[0], dz = after[1] - before[1], length = Math.hypot(dx, dz) || 1;
      const nx = -dz / length, nz = dx / length;
      if (index) distance += Math.hypot(points[index][0] - before[0], points[index][1] - before[1]);
      for (const side of [-0.5, 0.5]) {
        const x = points[index][0] + nx * (side * span + shift), z = points[index][1] + nz * (side * span + shift);
        positions.push(x, (terrain ? heightAt(x, z) : 0) + elevation, z);
        if (worldUV) uv.push(x / 44, z / 44);
        else uv.push(distance / 120, side + 0.5);
      }
      if (index) { const a = index * 2 - 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geometry = ownedGeometry(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geometry.setIndex(indices); geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, meshMaterial); mesh.receiveShadow = true; return mesh;
  }

  const cityGround = polygonMesh([[2025, 1575], [3835, 1495], [4070, 2870], [2140, 3060]],
    material({ color: '#e0d6bb', map: soil }), 0.65);
  cityGround.name = 'CityEarth'; root.add(cityGround);
  const courtyardMaterial = material({ color: '#b7b6a2', map: soil });
  const roadEdgeMaterial = material({ color: '#c1b9a6', map: soil });
  const stoneRoadMaterial = material({ color: '#e1d8c3', map: streetTexture });
  const dirtRoadMaterial = material({ color: '#c1beaa', map: soil });
  for (const road of map.navigation?.roads || []) {
    const points = sampleRoad(road); routes[road.id] = points;
    if (points.length < 2) continue;
    const span = ({ major: 52, country: 42, secondary: 34, alley: 25 })[road.kind] || Number(road.bufferWidth) * 2.3 || 30;
    const edge = ribbon(points, span + 6, roadEdgeMaterial); edge.name = `RoadBank:${road.id}`; root.add(edge);
    const cityStreet = road.id.endsWith('main-street') || road.kind === 'secondary' || road.kind === 'alley';
    const surface = ribbon(points, span, cityStreet ? stoneRoadMaterial : dirtRoadMaterial, { elevation: 2.2, worldUV: true });
    surface.name = `Road:${road.id}`; root.add(surface);
  }

  const riverTexture = trackTexture(makeWaterTexture());
  const waterMaterial = material({ color: '#7aa9a6', map: riverTexture, roughness: 0.49, metalness: 0.05 });
  const bankTexture = trackTexture(canvasTexture((context, size) => {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, 'rgba(202,199,159,0)');
    gradient.addColorStop(0.28, 'rgba(181,176,151,0.32)');
    gradient.addColorStop(0.52, 'rgba(199,193,159,0.74)');
    gradient.addColorStop(0.76, 'rgba(139,161,146,0.35)');
    gradient.addColorStop(1, 'rgba(130,151,112,0)');
    context.fillStyle = gradient; context.fillRect(0, 0, size, size);
  }, 128));
  const bankMaterial = material({ color: '#d2d1bd', map: bankTexture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const river = new THREE.Group(); river.name = 'YellowRiver';
  for (const body of map.liquidBodies || []) {
    const surface = polygonMesh(body.polygon, waterMaterial, 1.2); surface.name = body.id; river.add(surface);
    const boundary = [...body.polygon, body.polygon[0]];
    const banks = ribbon(boundary, 36, bankMaterial, { elevation: 1.6, terrain: false }); river.add(banks);
  }
  root.add(river);

  const boxGeometry = ownedGeometry(new THREE.BoxGeometry(1, 1, 1));
  const barrelGeometry = ownedGeometry(new THREE.CylinderGeometry(0.5, 0.47, 1, 9));
  const timberMaterial = material({ color: '#665542' });
  const wallPrint = trackTexture(canvasTexture((ctx, size) => {
    const variation = randomSource(1417), row = size / 12;
    ctx.fillStyle = '#c1b79d'; ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 12; i++) {
      const width = size / (i % 2 ? 11 : 13), offset = width * (i % 3) / 3;
      for (let j = -1; j < 14; j++) {
        const value = Math.round(171 + variation() * 23);
        ctx.fillStyle = `rgb(${value+10},${value+5},${value-13})`;
        ctx.fillRect(j * width + offset + 1, i * row + 2, width - 2, row - 2);
      }
    }
  }, 256));
  const wallMaterial = material({ color: '#c8c0a9', map: wallPrint });
  const wallCapMaterial = material({ color: '#edead9', map: wallPrint });
  const plankMaterial = material({ color: '#ffffff', vertexColors: true });
  const foundationMaterial = material({ color: '#928a74' });
  const roofMaterial = material({ color: '#606b65', side: THREE.DoubleSide });
  const leafMaterial = material({ color: '#71885c', flatShading: true });
  const shadowMaterial = material({ color: '#5c684e', transparent: true, opacity: 0.12, depthWrite: false });
  const crateMatrices = [], barrelMatrices = [], treeMatrices = [], stallMatrices = [[], [], []];
  const dummy = new THREE.Object3D();
  function matrixAt(collection, x, y, z, sx, sy, sz, rotation = 0) {
    dummy.position.set(x, y, z); dummy.rotation.set(0, rotation, 0); dummy.scale.set(sx, sy, sz); dummy.updateMatrix();
    collection.push(dummy.matrix.clone());
  }
  function box(width, height, length, meshMaterial, x = 0, y = 0, z = 0) {
    const mesh = new THREE.Mesh(boxGeometry, meshMaterial); mesh.scale.set(width, height, length);
    mesh.position.set(x, y + height / 2, z); mesh.castShadow = true; mesh.receiveShadow = true; return mesh;
  }

  function fallbackModel(kind) {
    const group = new THREE.Group();
    if (kind === 'Tree') {
      group.add(box(0.12, 0.55, 0.12, timberMaterial));
      const canopy = new THREE.Mesh(ownedGeometry(new THREE.IcosahedronGeometry(0.53, 1)), leafMaterial);
      canopy.position.y = 0.95; canopy.scale.set(1, 0.9, 0.95); canopy.castShadow = true; group.add(canopy); return group;
    }
    const gate = kind === 'Gate';
    if (gate) {
      group.add(box(0.26, 0.72, 0.7, wallMaterial, -0.37), box(0.26, 0.72, 0.7, wallMaterial, 0.37));
      group.add(box(1, 0.24, 0.7, wallMaterial, 0, 0.72));
    } else group.add(box(1, kind === 'Tower' ? 1.1 : 0.55, 0.7, wallMaterial));
    const y = kind === 'Tower' ? 1.1 : gate ? 0.96 : 0.55;
    const vertices = [-0.58, y, -0.45, 0.58, y, -0.45, 0.58, y + 0.32, 0,
      -0.58, y, -0.45, 0.58, y + 0.32, 0, -0.58, y + 0.32, 0,
      -0.58, y + 0.32, 0, 0.58, y + 0.32, 0, 0.58, y, 0.45,
      -0.58, y + 0.32, 0, 0.58, y, 0.45, -0.58, y, 0.45];
    const roofGeometry = ownedGeometry(new THREE.BufferGeometry());
    for (let index = 0; index < vertices.length; index += 9) {
      for (let component = 0; component < 3; component++) {
        const value = vertices[index + 3 + component]; vertices[index + 3 + component] = vertices[index + 6 + component]; vertices[index + 6 + component] = value;
      }
    }
    roofGeometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); roofGeometry.computeVertexNormals();
    const roof = new THREE.Mesh(roofGeometry, roofMaterial); roof.castShadow = true; group.add(roof); return group;
  }

  function fittedModel(kind, frame, height) {
    const source = assetModels.get(kind.toLowerCase());
    const clone = source ? source.clone(true) : fallbackModel(kind);
    clone.position.set(0, 0, 0); clone.rotation.set(0, 0, 0); clone.scale.set(1, 1, 1); clone.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(clone), size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
    const sx = frame.width / (size.x || 1), sy = height / (size.y || 1), sz = frame.depth / (size.z || 1);
    clone.scale.set(sx, sy, sz); clone.position.set(-center.x * sx, -bounds.min.y * sy, -center.z * sz);
    clone.traverse(object => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; } });
    const group = new THREE.Group(); group.position.set(frame.x, heightAt(frame.x, frame.z) + 1, frame.z);
    group.rotation.y = frame.angle; group.add(clone); return group;
  }

  const farmMaterials = ['#9fbd6c', '#a9b46f', '#b4b879', '#86a969'].map(color => material({ color, map: soil }));
  const farmRowMaterial = material({ color: '#748e54' });
  let farmIndex = 0;
  for (const feature of map.features) {
    if (!Array.isArray(feature.geometry?.points) || feature.geometry.points.length < 3) continue;
    const points = feature.geometry.points;
    let object;
    if (feature.id === 'ground-terrain') {
      ground.userData.feature = feature; features.push(ground); continue;
    }
    if (feature.id.startsWith('field-')) {
      object = new THREE.Group(); object.add(polygonMesh(points, farmMaterials[farmIndex++ % farmMaterials.length], 1.3));
      // Bilinear rows follow the original quadrilateral instead of spilling over its boundary.
      if (points.length === 4) for (let row = 0.06; row < 1; row += 0.045) {
        const a = [mix(points[0][0], points[3][0], row), mix(points[0][1], points[3][1], row)];
        const b = [mix(points[1][0], points[2][0], row), mix(points[1][1], points[2][1], row)];
        object.add(ribbon([a, b], 7, farmRowMaterial, { elevation: 2 }));
      }
    } else if (feature.category === 'bridge') {
      object = new THREE.Group();
      const route = new THREE.CubicBezierCurve3(new THREE.Vector3(3462, 0, 832), new THREE.Vector3(3487, 0, 986),
        new THREE.Vector3(3512, 0, 1160), new THREE.Vector3(3549, 0, 1338)).getPoints(64).map(point => [point.x, point.z]);
      routes[feature.id] = route;
      object.add(ribbon(route, 58, timberMaterial, { elevation: 15, terrain: false }));
      for (let index = 1; index < route.length; index += 5) {
        const [x, z] = route[index], next = route[Math.min(index + 1, route.length - 1)];
        const angle = -Math.atan2(next[1] - z, next[0] - x);
        if (assetModels.has('harborboat')) {
          const boat = fittedModel('HarborBoat', { x, z, width: 25, depth: 102, angle }, 13);
          object.add(boat);
        } else {
          const boat = box(100, 10, 23, foundationMaterial, x, 3, z); boat.rotation.y = angle + Math.PI / 2; object.add(boat);
        }
        for (const sign of [-1, 1]) object.add(box(2.6, 16, 2.6, timberMaterial,
          x + sign * 28 * Math.sin(angle), 15, z + sign * 28 * Math.cos(angle)));
      }
      const boards = [], plankColors = ['#91795c', '#9e866a', '#95816a', '#aa9274'].map(color => new THREE.Color(color));
      for (let index = 1; index < route.length; index++) {
        const a = route[index - 1], b = route[index], dx = b[0] - a[0], dz = b[1] - a[1];
        const length = Math.hypot(dx, dz), angle = -Math.atan2(dz, dx) + Math.PI / 2;
        for (let half = 0; half < 2; half++) {
          const t = .25 + half * .5, board = boxGeometry.clone();
          dummy.position.set(a[0] + dx * t, 15.7, a[1] + dz * t); dummy.rotation.set(0, angle, 0);
          dummy.scale.set(59, 1.35, length * .475); dummy.updateMatrix(); board.applyMatrix4(dummy.matrix);
          const colors = [], color = plankColors[(index * 3 + half + Math.floor(index / 7)) % plankColors.length];
          for (let i = 0; i < board.attributes.position.count; i++) colors.push(color.r, color.g, color.b);
          board.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); boards.push(board);
        }
      }
      const deck = new THREE.Mesh(ownedGeometry(mergeGeometries(boards)), plankMaterial);
      deck.receiveShadow = true; deck.name = 'PontoonDeck'; object.add(deck);
      boards.forEach(board => board.dispose());
      for (const shift of [-29, 29]) object.add(ribbon(route, 2, timberMaterial, { elevation: 29, shift, terrain: false }));
    } else if (feature.category === 'wall' && !/gate|tower/.test(feature.subtype || '')) {
      const wallHeight = Math.max(24, (Number(feature.capabilities?.navigation?.blockingHeightMeters) || 5) * 4);
      object = new THREE.Group();
      const body = polygonMesh(points, wallMaterial, 0.8, wallHeight);
      mapWallCourses(body.geometry); body.userData.wallBodyHeight = wallHeight; object.add(body);
      object.add(polygonMesh(points, wallCapMaterial, wallHeight + 1));
      const frame = featureFrame(feature);
      const count = Math.floor(frame.width / 35), dx = Math.cos(frame.angle), dz = -Math.sin(frame.angle);
      const merlons = [];
      if (feature.id.startsWith('city-wall-')) for (let index = 0; index < count; index++) {
        const offset = (index + 0.5) / count - 0.5;
        matrixAt(merlons, frame.x + dx * frame.width * offset, wallHeight + 6,
          frame.z + dz * frame.width * offset, 17, 10, Math.min(frame.depth, 16), frame.angle);
      }
      if (merlons.length) {
        const parts = merlons.map(matrix => boxGeometry.clone().applyMatrix4(matrix));
        const mesh = new THREE.Mesh(ownedGeometry(mergeGeometries(parts)), wallCapMaterial);
        mesh.castShadow = true; mesh.receiveShadow = true; object.add(mesh);
        parts.forEach(part => part.dispose());
      }
    } else {
      const frame = featureFrame(feature);
      const kind = feature.category === 'vegetation' ? 'Tree'
        : /gate/.test(feature.id) ? 'Gate'
          : /tower/.test(feature.subtype || '') ? 'Tower' : buildingKit(feature);
      const height = kind === 'Tree' ? Math.max(54, frame.width * 1.8)
        : kind === 'Tower' ? 95 : kind === 'Gate' ? 85
          : buildingHeight(kind, frame.depth);
      object = fittedModel(kind, frame, height);
      object.userData.kit = kind;
      if (kind !== 'Tree' && kind !== 'Gate') {
        const apron = points.map(([x, z]) => [frame.x + (x - frame.x) * 1.1, frame.z + (z - frame.z) * 1.18]);
        root.add(polygonMesh(apron, courtyardMaterial, 1));
      }
    }
    object.name = `Feature:${feature.id}`;
    object.traverse(child => { child.userData.feature = feature; });
    features.push(object); root.add(object);
  }

  // Sparse riverbank trees and grass clumps give open land scale without hiding roads.
  const obstacles = map.features.filter(feature => feature.category !== 'terrain').map(feature => feature.geometry.points);
  const marketStalls = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  function polygonsOverlap(left, right) {
    if (left.some(point => insidePolygon(point[0], point[1], right))
      || right.some(point => insidePolygon(point[0], point[1], left))) return true;
    for (let a = 0; a < left.length; a++) for (let b = 0; b < right.length; b++) {
      const p = left[a], q = left[(a + 1) % left.length], r = right[b], s = right[(b + 1) % right.length];
      if (cross(p, q, r) * cross(p, q, s) < 0 && cross(r, s, p) * cross(r, s, q) < 0) return true;
    }
    return false;
  }
  function stallFootprint(x, z, span, length, angle, padding = 5) {
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const px = a * (span / 2 + padding), pz = b * (length / 2 + padding);
      return [x + cosine * px + sine * pz, z - sine * px + cosine * pz];
    });
  }
  for (const roadId of ['north-south-main-street', 'east-west-main-street']) {
    const points = routes[roadId] || [];
    const roadLimit = marketStalls.length + 6;
    for (let index = 1; index < points.length - 1 && marketStalls.length < roadLimit; index += 2) {
      const point = points[index], next = points[index + 1];
      const radius = Math.hypot(point[0] - 3268, point[1] - 2195);
      if (radius < 72 || radius > 272) continue;
      const dx = next[0] - point[0], dz = next[1] - point[1], magnitude = Math.hypot(dx, dz) || 1;
      for (const side of [-1, 1]) {
        if (marketStalls.length >= roadLimit) break;
        const span = 19 + random() * 7, length = 13 + random() * 5;
        const x = point[0] - dz / magnitude * side * 47, z = point[1] + dx / magnitude * side * 47;
        const angle = -Math.atan2(dz, dx) + (side > 0 ? Math.PI : 0);
        const footprint = stallFootprint(x, z, span, length, angle);
        if (nearestRouteDistance(x, z, routes) < 33
          || obstacles.some(polygon => polygonsOverlap(footprint, polygon))
          || marketStalls.some(stall => Math.hypot(stall.x - x, stall.z - z) < 46)) continue;
        marketStalls.push({ x, z, width: span, depth: length, angle, roadId });
        matrixAt(stallMatrices[(marketStalls.length - 1) % 3], x, 1.5, z, span, 15, length, angle);
        if (marketStalls.length % 3 === 0) {
          const px = x - dz / magnitude * side * 21, pz = z + dx / magnitude * side * 21;
          if (!obstacles.some(polygon => polygonsOverlap(stallFootprint(px, pz, 16, 16, angle, 0), polygon))) {
            matrixAt(crateMatrices, px, 5, pz, 8, 9, 9, angle);
            matrixAt(barrelMatrices, px + 8, 5, pz + 8, 7, 10, 7);
          }
        }
      }
    }
  }
  root.userData.marketStalls = marketStalls;
  for (let index = 2; index < marketStalls.length; index += 4) {
    const stall = marketStalls[index];
    const x = stall.x - Math.sin(stall.angle) * 44, z = stall.z - Math.cos(stall.angle) * 44;
    const footprint = stallFootprint(x, z, 20, 20, 0, 0);
    if (nearestRouteDistance(x, z, routes) > 38
      && !obstacles.some(polygon => polygonsOverlap(footprint, polygon))) {
      matrixAt(treeMatrices, x, heightAt(x, z), z, 21, 38, 20, stall.angle);
    }
  }
  for (let index = 0; index < 85; index++) {
    const x = 120 + random() * (width - 240), z = 1430 + random() * 160;
    if (insidePolygon(x, z, [[1980, 1480], [3880, 1450], [4090, 3100], [2100, 3120]])
      || obstacles.some(points => insidePolygon(x, z, points)) || nearestRouteDistance(x, z, routes) < 75) continue;
    matrixAt(treeMatrices, x, heightAt(x, z), z, 26 + random() * 13, 45 + random() * 30, 25 + random() * 12, random() * Math.PI * 2);
  }

  function addInstances(name, geometry, meshMaterial, matrices, parent = root) {
    if (!matrices.length) return;
    const instances = new THREE.InstancedMesh(geometry, meshMaterial, matrices.length); instances.name = name;
    matrices.forEach((matrix, index) => instances.setMatrixAt(index, matrix));
    instances.castShadow = true; instances.receiveShadow = true; instances.computeBoundingSphere(); parent.add(instances);
    return instances;
  }
  addInstances('StreetCrates', boxGeometry, timberMaterial, crateMatrices);
  addInstances('StreetBarrels', barrelGeometry, timberMaterial, barrelMatrices);

  function assetInstances(name, matrices) {
    const source = assetModels.get(name.toLowerCase());
    if (!source || !matrices.length) return;
    source.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(source), size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
    const normalization = new THREE.Matrix4().makeScale(1 / (size.x || 1), 1 / (size.y || 1), 1 / (size.z || 1));
    normalization.multiply(new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z));
    source.traverse(mesh => {
      if (!mesh.isMesh) return;
      const meshMatrices = matrices.map(matrix => matrix.clone().multiply(normalization).multiply(mesh.matrixWorld));
      const instances = addInstances(`${name}Scenery`, mesh.geometry, mesh.material, meshMatrices);
      if (instances) instances.userData.scenery = true;
    });
  }
  assetInstances('Tree', treeMatrices);
  ['Stall', 'DyerStall', 'BasketStall'].forEach((name, i) => assetInstances(assetModels.has(name.toLowerCase()) ? name : 'Stall', stallMatrices[i]));

  // Scenic modules use a separate placement plan; they never become World Features.
  const neighborhood = planNeighborhood(map, { routes, marketStalls });
  const scenicBatches = new Map();
  for (const prop of neighborhood.props) {
    if (!scenicBatches.has(prop.kind)) scenicBatches.set(prop.kind, []);
    matrixAt(scenicBatches.get(prop.kind), prop.x,
      prop.elevation ?? heightAt(prop.x, prop.z) + .8,
      prop.z, prop.width, prop.height, prop.depth, prop.angle);
  }
  for (const [kind, matrices] of scenicBatches) assetInstances(kind, matrices);
  // Small shoals fade into water, not opaque polygon outlines. Batch both banks by material.
  for (const kind of ['shallow', 'sand']) {
    const positions = [], colors = [], indices = [];
    const elevation = kind === 'sand' ? 1.35 : 1.27;
    for (const { polygon } of neighborhood.patches.filter(patch => patch.kind === kind)) {
      const center = polygon.reduce(([x, z], p) => [x + p[0] / polygon.length, z + p[1] / polygon.length], [0, 0]);
      const offset = positions.length / 3;
      positions.push(center[0], elevation, center[1]); colors.push(1, 1, 1, .47);
      for (const [x, z] of polygon) { positions.push(x, elevation, z); colors.push(1, 1, 1, 0); }
      for (let i = 0; i < polygon.length; i++) indices.push(offset, offset + 1 + (i + 1) % polygon.length, offset + 1 + i);
    }
    if (!indices.length) continue;
    const geometry = ownedGeometry(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material({ color: kind === 'sand' ? '#c7bb9d' : '#86ac9f',
      transparent: true, depthWrite: false, vertexColors: true }));
    mesh.name = `ScenicShore:${kind}`; mesh.userData.scenery = true; root.add(mesh);
  }
  root.userData.neighborhood = neighborhood;

  // Old southern enclosure remains archaeology, not a second row of intact walls.
  const ruinMaterial = material({ color: '#a6a087' });
  const ruins = [[2050, 3070], [2700, 3130], [3370, 3100], [4040, 3035], [4060, 3290], [4010, 3580],
    [3380, 3650], [2700, 3655], [2110, 3600], [2050, 3350], [2050, 3070]];
  root.add(ribbon(ruins, 18, ruinMaterial, { elevation: 6 }));
  for (const points of [
    [[2250, 3220], [2700, 3260], [2680, 3460], [2280, 3430]],
    [[2930, 3200], [3370, 3190], [3420, 3440], [2960, 3460]],
    [[3590, 3145], [3920, 3110], [3930, 3390], [3600, 3415]],
  ]) root.add(polygonMesh(points, foundationMaterial, 1, 4));

  const stoneMatrices = [], grassMatrices = [];
  const rockGeometry = ownedGeometry(new THREE.IcosahedronGeometry(1, 0));
  const grassGeometry = ownedGeometry(new THREE.ConeGeometry(1, 1, 4));
  const stoneMaterial = material({ color: '#92988b', flatShading: true });
  for (let index = 0; index < 260; index++) {
    const x = random() * width, z = random() < 0.5 ? random() * 490 : 3750 + random() * 1200;
    if (nearestRouteDistance(x, z, routes) < 45) continue;
    matrixAt(stoneMatrices, x, heightAt(x, z) + 3, z, 7 + random() * 13, 4 + random() * 10, 8 + random() * 11, random() * Math.PI);
    matrixAt(grassMatrices, x + 30, heightAt(x + 30, z) + 3, z, 11, 7, 11, random() * Math.PI);
  }
  const shoreStoneMatrices = [];
  rockGeometry.computeBoundingBox();
  const rockSize = rockGeometry.boundingBox.getSize(new THREE.Vector3());
  for (const stone of neighborhood.stones) matrixAt(shoreStoneMatrices,
    stone.x, heightAt(stone.x, stone.z) + stone.height * .5 + .8, stone.z,
    stone.width / rockSize.x, stone.height / rockSize.y, stone.depth / rockSize.z, stone.angle);
  addInstances('ShoreStones', rockGeometry, stoneMaterial, shoreStoneMatrices);
  addInstances('HillStones', rockGeometry, stoneMaterial, stoneMatrices);
  addInstances('DryGrasses', grassGeometry, leafMaterial, grassMatrices);

  // Soft contact disks remain visible when the main light uses a tight shadow map.
  const shadowGeometry = ownedGeometry(new THREE.CircleGeometry(1, 18)); shadowGeometry.rotateX(-Math.PI / 2);
  const shadowMatrices = [];
  for (const feature of map.features.filter(item => ['building', 'vegetation'].includes(item.category))) {
    const frame = featureFrame(feature);
    matrixAt(shadowMatrices, frame.x + 8, 0.9, frame.z + 9, frame.width * 0.64, 1, frame.depth * 0.64, frame.angle);
  }
  addInstances('GroundContactShadows', shadowGeometry, shadowMaterial, shadowMatrices);
  root.userData.featureCount = features.length;
  scene.add(root);
  const damage = createDamageMeshes(features);
  return {
    root, features, routes, river, ground, heightAt, neighborhood, syncDamage: damage.sync,
    update(time) { if (riverTexture) riverTexture.offset.x = time * 0.004; },
    dispose() {
      damage.dispose(); root.removeFromParent();
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(value => value.dispose()); textures.forEach(texture => texture.dispose());
    },
  };
}
