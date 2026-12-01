import { AnimationMixer, BoxGeometry, CircleGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const STEP = 1 / 60;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const ACTIVITY_LABELS = Object.freeze({ 'waiting-at-gate': '在城门前等候', talking: '正在交谈', carrying: '正在搬货',
  driving: '运送货物途中', walking: '步行前往', unloading: '停靠装卸', waiting: '在街边歇脚' });
const ROAD_ACTORS = [
  ['north-south-main-street', 10, [.18,.63]], ['north-approach', 3, []],
  ['east-west-main-street', 12, [.29,.77]], ['west-secondary-street', 5, [.70]],
  ['south-country-road', 3, [.25]], ['west-country-road', 2, []], ['east-country-road', 2, [.18]],
  ['yamen-lane', 4, []], ['east-north-alley', 4, []], ['east-south-alley', 5, []],
];
// Arc-length ranges for ambient loops, not edits to MapPackage roads: several
// secondary centerlines cross a wall/canopy or continue beyond the map edge.
const STREET_SECTIONS = {
  'west-secondary-street': [.035,.27], 'yamen-lane': [.33,.73],
  'east-north-alley': [.025,.67], 'east-south-alley': [.025,.70],
  'west-country-road': [.045,.94], 'east-country-road': [.05,.95], 'south-country-road': [.065,.97],
};

export function createStreetRoute(points) {
  const segments = [];
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    const [x, z] = points[index - 1].map(Number);
    const dx = Number(points[index][0]) - x, dz = Number(points[index][1]) - z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance)) throw new TypeError('Street route coordinates must be finite');
    if (distance === 0) continue;
    segments.push({ x, z, dx, dz, start: length, distance });
    length += distance;
  }
  if (!length) throw new Error('A street route needs two distinct points');
  return { segments, length };
}

function pointAt(route, distance, lane = 0, direction = 1) {
  distance = clamp(distance, 0, route.length);
  let low = 0, high = route.segments.length - 1;
  while (low < high) {
    const pivot = (low + high) >>> 1, segment = route.segments[pivot];
    if (distance < segment.start + segment.distance) high = pivot;
    else low = pivot + 1;
  }
  const segment = route.segments[low], t = (distance - segment.start) / segment.distance;
  return {
    x: segment.x + segment.dx * t + segment.dz * lane / segment.distance,
    z: segment.z + segment.dz * t - segment.dx * lane / segment.distance,
    yaw: Math.atan2(segment.dx, segment.dz) + (direction < 0 ? Math.PI : 0),
  };
}

export function sampleStreetRoute(route, travel, lane = 0) {
  const lap = route.length * 2, cycle = ((travel % lap) + lap) % lap;
  const returning = cycle >= route.length;
  return pointAt(route, returning ? lap - cycle : cycle, lane, returning ? -1 : 1);
}

function streetSection(route, range) {
  if (!range) return route;
  const [start,end] = range.map(fraction => route.length * fraction);
  const at = distance => { const p = pointAt(route,distance); return [p.x,p.z]; };
  return createStreetRoute([at(start), ...route.segments.filter(s => s.start > start && s.start < end)
    .map(s => [s.x,s.z]), at(end)]);
}

function routeIntersections(first, second) {
  const result = [];
  for (const a of first.segments) for (const b of second.segments) {
    const denominator = a.dx * b.dz - a.dz * b.dx;
    if (Math.abs(denominator) < 1e-7) continue;
    const x = b.x - a.x, z = b.z - a.z;
    const t = (x * b.dz - z * b.dx) / denominator;
    const u = (x * a.dz - z * a.dx) / denominator;
    if (t < 0 || t > 1 || u < 0 || u > 1) continue;
    const point = { x: a.x + a.dx * t, z: a.z + a.dz * t, first: a.start + a.distance * t, second: b.start + b.distance * u };
    if (!result.some(other => Math.hypot(other.x - point.x, other.z - point.z) < 30)) result.push(point);
  }
  return result;
}

