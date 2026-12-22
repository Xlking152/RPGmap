import L from 'leaflet';
import { attackAreaToPolygon, worldToLatLng } from '../engine/geometry.js';
import { resolveEffectiveSceneLights } from '../vision/lighting-model.js';
import { createDamagePreview, commitDamageEvent, commitProgressiveDamageEvent, undoLastSceneEvent } from '../engine/state.js';
import {
  resolveFallenTokensForSlabHits,
  resolveFloorZRange,
} from '../engine/floors.js';
import {
  convertDisplayToMeters,
  convertMetersForDisplay,
  formatDistance,
  resolveActiveDistanceUnit,
} from '../measurement/units.js';
import { buildAttackDraft, buildAttackOperation } from './area-draft.js';

const AREA_COLORS = ['#d63d32', '#e48a28', '#7652a8', '#258a83', '#3f70c5'];

function clone(value) { return structuredClone(value); }
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }
function uid(prefix) {
  const value = globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${value}`;
}
function safeColor(value, fallback = AREA_COLORS[0]) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback;
}
function createElement(documentNode, tag, className = '', text = null) {
  const node = documentNode.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}
function featureById(mapPackage, featureId) {
  return (mapPackage?.features || []).find(feature => String(feature.id) === String(featureId)) || null;
}
function defaultArea(shape, origin, index = 0) {
  return {
    id: uid('area'),
    name: shape === 'circle' ? '圆形范围' : shape === 'sector' ? '扇形范围' : '矩形范围',
    shape,
    origin: { x: Number(origin.x), y: Number(origin.y) },
    anchor: { type: 'free', markerId: null },
    radius: 100,
    range: 200,
    angleDeg: 60,
    length: 300,
    width: 80,
    headingDeg: 0,
    color: AREA_COLORS[index % AREA_COLORS.length],
    opacity: 0.18,
    visible: true,
    destructionEnabled: false,
    destructionMode: 'progressive',
    severeDamage: false,
    craterEnabled: false,
    destructionTargets: ['building', 'wall', 'vegetation', 'bridge', 'terrain'],
  };
}

export function createSceneAreaSystem() {
  return Object.freeze({
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const shell = mapElement.closest('.app-shell') || documentNode;
      const panel = api.uiPanels?.get?.('areas') || shell.querySelector?.('[data-panel="areas"]');
      let pane = api.map.getPane?.('aoePane');
      if (!pane) pane = api.map.createPane('aoePane');
      pane.style.zIndex = '390';
      const layer = L.layerGroup([], { pane: 'aoePane' }).addTo(api.map);
      let selectedAreaId = null;
      let placingShape = null;
      let preview = null;
      let destroyed = false;
      const off = [];
      const initialState = api.getState();
      const activeScene = state => state?.preferences?.worldV2?.scenes?.find(scene =>
        String(scene.id) === String(state.preferences.worldV2.activeSceneId));
      let cachedAreas = clone(activeScene(initialState)?.attackAreas || initialState?.attackAreas || []);
      let cachedMarkers = clone(activeScene(initialState)?.markers || initialState?.markers || []);

      const status = message => {
        const node = shell.querySelector?.('[data-role="map-status"]');
        if (node) node.textContent = message;
      };
      const areas = () => cachedAreas;
      const refreshAreas = event => {
        const state = event?.detail?.state || api.getState();
        const scene = activeScene(state);
        cachedAreas = clone(scene?.attackAreas || state?.attackAreas || []);
        cachedMarkers = clone(scene?.markers || state?.markers || []);
      };
      const selected = () => areas().find(area => String(area.id) === String(selectedAreaId)) || null;
      const showOperationError = (error, prefix = '场景操作未完成') => {
        const message = `${prefix}：${error?.message || String(error)}`;
        refreshAreas();
        render();
        status(message);
        api.showToast?.(message, 'error');
      };

      function tokenOrigin(tokenId) {
        const token = api.tokens?.get?.(tokenId);
        if (!token) return null;
        if (token.placement === 'map') return { x: Number(token.x), y: Number(token.y) };
        if (token.placement === 'feature') {
          const feature = featureById(api.mapPackage, token.featureId);
          if (Array.isArray(feature?.center)) return { x: Number(feature.center[0]), y: Number(feature.center[1]) };
        }
        return null;
      }

      function resolvedOrigin(area) {
        if (area?.anchor?.type === 'marker') {
          const marker = cachedMarkers.find(item => String(item.id) === String(area.anchor.markerId));
          if (marker) return { x: Number(marker.x), y: Number(marker.y) };
        }
        if (area?.anchor?.type === 'token') {
          const origin = tokenOrigin(area.anchor.tokenId);
          if (origin) return origin;
        }
        return { x: Number(area?.origin?.x) || 0, y: Number(area?.origin?.y) || 0 };
      }

      function resolvedArea(area) {
        // Live Scene areas keep their canonical Token/Marker anchor. Damage
        // geometry is a resolved snapshot: the legacy geometry validator only
        // needs the current origin, and historical damage must not follow a
        // Token after the attack has already been committed.
        return {
          ...area,
          origin: resolvedOrigin(area),
          anchor: { type: 'free', markerId: null },
        };
      }

      async function commitAreas(nextAreas, source = 'scene-area', options = {}) {
        try {
          const next = api.getState();
          const scene = activeScene(next);
          if (typeof api.world?.performOperations === 'function') {
            const sceneId = options.sceneId ?? scene?.id;
            if (!sceneId) throw Object.assign(new Error('当前场景已切换，请重新操作'), { code: 'scene_content_conflict' });
            await api.world.performOperations([{ type: 'scene.content.replace', payload: {
              sceneId, expectedActiveSceneId: options.expectedActiveSceneId ?? sceneId,
              expectedAttackAreas: clone(options.expectedAttackAreas ?? cachedAreas), attackAreas: clone(nextAreas),
            } }], { source, render: true });
          } else {
            next.attackAreas = clone(nextAreas);
            await Promise.resolve(api.commitState(next, { source, render: true }));
          }
          refreshAreas();
          return true;
        } catch (error) {
          if (options.reportError !== false) showOperationError(error, '范围未保存');
          else { refreshAreas(); render(); }
          throw error;
        }
      }

      async function patchArea(areaId, patch, options = {}) {
        const next = clone(options.expectedAttackAreas ?? areas());
        const area = next.find(item => String(item.id) === String(areaId));
        if (!area) return false;
        Object.assign(area, patch);
        if (patch.origin) area.origin = { x: Number(patch.origin.x), y: Number(patch.origin.y) };
        if (patch.anchor) area.anchor = clone(patch.anchor);
        area.opacity = clamp(Number(area.opacity ?? 0.18), 0.05, 0.55);
        area.headingDeg = ((Number(area.headingDeg || 0) % 360) + 360) % 360;
        preview = null;
        await commitAreas(next, options.source || 'scene-area:update', options);
        render();
        return true;
      }

      function areaSizeSummary(area) {
        const unit = resolveActiveDistanceUnit(api);
        const scale = Number(api.mapPackage?.metersPerUnit || 1);
        if (area.shape === 'circle') return formatDistance((Number(area.radius) || 0) * scale, unit);
        if (area.shape === 'sector') return `${formatDistance((Number(area.range) || 0) * scale, unit)} / ${Math.round(Number(area.angleDeg) || 0)}°`;
        if (area.shape === 'rectangle') return `${formatDistance((Number(area.length) || 0) * scale, unit)} × ${formatDistance((Number(area.width) || 0) * scale, unit)}`;
        return '';
      }

      function renderLayers() {
        layer.clearLayers();
        for (const area of areas()) {
          if (area.visible === false) continue;
          let points;
          try { points = attackAreaToPolygon(resolvedArea(area)); }
          catch { continue; }
          const polygon = L.polygon(points.map(([x, y]) => worldToLatLng({ x, y }, api.mapPackage.height)), {
            pane: 'aoePane',
            color: safeColor(area.color),
            weight: String(area.id) === String(selectedAreaId) ? 4 : 2.5,
            opacity: 0.95,
            fillColor: safeColor(area.color),
            fillOpacity: clamp(Number(area.opacity ?? 0.18), 0.05, 0.55),
            dashArray: area.destructionEnabled ? null : '10 6',
            interactive: true,
          }).addTo(layer);
          const sizeLabel = areaSizeSummary(area);
          const tooltipText = sizeLabel ? `${area.name || area.id} · ${sizeLabel}` : (area.name || area.id);
          polygon.bindTooltip(tooltipText, { sticky: true, className: 'marker-tooltip' });
          polygon.on('click', event => {
            L.DomEvent.stopPropagation(event.originalEvent);
            selectedAreaId = area.id;
            preview = null;
            api.setActivePanel?.('areas');
            render();
          });
        }
      }

      function actorName(token) {
        try { return token.name || api.tokens.resolveActor(token.id)?.actor?.name || '未命名棋子'; }
        catch { return '未知棋子'; }
      }

      function inputRow(label, name, value, { type = 'number', min = null, max = null, step = null } = {}) {
        const row = createElement(documentNode, 'label', 'field');
        row.append(createElement(documentNode, 'span', '', label));
        const input = documentNode.createElement('input');
        input.type = type;
        input.name = name;
        input.value = value ?? '';
        if (min != null) input.min = String(min);
        if (max != null) input.max = String(max);
        if (step != null) input.step = String(step);
        row.append(input);
        return row;
      }

      function renderEditor(area) {
        const section = createElement(documentNode, 'div', 'section');
        section.append(createElement(documentNode, 'h2', '', area.name || '未命名范围'));
        const grid = createElement(documentNode, 'div', 'field-grid');
        const unit = resolveActiveDistanceUnit(api);
        const unitName = unit === 'ft' ? 'ft' : '米';
        const scale = Number(api.mapPackage?.metersPerUnit || 1);
        const displayDim = raw => {
          const val = convertMetersForDisplay((Number(raw) || 0) * scale, unit);
          return Number(val.toFixed(1));
        };
        grid.append(inputRow('名称', 'name', area.name, { type: 'text' }));
        if (area.shape === 'circle') grid.append(inputRow(`半径（${unitName}）`, 'radius', displayDim(area.radius), { min: 0.1, step: unit === 'ft' ? 5 : 1 }));
        if (area.shape === 'sector') {
          grid.append(inputRow(`距离（${unitName}）`, 'range', displayDim(area.range), { min: 0.1, step: unit === 'ft' ? 5 : 1 }));
          grid.append(inputRow('夹角（度）', 'angleDeg', area.angleDeg, { min: 1, max: 359, step: 1 }));
          grid.append(inputRow('朝向（度）', 'headingDeg', area.headingDeg, { min: 0, max: 359, step: 1 }));
        }
        if (area.shape === 'rectangle') {
          grid.append(inputRow(`长度（${unitName}）`, 'length', displayDim(area.length), { min: 0.1, step: unit === 'ft' ? 5 : 1 }));
          grid.append(inputRow(`宽度（${unitName}）`, 'width', displayDim(area.width), { min: 0.1, step: unit === 'ft' ? 5 : 1 }));
          grid.append(inputRow('朝向（度）', 'headingDeg', area.headingDeg, { min: 0, max: 359, step: 1 }));
        }
        grid.append(inputRow('透明度', 'opacity', area.opacity, { min: 0.05, max: 0.55, step: 0.01 }));
        section.append(grid);

        const anchorField = createElement(documentNode, 'label', 'field');
        anchorField.append(createElement(documentNode, 'span', '', '绑定对象'));
        const select = documentNode.createElement('select');
        select.name = 'anchor';
        const free = documentNode.createElement('option'); free.value = ''; free.textContent = '自由放置'; select.append(free);
        for (const marker of cachedMarkers) {
          const option = documentNode.createElement('option'); option.value = `marker:${marker.id}`; option.textContent = `标记 · ${marker.name || '未命名'}`; select.append(option);
        }
        for (const token of api.tokens?.list?.() || []) {
          const option = documentNode.createElement('option'); option.value = `token:${token.id}`; option.textContent = `棋子 · ${actorName(token)}`; select.append(option);
        }
        select.value = area.anchor?.type === 'token'
          ? `token:${area.anchor.tokenId}`
          : area.anchor?.type === 'marker' ? `marker:${area.anchor.markerId}` : '';
        anchorField.append(select);
        section.append(anchorField);

        if (Array.isArray(api.mapPackage?.floors) && api.mapPackage.floors.length > 1) {
          const zField = createElement(documentNode, 'label', 'field');
          zField.append(createElement(documentNode, 'span', '', '作用高度'));
          const zSelect = documentNode.createElement('select');
          zSelect.name = 'damageFloorMode';
          const modes = [
            ['auto', '跟随当前楼层'],
            ['all', '跨层全高贯通'],
            ...api.mapPackage.floors.map((floor) => [floor.id, floor.label || floor.name || floor.id]),
            ['custom', '自定义 zRange'],
          ];
          for (const [val, label] of modes) {
            const option = documentNode.createElement('option');
            option.value = val;
            option.textContent = label;
            zSelect.append(option);
          }
          zSelect.value = area.damageFloorMode || 'auto';
          zField.append(zSelect);
          section.append(zField);
          if ((area.damageFloorMode || 'auto') === 'custom') {
            const zGrid = createElement(documentNode, 'div', 'form-grid');
            zGrid.append(inputRow('最低 Z (m)', 'zMin', area.zRange?.[0] ?? 0, { step: 0.5 }));
            zGrid.append(inputRow('最高 Z (m)', 'zMax', area.zRange?.[1] ?? 9, { step: 0.5 }));
            section.append(zGrid);
          }
        }

        const checks = createElement(documentNode, 'div', 'category-grid');
        for (const [key, label] of [
          ['visible', '显示范围'],
          ['destructionEnabled', '启用场景破坏'],
          ['severeDamage', '严重破坏'],
          ['craterEnabled', '形成弹坑'],
        ]) {
          const chip = createElement(documentNode, 'label', 'check-chip');
          const input = documentNode.createElement('input');
          input.type = 'checkbox'; input.name = key; input.checked = area[key] === true || (key === 'visible' && area.visible !== false);
          chip.append(input, documentNode.createTextNode(label));
          checks.append(chip);
        }
        section.append(checks);

        const modeRow = createElement(documentNode, 'div', 'button-row');
        const activeMode = area.destructionEnabled ? (area.destructionMode || 'progressive') : 'none';
        for (const [mode, label] of [
          ['none', '无破坏'], ['progressive', '破一层'], ['to_rubble', '炸废墟'], ['obliterate', '完全摧毁'],
        ]) {
          const btn = createElement(documentNode, 'button', `small-button${activeMode === mode ? ' primary' : ''}`, label);
          btn.type = 'button'; btn.dataset.areaAction = 'destructionMode'; btn.dataset.areaId = area.id; btn.dataset.mode = mode;
          btn.setAttribute?.('aria-pressed', activeMode === mode ? 'true' : 'false');
          modeRow.append(btn);
        }
        section.append(modeRow);
        const dtField = createElement(documentNode, 'label', 'field');
        dtField.append(createElement(documentNode, 'span', '', '破坏残渣类型'));
        const dtSel = documentNode.createElement('select');
        dtSel.name = 'damageType';
        for (const [val, lbl] of [
          ['', '默认焦土/碎石'], ['fire', '火焰'], ['bludgeoning', '钝击'],
          ['force', '力场'], ['acid', '酸蚀'], ['cold', '寒冰'], ['lightning', '闪电'],
        ]) {
          const opt = documentNode.createElement('option'); opt.value = val; opt.textContent = lbl; dtSel.append(opt);
        }
        dtSel.value = area.damageType || '';
        dtField.append(dtSel);
        section.append(dtField);

        const actions = createElement(documentNode, 'div', 'button-row');
        for (const [action, label, className] of [
          ['preview', '预览影响', 'primary'], ['apply', '应用破坏', 'danger'], ['duplicate', '复制', ''], ['delete', '删除', 'danger'],
        ]) {
          const button = createElement(documentNode, 'button', `small-button ${className}`.trim(), label);
          button.type = 'button'; button.dataset.areaAction = action; button.dataset.areaId = area.id;
          if (action === 'apply') button.disabled = preview?.areaId !== area.id
            || !(preview.objectIds?.length || preview.clipHits?.length || preview.craterPolygon || preview.floorSlabHits?.length || preview.roofBreaches?.length);
          actions.append(button);
        }
        section.append(actions);
        if (preview?.areaId === area.id) {
          const hits = [...preview.objectIds, ...preview.clipHits.map(hit => hit.featureId)];
          const summary = createElement(documentNode, 'p', 'preview-summary', `预计影响 ${hits.length} 个地物${preview.craterPolygon ? '，并形成弹坑' : ''}`);
          summary.setAttribute?.('role', 'status');
          section.append(summary);
          if (hits.length && api.focusFeature) {
            const list = createElement(documentNode, 'div', 'area-targets');
            const capabilities = api.multiplayer?.getCapabilities?.();
            const player = capabilities?.connected && capabilities.role !== 'gm';
            for (const id of hits) {
              const feature = featureById(api.mapPackage, id);
              if (!feature || (player && (feature.hidden || feature.visibility?.mode && feature.visibility.mode !== 'public'))) continue;
              const target = createElement(documentNode, 'button', 'occupant-button', feature.name || '未命名地物');
              target.type = 'button'; target.title = '定位地物';
              target.addEventListener('click', () => api.focusFeature(id));
              list.append(target);
            }
            section.append(list);
          }
        }
        return section;
      }

      function renderPanel() {
        if (!panel || destroyed) return;
        panel.replaceChildren();
        const create = createElement(documentNode, 'div', 'section');
        create.append(createElement(documentNode, 'h2', '', placingShape ? '正在放置范围' : '新建范围'));
        const row = createElement(documentNode, 'div', 'button-row');
        for (const [shape, label] of [['circle', '圆形'], ['sector', '扇形'], ['rectangle', '矩形']]) {
          const button = createElement(documentNode, 'button', 'small-button', label);
          if (shape === placingShape) button.className += ' primary';
          button.type = 'button'; button.dataset.newAreaShape = shape; row.append(button);
        }
        if (placingShape) {
          const cancel = createElement(documentNode, 'button', 'small-button', '取消放置');
          cancel.type = 'button';
          cancel.addEventListener('click', cancelPlacement);
          row.append(cancel);
        }
        create.append(row);
        panel.append(create);
        const area = selected();
        if (area) panel.append(renderEditor(area));
        const list = createElement(documentNode, 'div', 'section');
        list.append(createElement(documentNode, 'h2', '', `已保存范围 · ${areas().length}`));
        for (const item of areas()) {
          const button = createElement(documentNode, 'button', `occupant-button${String(item.id) === String(selectedAreaId) ? ' selected' : ''}`, item.name || '未命名范围');
          button.type = 'button'; button.dataset.selectArea = item.id; list.append(button);
        }
        if (!areas().length) list.append(createElement(documentNode, 'div', 'empty-state compact', '暂无范围'));
        panel.append(list);
      }

      function render() { renderLayers(); renderPanel(); }

      async function beginPlacement(shape = 'circle') {
        if (destroyed || api.world?.isSceneTransitionPending?.()) return false;
        api.setTool?.('aoe');
        placingShape = ['circle', 'sector', 'rectangle'].includes(shape) ? shape : 'circle';
        preview = null;
        api.setActivePanel?.('areas');
        status('范围放置：点击地图设置起点；Esc 取消');
        renderPanel();
        return true;
      }

      function resolveVerticalTargeting(area) {
        const floors = Array.isArray(api.mapPackage?.floors) ? api.mapPackage.floors : [];
        if (floors.length <= 1) return {};
        const mode = area.damageFloorMode || 'auto';
        if (mode === 'all') {
          const ranges = floors.map((f) => resolveFloorZRange(api.mapPackage, f.id)).filter(Boolean);
          const minZ = ranges.length ? Math.min(...ranges.map((r) => r[0])) : 0;
          const maxZ = ranges.length ? Math.max(...ranges.map((r) => r[1])) : 9;
          return { zRange: [minZ, maxZ] };
        }
        if (mode === 'custom' && Array.isArray(area.zRange) && area.zRange.length === 2) {
          return { zRange: [Number(area.zRange[0]), Number(area.zRange[1])] };
        }
        if (mode !== 'auto' && floors.some((f) => f.id === mode)) {
          return { sourceFloorId: mode, zRange: resolveFloorZRange(api.mapPackage, mode) };
        }
        const activeFloorId = api.floors?.getActiveFloorId?.();
        return activeFloorId ? { sourceFloorId: activeFloorId } : {};
      }

      async function previewArea(areaId = selectedAreaId) {
        if (destroyed || api.world?.isSceneTransitionPending?.()) return null;
        refreshAreas();
        const area = areas().find(item => String(item.id) === String(areaId));
        if (!area) return null;
        const categories = area.destructionEnabled ? (area.destructionTargets || []) : [];
        const resolved = {
          ...resolvedArea(area),
          ...resolveVerticalTargeting(area),
          destructionTargets: categories,
          severeDamage: area.destructionEnabled && area.severeDamage,
        };
        preview = createDamagePreview(resolved, api.mapPackage.features || [], categories, api.mapPackage);
        preview.areaId = area.id;
        renderPanel();
        api.emit?.('scene:preview', clone(preview));
        return preview;
      }

      async function applyArea(areaId = selectedAreaId) {
        try {
          refreshAreas();
          const area = areas().find(item => String(item.id) === String(areaId));
          if (!area || !preview || String(preview.areaId) !== String(area.id)) return false;
          const categories = area.destructionEnabled ? (area.destructionTargets || []) : [];
          const resolved = {
            ...resolvedArea(area),
            ...resolveVerticalTargeting(area),
            destructionTargets: categories,
            severeDamage: area.destructionEnabled && area.severeDamage,
          };
          const current = createDamagePreview(resolved, api.mapPackage.features || [], categories, api.mapPackage);
          if (current.signature !== preview.signature) {
            preview = null;
            renderPanel();
            status('范围参数已变化，请重新预览');
            return false;
          }
          const state = api.getState();
          const scene = activeScene(state);
          const before = scene ? { ...state, sceneEvents: scene.sceneEvents || [] } : state;
          if (!resolved.destructionEnabled || resolved.destructionMode === 'none') return false;
          const next = resolved.destructionMode || api.mapPackage.destructionRules
            ? commitProgressiveDamageEvent(before, resolved, api.mapPackage.features || [], categories, {
              ...api.mapPackage,
              lights: resolveEffectiveSceneLights({ lights: scene?.lights ?? api.mapPackage.lights }, before.sceneEvents),
            }).state
            : commitDamageEvent(before, resolved, current);
          if (next === before) return false;
          const event = next.sceneEvents.at(-1);
          const { fallenTokens, updatedTokens } = event.floorSlabHits?.length
            ? resolveFallenTokensForSlabHits({
              tokens: scene?.tokens || api.tokens?.list?.() || [],
              floorSlabHits: event.floorSlabHits,
              mapPackage: api.mapPackage,
            })
            : { fallenTokens: [], updatedTokens: scene?.tokens || [] };
          if (scene && typeof api.world?.performOperations === 'function') {
            const ops = [{ type: 'scene.content.replace', payload: {
              sceneId: scene.id, expectedActiveSceneId: scene.id, expectedSceneEvents: before.sceneEvents,
              expectedAttackAreas: scene.attackAreas || [], sceneEvents: next.sceneEvents,
            } }];
            for (const fallen of fallenTokens) {
              const updated = updatedTokens.find((t) => String(t?.id) === String(fallen.tokenId));
              if (updated) {
                ops.push({ type: 'token.upsert', payload: {
                  sceneId: scene.id, token: clone(updated),
                } });
              }
            }
            await api.world.performOperations(ops, { source: 'scene-area:damage', render: true });
          } else {
            await Promise.resolve(api.commitState(next, { source: 'scene-area:damage', render: true }));
          }
          preview = null;
          refreshAreas();
          render();
          api.emit?.('scene:damage', clone({ ...event, fallenTokens }));
          if (fallenTokens.length) api.emit?.('scene:tokens-fallen', clone(fallenTokens));
          status(fallenTokens.length ? `场景破坏已应用，${fallenTokens.length} 个棋子坠落下层` : '场景破坏已应用');
          return true;
        } catch (error) {
          showOperationError(error, '场景破坏未应用');
          throw error;
        }
      }

      async function removeArea(areaId) {
        const next = areas().filter(area => String(area.id) !== String(areaId));
        if (next.length === areas().length) return false;
        if (String(selectedAreaId) === String(areaId)) selectedAreaId = next[0]?.id || null;
        preview = null;
        await commitAreas(next, 'scene-area:delete');
        render();
        return true;
      }

      panel?.addEventListener('click', event => {
        const newButton = event.target.closest?.('[data-new-area-shape]');
        if (newButton) { void beginPlacement(newButton.dataset.newAreaShape); return; }
        const selectButton = event.target.closest?.('[data-select-area]');
        if (selectButton) { selectedAreaId = selectButton.dataset.selectArea; preview = null; render(); return; }
        const action = event.target.closest?.('[data-area-action]');
        if (!action) return;
        const areaId = action.dataset.areaId;
        if (action.dataset.areaAction === 'preview') void previewArea(areaId).catch(error => showOperationError(error, '破坏预览失败'));
        else if (action.dataset.areaAction === 'apply') void applyArea(areaId).catch(() => {});
        else if (action.dataset.areaAction === 'destructionMode') {
          const mode = action.dataset.mode || 'progressive';
          void patchArea(areaId, {
            destructionEnabled: mode !== 'none',
            destructionMode: mode === 'none' ? 'progressive' : mode,
            ...(mode === 'to_rubble' ? { craterEnabled: false } : {}),
            ...(mode === 'obliterate' ? { craterEnabled: true, severeDamage: true } : {}),
          }).catch(() => {});
        }
        else if (action.dataset.areaAction === 'delete') void removeArea(areaId).catch(() => {});
        else if (action.dataset.areaAction === 'duplicate') {
          const source = areas().find(area => String(area.id) === String(areaId));
          if (!source) return;
          const copy = clone(source); copy.id = uid('area'); copy.name = `${source.name || '范围'} 副本`.slice(0, 80); copy.anchor = { type: 'free', markerId: null };
          const origin = resolvedOrigin(source); copy.origin = { x: origin.x + 20, y: origin.y + 20 };
          const next = [...clone(areas()), copy]; selectedAreaId = copy.id; preview = null;
          void commitAreas(next, 'scene-area:duplicate').then(render).catch(() => {});
        }
      });

      panel?.addEventListener('change', event => {
        const area = selected();
        if (!area) return;
        const target = event.target;
        if (!target.name) return;
        if (target.name === 'anchor') {
          const [type, value] = String(target.value || '').split(':');
          const anchor = type === 'token' ? { type: 'token', tokenId: value }
            : type === 'marker' ? { type: 'marker', markerId: value }
              : { type: 'free', markerId: null };
          // Resolve the new binding rather than the previous one so the stored
          // fallback origin immediately matches the selected Token/Marker.
          void patchArea(area.id, { anchor, origin: resolvedOrigin({ ...area, anchor }) }).catch(() => {});
          return;
        }
        if (['visible', 'destructionEnabled', 'severeDamage', 'craterEnabled'].includes(target.name)) {
          void patchArea(area.id, { [target.name]: target.checked }).catch(() => {});
          return;
        }
        if (target.name === 'damageType') {
          void patchArea(area.id, { damageType: target.value || undefined }).catch(() => {});
          return;
        }
        const distanceFields = ['radius', 'range', 'length', 'width'];
        if (distanceFields.includes(target.name)) {
          const value = Number(target.value);
          if (Number.isFinite(value) && value > 0) {
            const unit = resolveActiveDistanceUnit(api);
            const scale = Number(api.mapPackage?.metersPerUnit || 1);
            const mapUnits = convertDisplayToMeters(value, unit) / (scale || 1);
            void patchArea(area.id, { [target.name]: Number(mapUnits.toFixed(4)) }).catch(() => {});
          }
          return;
        }
        const numeric = ['angleDeg', 'headingDeg', 'opacity'];
        if (numeric.includes(target.name)) {
          const value = Number(target.value);
          if (Number.isFinite(value)) void patchArea(area.id, { [target.name]: value }).catch(() => {});
          return;
        }
        if (target.name === 'damageFloorMode') {
          const mode = String(target.value || 'auto');
          const patch = { damageFloorMode: mode };
          if (mode === 'custom' && !Array.isArray(area.zRange)) patch.zRange = [0, 9];
          void patchArea(area.id, patch).catch(() => {});
          return;
        }
        if (target.name === 'zMin' || target.name === 'zMax') {
          const value = Number(target.value);
          if (Number.isFinite(value)) {
            const cur = Array.isArray(area.zRange) && area.zRange.length === 2 ? [...area.zRange] : [0, 9];
            if (target.name === 'zMin') cur[0] = value;
            else cur[1] = value;
            void patchArea(area.id, { zRange: cur[0] <= cur[1] ? cur : [cur[1], cur[0]] }).catch(() => {});
          }
          return;
        }
        if (target.name === 'name') void patchArea(area.id, { name: String(target.value || '').trim().slice(0, 80) || area.name }).catch(() => {});
      });

      const mapClick = event => {
        if (api.getTool?.() !== 'aoe' || !placingShape) return;
        const point = { x: Number(event.latlng.lng), y: Number(api.mapPackage.height - event.latlng.lat) };
        if (point.x < 0 || point.y < 0 || point.x > api.mapPackage.width || point.y > api.mapPackage.height) return;
        const next = clone(areas());
        const area = defaultArea(placingShape, point, next.length);
        next.push(area);
        selectedAreaId = area.id;
        placingShape = null;
        void commitAreas(next, 'scene-area:create').then(() => {
          api.setTool?.('pan');
          render();
          status('范围已放置');
          api.emit?.('area:create', clone(area));
        }).catch(() => {});
      };
      api.map.on('click', mapClick);

      function cancelPlacement() {
        if (!placingShape) return;
        placingShape = null;
        api.setTool?.('pan');
        renderPanel();
        status('范围放置已取消');
      }
      const keydown = event => {
        if (event.key === 'Escape') cancelPlacement();
      };
      documentNode.addEventListener('keydown', keydown);

      for (const name of ['state:commit', 'state:import', 'scene:activate', 'measurement:unit-change', 'state:patch']) {
        off.push(api.on?.(name, event => { refreshAreas(event); render(); }));
      }
      for (const name of ['scene:switch-starting', 'scene:reset-starting']) {
        off.push(api.on?.(name, () => {
          placingShape = null; preview = null; selectedAreaId = null;
          if (api.getTool?.() === 'aoe') api.setTool?.('pan');
          render();
        }));
      }
      for (const name of ['token:move', 'token:delete', 'marker:move', 'marker:delete']) {
        const kind = name.startsWith('token') ? 'token' : 'marker';
        off.push(api.on?.(name, event => {
          const targetId = String(event?.detail?.tokenId || event?.detail?.markerId || event?.detail?.id || '');
          if (targetId && areas().some(area => area.anchor?.type === kind
            && String(area.anchor?.[`${kind}Id`] || '') === targetId)) render();
        }));
      }
      off.push(api.on?.('scene:content-change', event => {
        if (event.detail?.types?.some(type => ['AttackArea', 'Marker'].includes(type))) { refreshAreas(); render(); }
      }));
      off.push(api.on?.('app:destroy', () => {
        destroyed = true;
        api.map.off('click', mapClick);
        documentNode.removeEventListener('keydown', keydown);
        layer.clearLayers();
        api.map.removeLayer?.(layer);
        off.splice(0).forEach(dispose => dispose?.());
      }));

      api.sceneAreas = Object.freeze({
        canonicalTokenAnchors: true,
        pendingShape: () => placingShape,
        cancelPlacement() { placingShape = null; },
        resolvedList: () => areas().filter(area => area.visible !== false).map(resolvedArea),
        newDraft(shape, point) { return defaultArea(shape, point, areas().length); },
        previewDraft(area, fields) { return buildAttackDraft(area, api.mapPackage, fields); },
        async undoSceneEvent(sceneId) {
          const scene = activeScene(api.getState());
          if (!scene || scene.id !== sceneId || api.world.isSceneTransitionPending?.()) throw new Error('场景已切换');
          const next = undoLastSceneEvent(scene);
          if (next === scene) return false;
          await api.world.performOperations([{ type: 'scene.content.replace', payload: {
            sceneId, expectedActiveSceneId: sceneId, expectedSceneEvents: scene.sceneEvents, sceneEvents: next.sceneEvents,
          } }], { source: 'scene-area:undo', render: true });
          api.emit?.('scene:undo', null);
          return true;
        },
        async commitDraft(sceneId, draft) {
          const scene = activeScene(api.getState());
          if (!scene || scene.id !== sceneId || api.world.isSceneTransitionPending?.()) throw new Error('场景已切换');
          const operation = buildAttackOperation(scene, draft, api.mapPackage);
          await api.world.performOperations([operation], { source: 'scene-area:damage', render: true });
          selectedAreaId = draft.area.id;
          placingShape = null;
          refreshAreas();
          render();
          api.emit?.('scene:damage', clone(operation.payload.sceneEvents.at(-1)));
        },
        beginPlacement,
        preview: previewArea,
        apply: applyArea,
        update: patchArea,
        select(areaId) { selectedAreaId = areaId; preview = null; render(); return selected(); },
        list() { return clone(areas()); },
        getSelected() { return clone(selected()); },
        render,
      });
      render();
    },
  });
}
