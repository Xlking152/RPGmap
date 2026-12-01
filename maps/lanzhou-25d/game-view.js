import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { readRuntimeState } from '../../src/engine/state-access.js';
import { deriveSceneState } from '../../src/engine/state.js';
import { getFeatureState } from '../../src/interaction/feature-state.js';
import { readConnectionState } from '../../src/multiplayer/connection-state.js';
import { createTokenViewModel } from '../../src/render/token-view-model.js';
import { contentImageAttributes } from '../../src/content/references.js';
import { formatRulerDistance, summarizeRulerPath } from '../../src/measurement/distance.js';
import { renderUiIcon } from '../../src/ui/icons.js';
import { buildLandscape } from './landscape.js';
import { createStreetTraffic } from './street-motion.js';
import { CITY_DISTRICT_VIEWS } from './districts.js';
import { canReadGameView, createGameFog } from './game-fog.js';
import { createTacticalTable } from './tactical.js';
import './game-view.css';

const VIEWS = {
  market: { x: 3278, y: 2195, span: 455, label: '市街' },
  gate: { x: 3364, y: 1546, span: 400, label: '北门' },
  ferry: { x: 3430, y: 1260, span: 715, label: '浮桥' },
  city: { x: 3000, y: 2480, span: 6650, label: '全城' },
  ...CITY_DISTRICT_VIEWS,
  eastGate: { x: 3914, y: 2152, span: 430, label: '东门' },
  southGate: { x: 3128, y: 2944, span: 450, label: '南门' },
  westGate: { x: 2086, y: 2338, span: 430, label: '西门' },
};
const CAMERA_OFFSET = new THREE.Vector3(-5600, 12740, 7170);
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function releaseScene(scene) {
  const resources = new Set();
  scene.traverse(node => {
    if (node.geometry) resources.add(node.geometry);
    for (const material of [node.material].flat().filter(Boolean)) {
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
      resources.add(material);
    }
  });
  for (const value of resources) value.dispose();
}

function vectorAt(feature) {
  const [x, z] = feature.center || [0, 0];
  return new THREE.Vector3(x, 0, z);
}

function createFeatureDetails(map, features, scene, heightAt, landscape) {
  const gateGeometry = new THREE.BoxGeometry(1, 1, 1);
  const gateMaterial = new THREE.MeshStandardMaterial({ color: '#584332', roughness: .9 });
  const ruinGeometry = new THREE.DodecahedronGeometry(1, 0);
  const ruinMaterial = new THREE.MeshStandardMaterial({ color: '#7e7261', roughness: .98, flatShading: true });
  const details = new Map();
  const objects = new THREE.Group();
  scene.add(objects);

  for (const model of features) {
    const feature = model.userData.feature;
    const points = feature?.geometry?.points || [];
    if (!feature || points.length < 3) continue;
    const center = vectorAt(feature);
    center.y = heightAt(center.x, center.z);
    const gate = new THREE.Group();
    const passage = feature.capabilities?.navigation?.passagePolygon;
    if (Array.isArray(passage) && passage.length === 4) {
      const [a, b, c, d] = passage;
      const limit = (a[1] + b[1]) / 2 > (c[1] + d[1]) / 2 ? [a, b] : [d, c];
      const dx = limit[1][0] - limit[0][0];
      const dz = limit[1][1] - limit[0][1];
      const width = Math.hypot(dx, dz);
      const facade = new THREE.Vector3((limit[0][0] + limit[1][0]) * .5, center.y, (limit[0][1] + limit[1][1]) * .5);
      facade.lerp(center, .22);
      gate.position.copy(facade);
      gate.rotation.y = -Math.atan2(dz, dx);
      for (const sign of [-1, 1]) {
        const hinge = new THREE.Group();
        hinge.position.x = sign * width * .5;
        const leaf = new THREE.Mesh(gateGeometry, gateMaterial);
        leaf.scale.set(width * .5 - .25, Math.min(width * .64, 16), 2.15);
        leaf.position.set(-sign * width * .25, leaf.scale.y / 2 + .6, 0);
        leaf.castShadow = true;
        hinge.add(leaf);
        hinge.userData.sign = sign;
        gate.add(hinge);
      }
      gate.userData.feature = feature;
      objects.add(gate);
    }
    const debris = new THREE.Group();
    debris.position.copy(center);
    debris.userData.feature = feature;
    // Keep a stable rubble silhouette within the feature footprint.
    for (let index = 0; index < (feature.category === 'bridge' ? 0 : 6); index++) {
      const [x, z] = points[index % points.length];
      const stone = new THREE.Mesh(ruinGeometry, ruinMaterial);
      const proportion = .15 + (index % 3) * .14;
      stone.position.set((x - center.x) * proportion, 2.5 + index % 3, (z - center.z) * proportion);
      const reach = Math.min(10, Math.max(2, Math.hypot(x - center.x, z - center.z) * .13));
      stone.scale.set(reach, reach * .55, reach * .65);
      stone.rotation.set(index * .36, index * 1.67, index * .21);
      stone.castShadow = true;
      debris.add(stone);
    }
    debris.visible = false;
    objects.add(debris);
    details.set(String(feature.id), { feature, gate, debris, model, state: null });
  }

  return {
    objects,
    states: details,
    sync(state, activeScene, attach) {
      const derived = deriveSceneState(activeScene?.sceneEvents || []);
      let changed = Boolean(landscape.syncDamage?.(derived, attach));
      for (const entry of details.values()) {
        const next = getFeatureState(state, entry.feature, derived);
        if (entry.state?.open === next.open && entry.state?.status === next.status) continue;
        entry.state = next;
        entry.model.visible = !next.destroyed;
        entry.debris.visible = Boolean(next.destroyed);
        entry.gate.visible = !next.destroyed;
        for (const hinge of entry.gate.children) hinge.rotation.y = hinge.userData.sign * (next.open ? 1.48 : 0);
        changed = true;
      }
      return changed;
    },
  };
}

