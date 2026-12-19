import L from 'leaflet';
import {
  attackAreaToPolygon,
  distanceMeters,
  latLngToWorld,
  pointInPolygon,
  worldToLatLng,
} from '../../engine/geometry.js';
import { createDamagePreview } from '../../engine/state.js';
import { formatDistance, resolveActiveDistanceUnit } from '../../measurement/units.js';
import { addPathDistanceLabel, ensurePathLabelPane, installPathLabelStyles } from '../../path/labels.js';
import { normalizeActionDefinition } from '../model.js';
import { buildActionAreaSnapshot } from '../targeting.js';
import { executeActionPipeline } from '../pipeline.js';
import {
  applyActionResolutionToState,
  buildActionResolutionData,
  formatActionSummaryText,
} from '../resolution.js';
import { installActionUiStyles } from './sheet-panel.js';

const AIM_PANE = 'actionAimPane';

function tokenPoint(token) {
  if (!token || token.placement !== 'map') return null;
  const x = Number(token.x);
  const y = Number(token.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function isSameAlly(casterActor, targetActor, casterToken, targetToken) {
  if (!casterActor || !targetActor) return false;
  if (casterToken && targetToken && String(casterToken.id) === String(targetToken.id)) return true;
  if (casterActor.partyId && targetActor.partyId && String(casterActor.partyId) === String(targetActor.partyId)) return true;
  if (!casterActor.partyId && !targetActor.partyId && casterActor.type === 'pc' && targetActor.type === 'pc') return true;
  return false;
}

function findSavedActionId(api, action, casterActor) {
  const targetId = String(action?.id || '');
  if (!targetId) return null;
  const world = api.getState?.()?.preferences?.worldV2 || null;
  const actorActions = Array.isArray(casterActor?.system?.actions) ? casterActor.system.actions : [];
  const worldActions = Array.isArray(world?.actions) ? world.actions : [];
  const presets = Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [];
  if (actorActions.some(item => String(item?.id) === targetId)) return targetId;
  if (worldActions.some(item => String(item?.id) === targetId)) return targetId;
  if (presets.some(item => String(item?.id) === targetId)) return targetId;
  return null;
}

export function createActionAimingSystem() {
  return Object.freeze({
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      installActionUiStyles(documentNode);
      ensurePathLabelPane(api.map);
      installPathLabelStyles(documentNode);

      let pane = api.map.getPane?.(AIM_PANE);
      if (!pane) pane = api.map.createPane?.(AIM_PANE);
      if (pane) {
        pane.style.zIndex = '560';
        pane.style.pointerEvents = 'none';
      }
      const aimLayer = L.layerGroup([], { pane: AIM_PANE }).addTo(api.map);
      const labelLayer = L.layerGroup([], { pane: 'pathLabelPane' }).addTo(api.map);

      let session = null;
      let hud = null;
      let previousTool = 'pan';

      const status = msg => api.setStatus?.(msg);
      const clearLayers = () => { aimLayer.clearLayers(); labelLayer.clearLayers(); };

      const resolveCaster = (tokenId, actorId) => {
        const token = tokenId ? api.tokens?.get?.(tokenId) : null;
        let actor = null;
        if (token) {
          try { actor = api.tokens?.resolveActor?.(token.id)?.actor || null; } catch {}
        }
        if (!actor && actorId) {
          actor = api.tokens?.getActor?.(actorId) || null;
        }
        return { token, actor };
      };

      const candidateTokens = () => (api.tokens?.list?.() || []).filter(token => token?.placement === 'map' && token.hidden !== true);

      const evaluateAoEPreview = () => {
        if (!session) return { areaSnapshot: null, hitTokens: [], terrainCount: 0 };
        const scale = Math.max(1e-6, Number(api.mapPackage?.metersPerUnit) || 1);
        const areaSnapshot = buildActionAreaSnapshot({
          action: session.action,
          origin: session.origin,
          targetPoint: session.targetPoint,
          headingDeg: session.headingDeg,
          mapPackage: api.mapPackage,
        });
        if (!areaSnapshot) return { areaSnapshot: null, hitTokens: [], terrainCount: 0 };
        let polygon = null;
        try { polygon = attackAreaToPolygon(areaSnapshot); } catch { polygon = null; }
        const hitTokens = polygon ? candidateTokens().filter(token => {
          const point = tokenPoint(token);
          if (!point || !pointInPolygon(point, polygon)) return false;
          const isSelf = session.casterToken && String(token.id) === String(session.casterToken.id);
          if (isSelf) return session.action.targeting.includeSelf === true;
          if (!session.action.targeting.includeAllies && session.casterActor) {
            let targetActor = null;
            try { targetActor = api.tokens?.resolveActor?.(token.id)?.actor || null; } catch {}
            if (isSameAlly(session.casterActor, targetActor, session.casterToken, token)) return false;
          }
          return true;
        }) : [];

        let terrainCount = 0;
        if (session.action.terrain?.enabled && Array.isArray(api.mapPackage?.features)) {
          try {
            const preview = createDamagePreview(
              { ...areaSnapshot, destructionEnabled: true },
              api.mapPackage.features,
              areaSnapshot.destructionTargets || null,
              api.mapPackage,
            );
            terrainCount = preview.featureIds?.length || 0;
          } catch {
            terrainCount = 0;
          }
        }
        return { areaSnapshot, polygon, hitTokens, terrainCount, scale };
      };

      const renderHud = () => {
        if (!session) {
          hud?.remove();
          hud = null;
          return;
        }
        if (!hud) {
          hud = documentNode.createElement('div');
          hud.className = 'rpg-aim-hud';
          hud.setAttribute('role', 'region');
          hud.setAttribute('aria-label', '技能施放瞄准栏');
          documentNode.body.append(hud);
          hud.addEventListener('click', event => {
            if (event.target.closest('[data-aim-cancel]')) {
              cancel();
            } else if (event.target.closest('[data-aim-confirm]')) {
              void confirmCast();
            }
          });
        }
        const unit = resolveActiveDistanceUnit(api);
        const mode = session.action.targeting.mode;
        const name = session.action.name;
        const rangeText = session.action.rangeMeters > 0
          ? formatDistance(session.action.rangeMeters, unit, { showKm: false })
          : '触及';

        let detail = '';
        let canConfirm = true;
        if (mode === 'self') {
          detail = '目标：施放者自身';
        } else if (mode === 'single' || mode === 'multi') {
          const count = session.selectedTargetIds.size;
          const maxLabel = mode === 'single' ? '/1' : (session.action.targeting.maxTargets ? `/${session.action.targeting.maxTargets}` : '');
          detail = `射程 ${rangeText} · 点击高亮棋子选择目标（已选 ${count}${maxLabel}）`;
          canConfirm = count > 0;
        } else {
          const { hitTokens, terrainCount } = evaluateAoEPreview();
          const sizeText = formatDistance(session.action.targeting.sizeMeters || 0, unit, { showKm: false });
          const lockText = session.locked ? '已定锚（可滚轮旋转或点击重定位）' : '移动鼠标瞄准，点击地图定锚';
          const terrainText = session.action.terrain?.enabled ? ` · 预计波及 ${terrainCount} 处地物` : '';
          detail = `${lockText} · 范围 ${sizeText} · 命中 ${hitTokens.length} 个目标${terrainText}`;
          canConfirm = session.locked || mode === 'circle' || Boolean(session.targetPoint);
        }

        hud.replaceChildren();
        const title = documentNode.createElement('strong');
        title.textContent = `【${name}】`;
        const textSpan = documentNode.createElement('span');
        textSpan.textContent = detail;
        const confirmBtn = documentNode.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'small-button primary';
        confirmBtn.dataset.aimConfirm = 'true';
        confirmBtn.textContent = '确认施放';
        confirmBtn.disabled = !canConfirm || session.submitting;
        const cancelBtn = documentNode.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'small-button';
        cancelBtn.dataset.aimCancel = 'true';
        cancelBtn.textContent = '取消 (Esc)';
        hud.append(title, textSpan, confirmBtn, cancelBtn);
      };

      const renderOverlays = () => {
        clearLayers();
        if (!session) return;
        const scale = Math.max(1e-6, Number(api.mapPackage?.metersPerUnit) || 1);
        const unit = resolveActiveDistanceUnit(api);
        const mode = session.action.targeting.mode;

        if (session.origin && session.action.rangeMeters > 0 && mode !== 'self') {
          const rangeUnits = session.action.rangeMeters / scale;
          const rangeRing = attackAreaToPolygon({
            shape: 'circle',
            origin: session.origin,
            radius: rangeUnits,
          });
          L.polygon(rangeRing.map(([x, y]) => worldToLatLng({ x, y }, api.mapPackage.height)), {
            pane: AIM_PANE,
            color: '#087e85',
            weight: 1.5,
            dashArray: '6 6',
            fillOpacity: 0.04,
            interactive: false,
          }).addTo(aimLayer);
          addPathDistanceLabel(
            labelLayer,
            api.mapPackage,
            { x: session.origin.x, y: session.origin.y - rangeUnits },
            `射程 ${formatDistance(session.action.rangeMeters, unit, { showKm: false })}`,
          );
        }

        if (mode === 'single' || mode === 'multi') {
          for (const token of candidateTokens()) {
            const point = tokenPoint(token);
            if (!point) continue;
            const inRange = !session.action.rangeMeters || !session.origin
              || distanceMeters(session.origin, point, scale) <= session.action.rangeMeters + 1e-6;
            const selected = session.selectedTargetIds.has(String(token.id));
            if (!inRange && !selected) continue;
            L.circleMarker(worldToLatLng(point, api.mapPackage.height), {
              pane: AIM_PANE,
              radius: selected ? 18 : 14,
              color: selected ? '#d63d32' : '#087e85',
              weight: selected ? 3 : 2,
              fillColor: selected ? '#d63d32' : '#087e85',
              fillOpacity: selected ? 0.25 : 0.08,
              interactive: false,
            }).addTo(aimLayer);
          }
        } else if (['circle', 'cone', 'line', 'rect'].includes(mode)) {
          const { polygon, hitTokens } = evaluateAoEPreview();
          if (polygon && polygon.length >= 3) {
            L.polygon(polygon.map(([x, y]) => worldToLatLng({ x, y }, api.mapPackage.height)), {
              pane: AIM_PANE,
              color: session.locked ? '#d63d32' : '#e48a28',
              weight: session.locked ? 3 : 2,
              fillColor: session.locked ? '#d63d32' : '#e48a28',
              fillOpacity: 0.22,
              dashArray: session.locked ? null : '8 6',
              interactive: false,
            }).addTo(aimLayer);
          }
          for (const token of hitTokens) {
            const point = tokenPoint(token);
            if (!point) continue;
            L.circleMarker(worldToLatLng(point, api.mapPackage.height), {
              pane: AIM_PANE,
              radius: 17,
              color: '#d63d32',
              weight: 3,
              fillColor: '#d63d32',
              fillOpacity: 0.24,
              interactive: false,
            }).addTo(aimLayer);
          }
        }
        renderHud();
      };

      const cancel = (message = '已取消施放') => {
        if (!session) return false;
        session = null;
        clearLayers();
        renderHud();
        if (api.getTool?.() === 'action-aim') api.setTool?.(previousTool || 'pan');
        if (message) status(message);
        return true;
      };

      const confirmCast = async () => {
        if (!session || session.submitting) return false;
        const active = session;
        active.submitting = true;
        renderHud();
        const mode = active.action.targeting.mode;
        const targetIds = mode === 'self'
          ? (active.casterToken ? [String(active.casterToken.id)] : [])
          : (mode === 'single' || mode === 'multi')
            ? [...active.selectedTargetIds]
            : [];

        const savedId = findSavedActionId(api, active.action, active.casterActor);
        const multiplayer = api.multiplayer?.getStatus?.();
        try {
          if (multiplayer?.connected && typeof api.multiplayer?.castAction === 'function') {
            const ack = await api.multiplayer.castAction({
              casterTokenId: active.casterToken ? String(active.casterToken.id) : null,
              ...(savedId ? { actionId: savedId } : { action: active.action }),
              targetIds,
              origin: active.origin,
              targetPoint: active.targetPoint,
              headingDeg: active.headingDeg,
            });
            cancel('');
            if (ack?.status === 'pending') {
              api.chat?.activate?.();
              status(`【${active.action.name}】已生成待审批战报，请在记录栏确认结算`);
            } else {
              status(`【${active.action.name}】已完成结算`);
            }
            return true;
          }

          // 本地离线模式：直接复用同一套 4 段式管线与原子状态提交
          const state = api.getState();
          const world = state?.preferences?.worldV2;
          const scene = world?.scenes?.find(item => String(item?.id) === String(world?.activeSceneId)) || null;
          if (!scene) throw new Error('当前活动场景不存在');
          const actorsById = new Map((world.actors || []).map(actor => [String(actor.id), actor]));
          const pipelineResult = executeActionPipeline({
            action: active.action,
            casterToken: active.casterToken,
            casterActor: active.casterActor,
            origin: active.origin,
            targetPoint: active.targetPoint,
            headingDeg: active.headingDeg,
            explicitTargetIds: targetIds,
            scene,
            actorsById,
            statusDefinitions: world.statusDefinitions || [],
            ruleset: api.ruleset,
            mapPackage: api.mapPackage,
          });
          const resolutionMode = world?.settings?.combatResolutionMode === 'gm-review' ? 'gm-review' : 'auto';
          const resolutionId = `res-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
          const now = new Date().toISOString();
          const pendingData = buildActionResolutionData(pipelineResult, {
            resolutionId,
            status: resolutionMode === 'gm-review' ? 'pending' : 'applied',
            mode: resolutionMode,
          });
          if (resolutionMode === 'auto') {
            const applied = applyActionResolutionToState(state, pendingData, {
              now,
              ruleset: api.ruleset,
              mapPackage: api.mapPackage,
              source: { role: 'offline', authoritativeAction: true },
              resolvedBy: { id: 'offline', name: '本地 GM', role: 'gm' },
            });
            applied.state.preferences.chatSystem = applied.state.preferences.chatSystem || { schemaVersion: 1, messages: [] };
            applied.state.preferences.chatSystem.messages = [
              ...(applied.state.preferences.chatSystem.messages || []),
              {
                id: `msg-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`,
                type: 'combat',
                text: formatActionSummaryText(applied.resolution),
                createdAt: now,
                sender: { id: 'offline', name: '本地 GM', role: 'gm' },
                data: applied.resolution,
              },
            ].slice(-500);
            await Promise.resolve(api.commitState(applied.state, { source: 'action:cast', render: true }));
            api.emit?.('chat:change', { appendedIds: [resolutionId] });
            cancel('');
            status(`【${active.action.name}】已完成本地结算`);
          } else {
            api.chat?.combat?.(formatActionSummaryText(pendingData), pendingData);
            api.chat?.activate?.();
            cancel('');
            status(`【${active.action.name}】已生成待审批战报，请在记录栏确认结算`);
          }
          return true;
        } catch (error) {
          if (session === active) {
            active.submitting = false;
            renderHud();
          }
          const msg = `施放失败：${error?.message || error}`;
          status(msg);
          api.showToast?.(msg, 'error');
          return false;
        }
      };

      const beginCast = ({ action: rawAction, casterTokenId = null, casterActorId = null } = {}) => {
        if (!rawAction) return false;
        if (api.world?.isSceneTransitionPending?.()) return false;
        const action = normalizeActionDefinition(rawAction);
        const resolvedCasterTokenId = casterTokenId || api.selection?.getPrimaryTokenId?.() || null;
        const { token: casterToken, actor: casterActor } = resolveCaster(resolvedCasterTokenId, casterActorId);
        const origin = tokenPoint(casterToken) || {
          x: Number(api.mapPackage?.width || 0) / 2,
          y: Number(api.mapPackage?.height || 0) / 2,
        };
        previousTool = api.getTool?.() || 'pan';
        if (previousTool === 'action-aim') previousTool = 'pan';
        api.setTool?.('action-aim');
        session = {
          action,
          casterToken,
          casterActor,
          origin,
          targetPoint: origin,
          headingDeg: 0,
          locked: action.targeting.mode === 'self',
          selectedTargetIds: new Set(action.targeting.mode === 'self' && casterToken ? [String(casterToken.id)] : []),
          submitting: false,
        };
        renderOverlays();
        status(`正在瞄准【${action.name}】· Esc 取消`);
        return true;
      };

      const onPointerMove = event => {
        if (!session) return;
        const mode = session.action.targeting.mode;
        if (!['circle', 'cone', 'line', 'rect'].includes(mode) || session.locked) return;
        const point = latLngToWorld(api.map.mouseEventToLatLng(event), api.mapPackage.height);
        session.targetPoint = point;
        if (mode !== 'circle' && session.origin) {
          const dx = point.x - session.origin.x;
          const dy = point.y - session.origin.y;
          if (Math.hypot(dx, dy) > 1e-4) {
            session.headingDeg = (((Math.atan2(dx, -dy) * 180) / Math.PI) % 360 + 360) % 360;
          }
        }
        renderOverlays();
      };

      const onPointerDown = event => {
        if (!session || event.button !== 0) return;
        if (event.target?.closest?.('.rpg-aim-hud,.leaflet-control,.rpg-action-modal-backdrop,.entity-sheet')) return;
        const mode = session.action.targeting.mode;
        if (mode === 'self') return;
        event.preventDefault();
        event.stopImmediatePropagation();

        if (mode === 'single' || mode === 'multi') {
          const tokenId = event.target?.closest?.('[data-token-id]')?.dataset?.tokenId
            || event.target?.closest?.('.rpg-token-v2')?.querySelector?.('[data-token-id]')?.dataset?.tokenId
            || null;
          let pickedId = tokenId;
          if (!pickedId) {
            const clickPt = latLngToWorld(api.map.mouseEventToLatLng(event), api.mapPackage.height);
            const nearest = candidateTokens()
              .map(token => ({ token, dist: Math.hypot(Number(token.x) - clickPt.x, Number(token.y) - clickPt.y) }))
              .sort((a, b) => a.dist - b.dist)[0];
            if (nearest && nearest.dist <= Math.max(1.5, Number(nearest.token.diameterMeters || 1))) {
              pickedId = String(nearest.token.id);
            }
          }
          if (!pickedId) return;
          if (mode === 'single') {
            session.selectedTargetIds.clear();
            session.selectedTargetIds.add(String(pickedId));
          } else if (session.selectedTargetIds.has(String(pickedId))) {
            session.selectedTargetIds.delete(String(pickedId));
          } else if (!session.action.targeting.maxTargets || session.selectedTargetIds.size < session.action.targeting.maxTargets) {
            session.selectedTargetIds.add(String(pickedId));
          }
          renderOverlays();
          return;
        }

        // AoE 模式点击定锚 / 再次点击重定位
        const clickPt = latLngToWorld(api.map.mouseEventToLatLng(event), api.mapPackage.height);
        session.targetPoint = clickPt;
        if (mode !== 'circle' && session.origin) {
          const dx = clickPt.x - session.origin.x;
          const dy = clickPt.y - session.origin.y;
          if (Math.hypot(dx, dy) > 1e-4) {
            session.headingDeg = (((Math.atan2(dx, -dy) * 180) / Math.PI) % 360 + 360) % 360;
          }
        }
        session.locked = !session.locked;
        renderOverlays();
      };

      const onWheel = event => {
        if (!session) return;
        const mode = session.action.targeting.mode;
        if (!['cone', 'line', 'rect'].includes(mode)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const delta = event.deltaY > 0 ? 15 : -15;
        session.headingDeg = ((session.headingDeg + delta) % 360 + 360) % 360;
        renderOverlays();
      };

      const onContextMenu = event => {
        if (!session) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
      };

      const onKeydown = event => {
        if (!session) return;
        if (event.target?.closest?.('input,textarea,select,[contenteditable="true"]')) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          cancel();
        } else if (event.key === 'Enter' && session.action.targeting.mode === 'self') {
          event.preventDefault();
          void confirmCast();
        }
      };

      mapElement.addEventListener('pointermove', onPointerMove, true);
      mapElement.addEventListener('pointerdown', onPointerDown, true);
      mapElement.addEventListener('wheel', onWheel, { passive: false, capture: true });
      mapElement.addEventListener('contextmenu', onContextMenu, true);
      windowNode.addEventListener('keydown', onKeydown, true);

      const off = [
        api.on?.('tool:change', event => {
          if (session && event.detail?.tool !== 'action-aim') cancel('');
        }),
        api.on?.('measurement:unit-change', () => { if (session) renderOverlays(); }),
        api.on?.('scene:activate', () => cancel('')),
        api.on?.('app:destroy', () => {
          cancel('');
          mapElement.removeEventListener('pointermove', onPointerMove, true);
          mapElement.removeEventListener('pointerdown', onPointerDown, true);
          mapElement.removeEventListener('wheel', onWheel, { capture: true });
          mapElement.removeEventListener('contextmenu', onContextMenu, true);
          windowNode.removeEventListener('keydown', onKeydown, true);
          aimLayer.clearLayers();
          labelLayer.clearLayers();
          api.map.removeLayer?.(aimLayer);
          api.map.removeLayer?.(labelLayer);
          off.splice(0).forEach(dispose => dispose?.());
        }),
      ];

      api.actions = Object.freeze({
        beginCast,
        cancel,
        isAiming: () => Boolean(session),
        getSession: () => session ? { actionId: session.action.id, mode: session.action.targeting.mode, locked: session.locked } : null,
      });
    },
  });
}
