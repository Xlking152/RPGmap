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
import { buildActionAreaSnapshot, isAlly, isTargetInActionRange } from '../targeting.js';
import { executeActionPipeline } from '../pipeline.js';
import {
  applyActionResolutionToState,
  buildActionResolutionData,
  consumeCasterResourceInState,
  formatActionSummaryText,
} from '../resolution.js';
import { installActionUiStyles } from './sheet-panel.js';
import { isKeyboardShortcutBlocked } from '../../ui/keyboard-guard.js';
import { renderIconBadge } from '../../ui/icon-badge.js';
import { buildAimConfirmState } from './aim-confirm-state.js';

export { buildAimConfirmState };

const AIM_PANE = 'actionAimPane';

function escapeAimHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function tokenPoint(token) {
  if (!token || token.placement !== 'map') return null;
  const x = Number(token.x);
  const y = Number(token.y);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function isAreaMode(mode) {
  return ['circle', 'cone', 'line', 'rect'].includes(mode);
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
      let suppressClickUntil = 0;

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
            if (isAlly(session.casterActor, targetActor, session.casterToken, token)) return false;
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

      const positionConfirmBar = () => {
        if (!hud) return;
        const mapRect = mapElement?.getBoundingClientRect?.();
        const centerX = mapRect && mapRect.width > 0
          ? Math.round(mapRect.left + mapRect.width / 2)
          : Math.round((windowNode?.innerWidth || 1280) / 2);
        const vh = windowNode?.innerHeight || 720;
        const combatHudEl = documentNode.querySelector?.('[data-combat-hud]');
        const combatHudVisible = combatHudEl && !combatHudEl.hidden && documentNode.body?.dataset?.combatHudCollapsed !== 'true';
        let bottomPx = 24;
        if (combatHudVisible) {
          const hudRect = combatHudEl.getBoundingClientRect?.();
          if (hudRect && hudRect.height > 0 && hudRect.top > vh * 0.35) {
            bottomPx = Math.max(24, Math.min(vh - 72, Math.round(vh - hudRect.top + 14)));
          }
        }
        hud.style.left = `${centerX}px`;
        hud.style.bottom = `${bottomPx}px`;
        hud.style.transform = 'translateX(-50%)';
      };

      const renderHud = () => {
        if (!session) {
          hud?.remove();
          hud = null;
          return;
        }
        if (!hud) {
          hud = documentNode.createElement('div');
          hud.className = 'rpg-aim-hud rpg-aim-confirm-bar';
          hud.setAttribute('role', 'region');
          hud.setAttribute('aria-label', '技能施放确认栏');
          documentNode.body.append(hud);
          hud.addEventListener('click', event => {
            if (event.target.closest('[data-aim-cancel]')) {
              cancel();
            } else if (event.target.closest('[data-aim-toggle-allies]')) {
              if (!session || !isAreaMode(session.action?.targeting?.mode)) return;
              const nextIncludeAllies = session.action.targeting.includeAllies !== true;
              session.action = {
                ...session.action,
                targeting: {
                  ...session.action.targeting,
                  includeAllies: nextIncludeAllies,
                },
              };
              session.allyOverridden = true;
              renderOverlays();
              status(`【${session.action.name}】友伤已${nextIncludeAllies ? '开启（包含友军）' : '关闭（保护友军）'}`);
            } else if (event.target.closest('[data-aim-confirm]')) {
              void confirmCast();
            }
          });
        }
        positionConfirmBar();
        const unit = resolveActiveDistanceUnit(api);
        const mode = session.action.targeting.mode;
        const name = session.action.name;
        const rangeText = session.action.rangeMeters > 0
          ? formatDistance(session.action.rangeMeters, unit, { showKm: false })
          : '触及';

        const selectedTargets = [...session.selectedTargetIds].map(id => {
          const token = api.tokens?.get?.(id) || candidateTokens().find(t => String(t.id) === String(id)) || null;
          const point = tokenPoint(token);
          const isSelf = session.casterToken && String(id) === String(session.casterToken.id);
          const check = (!isSelf && point && session.action.rangeMeters > 0)
            ? isTargetInActionRange({
              origin: session.origin,
              targetPoint: point,
              rangeMeters: session.action.rangeMeters,
              casterToken: session.casterToken,
              targetToken: token,
              mapPackage: api.mapPackage,
            })
            : { inRange: true, effectiveDistanceMeters: 0 };
          return { id, name: token?.name || token?.label || id, inRange: check.inRange };
        });
        const aoe = ['circle', 'cone', 'line', 'rect'].includes(mode)
          ? evaluateAoEPreview()
          : { hitTokens: [], terrainCount: 0 };
        const sizeText = formatDistance(session.action.targeting.sizeMeters || 0, unit, { showKm: false });
        const state = buildAimConfirmState({
          action: session.action,
          mode,
          locked: session.locked,
          selectedTargets,
          hitTokens: aoe.hitTokens,
          terrainCount: aoe.terrainCount,
          rangeText,
          sizeText,
        });

        const allyToggleHtml = isAreaMode(mode)
          ? `<button type="button" class="rpg-aim-ally-toggle${session.action.targeting.includeAllies ? ' is-on' : ' is-off'}" data-aim-toggle-allies="true" aria-pressed="${session.action.targeting.includeAllies ? 'true' : 'false'}" title="点击实时切换是否包含友军">友伤：${session.action.targeting.includeAllies ? '开' : '关'}</button>`
          : '';
        hud.innerHTML = `${renderIconBadge(session.action, { size: 22 })}
          <strong>【${escapeAimHtml(name)}】</strong>
          <span>${escapeAimHtml(state.summary)}</span>
          ${allyToggleHtml}
          <button type="button" class="primary-confirm" data-aim-confirm="true"${!state.canConfirm || session.submitting ? ' disabled' : ''}>${escapeAimHtml(state.confirmLabel)}</button>
          <button type="button" class="secondary-cancel" data-aim-cancel="true">取消（Esc）</button>`;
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

        const addReticleMarker = (token, point, inRange, distMeters) => {
          const label = inRange
            ? `🎯 已锁定：${escapeAimHtml(token.name || token.id)}${distMeters > 0 ? ` · 距离 ${escapeAimHtml(formatDistance(distMeters, unit, { showKm: false }))}` : ''}`
            : `✖ 超出射程`;
          const icon = L.divIcon({
            className: '',
            html: `<div class="rpg-aim-reticle${inRange ? '' : ' is-invalid'}"><div class="rpg-aim-reticle-ring"></div><span class="rpg-aim-reticle-tick tl"></span><span class="rpg-aim-reticle-tick tr"></span><span class="rpg-aim-reticle-tick bl"></span><span class="rpg-aim-reticle-tick br"></span><div class="rpg-aim-lock-label">${label}</div></div>`,
            iconSize: [0, 0],
            iconAnchor: [0, 0],
          });
          L.marker(worldToLatLng(point, api.mapPackage.height), {
            pane: AIM_PANE,
            icon,
            interactive: false,
          }).addTo(aimLayer);
        };

        if (mode === 'single' || mode === 'multi') {
          for (const token of candidateTokens()) {
            const point = tokenPoint(token);
            if (!point) continue;
            const rangeCheck = isTargetInActionRange({
              origin: session.origin,
              targetPoint: point,
              rangeMeters: session.action.rangeMeters,
              casterToken: session.casterToken,
              targetToken: token,
              mapPackage: api.mapPackage,
            });
            const inRange = rangeCheck.inRange;
            const selected = session.selectedTargetIds.has(String(token.id));
            if (!inRange && !selected) continue;
            if (selected) {
              addReticleMarker(token, point, inRange, rangeCheck.effectiveDistanceMeters || 0);
            } else {
              L.circleMarker(worldToLatLng(point, api.mapPackage.height), {
                pane: AIM_PANE,
                radius: 14,
                color: '#087e85',
                weight: 2,
                fillColor: '#087e85',
                fillOpacity: 0.08,
                interactive: false,
              }).addTo(aimLayer);
            }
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
            const dist = session.origin ? distanceMeters(session.origin, point, api.mapPackage) : 0;
            addReticleMarker(token, point, true, dist);
          }
        }
        renderHud();
      };

      const cancel = (message = '已取消施放') => {
        if (!session) return false;
        suppressClickUntil = Date.now() + 250;
        session = null;
        clearLayers();
        renderHud();
        api.emit?.('action:aim-change', { aiming: false });
        if (api.getTool?.() === 'action-aim') api.setTool?.(previousTool || 'pan');
        if (message) status(message);
        return true;
      };

      const executeCastPayload = async ({
        action,
        casterToken,
        casterActor,
        targetIds = [],
        origin = null,
        targetPoint = null,
        headingDeg = 0,
        situationalModifiers = null,
        consumeResource = true,
        forceConsume = false,
        forceInfiniteAmmo = false,
        perShotOverride = null,
        preferInlineAction = false,
      }) => {
        const savedId = preferInlineAction ? null : findSavedActionId(api, action, casterActor);
        const multiplayer = api.multiplayer?.getStatus?.();
        if (multiplayer?.connected && typeof api.multiplayer?.castAction === 'function') {
          const ack = await api.multiplayer.castAction({
            casterTokenId: casterToken ? String(casterToken.id) : null,
            ...(savedId ? { actionId: savedId } : { action }),
            targetIds,
            origin,
            targetPoint,
            headingDeg,
            ...(situationalModifiers ? { situationalModifiers } : {}),
            consumeResource,
            forceConsume,
            ...(forceInfiniteAmmo ? { forceInfiniteAmmo: true } : {}),
            ...(perShotOverride ? { perShotOverride } : {}),
          });
          if (ack?.status === 'pending') {
            api.chat?.activate?.();
            status(`【${action.name}】已生成待审批战报，请在记录栏确认结算`);
          } else {
            status(`【${action.name}】已完成结算`);
          }
          return true;
        }

        // 本地离线模式：直接复用同一套 4 段式管线、资源扣减与原子状态提交
        const state = api.getState();
        const world = state?.preferences?.worldV2;
        const scene = world?.scenes?.find(item => String(item?.id) === String(world?.activeSceneId)) || null;
        if (!scene) throw new Error('当前活动场景不存在');
        let baseState = state;
        let resourceConsumed = null;
        if (consumeResource !== false) {
          const consumed = consumeCasterResourceInState(state, {
            casterTokenId: casterToken ? String(casterToken.id) : null,
            casterActorId: casterActor?.id ? String(casterActor.id) : null,
            action,
            force: forceConsume === true,
            ruleset: api.ruleset,
            perShotOverride,
            forceInfiniteAmmo: forceInfiniteAmmo === true,
          });
          baseState = consumed.state;
          resourceConsumed = consumed.resourceConsumed;
        }
        const actorsById = new Map((world.actors || []).map(actor => [String(actor.id), actor]));
        const pipelineResult = executeActionPipeline({
          action,
          casterToken,
          casterActor,
          origin,
          targetPoint,
          headingDeg,
          explicitTargetIds: targetIds,
          scene,
          actorsById,
          statusDefinitions: world.statusDefinitions || [],
          ruleset: api.ruleset,
          mapPackage: api.mapPackage,
          situationalModifiers,
        });
        const resolutionMode = world?.settings?.combatResolutionMode === 'gm-review' ? 'gm-review' : 'auto';
        const resolutionId = `res-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`;
        const now = new Date().toISOString();
        const pendingData = buildActionResolutionData(pipelineResult, {
          resolutionId,
          status: resolutionMode === 'gm-review' ? 'pending' : 'applied',
          mode: resolutionMode,
        });
        if (resourceConsumed) pendingData.resourceConsumed = resourceConsumed;

        if (resolutionMode === 'auto') {
          const applied = applyActionResolutionToState(baseState, pendingData, {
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
          status(`【${action.name}】已完成本地结算`);
        } else {
          const nextState = structuredClone(baseState);
          nextState.preferences.chatSystem = nextState.preferences.chatSystem || { schemaVersion: 1, messages: [] };
          nextState.preferences.chatSystem.messages = [
            ...(nextState.preferences.chatSystem.messages || []),
            {
              id: `msg-${globalThis.crypto?.randomUUID?.() || Date.now().toString(36)}`,
              type: 'combat',
              text: formatActionSummaryText(pendingData),
              createdAt: now,
              sender: { id: 'offline', name: '本地 GM', role: 'gm' },
              data: pendingData,
            },
          ].slice(-500);
          await Promise.resolve(api.commitState(nextState, { source: 'action:cast', render: true }));
          api.emit?.('chat:change', { appendedIds: [resolutionId] });
          api.chat?.activate?.();
          status(`【${action.name}】已生成待审批战报，请在记录栏确认结算`);
        }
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
        try {
          await executeCastPayload({
            action: active.action,
            casterToken: active.casterToken,
            casterActor: active.casterActor,
            targetIds,
            origin: active.origin,
            targetPoint: active.targetPoint,
            headingDeg: active.headingDeg,
            situationalModifiers: active.situationalModifiers || null,
            consumeResource: active.consumeResource !== false,
            forceConsume: active.forceConsume === true,
            forceInfiniteAmmo: active.forceInfiniteAmmo === true,
            perShotOverride: active.perShotOverride ?? null,
            preferInlineAction: active.allyOverridden === true,
          });
          const casterId = active.casterToken?.id ? String(active.casterToken.id) : null;
          cancel('');
          if (casterId && api.tokens?.get?.(casterId)) {
            if (String(api.selection?.getPrimaryTokenId?.() || '') !== casterId) {
              api.selection?.replace?.([casterId], casterId);
            }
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

      const castImmediate = async ({
        action: rawAction,
        casterTokenId = null,
        casterActorId = null,
        targetIds = [],
        situationalModifiers = null,
        consumeResource = true,
        forceConsume = false,
        forceInfiniteAmmo = false,
        perShotOverride = null,
      } = {}) => {
        if (!rawAction) return false;
        const action = normalizeActionDefinition(rawAction);
        const resolvedCasterTokenId = casterTokenId || api.selection?.getPrimaryTokenId?.() || null;
        const { token: casterToken, actor: casterActor } = resolveCaster(resolvedCasterTokenId, casterActorId);
        const origin = tokenPoint(casterToken) || {
          x: Number(api.mapPackage?.width || 0) / 2,
          y: Number(api.mapPackage?.height || 0) / 2,
        };
        const effectiveTargetIds = targetIds.length
          ? targetIds
          : (action.targeting.mode === 'self' && casterToken ? [String(casterToken.id)] : []);
        if (['single', 'multi'].includes(action.targeting.mode) && action.rangeMeters > 0 && effectiveTargetIds.length > 0) {
          const unit = resolveActiveDistanceUnit(api);
          for (const targetId of effectiveTargetIds) {
            if (casterToken && String(targetId) === String(casterToken.id)) continue;
            const targetToken = api.tokens?.get?.(targetId) || null;
            if (!targetToken) continue;
            const check = isTargetInActionRange({
              origin,
              targetPoint: tokenPoint(targetToken),
              rangeMeters: action.rangeMeters,
              casterToken,
              targetToken,
              mapPackage: api.mapPackage,
            });
            if (!check.inRange) {
              const curText = formatDistance(check.effectiveDistanceMeters, unit, { showKm: false });
              const maxText = formatDistance(check.rangeMeters, unit, { showKm: false });
              const msg = `目标超出射程（当前 ${curText} / 射程 ${maxText}）`;
              status(msg);
              api.showToast?.(msg, 'warning');
              return false;
            }
          }
        }
        try {
          return await executeCastPayload({
            action,
            casterToken,
            casterActor,
            targetIds: effectiveTargetIds,
            origin,
            targetPoint: origin,
            headingDeg: 0,
            situationalModifiers,
            consumeResource,
            forceConsume,
            forceInfiniteAmmo,
            perShotOverride,
          });
        } catch (error) {
          const msg = `施放失败：${error?.message || error}`;
          status(msg);
          api.showToast?.(msg, 'error');
          return false;
        }
      };

      const beginCast = ({
        action: rawAction,
        casterTokenId = null,
        casterActorId = null,
        situationalModifiers = null,
        consumeResource = true,
        forceConsume = false,
        forceInfiniteAmmo = false,
        perShotOverride = null,
      } = {}) => {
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
          situationalModifiers,
          consumeResource,
          forceConsume,
          forceInfiniteAmmo,
          perShotOverride,
          allyOverridden: false,
          submitting: false,
        };
        api.emit?.('action:aim-change', { aiming: true });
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
          const isSelf = session.casterToken && String(pickedId) === String(session.casterToken.id);
          if (!isSelf && session.action.rangeMeters > 0) {
            const targetToken = api.tokens?.get?.(pickedId) || candidateTokens().find(t => String(t.id) === String(pickedId)) || null;
            const check = isTargetInActionRange({
              origin: session.origin,
              targetPoint: tokenPoint(targetToken),
              rangeMeters: session.action.rangeMeters,
              casterToken: session.casterToken,
              targetToken,
              mapPackage: api.mapPackage,
            });
            if (!check.inRange) {
              const unit = resolveActiveDistanceUnit(api);
              const curText = formatDistance(check.effectiveDistanceMeters, unit, { showKm: false });
              const maxText = formatDistance(check.rangeMeters, unit, { showKm: false });
              const msg = `目标超出射程（当前 ${curText} / 射程 ${maxText}）`;
              status(msg);
              api.showToast?.(msg, 'warning');
              return;
            }
          }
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
        if (mode === 'circle' && session.action.rangeMeters > 0 && session.origin) {
          const check = isTargetInActionRange({
            origin: session.origin,
            targetPoint: clickPt,
            rangeMeters: session.action.rangeMeters,
            casterToken: null,
            targetToken: null,
            mapPackage: api.mapPackage,
          });
          if (!check.inRange) {
            const unit = resolveActiveDistanceUnit(api);
            const curText = formatDistance(check.effectiveDistanceMeters, unit, { showKm: false });
            const maxText = formatDistance(check.rangeMeters, unit, { showKm: false });
            const msg = `落点超出射程（当前 ${curText} / 射程 ${maxText}）`;
            status(msg);
            api.showToast?.(msg, 'warning');
            return;
          }
        }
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

      const onClickCapture = event => {
        if (!session && Date.now() > suppressClickUntil) return;
        if (event.target?.closest?.('.rpg-aim-hud,.leaflet-control,.rpg-action-modal-backdrop,.entity-sheet')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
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
        if (isKeyboardShortcutBlocked(event, documentNode)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          cancel();
        } else if (event.key === 'Enter' || event.key === ' ') {
          const confirmBtn = hud?.querySelector?.('[data-aim-confirm]');
          if (confirmBtn && !confirmBtn.disabled) {
            event.preventDefault();
            event.stopImmediatePropagation();
            void confirmCast();
          } else if (session.action.targeting.mode === 'self') {
            event.preventDefault();
            event.stopImmediatePropagation();
            void confirmCast();
          }
        }
      };

      mapElement.addEventListener('pointermove', onPointerMove, true);
      mapElement.addEventListener('pointerdown', onPointerDown, true);
      mapElement.addEventListener('click', onClickCapture, true);
      mapElement.addEventListener('wheel', onWheel, { passive: false, capture: true });
      mapElement.addEventListener('contextmenu', onContextMenu, true);
      windowNode.addEventListener('keydown', onKeydown, true);

      const onHudLayout = () => { if (session && hud) positionConfirmBar(); };
      windowNode.addEventListener('resize', onHudLayout);
      windowNode.addEventListener('rpg:combat-hud-layout', onHudLayout);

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
          mapElement.removeEventListener('click', onClickCapture, true);
          mapElement.removeEventListener('wheel', onWheel, { capture: true });
          mapElement.removeEventListener('contextmenu', onContextMenu, true);
          windowNode.removeEventListener('keydown', onKeydown, true);
          windowNode.removeEventListener('resize', onHudLayout);
          windowNode.removeEventListener('rpg:combat-hud-layout', onHudLayout);
          aimLayer.clearLayers();
          labelLayer.clearLayers();
          api.map.removeLayer?.(aimLayer);
          api.map.removeLayer?.(labelLayer);
          off.splice(0).forEach(dispose => dispose?.());
        }),
      ];

      api.actions = Object.freeze({
        beginCast,
        castImmediate,
        cancel,
        isAiming: () => Boolean(session),
        getSession: () => session ? { actionId: session.action.id, mode: session.action.targeting.mode, locked: session.locked } : null,
      });
    },
  });
}
