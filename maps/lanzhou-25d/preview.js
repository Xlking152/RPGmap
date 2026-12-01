import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { reviewArt } from './review-art.js';
import { Layers, LocateFixed, MapPin, Minus, Navigation, Pause, Play, Plus, X } from 'lucide';
import map from '../lanzhou/runtime.json';
import { buildLandscape } from './landscape.js';
import { createStreetTraffic } from './street-motion.js';
import { CITY_DISTRICT_VIEWS } from './districts.js';
import './preview.css';

const icons = { layers: Layers, locate: LocateFixed, pin: MapPin, minus: Minus, navigation: Navigation, pause: Pause, play: Play, plus: Plus, x: X };
const views = {
  city: { title: '全城', x: 3000, z: 2480, span: 6650, minWidth: 6900 },
  market: { title: '市街', x: 3278, z: 2195, span: 420, minWidth: 400 },
  river: { title: '北门与浮桥', x: 3355, z: 1290, span: 930, minWidth: 700 },
  ...Object.fromEntries(Object.entries(CITY_DISTRICT_VIEWS).map(([id, view]) =>
    [id, { title: view.label, x: view.x, z: view.y, span: view.span, minWidth: view.span * .76 }])),
};
const landmarks = [
  ['黄河', 2400, 1080, 0, 18000], ['金城关', 2990, 710, 53, 18000], ['北门', 3364, 1546, 57, 18000],
  ['东门', 3914, 2152, 57, 18000], ['南门', 3128, 2944, 57, 18000], ['西门', 2086, 2338, 57, 18000],
  ['州衙', 2672, 2550, 48, 2600], ['市街', 3268, 2195, 14, 1800], ['浮桥', 3500, 1170, 15, 4000],
  ...Object.entries(CITY_DISTRICT_VIEWS).filter(([id]) => !['yamen','pass'].includes(id))
    .map(([,v]) => [v.label,v.x,v.y,44,1050]),
];

const select = selector => document.querySelector(selector);
const viewport = select('.map');
const loading = select('.loading');
const motionButton = select('[data-motion]');
const districtPicker = select('[data-district]');
for (const [id, {label}] of Object.entries(CITY_DISTRICT_VIEWS)) {
  if (id !== 'yamen') districtPicker.add(new Option(label,id));
}
districtPicker.disabled = true;
for (const node of document.querySelectorAll('[data-icon]')) setIcon(node, node.dataset.icon);
for (const button of document.querySelectorAll('button')) button.disabled = true;

function setIcon(node, name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  for (const [tag, attributes] of icons[name]) {
    const child = document.createElementNS(namespace, tag);
    for (const [key, value] of Object.entries(attributes)) child.setAttribute(key, value);
    svg.append(child);
  }
  node.replaceChildren(svg);
}

