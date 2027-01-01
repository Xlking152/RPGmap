import L from 'leaflet';
import { latLngToWorld, worldToLatLng, formatDistance } from '../engine/geometry.js';
import { resolveActiveDistanceUnit } from '../measurement/units.js';
import { addPathDistanceLabel, ensurePathLabelPane, installPathLabelStyles } from '../path/labels.js';
import { snapMovementPoint } from './snap.js';
import { calibratedGrid, gridCenter, gridPoint } from '../engine/tactical-grid.js';
import { FOG_CELL_SIZE_METERS } from '../vision/fog.js';
import { knownRoute, remainingSpeed, movementRouteBands } from './distance.js';
import { escapeHtml } from '../ui/html.js';

const DRAG_THRESHOLD_PX = 4;
const MAX_KEYBOARD_STEPS = 48;
const MAX_KEYBOARD_BATCH_STEPS = 8;
const KEYBOARD_BATCH_DELAY_MS = 50;
const MOVEMENT_PREVIEW_PANE = 'movementPreviewPane';

function inside(point, mapPackage) {
  return point.x >= 0 && point.y >= 0 && point.x <= mapPackage.width && point.y <= mapPackage.height;
}

function tokenIdFromTarget(target) {
  return target?.closest?.('[data-token-id]')?.dataset?.tokenId
    || target?.closest?.('.rpg-token-v2')?.querySelector?.('[data-token-id]')?.dataset?.tokenId
    || null;
}

function clientPoint(event) {
  return { x: Number(event.clientX) || 0, y: Number(event.clientY) || 0 };
}

function distancePixels(left, right) {
  return Math.hypot(Number(left.x) - Number(right.x), Number(left.y) - Number(right.y));
}

function sameDirection(left, right) {
  return left && right && left.x === right.x && left.y === right.y;
}

