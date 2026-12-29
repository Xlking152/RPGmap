import L from 'leaflet';
import { attackAreaToPolygon, worldToLatLng } from '../engine/geometry.js';
import { undoLastSceneEvent } from '../engine/state.js';
import { playableFloors } from '../engine/support.js';
import { resolveAreaGeometry } from './area-impact.js';
import { previewSceneArea } from './area-resolution.js';
import { parseDiceExpression } from '../dice/parser.js';
import { readRuntimeState } from '../engine/state-access.js';
import {
  convertDisplayToMeters,
  convertMetersForDisplay,
  formatDistance,
  resolveActiveDistanceUnit,
} from '../measurement/units.js';
import { buildAttackDraft, buildAttackOperation } from './area-draft.js';
import { installEnvironmentEditor } from './environment-editor.js';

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
function defaultArea(shape, origin, index, map) {
  const size = convertDisplayToMeters(10, 'ft') / (map.metersPerUnit || 1);
  return {
    id: uid('area'),
    name: shape === 'circle' ? '圆形范围' : shape === 'sector' ? '扇形范围' : '矩形范围',
    shape,
    origin: { x: Number(origin.x), y: Number(origin.y) },
    anchor: { type: 'free', markerId: null },
    radius: size,
    range: size,
    angleDeg: 60,
    length: size,
    width: size,
    headingDeg: 0,
    color: AREA_COLORS[index % AREA_COLORS.length],
    opacity: 0.18,
    visible: true,
    destructionEnabled: false,
    destructionMode: 'progressive',
    destructionVersion: 2, destructionLayers: 1,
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
      const polygons = new Map();
      let selectedAreaId = null;
      let placingShape = null;
      let preview = null;
      let applying = false;
      let damageAreaId = null;
      let formula = '1d6';
      const canDamage = () => {
        const caps = api.multiplayer?.getCapabilities?.() || api.multiplayer?.getStatus?.();
        return !caps?.connected || caps.role === 'gm';
      };
      function clearPreview() {
        if (!preview) return;
        preview = null;
        api.emit?.('scene:preview', null);
      }
      let destroyed = false;
      const off = [];
      const initialState = readRuntimeState(api);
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
        const state = event?.detail?.state || readRuntimeState(api);
        const scene = activeScene(state);
        cachedAreas = clone(scene?.attackAreas || state?.attackAreas || []);
        cachedMarkers = clone(scene?.markers || state?.markers || []);
      };
      const selected = () => placingShape ? null : areas().find(area => String(area.id) === String(selectedAreaId)) || null;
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
        clearPreview();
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
        const visible = new Set();
        const unit = resolveActiveDistanceUnit(api);
        for (const area of areas()) {
          if (area.visible === false) continue;
          const resolved = resolvedArea(area);
          const key = JSON.stringify([resolved, unit, String(area.id) === String(selectedAreaId)]);
          const previous = polygons.get(area.id);
          if (previous?.key === key) { visible.add(area.id); continue; }
          let points;
          try { points = attackAreaToPolygon(resolved); }
          catch { continue; }
          if (previous) layer.removeLayer?.(previous.polygon);
          visible.add(area.id);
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
          polygons.set(area.id, { key, polygon });
          const sizeLabel = areaSizeSummary(area);
          const tooltipText = sizeLabel ? `${area.name || area.id} · ${sizeLabel}` : (area.name || area.id);
          polygon.bindTooltip(tooltipText, { sticky: true, className: 'marker-tooltip' });
          polygon.on('click', event => {
            // During placement let the click reach the map, including over other templates.
            if (placingShape) return;
            L.DomEvent.stopPropagation(event.originalEvent);
            selectedAreaId = area.id;
            api.setTool?.('aoe');
            clearPreview();
            api.setActivePanel?.('areas');
            render();
          });
        }
        for (const [id, item] of polygons) if (!visible.has(id)) {
          layer.removeLayer?.(item.polygon);
          polygons.delete(id);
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

      function floorLimit(area) {
        const map = api.mapPackage;
        const floors = playableFloors(map);
        const resolved = resolveAreaGeometry(activeScene(readRuntimeState(api)) || {}, map, area, api.floors?.getActiveFloorId?.());
        return Math.max(1, floors.findIndex(f => f.id === resolved.sourceFloorId) + 1);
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
          zField.append(createElement(documentNode, 'span', '', '伤害作用范围'));
          const zSelect = documentNode.createElement('select');
          zSelect.name = 'damageFloorMode';
          const modes = [
            ['auto', '自动 · 可穿过已有或本次产生的洞口'],
            ['local', '仅起点楼层'],
            ['all', '强制贯通所有楼层'],
            ...playableFloors(api.mapPackage).map(f => [f.id, '仅' + (f.label || f.name || f.id)]),
            ['custom', '指定高度区间 · 受楼板阻挡'],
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
          ...(canDamage() ? [['tokenDamage', '造成棋子伤害']] : []),
        ]) {
          const chip = createElement(documentNode, 'label', 'check-chip');
          const input = documentNode.createElement('input');
          input.type = 'checkbox'; input.name = key; input.checked = key === 'visible' ? area.visible !== false : damageAreaId === area.id;
          chip.append(input, documentNode.createTextNode(label));
          checks.append(chip);
        }
        section.append(checks);

        const modeRow = createElement(documentNode, 'div', 'button-row');
        const activeMode = area.destructionEnabled ? (area.destructionMode || 'progressive') : 'none';
        for (const [mode, label] of [
          ['none', '无破坏'], ['progressive', '破坏 X 层'], ['to_rubble', '炸成废墟'], ['obliterate', '完全摧毁'],
        ]) {
          const btn = createElement(documentNode, 'button', `small-button${activeMode === mode ? ' primary' : ''}`, label);
          btn.type = 'button'; btn.dataset.areaAction = 'destructionMode'; btn.dataset.areaId = area.id; btn.dataset.mode = mode;
          btn.setAttribute?.('aria-pressed', activeMode === mode ? 'true' : 'false');
          modeRow.append(btn);
        }
        section.append(modeRow);
        if (activeMode === 'progressive') {
          const limit = floorLimit(area);
          section.append(inputRow('向下破坏层数（最多 ' + limit + ' 层）', 'destructionLayers',
            area.destructionLayers || 1, { min:1, max:limit, step:1 }));
        }
        if (activeMode === 'obliterate') {
          section.append(inputRow('已有坑洞再加深（' + unitName + '）', 'deepenMeters',
            Number(convertMetersForDisplay(area.deepenMeters ?? 0, unit).toFixed(3)), { min:0, step:'any' }));
          section.append(createElement(documentNode, 'p', 'preview-summary', '首次坑深为 0，仅在已有坑洞的重叠处加深。'));
        }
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
        if (activeMode !== 'none') section.append(dtField);
        if (damageAreaId === area.id && canDamage()) {
          const row = inputRow('伤害数值或骰式（全体共用一次结果）', 'damageFormula', formula, { type: 'text' });
          section.append(row);
        }

        const actions = createElement(documentNode, 'div', 'button-row');
        for (const [action, label, className] of [
          ['preview', preview ? '取消预览' : '预览影响', 'primary'], ['apply', applying ? '结算中…' : '确认应用', 'danger'], ['duplicate', '复制', ''], ['delete', '删除', 'danger'],
        ]) {
          const button = createElement(documentNode, 'button', `small-button ${className}`.trim(), label);
          button.type = 'button'; button.dataset.areaAction = action; button.dataset.areaId = area.id;
          if (action === 'apply') button.disabled = applying || !canDamage() || preview?.areaId !== area.id
            || !(preview.event || preview.selected?.length);
          actions.append(button);
        }
        const previous = lastAction();
        if (canDamage() && previous) {
          const undo = createElement(documentNode, 'button', 'small-button', '撤销范围结算');
          undo.type = 'button';
          undo.addEventListener('click', () => void undoArea(previous).catch(e => showOperationError(e, '撤销失败')));
          actions.append(undo);
        }
        section.append(actions);
        if (preview?.areaId === area.id) {
          const hits = [...preview.objectIds, ...preview.clipHits.map(hit => hit.featureId)];
          const event = preview.event;
          const outcome = event?.destructionTier === 'L1' ? '废墟 · 困难地形'
            : event?.destructionTier === 'L0' ? '坑洞 · 困难地形'
            : event?.floorSlabHits?.length ? '露出 ' + (playableFloors(api.mapPackage).find(f => f.id === event.floorSlabHits[0].createsDropTo)?.name || event.floorSlabHits[0].createsDropTo) : '';
          const summary = createElement(documentNode, 'p', 'preview-summary',
            ['预计影响 ' + (hits.length + (event?.shapeIds?.length || 0)) + ' 个地物', outcome,
              preview.fallenTokens.length ? preview.fallenTokens.length + ' 人下落，伤害由 GM 计算' : ''].filter(Boolean).join(' · '));
          summary.setAttribute?.('role', 'status');
          section.append(summary);
          if (preview.selected) {
            const list = createElement(documentNode, 'div', 'category-grid');
            section.append(createElement(documentNode, 'p', 'preview-summary', '已选 ' + preview.selected.length + ' / ' + preview.targetIds.length + ' 个目标 · ' + formula));
            for (const id of preview.targetIds) {
              const chip = createElement(documentNode, 'label', 'check-chip');
              const input = documentNode.createElement('input');
              input.type = 'checkbox'; input.name = 'damageTarget'; input.value = id;
              input.checked = preview.selected.includes(id);
              chip.append(input, documentNode.createTextNode(actorName(api.tokens?.get?.(id) || { id }) +
                (preview.review?.includes(id) ? ' · 新破口，GM 确认波及后勾选' : '')));
              list.append(chip);
            }
            section.append(list);
          }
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
        clearPreview();
        api.setActivePanel?.('areas');
        status('点击地图内设置起点，按 Esc 取消');
        renderPanel();
        api.sceneAreaHandles?.render?.();
        return true;
      }

      function lastAction() {
        const state = readRuntimeState(api);
        const scene = activeScene(state);
        return scene && state.preferences.chatSystem?.messages?.findLast(m => m.data?.status === 'applied'
          && m.data.undoSnapshot?.areaSceneId === scene.id)?.data;
      }

      async function undoArea(data) {
        clearPreview();
        await api.world.performOperations([{ type: 'scene.area.undo', payload: {
          sceneId: data.undoSnapshot.areaSceneId, resolutionId: data.resolutionId,
        } }], { source: 'scene-area:undo', render: true });
        api.emit?.('scene:undo', null);
        render();
        return true;
      }

      function simulate(area, state) {
        return previewSceneArea(activeScene(state) || state, api.mapPackage, area, api.floors?.getActiveFloorId?.());
      }

      async function previewArea(areaId = selectedAreaId) {
        if (destroyed || applying || api.world?.isSceneTransitionPending?.()) return null;
        refreshAreas();
        const area = areas().find(item => String(item.id) === String(areaId));
        if (!area) return null;
        const damage = area.id === damageAreaId && canDamage();
        if (damage) parseDiceExpression(formula);
        preview = simulate(area, readRuntimeState(api));
        if (damage) preview.selected = preview.targetIds.filter(id => !preview.review?.includes(id));
        preview.resolutionId = uid('area');
        renderPanel();
        api.emit?.('scene:preview', clone(preview));
        return preview;
      }

      async function applyArea(areaId = selectedAreaId) {
        if (applying || !preview || preview.areaId !== areaId) return false;
        const planned = preview;
        applying = true;
        try {
          refreshAreas();
          const area = areas().find(item => item.id === areaId);
          const state = readRuntimeState(api);
          const scene = activeScene(state);
          if (!area || simulate(area, state).guard !== planned.guard) {
            clearPreview();
            status('范围或目标已变化，请重新预览');
            return false;
          }
          const { event, fallenTokens, selected: ids, guard, resolutionId } = planned;
          if (!event && !ids?.length) return false;
          clearPreview();
          renderPanel();
          if (scene && typeof api.world?.performOperations === 'function') {
            const op = ids?.length || fallenTokens.length || area.destructionVersion === 2 || area.destructionMode || api.mapPackage.destructionRules
              ? { type: 'scene.area.resolve', payload: { sceneId: scene.id, areaId, guard, resolutionId,
                  floorId: api.floors?.getActiveFloorId?.(), targetIds: ids || [], formula } }
              : { type: 'scene.content.replace', payload: { sceneId: scene.id, expectedActiveSceneId: scene.id,
                  expectedSceneEvents: scene.sceneEvents || [], expectedAttackAreas: scene.attackAreas || [],
                  sceneEvents: [...(scene.sceneEvents || []), event] } };
            await api.world.performOperations([op], { source: 'scene-area:damage', render: true, requestedOperationId: resolutionId });
          } else if (event && !ids?.length) {
            await api.commitState({ ...state, sceneEvents: [...(state.sceneEvents || []), event] }, { source: 'scene-area:damage', render: true });
          } else throw new Error('需要活动世界才能结算伤害');
          refreshAreas();
          api.emit?.('scene:damage', clone({ ...event, fallenTokens }));
          if (fallenTokens.length) api.emit?.('scene:tokens-fallen', clone(fallenTokens));
          status(ids?.length ? '范围伤害已结算，详见战报' : '场景破坏已应用');
          return true;
        } catch (error) {
          if (selectedAreaId === areaId && !preview) {
            preview = planned;
            api.emit?.('scene:preview', clone(preview));
          }
          showOperationError(error, '场景破坏未应用');
          throw error;
        } finally {
          applying = false;
          render();
        }
      }

      async function removeArea(areaId) {
        const next = areas().filter(area => String(area.id) !== String(areaId));
        if (next.length === areas().length) return false;
        if (String(selectedAreaId) === String(areaId)) selectedAreaId = next[0]?.id || null;
        clearPreview();
        await commitAreas(next, 'scene-area:delete');
        render();
        return true;
      }

      panel?.addEventListener('click', event => {
        const newButton = event.target.closest?.('[data-new-area-shape]');
        if (newButton) { void beginPlacement(newButton.dataset.newAreaShape); return; }
        const selectButton = event.target.closest?.('[data-select-area]');
        if (selectButton) { placingShape = null; api.setTool?.('aoe'); selectedAreaId = selectButton.dataset.selectArea; clearPreview(); render(); return; }
        const action = event.target.closest?.('[data-area-action]');
        if (!action) return;
        const areaId = action.dataset.areaId;
        if (action.dataset.areaAction === 'preview' && preview) { clearPreview(); renderPanel(); }
        else if (action.dataset.areaAction === 'preview') void previewArea(areaId).catch(error => showOperationError(error, '破坏预览失败'));
        else if (action.dataset.areaAction === 'apply') void applyArea(areaId).catch(() => {});
        else if (action.dataset.areaAction === 'destructionMode') {
          const area = selected();
          if (!area || area.id !== areaId) return;
          const mode = action.dataset.mode || 'progressive';
          void patchArea(areaId, {
            destructionEnabled: mode !== 'none',
            destructionMode: mode === 'none' ? 'progressive' : mode,
            destructionVersion: 2, destructionLayers: Math.min(area.destructionLayers || 1, floorLimit(area)),
            craterEnabled: mode === 'obliterate',
            severeDamage: mode === 'obliterate',
          }).catch(() => {});
        }
        else if (action.dataset.areaAction === 'delete') void removeArea(areaId).catch(() => {});
        else if (action.dataset.areaAction === 'duplicate') {
          const source = areas().find(area => String(area.id) === String(areaId));
          if (!source) return;
          const copy = clone(source); copy.id = uid('area'); copy.name = `${source.name || '范围'} 副本`.slice(0, 80); copy.anchor = { type: 'free', markerId: null };
          const origin = resolvedOrigin(source); copy.origin = { x: origin.x + 20, y: origin.y + 20 };
          const next = [...clone(areas()), copy]; selectedAreaId = copy.id; clearPreview();
          void commitAreas(next, 'scene-area:duplicate').then(render).catch(() => {});
        }
      });

      panel?.addEventListener('input', event => {
        if (event.target.name !== 'damageFormula') return;
        formula = event.target.value.trim();
        if (preview) {
          clearPreview();
          const input = event.target;
          renderPanel();
          const next = panel.querySelector('[name=damageFormula]');
          next?.focus();
          next?.setSelectionRange(input.selectionStart, input.selectionEnd);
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
        if (target.name === 'tokenDamage' && canDamage()) {
          damageAreaId = target.checked ? area.id : null;
          clearPreview(); renderPanel(); return;
        }
        if (target.name === 'damageTarget' && preview?.selected && canDamage()) {
          preview.selected = preview.targetIds.filter(id => id === target.value ? target.checked : preview.selected.includes(id));
          renderPanel(); return;
        }
        if (target.name === 'visible') {
          void patchArea(area.id, { [target.name]: target.checked }).catch(() => {});
          return;
        }
        if (target.name === 'destructionLayers' || target.name === 'deepenMeters') {
          const value = Number(target.value);
          const layers = target.name === 'destructionLayers';
          const meters = layers ? 0 : convertDisplayToMeters(value, resolveActiveDistanceUnit(api));
          if (!Number.isFinite(value) || (layers ? (!Number.isInteger(value) || value < 1 || value > floorLimit(area))
              : meters < 0 || meters > 1000)) {
            status(layers ? '请按当前楼层输入有效层数' : '请输入有效的加深距离');
            renderPanel(); return;
          }
          void patchArea(area.id, { [target.name]: layers ? value : meters, destructionVersion: 2 }).catch(() => {});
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
          if (mode !== 'custom' && area.zRange) patch.zRange = null;
          if (area.destructionLayers) patch.destructionLayers = Math.min(area.destructionLayers, floorLimit({ ...area, ...patch }));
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
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y) ||
          point.x < 0 || point.y < 0 || point.x > api.mapPackage.width || point.y > api.mapPackage.height) {
          status('起点超出地图，请在地图内重新点击');
          return;
        }
        const next = clone(areas());
        const area = defaultArea(placingShape, point, next.length, api.mapPackage);
        next.push(area);
        selectedAreaId = area.id;
        placingShape = null;
        void commitAreas(next, 'scene-area:create').then(() => {
          api.setActivePanel?.('areas');
          render();
          status('范围已放置');
          api.emit?.('area:create', clone(area));
        }).catch(() => {});
      };
      api.map.on('click', mapClick);

      function cancelPlacement() {
        if (!placingShape && api.getTool?.() !== 'aoe') return;
        clearPreview();
        placingShape = null;
        api.setTool?.('pan');
        renderPanel();
        api.sceneAreaHandles?.render?.();
        status('范围放置已取消');
      }
      const keydown = event => {
        if (event.key === 'Escape') cancelPlacement();
      };
      documentNode.addEventListener('keydown', keydown);

      for (const name of ['state:commit', 'state:import', 'scene:activate', 'measurement:unit-change', 'multiplayer:capabilities']) {
        off.push(api.on?.(name, event => { refreshAreas(event); render(); }));
      }
      // The editor is sizeable. Avoid rebuilding it on every position patch
      // or floor transition while another sidebar panel is open.
      const refreshEditor = () => {
        if (!api.getActivePanel || api.getActivePanel() === 'areas') renderPanel();
      };
      off.push(api.on?.('ui:panel-change', event => {
        if (event.detail?.panel === 'areas') renderPanel();
      }));
      off.push(api.on?.('floor:change', () => {
        clearPreview();
        refreshEditor();
      }));
      off.push(api.on?.('state:patch', event => {
        const changes = event.detail?.changeSet;
        const { scenes, actors, chat } = changes || {};
        // Anchor moves and scene content changes are dispatched individually.
        // Unrelated patches (e.g. fog and lamps) must not replace focused fields.
        if (changes && !scenes?.activeSceneChanged && !scenes?.upsertIds?.length && !changes.sceneContent?.length) {
          if (selected() && (chat?.appendedIds?.length || chat?.cleared || changes.tokens?.length
            || actors?.length || actors?.upsertIds?.length || actors?.removeIds?.length)) refreshEditor();
          return;
        }
        refreshAreas(event); render();
      }));
      for (const name of ['scene:switch-starting', 'scene:reset-starting']) {
        off.push(api.on?.(name, () => {
          placingShape = null; clearPreview(); selectedAreaId = null;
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
      for (const name of ['tool:change', 'token:move', 'token:property-change', 'token:delete', 'marker:move', 'scene:activate']) {
        off.push(api.on?.(name, () => {
          if (name === 'tool:change' && api.getTool?.() !== 'aoe') api.sceneAreas?.cancelPlacement();
          if (preview) { clearPreview(); renderPanel(); }
        }));
      }
      off.push(api.on?.('scene:content-change', event => {
        if (event.detail?.types?.some(type => ['AttackArea', 'Marker'].includes(type))) { refreshAreas(); render(); }
      }));
      off.push(api.on?.('app:destroy', () => {
        destroyed = true;
        polygons.clear();
        api.map.off('click', mapClick);
        documentNode.removeEventListener('keydown', keydown);
        layer.clearLayers();
        api.map.removeLayer?.(layer);
        off.splice(0).forEach(dispose => dispose?.());
      }));

      api.sceneAreas = Object.freeze({
        canonicalTokenAnchors: true,
        getPreview: () => preview,
        pendingShape: () => placingShape,
        cancelPlacement() {
          if (!placingShape) return;
          placingShape = null;
          renderPanel();
          api.sceneAreaHandles?.render?.();
        },
        resolvedList: () => areas().filter(area => area.visible !== false).map(resolvedArea),
        newDraft(shape, point) { return defaultArea(shape, point, areas().length, api.mapPackage); },
        previewDraft(area, fields) {
          const scene = activeScene(readRuntimeState(api));
          const map = api.mapPackage;
          if (!scene || (!map.floors?.length && !map.destructionRules)) return buildAttackDraft(area, map, fields);
          const resolved = resolveAreaGeometry(scene, map, { ...area, destructionEnabled: true }, api.floors?.getActiveFloorId?.());
          return buildAttackDraft(resolved, map, fields, scene);
        },
        async undoSceneEvent(sceneId) {
          const scene = activeScene(readRuntimeState(api));
          if (!scene || scene.id !== sceneId || api.world.isSceneTransitionPending?.()) throw new Error('场景已切换');
          if(scene.sceneEvents?.at(-1)?.id?.startsWith('cut-env-spell-'))throw Error('请通过施法战报撤销，或在持续区域中管理临时坑。');
          const previous = lastAction();
          if (previous && (!previous.undoSnapshot.terrainEventId || previous.undoSnapshot.terrainEventId === scene.sceneEvents?.at(-1)?.id)) return undoArea(previous);
          const next = undoLastSceneEvent(scene);
          if (next === scene) return false;
          await api.world.performOperations([{ type: 'scene.content.replace', payload: {
            sceneId, expectedActiveSceneId: sceneId, expectedSceneEvents: scene.sceneEvents, sceneEvents: next.sceneEvents,
          } }], { source: 'scene-area:undo', render: true });
          api.emit?.('scene:undo', null);
          return true;
        },
        async commitDraft(sceneId, draft) {
          const scene = activeScene(readRuntimeState(api));
          if (!scene || scene.id !== sceneId || api.world.isSceneTransitionPending?.()) throw new Error('场景已切换');
          let ops, event;
          if (draft.preview.guard) {
            const { area, preview } = draft;
            if (!preview.event || previewSceneArea(scene, api.mapPackage, area, area.sourceFloorId).guard !== preview.guard)
              throw new Error('影响区域已变化或没有可破坏的地物，请重新预览');
            event = preview.event;
            ops = [
              { type: 'scene.content.replace', payload: { sceneId, expectedActiveSceneId: sceneId,
                expectedAttackAreas: scene.attackAreas || [], attackAreas: [...(scene.attackAreas || []), area] } },
              { type: 'scene.area.resolve', payload: { sceneId, areaId: area.id, floorId: area.sourceFloorId,
                guard: preview.guard, resolutionId: uid('area'), targetIds: [] } },
            ];
          } else {
            ops = [buildAttackOperation(scene, draft, api.mapPackage)];
            event = ops[0].payload.sceneEvents.at(-1);
          }
          await api.world.performOperations(ops, { source: 'scene-area:damage', render: true });
          selectedAreaId = draft.area.id;
          placingShape = null;
          refreshAreas();
          render();
          api.emit?.('scene:damage', clone(event));
        },
        beginPlacement,
        preview: previewArea,
        apply: applyArea,
        update: patchArea,
        select(areaId) { placingShape = null; selectedAreaId = areaId; clearPreview(); render(); return selected(); },
        list() { return clone(areas()); },
        getSelected() { return clone(selected()); },
        render,
      });
      installEnvironmentEditor(api);
      render();
    },
  });
}