async function start() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9ca987');
  const verification = new URLSearchParams(location.search).has('verify');
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: verification });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  viewport.prepend(renderer.domElement);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 42000);
  const controls = new OrbitControls(camera, renderer.domElement);
  const cameraOffset = new THREE.Vector3(-5600, 12740, 7170);
  controls.enableRotate = false;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.minZoom = .36;
  controls.maxZoom = 9;
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
  controls.listenToKeyEvents(viewport);

  scene.add(new THREE.HemisphereLight('#ecf0ef', '#90866b', 1.4));
  const sun = new THREE.DirectionalLight('#fff0d5', 2.1);
  const sunOffset = new THREE.Vector3(-2200, 3900, -1700);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -.00006;
  sun.shadow.normalBias = .4;
  sun.shadow.camera.near = 50;
  sun.shadow.camera.far = 16000;
  scene.add(sun, sun.target);

  const loader = new GLTFLoader();
  const [architecture, villager, cart] = await Promise.all([
    loader.loadAsync(reviewArt.architecture),
    loader.loadAsync(reviewArt.villager),
    loader.loadAsync(reviewArt.cart),
  ]);
  const { features, routes, heightAt, update } = await buildLandscape(scene, map, architecture.scene, reviewArt);
  const traffic = createStreetTraffic(scene, routes, { villager, cart }, heightAt);
  const people = String(traffic.agents.filter(agent => agent.type === 'villager').length);
  const carts = String(traffic.agents.filter(agent => agent.type === 'cart').length);
  const labels = landmarks.map(([name, x, z, y, maxSpan]) => {
    const node = document.createElement('span');
    node.textContent = name;
    select('.place-labels').append(node);
    return { node, point: new THREE.Vector3(x, y, z), maxSpan };
  });
  const marker = new THREE.Mesh(new THREE.RingGeometry(7, 9, 40), new THREE.MeshBasicMaterial({ color: '#f7e4a5', side: THREE.DoubleSide }));
  marker.rotation.x = -Math.PI / 2;
  marker.visible = false;
  scene.add(marker);
  const selection = select('.selection');
  const categories = { building: '建筑', wall: '城防', bridge: '桥梁', vegetation: '植被', terrain: '地形' };
  const ray = new THREE.Raycaster();
  const screenPoint = new THREE.Vector2();
  const projected = new THREE.Vector3();
  const altitude = heightAt || (() => 0);
  let selectedAgent = null;
  let currentView = 'market';
  let paused = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dirty = true;
  let pointerDown = null;
  let lastFrame = performance.now();
  let renderedFrames = 0;
  let previousScale = '';
  let sceneTime = 0;

  function updateStaticShadows() {
    const radius = Math.min(6200, Math.max(camera.right, camera.top) / camera.zoom * 1.7 + 260);
    sun.target.position.copy(controls.target);
    sun.position.copy(controls.target).add(sunOffset);
    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = shadowCamera.bottom = -radius;
    shadowCamera.right = shadowCamera.top = radius;
    shadowCamera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
    dirty = true;
  }

  function fitFrustum() {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    const { span, minWidth } = views[currentView];
    const aspect = width / height;
    const half = Math.max(span, minWidth / aspect) / 2;
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    renderer.setSize(width, height, false);
    camera.updateProjectionMatrix();
    updateStaticShadows();
  }

  function showView(name) {
    currentView = name;
    const view = views[name];
    controls.target.set(view.x, 0, view.z);
    camera.position.copy(controls.target).add(cameraOffset);
    camera.zoom = 1;
    fitFrustum();
    controls.update();
    select('[data-place]').textContent = view.title;
    for (const button of document.querySelectorAll('.views button[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.view === name));
    }
    districtPicker.value = name in CITY_DISTRICT_VIEWS && name !== 'yamen' ? name : '';
    viewport.dataset.view = currentView;
    dismiss();
  }

  function setMotion() {
    const title = paused ? '播放街景动画' : '暂停街景动画';
    select('.atlas').dataset.paused = String(paused);
    motionButton.setAttribute('aria-pressed', String(!paused));
    motionButton.setAttribute('aria-label', title);
    motionButton.title = title;
    setIcon(motionButton.firstElementChild, paused ? 'play' : 'pause');
    select('[data-activity]').textContent = paused ? '街景已暂停' : `${people} 名村民 · ${carts} 辆马车`;
    dirty = true;
  }

  function updateLabels() {
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const span = (camera.top - camera.bottom) / camera.zoom;
    for (const { node, point, maxSpan } of labels) {
      projected.copy(point).project(camera);
      const x = (projected.x + 1) * width / 2;
      const y = (-projected.y + 1) * height / 2;
      node.hidden = span > maxSpan || x < 42 || x > width - 42 || y < 36 || y > height - 24;
      if (!node.hidden) node.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -50%)`;
    }
    const metersPerPixel = span / height;
    const rough = metersPerPixel * 54;
    const decade = 10 ** Math.floor(Math.log10(rough));
    const meters = [1, 2, 5, 10].map(value => value * decade).reduce((best, value) => Math.abs(value - rough) < Math.abs(best - rough) ? value : best);
    const text = `${meters} m`;
    if (text !== previousScale) {
      select('[data-scale]').textContent = text;
      select('.scale-line').style.width = `${meters / metersPerPixel}px`;
      previousScale = text;
    }
  }

  function dismiss() {
    selection.hidden = true;
    marker.visible = false;
    selectedAgent = null;
    dirty = true;
  }

  function showSubject(subject, category, description) {
    select('.selection-kind').textContent = category;
    select('.selection h2').textContent = subject;
    select('.selection p').textContent = description || '';
    selection.hidden = false;
    dirty = true;
  }

  function pick(event) {
    const box = renderer.domElement.getBoundingClientRect();
    screenPoint.set((event.clientX - box.left) * 2 / box.width - 1, 1 - (event.clientY - box.top) * 2 / box.height);
    ray.setFromCamera(screenPoint, camera);
    const hits = ray.intersectObjects([...features, traffic.group], true);
    for (const hit of hits) {
      let node = hit.object;
      while (node && !node.userData.feature && !node.userData.subject) node = node.parent;
      if (!node) continue;
      const { feature, subject } = node.userData;
      marker.visible = true;
      if (subject) {
        selectedAgent = node;
        marker.position.copy(node.position);
        marker.scale.setScalar(1);
        showSubject(subject.name, subject.category, subject.description);
      } else {
        selectedAgent = null;
        const [x, z] = feature.center || [hit.point.x, hit.point.z];
        marker.position.set(x, altitude(x, z) + .6, z);
        marker.scale.setScalar(2.1);
        showSubject(feature.name, categories[feature.category] || '地物', feature.details?.use || feature.details?.description);
      }
      return;
    }
    dismiss();
  }

  new ResizeObserver(fitFrustum).observe(viewport);
  controls.addEventListener('change', () => { dirty = true; });
  controls.addEventListener('end', updateStaticShadows);
  for (const button of document.querySelectorAll('.views button[data-view]')) button.addEventListener('click', () => showView(button.dataset.view));
  districtPicker.disabled = false;
  districtPicker.addEventListener('change', () => { if (districtPicker.value) showView(districtPicker.value); });
  for (const button of document.querySelectorAll('[data-zoom]')) button.addEventListener('click', () => {
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * (button.dataset.zoom === 'in' ? 1.35 : 1 / 1.35), controls.minZoom, controls.maxZoom);
    camera.updateProjectionMatrix();
    updateStaticShadows();
  });
  select('[data-recenter]').addEventListener('click', () => showView(currentView));
  select('[data-close]').addEventListener('click', dismiss);
  motionButton.addEventListener('click', () => { paused = !paused; setMotion(); });
  viewport.addEventListener('keydown', event => { if (event.key === 'Escape') dismiss(); });
  renderer.domElement.addEventListener('pointerdown', event => {
    pointerDown = event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });
  renderer.domElement.addEventListener('pointerup', event => {
    if (pointerDown?.id === event.pointerId && Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y) < 5) pick(event);
    pointerDown = null;
  });
  renderer.domElement.addEventListener('pointercancel', () => { pointerDown = null; });

  function frame(now) {
    const elapsed = Math.max(0, Math.min(.1, (now - lastFrame) / 1000));
    lastFrame = now;
    const animateTraffic = (camera.top - camera.bottom) / camera.zoom < 1500;
    traffic.group.visible = animateTraffic;
    for (const agent of traffic.agents) agent.anchor.visible = animateTraffic;
    if (!paused) {
      sceneTime += elapsed;
      update?.(sceneTime);
      traffic.advance(elapsed);
      if (selectedAgent) marker.position.copy(selectedAgent.position);
    }
    if (dirty || !paused) {
      renderer.render(scene, camera);
      if (dirty) updateLabels();
      dirty = false;
      renderedFrames += 1;
    }
  }

  showView(currentView);
  setMotion();
  frame(performance.now());
  renderer.setAnimationLoop(frame);
  loading.hidden = true;
  viewport.dataset.sceneReady = 'true';
  for (const button of document.querySelectorAll('button')) button.disabled = false;
  if (verification) {
    window.readMapPreview = () => ({
      features: features.length, people, carts, paused, view: currentView, renderedFrames,
      zoom: camera.zoom, target: controls.target.toArray(), drawCalls: renderer.info.render.calls,
      actors: traffic.agents.map(agent => ({ type: agent.type, position: agent.anchor.position.toArray(), animationTime: agent.mixer.time })),
    });
    window.projectMapPreviewPoint = (x, y, z) => {
      const box = viewport.getBoundingClientRect();
      projected.set(x, y, z).project(camera);
      return { x: box.left + (projected.x + 1) * box.width / 2, y: box.top + (1 - projected.y) * box.height / 2 };
    };
  }
}

start().catch(error => {
  loading.textContent = '无法加载 2.5D 地图。请检查模型文件和浏览器的 WebGL 支持。';
  console.error(error);
});