export function createMovementController({ settings } = {}) {
  return Object.freeze({
    register(api) {
      if (!settings) throw new Error('Movement V5 requires MovementSettings');
      if (!api.movement?.canonicalSceneTokens || !api.tokens?.get || !api.selection) {
        throw new Error('Movement V5 requires canonical Token Runtime');
      }

      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const requestFrame = callback => windowNode.requestAnimationFrame
        ? windowNode.requestAnimationFrame(callback)
        : windowNode.setTimeout(() => callback(Date.now()), 16);
      const cancelFrame = id => windowNode.cancelAnimationFrame
        ? windowNode.cancelAnimationFrame(id)
        : windowNode.clearTimeout(id);
      let previewPane = api.map.getPane?.(MOVEMENT_PREVIEW_PANE);
      if (!previewPane) previewPane = api.map.createPane?.(MOVEMENT_PREVIEW_PANE);
      if (previewPane) {
        previewPane.style.zIndex = '550';
        previewPane.style.pointerEvents = 'none';
      }
      ensurePathLabelPane(api.map);
      installPathLabelStyles(documentNode);
      const routeLayer = L.layerGroup([], { pane: MOVEMENT_PREVIEW_PANE }).addTo(api.map);
      const labelLayer = L.layerGroup([], { pane: 'pathLabelPane' }).addTo(api.map);
      const status = message => api.setStatus?.(message);
      const off = [];
      let destroyed = false;
      let interaction = null;
      let dragRelease = null;
      let previousTool = 'pan';
      let pointerFrame = null;
      let pendingPointerClient = null;
      let keyboardFrame = null;
      let keyboardRunning = false;
      let activePointerId = null;
      let inputGeneration = 0;
      const keyboardQueue = [];

      const mapToken = tokenId => {
        const token = tokenId ? api.tokens.get(tokenId) : null;
        return token?.placement === 'map' && api.floors?.onActiveFloor?.(token)!==false ? token : null;
      };

      function worldPointFromClient(point) {
        const rect = mapElement.getBoundingClientRect();
        const latLng = api.map.containerPointToLatLng([
          Number(point.x) - rect.left,
          Number(point.y) - rect.top,
        ]);
        return latLngToWorld(latLng, api.mapPackage.height);
      }

      const grid = api.mapPackage?.gridSnap === 'cell' && calibratedGrid(api.mapPackage);
      const stride = () => settings.step;
      const snapPoint = point => {
        if (grid) {
          const actor = mapToken(interaction?.tokenId || api.selection.getPrimaryTokenId?.());
          return gridCenter(point,grid,stride(),Math.ceil((Number(actor?.diameterMeters) || 1)/api.mapPackage.gridSizeMeters));
        }
        const u=api.mapPackage.metersPerUnit||1;
        const snapped = snapMovementPoint({x:point.x*u,y:point.y*u}, settings.step);
        snapped.x/=u; snapped.y/=u;
        return {
          x: Math.max(0, Math.min(api.mapPackage.width, snapped.x)),
          y: Math.max(0, Math.min(api.mapPackage.height, snapped.y)),
        };
      };

      function groupForLeader(leader) {
        const selectedIds = (api.selection.getSelectedTokenIds?.() || []).map(String);
        const ids = selectedIds.length > 1 && selectedIds.includes(String(leader.id))
          ? selectedIds
          : [String(leader.id)];
        return ids.map(mapToken).filter(Boolean).map(token => ({
          tokenId: String(token.id),
          dx: Number(token.x) - Number(leader.x),
          dy: Number(token.y) - Number(leader.y),
        }));
      }

      function beginInteraction(leader, { mode = 'drag', client = null } = {}) {
        if (!leader) return false;
        const members = groupForLeader(leader);
        interaction = {
          mode,
          tokenId: String(leader.id),
          start: { x: Number(leader.x), y: Number(leader.y) },
          current: { x: Number(leader.x), y: Number(leader.y) },
          clientStart: client,
          dragged: false,
          compact: mode === 'drag' && api.renderer?.compactToken?.(leader.id),
          deferSelection: mode === 'drag' && (api.renderer?.isTokenStacked?.(leader.id)||api.renderer?.compactToken?.(leader.id)),
          members,
          waypoints: [],
          pending: false,
          validationPending: false,
          validationSequence: 0,
          modifierSeen: false,
        };
        // A short press on a stack opens a picker, not a temporary vision source.
        if (interaction.deferSelection) return true;
        // Re-selecting the same group also requests vision and fog writes.
        // Opening a move preview from the inspector must be read-only.
        const selected = api.selection.getSelectedTokenIds?.() || [];
        if ((mode !== 'click' && api.vision?.getSource?.() !== leader.id)
            || api.selection.getPrimaryTokenId?.() !== leader.id ||
            selected.length !== members.length || members.some((member, index) => member.tokenId !== selected[index])) {
          api.selection.replace?.(members.map(member => member.tokenId), leader.id);
        }
        return true;
      }

      function clearPreview() {
        routeLayer.clearLayers();
        labelLayer.clearLayers();
      }

      function inspectRoute(current, route) {
        if(api.multiplayer?.getCapabilities?.()?.role==='player'){
          const known=api.vision?.routeKnowledge?.();
          const cell=FOG_CELL_SIZE_METERS/(api.mapPackage.metersPerUnit||1);
          if(!known||current.members.some(m=>!knownRoute(route.map(p=>({x:p.x+m.dx,y:p.y+m.dy})),cell,known)))
            return {valid:false,unknown:true,reason:'未探索路线，无法预估'};
        }
        if (!api.movementFast?.inspectTokenPath) return null;
        let leader;const members=[];
        const movementMode = api.movement.getPreferredMode?.(current.tokenId);
        for (const member of current.members) {
          const points = route.slice(1).map(p => ({ x: p.x + member.dx, y: p.y + member.dy }));
          const inspection = api.movementFast.inspectTokenPath(member.tokenId, points, { movementMode });
          if (!inspection.valid) return inspection;
          members.push(inspection);
          if (member.tokenId === current.tokenId) leader = inspection;
        }
        if(!leader)return null;
        const rounds=members.every(m=>m.speedMeters>0)
          ? leader.segments?.reduce((sum,_,i)=>sum+Math.max(...members.map(m=>m.segments[i].costMeters/m.speedMeters)),0)
          :null;
        return {...leader,rounds};
      }

      function drawPreview(target, { valid = true, pending = false } = {}) {
        if (!interaction) return;
        interaction.hover = null;
        clearPreview();
        const route = [interaction.start, ...interaction.waypoints, target];
        const inspection = inspectRoute(interaction, route) || { valid };
        if(inspection.unknown){
          addPathDistanceLabel(labelLayer,api.mapPackage,target,inspection.reason,{total:true});
          return;
        }
        const remaining=remainingSpeed(inspection);
        if(remaining>0){
          const radius=remaining/(api.mapPackage.metersPerUnit||1);
          const circle=Array.from({length:65},(_,i)=>{
            const angle=i*Math.PI/32;
            return worldToLatLng({x:interaction.start.x+radius*Math.cos(angle),
              y:interaction.start.y+radius*Math.sin(angle)},api.mapPackage.height);
          });
          L.polyline(circle,{pane:MOVEMENT_PREVIEW_PANE,color:'#247e8d',opacity:.65,
            weight:1.5,dashArray:'5 5',interactive:false,className:'movement-theoretical'}).addTo(routeLayer);
        }
        const profile = movementRouteBands(route, inspection, api.mapPackage.metersPerUnit);
        const colors = { normal: '#176d76', extended: '#b77716', blocked: '#b52f2a' };
        const color = !valid || !inspection.valid ? colors.blocked : pending ? colors.extended : colors[profile.bands.at(-1)?.kind || 'normal'];
        for (const band of profile.bands) {
          L.polyline(band.points.map(point => worldToLatLng(point, api.mapPackage.height)), {
            pane: MOVEMENT_PREVIEW_PANE, color: !valid && inspection.valid ? colors.blocked : colors[band.kind],
            weight: 4, dashArray: pending || band.kind === 'blocked' ? '4 7' : '10 7',
            interactive: false, className: `token-route-preview token-route-${band.kind}`,
          }).addTo(routeLayer);
        }
        route.slice(1, -1).forEach((point, index) => {
          L.circleMarker(worldToLatLng(point, api.mapPackage.height), {
            pane: MOVEMENT_PREVIEW_PANE, radius: 7, color, weight: 3,
            fillColor: '#fff', fillOpacity: .95, interactive: false,
            className: 'token-route-waypoint',
          }).addTo(routeLayer);
          L.tooltip({ permanent: true, direction: 'top', offset: [0, -12], pane: 'pathLabelPane', interactive: false })
            .setLatLng(worldToLatLng(point, api.mapPackage.height))
            .setContent(`拐点 ${index + 1}`)
            .addTo(labelLayer);
        });
        L.circleMarker(worldToLatLng(target, api.mapPackage.height), {
          pane: MOVEMENT_PREVIEW_PANE, radius: 9, color, weight: 2,
          fillColor: color, fillOpacity: .2, interactive: false,
        }).addTo(routeLayer);
        const unit = resolveActiveDistanceUnit(api);
        for (const segment of profile.segments) {
          if (!segment.distance) continue;
          const extra = segment.cost !== null && Math.abs(segment.cost - segment.distance) > 1e-6
            ? ` · 消耗 ${formatDistance(segment.cost, unit)}` : '';
          addPathDistanceLabel(labelLayer, api.mapPackage, segment.midpoint, formatDistance(segment.distance, unit) + extra);
        }
        const details = [`${interaction.members.length > 1 && inspection.valid ? '领队' : ''}总计 ${formatDistance(profile.distance, unit)}`];
        details.push('每轮 '+(inspection.speedMeters>0?formatDistance(inspection.speedMeters,unit):'未知'),
          '预计 '+(Number.isFinite(inspection.rounds)?inspection.rounds.toFixed(2)+' 轮':'未知'));
        if(remaining!==null)details.push('理论移速剩余 '+formatDistance(remaining,unit));
        if (!inspection.valid && inspection.code !== 'movement_budget_exceeded') details.push(escapeHtml(inspection.reason || '路径受阻'));
        else {
          details.push(`消耗 ${formatDistance(profile.cost, unit)}`);
          if (profile.remaining !== null) details.push(`可用 ${formatDistance(profile.remaining, unit)}`);
          if (!inspection.valid) details.push('超出额度');
          else if (profile.bands.some(b => b.kind === 'extended')) details.push('超出移速');
        }
        for(const hit of inspection.contacts?.slice(0,3)||[]){
          details.push(escapeHtml([hit.when+' '+hit.name,hit.source,hit.remaining&&'余 '+hit.remaining+' 轮'].filter(Boolean).join(' ')));
        }
        addPathDistanceLabel(labelLayer, api.mapPackage, target, `${pending ? '验证中 · ' : ''}${details.join(' · ')}`, { total: true });
      }

      function reset(message = '') {
        const mode = interaction?.mode || null;
        if (interaction?.dragged && activePointerId != null) dragRelease = activePointerId;
        clearPreview();
        api.movement.cancelPending?.();
        interaction = null;
        pendingPointerClient = null;
        if (pointerFrame !== null) cancelFrame(pointerFrame);
        pointerFrame = null;
        mapElement.classList.remove('fvtt-token-dragging');
        if (activePointerId !== null) {
          try { mapElement.releasePointerCapture?.(activePointerId); } catch {}
          activePointerId = null;
        }
        if (api.map.dragging && !api.map.dragging.enabled() && mapElement.dataset.rpgMovementDisabledDragging === 'true') {
          api.map.dragging.enable();
        }
        delete mapElement.dataset.rpgMovementDisabledDragging;
        if (mode === 'click' && previousTool && api.getTool?.() === 'token-move') api.setTool?.(previousTool);
        if (message) status(message);
      }

      function releaseActivePointer() {
        if (activePointerId === null) return;
        try { mapElement.releasePointerCapture?.(activePointerId); } catch {}
        activePointerId = null;
      }

      async function fastValidate(tokenId, target, from = null) {
        return api.movementFast.validateTokenMove(tokenId, target, from ? { from } : {});
      }

      async function commitDirect(target) {
        const current = interaction;
        if (!current || current.pending) return false;
        current.pending = true;
        const members = current.members || [];
        const routePoints = [current.start, ...current.waypoints, target];
        try {
          const result = await api.movementFast.moveTokenPath(
            members.map(member => member.tokenId), current.tokenId, routePoints.slice(1), { method: 'drag' },
          );
          if (interaction !== current) return false;
          if (!result?.valid) {
            drawPreview(target, { valid: false });
            status(`移动失败：${result?.reason || '当前位置不可通行'}`);
            current.pending = false;
            return false;
          }
          status(`${members.length > 1 ? `群组 ${members.length} Token` : 'Token'} 已移动 ${formatDistance(Number(result.distance) || 0, resolveActiveDistanceUnit(api))} · ${current.waypoints.length} 个拐点`);
          reset();
          return true;
        } catch (error) {
          if (interaction !== current || destroyed) return false;
          current.pending = false;
          status(`移动失败：${error?.message || String(error)}`);
          return false;
        }
      }

      function updateDragPreview() {
        pointerFrame = null;
        const current = interaction;
        const point = pendingPointerClient;
        pendingPointerClient = null;
        if (!current || !['drag', 'click'].includes(current.mode) || current.pending || !point) return;
        const raw = worldPointFromClient(point);
        if (!inside(raw, api.mapPackage)) return;
        const target = snapPoint(raw);
        // Reuse only the current hover outline. A release still validates
        // the exact final point and every waypoint against the live scene.
        const revision = api.getStateRevision?.();
        const mode = api.movement.getPreferredMode?.(current.tokenId);
        const unit = resolveActiveDistanceUnit(api);
        const prev = current.hover;
        if (prev && prev.revision === revision && prev.mode === mode && prev.unit === unit
            && target.x === current.current.x && target.y === current.current.y) {
          prev.point = point;
          return;
        }
        current.current = target;
        drawPreview(target, { valid: true });
        current.hover = { revision, mode, unit, point };
      }

      function scheduleDragPreview(point) {
        pendingPointerClient = point;
        if (pointerFrame !== null) return;
        pointerFrame = requestFrame(updateDragPreview);
      }

      function refreshHover() {
        if (!interaction?.hover || interaction.pending) return;
        if (!pendingPointerClient) scheduleDragPreview(interaction.hover.point);
        interaction.hover = null;
      }
      for (const event of ['state:patch', 'state:commit', 'multiplayer:capabilities', 'floor:change']) {
        off.push(api.on?.(event, refreshHover));
      }

      let tap;
      function cancelTap(){clearTimeout(tap?.timer);tap=null;}
      function pointerDown(event) {
        if (tap && tokenIdFromTarget(event.target)!==tap.id) cancelTap();
        if (activePointerId !== null || event.isPrimary === false) return;
        dragRelease = null;
        if (destroyed || api.world?.isSceneTransitionPending?.() || event.button !== 0 || interaction?.pending) return;
        if ((api.getTool?.() || 'pan') !== 'pan') return;
        const tokenId = tokenIdFromTarget(event.target);
        if (!tokenId) return;
        const token = mapToken(tokenId);
        if (!token) return;
        const access = api.movement.inspectMovementAccess?.(token.id, { x: token.x, y: token.y });
        if (access?.valid === false) {
          status(`移动不可用：${access.reason || '当前 Token 无法移动'}`);
          return;
        }
        settings.beginSession(api.map, api.mapPackage);
        if (!beginInteraction(token, { mode: 'drag', client: clientPoint(event) })) return;
        interaction.modifierSeen = Boolean(event.ctrlKey || event.metaKey);
        event.preventDefault();
        event.stopPropagation();
        activePointerId = event.pointerId;
        try { mapElement.setPointerCapture?.(event.pointerId); } catch {}
        if (api.map.dragging?.enabled?.()) {
          api.map.dragging.disable();
          mapElement.dataset.rpgMovementDisabledDragging = 'true';
        }
        mapElement.classList.add('fvtt-token-dragging');
      }

      function pointerMove(event) {
        if (!interaction || interaction.pending) return;
        if (interaction.mode === 'drag' && (event.pointerId !== activePointerId ||
            event.buttons != null && !(event.buttons & 1))) return;
        const point = clientPoint(event);
        interaction.modifierSeen ||= Boolean(event.ctrlKey || event.metaKey);
        if (interaction.mode === 'click') {
          scheduleDragPreview(point);
          return;
        }
        if (interaction.mode !== 'drag') return;
        if (!interaction.dragged) {
          if (distancePixels(interaction.clientStart, point) < DRAG_THRESHOLD_PX) return;
          cancelTap();
          interaction.dragged = true;
          if (interaction.deferSelection) {
            api.selection.replace(interaction.members.map(member => member.tokenId), interaction.tokenId);
          }
        }
        event.preventDefault();
        event.stopPropagation();
        scheduleDragPreview(point);
      }

      function pointerUp(event) {
        if (interaction?.mode !== 'drag' || event.pointerId !== activePointerId) return;
        const current = interaction;
        if (!current.dragged) {
          if(current.compact && !current.modifierSeen){
            const id=current.tokenId;
            const again=tap?.id===id && distancePixels(tap.point,clientPoint(event))<8;
            cancelTap();
            if(again)api.renderer.focusToken(id);
            else tap={id,point:clientPoint(event),timer:setTimeout(()=>{
              tap=null;
              if(!destroyed && !interaction && api.renderer?.compactToken?.(id) && api.getTool()==='pan')
                api.emit('token:select',{id,tokenId:id,actorId:api.tokens.get(id)?.actorId});
            },320)};
          }
          reset();
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        releaseActivePointer();
        dragRelease = event.pointerId;
        const raw = worldPointFromClient(clientPoint(event));
        const target = inside(raw, api.mapPackage) ? snapPoint(raw) : current.current;
        current.current = target;
        if (current.modifierSeen || event.ctrlKey || event.metaKey) {
          current.mode = 'click';
          mapElement.classList.remove('fvtt-token-dragging');
          if (api.map.dragging && !api.map.dragging.enabled() && mapElement.dataset.rpgMovementDisabledDragging === 'true') {
            api.map.dragging.enable();
          }
          delete mapElement.dataset.rpgMovementDisabledDragging;
          drawPreview(target, { valid: true });
          status('已进入路径规划 · Ctrl/Cmd+点击或 F 添加拐点，普通点击设置终点');
          return;
        }
        void commitDirect(target);
      }

      function pointerCancel(event) {
        if (event.pointerId !== activePointerId || interaction?.mode !== 'drag') return;
        if (event.type === 'lostpointercapture' && event.target !== mapElement) return;
        reset('已取消 Token 拖动');
      }

      function clickCapture(event) {
        // Pointer capture retargets the release click to the map. Consume
        // only this drag's click so it cannot also inspect the floor below.
        if (dragRelease == null || !event.detail || (event.pointerId != null && event.pointerId !== dragRelease)) return;
        dragRelease = null;
        event.preventDefault();
        event.stopImmediatePropagation();
      }

      function scheduleKeyboardProcessing() {
        if (keyboardFrame !== null || keyboardRunning || destroyed) return;
        keyboardFrame = windowNode.setTimeout(() => {
          keyboardFrame = null;
          void processKeyboardQueue();
        }, KEYBOARD_BATCH_DELAY_MS);
      }

      async function processKeyboardQueue() {
        if (keyboardRunning || destroyed) return;
        const generation = inputGeneration;
        keyboardRunning = true;
        try {
          while (keyboardQueue.length && !destroyed && generation === inputGeneration) {
            const segment = keyboardQueue.shift();
            const token = mapToken(api.selection.getPrimaryTokenId?.());
            if (!token) {
              keyboardQueue.length = 0;
              status('请先选择一个位于地图上的 Token');
              break;
            }
            const count = Math.max(1, Math.min(MAX_KEYBOARD_BATCH_STEPS, Number(segment.count) || 1));
            if (Number(segment.count) > count) keyboardQueue.unshift({ ...segment, count: Number(segment.count) - count });
            const waypoints = [];
            const [dx,dy] = grid ? gridPoint([segment.x,segment.y],grid,false,true) : [segment.x,segment.y];
            const unit = grid ? grid.meters * stride() : settings.step/(api.mapPackage.metersPerUnit||1);
            for (let step = 1; step <= count; step += 1) waypoints.push(snapPoint({
              x: Number(token.x) + dx * unit * step,
              y: Number(token.y) + dy * unit * step,
            }));
            const result = await api.movementFast.moveTokenPath(
              [token.id], token.id, waypoints, { method: 'keyboard' },
            );
            if (generation !== inputGeneration || destroyed) return;
            if (!result?.valid) {
              keyboardQueue.length = 0;
              status(`移动失败：${result?.reason || '当前位置不可通行'}`);
              break;
            }
            status(`WASD 移动 ${formatDistance(Number(result.distance) || settings.step * count, resolveActiveDistanceUnit(api))} · 队列 ${keyboardQueue.reduce((sum, item) => sum + item.count, 0)}`);
          }
        } finally {
          if (generation === inputGeneration) {
            keyboardRunning = false;
            if (keyboardQueue.length) scheduleKeyboardProcessing();
          }
        }
      }

      function keydown(event) {
        if (destroyed || api.world?.isSceneTransitionPending?.()) return;
        const editable = 'input,textarea,select,[contenteditable],.entity-sheet,.actor-sheet,[data-actor-sheet],dialog,[role="dialog"],[data-keyboard-trap],.ui-command-menu[open]';
        const focusTarget = event.target?.closest?.(editable) || documentNode.activeElement?.closest?.(editable);
        if (event.defaultPrevented || event.isComposing || focusTarget || event.target?.closest?.('.rpgmap-floor-pill')) return;
        if (interaction?.mode === 'drag' && (event.key === 'Control' || event.key === 'Meta')) {
          interaction.modifierSeen = true;
          return;
        }
        if (event.key === 'Escape' && interaction) {
          event.preventDefault();
          event.stopImmediatePropagation();
          reset('已取消 Token 移动');
          return;
        }
        if (event.key === 'Enter' && interaction?.mode === 'click' && !interaction.pending) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void commitDirect(interaction.current);
          return;
        }
        if (event.code === 'KeyF' && interaction?.mode === 'click' && !interaction.pending) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.altKey) {
            if (!removeWaypoint()) reset('没有可移除的拐点，已取消 Token 移动');
          } else void addWaypoint(interaction.current);
          return;
        }
        if (event.ctrlKey || event.altKey || event.metaKey) return;
        if (interaction?.mode === 'drag') return;
        const direction = {
          w: { x: 0, y: -1 }, a: { x: -1, y: 0 },
          s: { x: 0, y: 1 }, d: { x: 1, y: 0 },
        }[event.key.toLowerCase()];
        if (!direction) return;
        if (!mapToken(api.selection.getPrimaryTokenId?.())) {
          status('请先选择一个位于地图上的 Token');
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        const queuedSteps = keyboardQueue.reduce((sum, item) => sum + item.count, 0);
        if (queuedSteps >= MAX_KEYBOARD_STEPS) return;
        const last = keyboardQueue.at(-1);
        if (sameDirection(last, direction) && last.count < MAX_KEYBOARD_BATCH_STEPS) last.count += 1;
        else keyboardQueue.push({ ...direction, count: 1 });
        scheduleKeyboardProcessing();
      }

      async function addWaypoint(point) {
        if (!interaction || interaction.pending || interaction.validationPending) return false;
        const current = interaction;
        const sequence = ++current.validationSequence;
        current.validationPending = true;
        const target = snapPoint(point);
        drawPreview(target, { valid: true, pending: true });
        try {
          const routePoints = [current.start, ...current.waypoints, target];
          const result = inspectRoute(current, routePoints) ?? (current.members.length > 1
            ? await api.movement.planTokenGroupMove?.(current.members.map(member => member.tokenId), current.tokenId, routePoints)
            : await fastValidate(current.tokenId, target, routePoints.at(-2)));
          if (interaction !== current || sequence !== current.validationSequence) return false;
          if (!result?.valid) {
            drawPreview(target, { valid: false });
            status(`无法添加拐点：${result?.reason || '当前路径不可通行'}`);
            return false;
          }
          current.waypoints.push(target);
          current.current = target;
          drawPreview(target, { valid: true });
          status(`已添加拐点 ${current.waypoints.length} · Ctrl/Cmd+点击继续添加，普通点击设置终点`);
          return true;
        } finally {
          if (interaction === current && sequence === current.validationSequence) current.validationPending = false;
        }
      }

      function removeWaypoint() {
        if (!interaction?.waypoints?.length || interaction.pending || interaction.validationPending) return false;
        interaction.waypoints.pop();
        interaction.current = interaction.waypoints.at(-1) || interaction.start;
        drawPreview(interaction.current, { valid: true });
        status(`已移除最后一个拐点 · 剩余 ${interaction.waypoints.length}`);
        return true;
      }

      function mapClick(event) {
        if (!interaction || interaction.mode !== 'click' || interaction.pending || interaction.validationPending) return;
        if (event.target?.closest?.('.leaflet-control,.rpg-token-v2,[data-token-id]')) return;
        const raw = worldPointFromClient(clientPoint(event));
        if (!inside(raw, api.mapPackage)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        interaction.current = snapPoint(raw);
        drawPreview(interaction.current, { valid: true });
        if (event.ctrlKey || event.metaKey) {
          void addWaypoint(interaction.current);
          return;
        }
        void commitDirect(interaction.current);
      }

      function contextMenu(event) {
        if (!interaction || interaction.mode !== 'click' || interaction.pending) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!removeWaypoint()) reset('没有可移除的拐点，已取消 Token 移动');
      }

      function nativeDragStart(event) {
        if (!event.target?.closest?.('.rpg-token-v2,[data-token-id]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      }

      function windowBlur() {
        if (interaction) reset('窗口失去焦点，已取消 Token 移动');
      }

      function wheel(event) {
        if (!interaction || interaction.pending) return;
        event.preventDefault();
        settings.cycle(event.deltaY > 0 ? 1 : -1, { source: 'wheel' });
        if (interaction.current) {
          interaction.current = snapPoint(interaction.current);
          drawPreview(interaction.current, { valid: true });
        }
        status(grid ? '移动吸附 '+stride()+' 格' : `移动吸附 ${settings.step} m`);
      }

      api.movementUi = Object.freeze({
        begin(tokenId) {
          if (destroyed || api.world?.isSceneTransitionPending?.()) return false;
          const token = mapToken(tokenId);
          if (!token) return false;
          const access = api.movement.inspectMovementAccess?.(token.id, token);
          if (access?.valid === false) { status(access.reason); return false; }
          settings.beginSession(api.map, api.mapPackage);
          previousTool = ['ruler', 'token-move'].includes(api.getTool?.()) ? 'pan' : api.getTool?.() || 'pan';
          api.setTool?.('token-move');
          beginInteraction(token, { mode: 'click' });
          drawPreview(interaction.current, { valid: true });
          status('点击地图设置终点 · Ctrl/Cmd+点击添加拐点 · Esc 取消 · 滚轮调整吸附');
          return true;
        },
        async plan(tokenId, point) {
          if (destroyed || api.world?.isSceneTransitionPending?.()) return null;
          const token = mapToken(tokenId);
          if (!token) return null;
          if (!interaction || interaction.tokenId !== String(token.id)) beginInteraction(token, { mode: 'click' });
          interaction.current = snapPoint(point);
          const current = interaction;
          const result = inspectRoute(current, [current.start, ...current.waypoints, current.current]) ?? (current.members.length > 1
            ? await api.movement.planTokenGroupMove?.(current.members.map(member => member.tokenId), current.tokenId, [current.start, ...current.waypoints, current.current])
            : await fastValidate(current.tokenId, current.current, current.waypoints.at(-1) || current.start));
          if (interaction !== current || destroyed) return null;
          drawPreview(current.current, { valid: result?.valid !== false });
          return result;
        },
        commit() { return interaction ? commitDirect(interaction.current) : false; },
        cancel() { reset('已取消移动'); return true; },
        addWaypoint(point = interaction?.current) { return point ? addWaypoint(point) : false; },
        removeWaypoint,
        getState() {
          return interaction ? {
            tokenId: interaction.tokenId,
            phase: interaction.pending ? 'committing' : 'planning',
            waypoints: interaction.waypoints.map(point => ({ ...point })),
            groupTokenIds: interaction.members.map(member => member.tokenId),
          } : { phase: 'idle', groupTokenIds: [] };
        },
        getGroupPreviewMembers() { return interaction?.members?.map(member => ({ ...member })) || []; },
      });

      off.push(api.on?.('tool:change', event => {
        if (interaction?.mode === 'click' && !interaction.pending && event.detail?.tool !== 'token-move') {
          reset();
          status('');
        }
      }));
      const selectionOff = api.selection.subscribe?.(snapshot => {
        if (!interaction || interaction.pending) return;
        const primary = snapshot?.primaryId || api.selection.getPrimaryTokenId?.() || null;
        if (String(primary || '') !== String(interaction.tokenId)) reset();
      });
      if (selectionOff) off.push(selectionOff);
      off.push(api.on?.('token:delete', event => {
        const tokenId = String(event.detail?.tokenId || event.detail?.id || '');
        if (interaction?.members?.some(member => String(member.tokenId) === tokenId)) reset();
      }));
      const stepOff = settings.subscribe(() => {
        if (interaction?.current) {
          interaction.current = snapPoint(interaction.current);
          drawPreview(interaction.current, { valid: true });
        }
      });
      if (stepOff) off.push(stepOff);
      function cancelSceneInput() {
        inputGeneration++;
        keyboardRunning = false;
        keyboardQueue.length = 0;
        if (keyboardFrame !== null) windowNode.clearTimeout(keyboardFrame);
        keyboardFrame = null;
        reset();
      }
      for (const name of ['scene:switch-starting', 'scene:reset-starting', 'scene:activate', 'state:import']) {
        off.push(api.on?.(name, cancelSceneInput));
      }
      off.push(api.on?.('movement:party-lock-change', event => {
        if (!event.detail?.blocked) return;
        cancelSceneInput();
        status('GM 已锁定队伍移动');
      }));

      mapElement.addEventListener('pointerdown', pointerDown, true);
      documentNode.addEventListener('pointermove', pointerMove, true);
      documentNode.addEventListener('pointerup', pointerUp, true);
      documentNode.addEventListener('pointercancel', pointerCancel, true);
      mapElement.addEventListener('lostpointercapture', pointerCancel);
      mapElement.addEventListener('click', clickCapture, true);
      mapElement.addEventListener('click', mapClick, true);
      mapElement.addEventListener('contextmenu', contextMenu, true);
      mapElement.addEventListener('wheel', wheel, { passive: false, capture: true });
      documentNode.addEventListener('keydown', keydown, true);
      documentNode.addEventListener('dragstart', nativeDragStart, true);
      windowNode.addEventListener?.('blur', windowBlur);

      off.push(api.on?.('app:destroy', () => {
        cancelTap();
        destroyed = true;
        cancelSceneInput();
        mapElement.removeEventListener('pointerdown', pointerDown, true);
        documentNode.removeEventListener('pointermove', pointerMove, true);
        documentNode.removeEventListener('pointerup', pointerUp, true);
        documentNode.removeEventListener('pointercancel', pointerCancel, true);
        mapElement.removeEventListener('lostpointercapture', pointerCancel);
        mapElement.removeEventListener('click', clickCapture, true);
        mapElement.removeEventListener('click', mapClick, true);
        mapElement.removeEventListener('contextmenu', contextMenu, true);
        mapElement.removeEventListener('wheel', wheel, true);
        documentNode.removeEventListener('keydown', keydown, true);
        documentNode.removeEventListener('dragstart', nativeDragStart, true);
        windowNode.removeEventListener?.('blur', windowBlur);
        routeLayer.clearLayers();
        labelLayer.clearLayers();
        api.map.removeLayer?.(routeLayer);
        api.map.removeLayer?.(labelLayer);
        off.splice(0).forEach(dispose => dispose?.());
      }));
    },
  });
}