function defaultStops(routeId) {
  const laneStops = {
    'yamen-lane': [[.12,'courtyard','仪门外候差处'],[.43,'courtyard','州衙巷'],[.84,'landing','南门内街']],
    'east-north-alley': [[.08,'market','东街坊口'],[.44,'courtyard','居民井台'],[.81,'courtyard','东巷晒场']],
    'east-south-alley': [[.12,'courtyard','南街院口'],[.48,'courtyard','里坊晒场'],[.82,'courtyard','坊东井台']],
    'west-secondary-street': [[.11,'workshop','西门修造坊'],[.41,'stall','西街歇脚处'],[.83,'workshop','州衙西坊']],
    'east-country-road': [[.06,'granary','东门驿路'],[.28,'landing','河滩车道'],[.81,'workshop','东郊乡道']],
    'west-country-road': [[.08,'landing','西门外'],[.38,'courtyard','河谷田边'],[.86,'courtyard','西郊乡道']],
    'south-country-road': [[.07,'landing','南门外'],[.36,'workshop','旧城外驿道'],[.84,'courtyard','南山田间']],
  };
  if (Object.hasOwn(laneStops,routeId)) return laneStops[routeId];
  if (routeId === 'east-west-main-street') return [
    [.08, 'workshop', '工坊交货点'], [.32, 'stall', '西街摊位'], [.58, 'market', '市街茶摊'], [.9, 'granary', '仓廪街卸货点'],
  ];
  if (routeId === 'north-south-main-street') return [
    [.06, 'landing', '北门外货栈'], [.34, 'stall', '北街摊位'], [.56, 'market', '市街茶摊'], [.91, 'workshop', '南街交货点'],
  ];
  return [[.08, 'courtyard', '街边院落'], [.35, 'stall', '路边摊位'], [.66, 'workshop', '街边交货点'], [.92, 'market', '集市歇脚点']];
}

function readGate(value) {
  return value !== false && value?.open !== false;
}