export async function createGameMap25d({ api, host, serverRuntime, art = api.mapPackage.artAssets?.city25d }) {
  const document = host.ownerDocument;
  const window = document.defaultView;
  const map = api.mapPackage;
  const loader = new GLTFLoader();
  const [architecture, villager, cart] = await Promise.all([
    loader.loadAsync(art.architecture),
    loader.loadAsync(art.villager),
    loader.loadAsync(art.cart),
  ]);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#687b60');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.localClippingEnabled = true;
  const panel = document.createElement('section');
  panel.className = 'game-map-25d';
  panel.setAttribute('aria-label', '2.5D 兰州地图');
  panel.dataset.gameMap25d = '';
  panel.tabIndex = 0;
  panel.hidden = true;
  panel.innerHTML = `<nav class="map-25d-controls" aria-label="2.5D 视点">
    <button class="tool-button" type="button" data-zoom="in" title="放大" aria-label="放大">${renderUiIcon('plus')}</button>
    <button class="tool-button" type="button" data-zoom="out" title="缩小" aria-label="缩小">${renderUiIcon('minus')}</button>
    <button class="tool-button" type="button" data-view="market">市街</button>
    <button class="tool-button" type="button" data-view="gate">北门</button>
    <button class="tool-button" type="button" data-view="ferry">浮桥</button>
    <button class="tool-button" type="button" data-view="city">全城</button>
    <select class="map-25d-district" aria-label="定位街区" title="定位街区">
      <option value="" disabled>定位街区</option>
      ${Object.entries(VIEWS).map(([id, view]) => `<option value="${escapeHtml(id)}">${escapeHtml(view.label)}</option>`).join('')}
    </select>
  </nav><div class="map-25d-token-layer"></div><div class="map-25d-command" hidden>
    <span aria-live="polite"></span>
    <button class="tool-button" type="button" data-confirm title="确认移动" aria-label="确认移动">${renderUiIcon('check')}</button>
    <button class="tool-button" type="button" data-cancel title="清除路线" aria-label="清除路线">${renderUiIcon('x')}</button>
  </div>`;
  panel.prepend(renderer.domElement);
  if (new URLSearchParams(window.location.search).has('verify25d')) {
    panel.projectMap25dPoint = (x, y, z) => {
      const box = panel.getBoundingClientRect();
      const point = new THREE.Vector3(x, y, z).project(camera);
      return { x: box.left + (point.x + 1) * box.width / 2, y: box.top + (1 - point.y) * box.height / 2 };
    };
    panel.readGameFeature25d = id => {
      if (serverRuntime && readConnectionState(api)?.session?.role !== 'gm') return null;
      const feature = featureDetails.states.get(id);
      return feature ? { showModel: feature.model.visible, showDebris: feature.debris.visible, partialHits: feature.model.userData.partialHits || 0,
        doorAngles: feature.gate.children.map(hinge => hinge.rotation.y) } : null;
    };
  }

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 40000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableRotate = false;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.minZoom = .35;
  controls.maxZoom = 9;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.listenToKeyEvents(panel);
  const sun = new THREE.DirectionalLight('#fff0d5', 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  sun.shadow.camera.near = 50;
  sun.shadow.camera.far = 16000;
  sun.shadow.normalBias = .5;
  sun.shadow.bias = -.00006;
  const sunOffset = new THREE.Vector3(-2200, 3900, -1700);
  scene.add(sun, sun.target, new THREE.HemisphereLight('#ecf0ef', '#90866b', 1.4));

  let landscape;
  try { landscape = await buildLandscape(scene, map, architecture.scene, art); }
  catch (error) { controls.dispose(); releaseScene(scene); renderer.dispose(); throw error; }
  const featureDetails = createFeatureDetails(map, landscape.features, scene, landscape.heightAt, landscape);
  const traffic = createStreetTraffic(scene, landscape.routes, { villager, cart }, landscape.heightAt, {
    isGateOpen: id => Boolean(featureDetails.states.get(id)?.state?.open || featureDetails.states.get(id)?.state?.destroyed),
  });

  const ray = new THREE.Raycaster();
  const roofRay = new THREE.Raycaster();
  const coordinates = new THREE.Vector2();
  const projected = new THREE.Vector3();
  const roofPoint = new THREE.Vector3();
  const roofBounds = new THREE.Box3();
  const roofs = landscape.features.filter(object => object.userData.feature?.category === 'building'
    || object.userData.feature?.capabilities?.openable);
  const off = [];
  const tokens = new Map();
  const command = panel.querySelector('.map-25d-command');
  const confirm = command.querySelector('[data-confirm]');
  const labels = panel.querySelector('.map-25d-token-layer');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffe788', depthTest: false }));
  path.visible = false;
  path.renderOrder = 5;
  scene.add(path);
  let view = VIEWS.market;
  let pointer = null;
  let dirty = true;
  let ready = false;
  let destroyed = false;
  let planning = 0;
  let pendingMove = null;
  let ruler = [];
  let environment = null;
  let lastFrame = window.performance.now();
  let time = 0;
  let shownScene = null;
  let previousAccess = null;
  let primaryTokenId = api.selection.getPrimaryTokenId();
  let previousIdentity = null;
  let fadedRoof = null;
  let roofParts = [];

  const fog = createGameFog(api, { serverRuntime, onChange(mode) {
    panel.dataset.fog = mode;
    scene.background.set(mode === 'full' ? '#687b60' : '#10191d');
    dirty = true;
  }, onError(error) { api.showToast(`2.5D 视野刷新失败：${error.message}`, 'error'); } });
  fog.attach(scene);
  const tactical = createTacticalTable({ api, panel, canRead: canShowTokens, fog, sceneId: () => shownScene,
    isGM: () => {
      const status = readConnectionState(api);
      return (status?.connected ? status.session?.role === 'gm' : !serverRuntime) && !api.vision.readMapAudience();
    },
    center: () => ({ x: controls.target.x, y: controls.target.z }),
    project(x, y) {
      projected.set(x, landscape.heightAt(x, y) + 1, y).project(camera);
      return [(projected.x + 1) * panel.clientWidth / 2, (1 - projected.y) * panel.clientHeight / 2];
    },
    redraw() { dirty = true; },
  });

  function updateShadows() {
    const radius = Math.min(6900, Math.max(camera.right, camera.top) / camera.zoom * 1.65 + 240);
    sun.target.position.copy(controls.target);
    sun.position.copy(controls.target).add(sunOffset);
    const shadow = sun.shadow.camera;
    shadow.left = shadow.bottom = -radius;
    shadow.right = shadow.top = radius;
    shadow.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    dirty = true;
  }

  function resize() {
    const width = panel.clientWidth, height = panel.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const half = Math.max(view.span, (view === VIEWS.city ? 6900 : 290) / aspect) / 2;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    updateShadows();
  }

  function focus(name) {
    if (!Object.hasOwn(VIEWS, name)) return;
    view = VIEWS[name];
    panel.querySelector('.map-25d-district').value = name;
    controls.target.set(view.x, 0, view.y);
    camera.position.copy(controls.target).add(CAMERA_OFFSET);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
    for (const button of panel.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === name));
    resize();
  }

  function refreshEnvironment() {
    const state = readRuntimeState(api);
    const world = state.preferences?.worldV2;
    const active = world?.scenes?.find(entry => entry.id === world.activeSceneId);
    const parts = [active?.id, active?.featureStates, active?.sceneEvents];
    if (!environment || parts.some((value, index) => value !== environment[index])) {
      if (environment?.[2] !== parts[2]) fadeRoof(null);
      environment = parts;
      if (featureDetails.sync(state, active, object => fog.attach(object))) updateShadows();
      const gate = featureDetails.states.get('gate-north')?.state;
      traffic.setGateState?.('gate-north', Boolean(gate?.open || gate?.destroyed));
    }
    shownScene = active?.id || null;
    fog.refresh();
  }

  function canShowTokens() {
    return canReadGameView(readConnectionState(api), serverRuntime);
  }

  function selectToken(id) {
    const token = api.tokens.get(id);
    if (!token || !canShowTokens() || token.audienceVisibility === 'vague') return;
    clearCommand();
    api.selection.replace([id], id);
    api.emit('token:select', { id, tokenId: id, actorId: token.actorId });
  }

  function syncTokens() {
    const projectedTokens = canShowTokens() ? api.tokens.list() : [];
    const live = new Set();
    const primary = api.selection.getPrimaryTokenId();
    for (const token of projectedTokens) {
      const id = String(token.id);
      if (token.placement !== 'map' || !Number.isFinite(token.x + token.y)) continue;
      const vague = token.audienceVisibility === 'vague';
      const actor = vague ? null : api.tokens.resolveActor(id)?.actor;
      const model = !vague ? createTokenViewModel({ token, actor, ruleset: api.ruleset, selected: id === primary }) : null;
      if (!vague && !model) continue;
      live.add(id);
      let entry = tokens.get(id);
      if (!entry || entry.vague !== vague) {
        entry?.node.remove();
        const node = document.createElement(vague ? 'span' : 'button');
        if (vague) node.setAttribute('aria-hidden', 'true');
        else {
          node.type = 'button';
          node.addEventListener('click', () => selectToken(id));
          node.addEventListener('dblclick', () => api.entities?.openToken?.(id, 'overview'));
          node.addEventListener('contextmenu', event => { event.preventDefault(); void api.statusUi?.openQuickHud?.(id, event); });
        }
        node.className = `map-25d-token${vague ? ' is-vague' : ''}`;
        node.hidden = true;
        labels.append(node);
        entry = { node, vague };
        tokens.set(id, entry);
      }
      entry.token = token;
      const modelKey = model ? JSON.stringify([model.showName, model.name, model.color, model.avatarDataUrl]) : '';
      if (model && modelKey !== entry.modelKey) {
        const portrait = model.avatarDataUrl ? `<img ${contentImageAttributes(model.avatarDataUrl, escapeHtml)} alt="" draggable="false">`
          : escapeHtml(Array.from(model.name)[0] || '?');
        entry.node.innerHTML = `<span class="map-25d-token-face">${portrait}</span>${model.showName ? `<span class="map-25d-token-name">${escapeHtml(model.name)}</span>` : ''}`;
        entry.node.setAttribute('aria-label', model.showName ? model.name : '棋子');
        entry.node.style.setProperty('--map-token-color', model.color);
        entry.modelKey = modelKey;
      }
      if (!vague) entry.node.dataset.selected = String(id === primary);
    }
    for (const [id, entry] of tokens) if (!live.has(id)) { entry.node.remove(); tokens.delete(id); }
    dirty = true;
  }

  function projectTokens(width, height) {
    const source = api.vision.getSource();
    for (const [id, { token, node, vague }] of tokens) {
      const displayed = vague ? token : api.renderer.getVisualTokenPoint(id) || token;
      const visibility = vague ? fog.visible(displayed.x, displayed.y) : id === source || fog.precise(displayed.x, displayed.y);
      projected.set(displayed.x, landscape.heightAt(displayed.x, displayed.y) + (Number(displayed.elevationMeters) || 0) + 3, displayed.y).project(camera);
      const x = (projected.x + 1) * width / 2;
      const y = (1 - projected.y) * height / 2;
      node.hidden = !visibility || x < 0 || x > width || y < 22 || y > height;
      if (!node.hidden) node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    }
  }

  function fadeRoof(root) {
    if (fadedRoof === root) return;
    for (const { mesh, original, lower, upper, shade } of roofParts) {
      mesh.material = original;
      shade.removeFromParent();
      lower.dispose(); upper.dispose();
    }
    roofParts = [];
    fadedRoof = root;
    if (!root) return;
    roofBounds.setFromObject(root);
    const clipY = THREE.MathUtils.lerp(roofBounds.min.y, roofBounds.max.y, .58);
    const below = new THREE.Plane(new THREE.Vector3(0, -1, 0), clipY);
    const above = below.clone().negate();
    const meshes = [];
    root.traverse(object => { if (object.isMesh && !Array.isArray(object.material)) meshes.push(object); });
    for (const mesh of meshes) {
      const original = mesh.material;
      const lower = original.clone();
      lower.clippingPlanes = [below];
      const upper = original.clone();
      upper.clippingPlanes = [above];
      upper.transparent = true;
      upper.opacity = .14;
      upper.depthWrite = false;
      const shade = new THREE.Mesh(mesh.geometry, upper);
      shade.raycast = () => {};
      mesh.material = lower;
      mesh.add(shade);
      fog.attach(mesh);
      roofParts.push({ mesh, original, lower, upper, shade });
    }
  }

  function revealSelectedRoof() {
    const entry = tokens.get(primaryTokenId);
    const aim = tactical.editingPoint();
    if (!aim && (!entry || entry.vague || !api.permissions.can('token.control', { tokenId: primaryTokenId, token: entry.token }))) {
      fadeRoof(null);
      return;
    }
    const point = aim || api.renderer.getVisualTokenPoint(primaryTokenId) || entry.token;
    if (!fog.precise(point.x, point.y) && primaryTokenId !== api.vision.getSource()) { fadeRoof(null); return; }
    roofPoint.set(point.x, landscape.heightAt(point.x, point.y) + (Number(point.elevationMeters) || 0) + 4, point.y);
    projected.copy(roofPoint).project(camera);
    coordinates.set(projected.x, projected.y);
    roofRay.setFromCamera(coordinates, camera);
    roofRay.far = roofRay.ray.origin.distanceTo(roofPoint) - .75;
    const hit = roofRay.intersectObjects(roofs.filter(object => object.visible), true)[0];
    let root = hit?.object;
    while (root && !root.userData.feature) root = root.parent;
    fadeRoof(root || null);
  }

  function clearCommand() {
    planning += 1;
    pendingMove = null;
    ruler = [];
    command.hidden = true;
    path.visible = false;
    dirty = true;
  }

  function drawPath(points, label, committable) {
    path.geometry.dispose();
    path.geometry = new THREE.BufferGeometry().setFromPoints(points.map(point => new THREE.Vector3(
      point.x, landscape.heightAt(point.x, point.y) + (Number(point.elevationMeters) || 0) + 3, point.y,
    )));
    path.visible = points.length > 1;
    command.querySelector('span').textContent = label;
    confirm.hidden = !committable;
    confirm.disabled = false;
    command.hidden = false;
    dirty = true;
  }

  async function plan(point) {
    const id = api.selection.getPrimaryTokenId();
    const token = id && api.tokens.get(id);
    if (!token) return;
    clearCommand();
    const request = planning;
    const sceneId = shownScene;
    const destination = { ...point, elevationMeters: token.elevationMeters || 0 };
    const result = await api.movement.validateTokenMove(id, destination, { movementMode: api.movement.getPreferredMode(id) });
    if (destroyed || request !== planning || sceneId !== shownScene || id !== api.selection.getPrimaryTokenId()) return;
    if (!result.valid) { api.showToast(result.reason || result.message || '这条路线无法通行', 'error'); return; }
    const points = result.points || [token, destination];
    pendingMove = { id, destination };
    drawPath(points, formatRulerDistance(result.distance ?? summarizeRulerPath(points, map.metersPerUnit).total), true);
  }

  async function commit() {
    const move = pendingMove;
    if (!move || !canShowTokens()) return;
    pendingMove = null;
    confirm.disabled = true;
    const result = await api.movement.moveTokenTo(move.id, move.destination);
    if (destroyed) return;
    if (result?.valid === false) api.showToast(result.reason || result.message || '移动未通过规则校验', 'error');
    clearCommand();
  }

  async function pick(event) {
    if (!canShowTokens() || api.world.isSceneTransitionPending?.()) return;
    const rect = renderer.domElement.getBoundingClientRect();
    coordinates.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
    ray.setFromCamera(coordinates, camera);
    const hit = ray.intersectObject(landscape.ground)[0]?.point;
    const point = hit ? { x: hit.x, y: hit.z } : null;
    if (!point) return;
    if (tactical.pick(point)) return;
    const activeTool = api.getTool();
    if (activeTool === 'token-move') { await plan(point); return; }
    if (activeTool === 'ruler') {
      if (ruler.length !== 1) ruler = [point];
      else ruler.push(point);
      drawPath(ruler, ruler.length === 1 ? '请选择测距终点' : formatRulerDistance(summarizeRulerPath(ruler, map.metersPerUnit).total), false);
      return;
    }
    for (const candidate of ray.intersectObjects([...landscape.features, featureDetails.objects], true)) {
      let model = candidate.object;
      while (model && !model.userData.feature) {
        if (!model.visible) break;
        model = model.parent;
      }
      if (!model?.visible || !model.userData.feature || !fog.precise(candidate.point.x, candidate.point.z)) continue;
      api.selectFeature(model.userData.feature.id);
      return;
    }
    if (activeTool === 'pan') {
      api.selection.clear();
      api.workbench?.setInspectorVisible?.(false);
    }
  }

  function refresh() {
    const connection = readConnectionState(api);
    const access = canReadGameView(connection, serverRuntime);
    const sameSession = canReadGameView({ ...connection, applyingRemote: false }, serverRuntime);
    const identity = sameSession ? JSON.stringify([connection?.session?.role, connection?.session?.userId]) : null;
    if (!sameSession || identity !== previousIdentity) { clearCommand(); tactical.reset(); }
    previousIdentity = identity;
    renderer.domElement.style.visibility = access ? '' : 'hidden';
    labels.hidden = !access;
    if (access) {
      refreshEnvironment();
      syncTokens();
    } else {
      fog.refresh();
      if (!sameSession) syncTokens();
    }
    previousAccess = access;
    tactical.refresh();
  }

  function frame(now) {
    if (!ready || destroyed) return;
    if (canShowTokens() !== previousAccess) refresh();
    const delta = Math.min(.09, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (!previousAccess) return;
    const animateTraffic = (camera.top - camera.bottom) / camera.zoom < 1500;
    for (const agent of traffic.agents) {
      agent.anchor.visible = animateTraffic && fog.precise(agent.anchor.position.x, agent.anchor.position.z);
    }
    if (!reduced) {
      time += delta;
      traffic.advance(delta);
      landscape.update?.(time);
    }
    if (animateTraffic) for (const agent of traffic.agents) agent.anchor.visible = fog.precise(agent.anchor.position.x, agent.anchor.position.z);
    if (dirty || !reduced) {
      if (dirty) revealSelectedRoof();
      renderer.render(scene, camera);
      projectTokens(panel.clientWidth, panel.clientHeight);
      if (dirty) tactical.paint();
      dirty = false;
    }
  }

  const observer = new window.ResizeObserver(resize);
  observer.observe(panel);
  controls.addEventListener('change', () => { dirty = true; });
  controls.addEventListener('end', updateShadows);
  for (const button of panel.querySelectorAll('[data-view]')) button.addEventListener('click', () => focus(button.dataset.view));
  panel.querySelector('.map-25d-district').addEventListener('change', event => focus(event.target.value));
  for (const button of panel.querySelectorAll('[data-zoom]')) button.addEventListener('click', () => {
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * (button.dataset.zoom === 'in' ? 1.35 : 1 / 1.35), controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    updateShadows();
  });
  renderer.domElement.addEventListener('pointerdown', event => {
    pointer = event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });
  renderer.domElement.addEventListener('pointerup', event => {
    const clicked = pointer?.id === event.pointerId && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 5;
    pointer = null;
    if (clicked) void pick(event).catch(error => api.showToast(error.message, 'error'));
  });
  renderer.domElement.addEventListener('pointercancel', () => { pointer = null; });
  confirm.addEventListener('click', () => { void commit().catch(error => { clearCommand(); api.showToast(error.message, 'error'); }); });
  command.querySelector('[data-cancel]').addEventListener('click', clearCommand);
  panel.addEventListener('keydown', event => { if (event.key === 'Escape') { tactical.cancel(); clearCommand(); } });
  off.push(api.selection.subscribe(() => {
    const selected = api.selection.getPrimaryTokenId();
    if (primaryTokenId !== selected) clearCommand();
    primaryTokenId = selected;
    syncTokens();
  }));
  for (const name of ['state:import', 'state:commit', 'state:patch', 'feature:state-change', 'scene:content-change',
    'multiplayer:status', 'multiplayer:capabilities', 'vision:source-change']) off.push(api.on(name, refresh));
  off.push(api.on('token:visual-position', () => { dirty = true; }));
  off.push(api.on('ui:locate-token', event => {
    if (!canShowTokens()) return;
    const id = event.detail?.tokenId;
    const token = id && api.tokens.get(id);
    if (token?.placement !== 'map' || token.audienceVisibility === 'vague'
      || !api.permissions.can('token.control', { tokenId: id, token })) return;
    camera.position.x += token.x - controls.target.x;
    camera.position.z += token.y - controls.target.z;
    controls.target.set(token.x, controls.target.y, token.y);
    controls.update();
    updateShadows();
  }));
  off.push(api.on('tool:change', () => { tactical.reset(); clearCommand(); }));
  off.push(api.on('marker:placement', tactical.markerPlacement));
  for (const event of ['scene:switch-starting', 'scene:reset-starting']) off.push(api.on(event, () => { tactical.reset(); clearCommand(); }));

  return {
    show() {
      host.append(panel);
      panel.hidden = false;
      refresh();
      const source = canShowTokens() && api.tokens.get(api.selection.getPrimaryTokenId());
      focus(source?.placement === 'map' && source.y < 1810 ? 'gate' : 'market');
      if (source?.placement === 'map') {
        controls.target.set(source.x, 0, source.y);
        camera.position.copy(controls.target).add(CAMERA_OFFSET);
        controls.update();
        updateShadows();
      }
      ready = true;
      renderer.setAnimationLoop(frame);
    },
    center: () => ({ x: controls.target.x, y: controls.target.z }),
    destroy() {
      destroyed = true;
      tactical.reset();
      ready = false;
      off.forEach(dispose => dispose?.());
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      fadeRoof(null);
      fog.destroy();
      traffic.dispose?.();
      landscape.dispose();
      releaseScene(scene);
      releaseScene(architecture.scene);
      releaseScene(villager.scene);
      releaseScene(cart.scene);
      renderer.dispose();
      panel.remove();
    },
  };
}