/** Ambient activity is local presentation only; it never mutates map or World data. */
export function createStreetTraffic(scene, routes, models, heightAt = () => 0, options = {}) {
  const agents = [], group = new Group(), roadData = new Map(), junctions = [];
  const gateOverrides = new Map();
  let accumulator = 0, elapsed = 0, disposed = false;
  group.name = 'Street traffic'; scene.add(group);
  const shadowGeometry = new CircleGeometry(1, 14);
  const shadowMaterial = new MeshBasicMaterial({ color: '#302c1b', transparent: true, opacity: .24, depthWrite: false });
  const parcelGeometry = new BoxGeometry(.5, .4, .42);
  const parcelMaterial = new MeshStandardMaterial({ color: '#886c49', roughness: .96 });
  const linen = ['#657c72', '#9c6348', '#ad8956', '#79845c', '#afac8c'];
  const linenMaterials = linen.map(color => {
    let material = null;
    models.villager?.scene.traverse(node => {
      if (!material && node.material?.name === 'Villager Linen') material = node.material.clone();
    });
    if (material) material.color.set(color);
    return material;
  });

  const configurations = options.roadActors || ROAD_ACTORS;
  const main = routes['north-south-main-street'], approach = routes['north-approach'];
  const joinedNorth = main?.length > 1 && approach?.length > 1
    && Math.hypot(main[0][0] - approach.at(-1)[0], main[0][1] - approach.at(-1)[1]) < 35;
  const northLength = joinedNorth ? createStreetRoute(approach).length : 0;
  for (const [routeId, count, carts] of configurations) {
    if (joinedNorth && routeId === 'north-approach') continue;
    let points = routes[routeId];
    if (!points || points.length < 2) continue;
    if (joinedNorth && routeId === 'north-south-main-street') points = [...approach, ...points.slice(1)];
    const route = streetSection(createStreetRoute(points), options.roadActors ? null : STREET_SECTIONS[routeId]);
    const road = { routeId, route, stops: [], junctions: [], gates: [], count, carts };
    road.lane = routeId.endsWith('-alley') ? 7 : ['yamen-lane','west-secondary-street'].includes(routeId) ? 12 : 20;
    road.shoulder = road.lane + (road.lane === 20 ? 13 : 3);
    if (joinedNorth && routeId === 'north-south-main-street') {
      road.count += configurations.find(entry => entry[0] === 'north-approach')?.[1] || 0;
      road.gates.push({ id: 'gate-north', distance: northLength });
    }
    const configured = options.destinations?.[routeId];
    road.stops = (configured?.length ? configured : defaultStops(routeId).map(([fraction, kind, name]) => ({ fraction, kind, name })))
      .map((stop, index) => ({ ...stop, id: stop.id || `${routeId}:${index}`, kind: stop.kind || 'stall', name: stop.name || '街边停靠点',
        distance: clamp(Number.isFinite(stop.distance) ? stop.distance : Number(stop.fraction) * route.length, 8, Math.max(8, route.length - 8)) }))
      .sort((a, b) => a.distance - b.distance);
    if (road.stops.some(stop => !Number.isFinite(stop.distance))) throw new TypeError('Street destinations require a finite distance or fraction');
    roadData.set(routeId, road);
  }
  for (const gate of options.gates || []) roadData.get(gate.routeId)?.gates.push(gate);
  const roads = [...roadData.values()];
  for (let a = 0; a < roads.length; a++) for (let b = a + 1; b < roads.length; b++) {
    for (const crossing of routeIntersections(roads[a].route, roads[b].route)) {
      const junction = { id: junctions.length, x: crossing.x, z: crossing.z, roads: [roads[a].routeId, roads[b].routeId] };
      junctions.push(junction);
      roads[a].junctions.push({ ...junction, distance: crossing.first });
      roads[b].junctions.push({ ...junction, distance: crossing.second });
    }
  }

  function chooseDestination(agent, initial = false) {
    const stops = agent.road.stops;
    let next;
    if (initial) next = stops.findIndex(stop => (stop.distance - agent.distance) * agent.direction > 15);
    else if (agent.job === 'carrier') {
      const requested = agent.carrying ? 'market' : 'workshop';
      next = stops.findIndex(stop => stop.kind === requested || (!agent.carrying && stop.kind === 'granary'));
    } else next = agent.stopIndex + agent.direction;
    if (next < 0 || next >= stops.length || (!initial && next === agent.stopIndex)) {
      agent.direction *= -1;
      next = clamp(agent.stopIndex + agent.direction, 0, stops.length - 1);
    }
    if (initial && agent.direction < 0) {
      next = stops.findLastIndex(stop => stop.distance < agent.distance - 15);
      if (next < 0) next = 0;
    }
    agent.stopIndex = next;
    agent.destination = stops[next];
    agent.targetDistance = clamp(agent.destination.distance + (agent.partner ? agent.pairOffset : 0), 1, agent.route.length - 1);
    agent.direction = agent.targetDistance >= agent.distance ? 1 : -1;
    agent.state = 'travel'; agent.waitRemaining = 0; agent.currentSpeed = 0;
  }

  function setAnimation(agent, requested, seconds = 0) {
    const keys = agent.type === 'cart' ? requested === 'Roll' ? ['roll', 'walk'] : ['idle', 'rest']
      : requested === 'Carry' ? ['carry', 'walk'] : requested === 'Talk' ? ['talk', 'rest', 'idle']
        : requested === 'Walk' ? ['walk'] : ['rest', 'idle'];
    let animation = null;
    for (const key of keys) { animation = agent.animations.find(clip => clip.name.toLowerCase().includes(key)); if (animation) break; }
    const phase = animation?.name || 'Static';
    const changed = agent.animationName !== phase;
    if (changed) {
      agent.mixer.stopAllAction();
      agent.action = animation ? agent.mixer.clipAction(animation).reset().play() : null;
      if (agent.action) agent.action.time = (agent.id * .371) % (animation.duration || 1);
      agent.animationName = phase;
    }
    agent.phase = requested;
    if (agent.parcel) agent.parcel.visible = requested === 'Carry';
    const visible = agent.anchor.visible && (options.isVisible?.(agent) ?? true);
    if (changed && visible) agent.mixer.update(0);
    if (visible && seconds) {
      const multiplier = requested === 'Walk' || requested === 'Carry' ? agent.currentSpeed / agent.scale
        : requested === 'Roll' ? agent.currentSpeed / (2 * Math.PI * .58 * agent.scale) : 1;
      agent.mixer.update(seconds * multiplier);
    }
  }

  function add(type, road, start, index) {
    if (!models[type]?.scene || options.filter?.({ type, routeId: road.routeId, index }) === false) return;
    const model = models[type], anchor = new Group(), mesh = clone(model.scene);
    const scale = type === 'cart' ? 6.15 : 6.45 + (index % 3) * .55;
    mesh.scale.setScalar(scale);
    if (type === 'villager') {
      const material = linenMaterials[index % linen.length];
      if (material) mesh.traverse(node => { if (node.material?.name === 'Villager Linen') node.material = material; });
    }
    const shadow = new Mesh(shadowGeometry, shadowMaterial); shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(type === 'cart' ? 6.8 : 2.2, type === 'cart' ? 12.8 : 2.9, 1); shadow.raycast = () => {};
    const job = type === 'villager' && index % 11 === 0 ? 'carrier' : type === 'cart' ? 'delivery' : 'shopping';
    let parcel = null;
    if (job === 'carrier' && !mesh.getObjectByName('CargoCrate')) {
      parcel = new Mesh(parcelGeometry, parcelMaterial); parcel.position.set(0, 1.235, .33); mesh.add(parcel);
    }
    anchor.add(shadow, mesh); group.add(anchor);
    const direction = index % 2 ? -1 : 1;
    const agent = { id: agents.length, type, job, road, routeId: road.routeId, route: road.route, anchor, mesh, scale, parcel,
      lane: direction * (type === 'cart' ? 9 : road.lane), laneWidth: type === 'cart' ? 9 : road.lane,
      distance: clamp(start, .025, .975) * road.route.length, direction, travel: start * road.route.length,
      speed: type === 'cart' ? 11 + index % 3 * .7 : 5.8 + index % 5 * .57,
      animationSpeed: 1, mixer: new AnimationMixer(mesh), animations: model.animations || [], currentSpeed: 0,
      stopIndex: 0, visits: 0, carrying: job === 'carrier', partner: null, pairOffset: 0, state: 'travel', waitRemaining: 0 };
    anchor.userData.subject = { name: type === 'cart' ? '商旅马车' : job === 'carrier' ? '搬货工' : '兰州村民',
      category: type === 'cart' ? '街景 · 马车' : '街景 · 行人', description: '' };
    chooseDestination(agent, true); agents.push(agent);
    return agent;
  }

  for (const road of roads) {
    const residents = [];
    for (let index = 0; index < road.count; index++) {
      const agent = add('villager', road, (index + .4) / road.count, index);
      if (agent) residents.push(agent);
    }
    for (let index = 0; index < road.carts.length; index++) add('cart', road, road.carts[index], index + 1);
    for (let index = 2; index + 1 < residents.length; index += 10) {
      const pair = [residents[index], residents[index + 1]];
      const stopIndex = Math.min(1 + Math.floor(index / 10), road.stops.length - 1);
      pair.forEach((agent, side) => {
        agent.job = 'companions'; agent.partner = pair[1 - side]; agent.pairOffset = side ? 4.5 : -4.5;
        agent.stopIndex = stopIndex; agent.destination = road.stops[stopIndex];
        agent.distance = agent.destination.distance + agent.pairOffset; agent.lane = road.shoulder;
        agent.targetDistance = agent.distance; agent.direction = 1; agent.state = 'conversation'; agent.waitRemaining = 10 + index % 7;
      });
    }
    for (let index = 5; index < residents.length; index += 10) {
      const agent = residents[index]; agent.state = 'stop'; agent.waitRemaining = 5 + index % 4;
      agent.distance = agent.targetDistance; agent.lane = road.shoulder;
    }
  }

  function gateOpen(id) {
    if (gateOverrides.has(id)) return gateOverrides.get(id);
    if (options.isGateOpen) return options.isGateOpen(id) !== false;
    return readGate(options.gateStates?.[id]);
  }

  function arrive(agent) {
    agent.currentSpeed = 0; agent.visits++;
    if (agent.partner) { agent.state = 'waiting-partner'; agent.waitRemaining = 60; return; }
    agent.state = 'stop';
    agent.waitRemaining = Number(agent.destination.wait) || (agent.type === 'cart' ? 14 + agent.id % 8 : 5 + agent.id % 7);
    if (agent.job === 'carrier') agent.carrying = !agent.carrying;
  }

  function tick() {
    elapsed += STEP;
    for (const agent of agents) {
      if (agent.state === 'stop' || agent.state === 'conversation' || agent.state === 'waiting-partner') {
        agent.waitRemaining -= STEP;
        if (agent.waitRemaining <= 1e-8) chooseDestination(agent);
      }
    }
    for (const junction of junctions) {
      const owner = agents.find(agent => agent.id === junction.owner);
      if (owner?.state === 'travel' && Math.hypot(owner.anchor.position.x - junction.x, owner.anchor.position.z - junction.z) < 55) continue;
      const candidates = agents.filter(agent => agent.type === 'cart' && agent.state === 'travel' && junction.roads.includes(agent.routeId)
        && Math.hypot(agent.anchor.position.x - junction.x, agent.anchor.position.z - junction.z) < 65);
      candidates.sort((a, b) => Math.hypot(a.anchor.position.x - junction.x, a.anchor.position.z - junction.z)
        - Math.hypot(b.anchor.position.x - junction.x, b.anchor.position.z - junction.z) || a.id - b.id);
      junction.owner = candidates[0]?.id;
    }
    const proposals = agents.map(agent => {
      if (agent.state !== 'travel' && agent.state !== 'gate-wait') return { distance: 0, state: agent.state };
      let factor = 1;
      for (const crossing of agent.road.junctions) {
        const distance = Math.abs(crossing.distance - agent.distance);
        if (distance < 95 && agent.type === 'cart') factor = Math.min(factor, .34 + .66 * distance / 95);
      }
      const remaining = Math.abs(agent.targetDistance - agent.distance);
      if (remaining < 35) factor = Math.min(factor, Math.max(.2, remaining / 35));
      let advance = Math.min(remaining, agent.speed * factor * STEP), state = 'travel';
      for (const gate of agent.road.gates) {
        if (gateOpen(gate.id)) continue;
        const ahead = (gate.distance - agent.distance) * agent.direction;
        if (ahead >= 0) advance = Math.min(advance, Math.max(0, ahead - (agent.type === 'cart' ? 29 : 12)));
        if (ahead >= 0 && advance < 1e-8) state = 'gate-wait';
      }
      for (const other of agents) {
        if (other === agent || other.road !== agent.road || other.direction !== agent.direction || Math.abs(other.lane - agent.lane) > 7) continue;
        const gap = (other.distance - agent.distance) * agent.direction;
        if (gap > 0) advance = Math.min(advance, Math.max(0, gap - (agent.type === 'cart' || other.type === 'cart' ? 29 : 8)));
      }
      if (agent.type === 'cart') for (const crossing of agent.road.junctions) {
        const ahead = (crossing.distance - agent.distance) * agent.direction;
        if (ahead < 0 || ahead > 65) continue;
        const reservation = junctions[crossing.id].owner;
        if (reservation !== undefined && reservation !== agent.id) {
          advance = Math.min(advance, Math.max(0, ahead - 35));
        }
      }
      return { distance: advance, state };
    });
    agents.forEach((agent, index) => {
      const proposal = proposals[index]; agent.currentSpeed = proposal.distance / STEP;
      if (agent.state === 'travel' || agent.state === 'gate-wait') {
        agent.state = proposal.state; agent.distance += proposal.distance * agent.direction; agent.travel += proposal.distance;
        if (Math.abs(agent.targetDistance - agent.distance) < 1e-6) arrive(agent);
      }
    });
    for (const agent of agents) {
      if (agent.state === 'waiting-partner' && agent.partner?.state === 'waiting-partner'
        && agent.partner.destination.id === agent.destination.id) {
        agent.state = agent.partner.state = 'conversation'; agent.waitRemaining = agent.partner.waitRemaining = 10 + agent.id % 7;
      }
    }
    updatePresentation(STEP);
  }

  function updatePresentation(seconds) {
    for (const agent of agents) {
      const stopped = !['travel', 'gate-wait'].includes(agent.state);
      const docking = stopped ? 1 : clamp(1 - Math.abs(agent.targetDistance - agent.distance) / 28, 0, 1);
      const dockSide = agent.partner ? 1 : Number(agent.destination.dockSide) || (agent.id % 2 ? -1 : 1);
      let targetLane = agent.state === 'gate-wait' ? agent.direction * agent.laneWidth
        : agent.direction * agent.laneWidth * (1 - docking) + dockSide * (agent.type === 'cart' ? Math.min(27,agent.road.shoulder) : agent.road.shoulder) * docking;
      if (!stopped) for (const gate of agent.road.gates) {
        const blend = clamp(1 - Math.abs(gate.distance - agent.distance) / 95, 0, 1);
        targetLane = targetLane * (1 - blend) + agent.direction * (agent.type === 'cart' ? 8.5 : 7) * blend;
      }
      agent.lane += clamp(targetLane - agent.lane, -seconds * 14, seconds * 14);
      const point = pointAt(agent.route, agent.distance, agent.lane, agent.direction);
      agent.anchor.position.set(point.x, heightAt(point.x, point.z) + 2.45, point.z);
      if (agent.state === 'conversation' && agent.partner) {
        const partner = pointAt(agent.partner.route, agent.partner.distance, agent.partner.lane, agent.partner.direction);
        agent.anchor.rotation.y = Math.atan2(partner.x - point.x, partner.z - point.z);
      } else {
        const difference = Math.atan2(Math.sin(point.yaw - agent.anchor.rotation.y), Math.cos(point.yaw - agent.anchor.rotation.y));
        agent.anchor.rotation.y += seconds ? clamp(difference, -seconds * 5, seconds * 5) : difference;
      }
      const moving = agent.currentSpeed > .05 && agent.state === 'travel';
      const phase = agent.type === 'cart' ? moving ? 'Roll' : 'Idle'
        : agent.state === 'conversation' ? 'Talk' : moving ? agent.job === 'carrier' && agent.carrying ? 'Carry' : 'Walk' : 'Rest';
      agent.activity = agent.state === 'gate-wait' ? 'waiting-at-gate' : agent.state === 'conversation' ? 'talking'
        : moving ? phase === 'Carry' ? 'carrying' : agent.type === 'cart' ? 'driving' : 'walking'
          : agent.type === 'cart' && agent.state === 'stop' ? 'unloading' : 'waiting';
      agent.anchor.userData.subject.description = `${ACTIVITY_LABELS[agent.activity]} · ${agent.destination.name}`;
      setAnimation(agent, phase, seconds);
    }
  }

  function advance(seconds) {
    if (disposed) return;
    if (!Number.isFinite(seconds) || seconds < 0) throw new TypeError('Street time must be a non-negative finite number');
    accumulator += seconds;
    while (accumulator + 1e-10 >= STEP) { tick(); accumulator -= STEP; }
  }
  updatePresentation(0);
  return { advance, agents, group, junctions, get elapsed() { return elapsed; },
    setGateState(id, open) { gateOverrides.set(String(id), Boolean(open)); },
    dispose() {
      if (disposed) return; disposed = true;
      for (const agent of agents) { agent.mixer.stopAllAction(); agent.mixer.uncacheRoot(agent.mesh); }
      group.removeFromParent(); shadowGeometry.dispose(); shadowMaterial.dispose(); parcelGeometry.dispose(); parcelMaterial.dispose();
      linenMaterials.forEach(material => material?.dispose());
    },
  };
}
