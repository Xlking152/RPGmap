import { worldToLatLng } from '../engine/geometry.js';
import { guardMapPress } from './action-press.js';
import { openingIcon } from './opening-art.js';
import { isFeatureWindow } from '../vision/lighting-model.js';
import { isMapGm, mapActionGate } from './map-action.js';
import {
  featureControlAction,
  featureControlDescriptor,
  featureControlTitle,
} from './control-model.js';

const STYLE_ID = 'rpgmap-feature-control-layer-style';

function installStyles(documentNode) {
  if (!documentNode || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .feature-control-layer { position:absolute; inset:0; z-index:650; pointer-events:none; overflow:hidden; }
    .feature-map-control {
      position:absolute;
      display:grid;
      place-items:center;
      padding:0;
      border:0;
      border-radius:5px;
      background:transparent;
      box-shadow:none;
      color:rgba(72,58,42,.9);
      cursor:pointer;
      pointer-events:auto;
      user-select:none;
      opacity:.78;
      transform:translate(-50%,-50%);
      transition:opacity .12s ease, background .12s ease, transform .12s ease;
    }
    .feature-map-control:hover,
    .feature-map-control:focus-visible {
      opacity:1;
      background:rgba(248,246,236,.76);
      outline:1px solid rgba(38,49,50,.28);
      transform:translate(-50%,-50%) scale(1.08);
    }
    .feature-map-control[data-control-state="open"] { color:rgba(48,111,78,.94); }
    .feature-map-control[data-control-state="closed"] { color:rgba(112,76,43,.94); }
    .feature-map-control[data-control-permission="denied"] { opacity:.42; cursor:not-allowed; }
    .feature-map-control[hidden] { display:none !important; }

    .feature-map-control .feature-control-glyph {
      display:grid; place-items:center; border-radius:5px; background:#281c13c9; color:#fff0d3;
      pointer-events:none; box-shadow:0 0 0 1px #40382c42,0 1px 3px #34271955;
    }
    .feature-map-control .feature-control-glyph svg { width:17px; height:17px; }
    .feature-map-control[data-control-state="open"] .feature-control-glyph { background:#103c32c9; color:#cbffe7; }
    .feature-map-control:is(:hover,:focus-visible) .feature-control-glyph { background:#176b63; color:white; }
    .feature-map-control:focus-visible { outline:2px solid var(--ui-accent); }
    @media (prefers-reduced-motion:reduce) { .feature-map-control {transition:none;} }
  `;
  documentNode.head?.append(style);
}

export function canProjectMapCoordinates(map) {
  if (!map || typeof map.latLngToContainerPoint !== 'function') return false;
  try {
    return Boolean(map.getCenter?.()) && Number.isFinite(map.getZoom?.());
  } catch {
    return false;
  }
}

export function positionFeatureControls(map, controls, mapHeight) {
  if (!canProjectMapCoordinates(map)) return false;
  for (const { descriptor, button } of controls.values()) {
    if (button.hidden) continue;
    const point = map.latLngToContainerPoint(
      worldToLatLng({ x: descriptor.anchor[0], y: descriptor.anchor[1] }, mapHeight),
    );
    button.style.left = `${Math.round(point.x)}px`;
    button.style.top = `${Math.round(point.y)}px`;
  }
  return true;
}

export function createFeatureControlLayer() {
  return {
    register(api) {
      const mapElement = api.map?.getContainer?.();
      const documentNode = mapElement?.ownerDocument || globalThis.document || null;
      if (!mapElement || !documentNode || !api.interaction) return;
      installStyles(documentNode);

      const controls = new Map();
      const run = mapActionGate(api);
      const layer = documentNode.createElement('div');
      guardMapPress(layer);
      layer.className = 'feature-control-layer';
      layer.dataset.featureControlLayer = 'true';
      const track = documentNode.createElement('div');
      layer.append(track);
      mapElement.append(layer);

      for (const feature of api.mapPackage?.features || []) {
        const descriptor = featureControlDescriptor(feature);
        if (!descriptor || isFeatureWindow(feature)) continue;
        const button = documentNode.createElement('button');
        button.type = 'button';
        button.className = 'feature-map-control';
        button.dataset.featureControlId = String(feature.id);
        button.dataset.controlStyle = descriptor.style;
        button.style.width = `${descriptor.size}px`;
        button.style.height = `${descriptor.size}px`;
        button.setAttribute('aria-label', descriptor.label);
        const glyph = documentNode.createElement('span');
        glyph.className = 'feature-control-glyph';
        glyph.setAttribute('aria-hidden', 'true');
        button.append(glyph);

        const stopPointer = (event) => event.stopPropagation();
        button.addEventListener('pointerdown', stopPointer);
        button.addEventListener('mousedown', stopPointer);
        button.addEventListener('touchstart', stopPointer);
        button.addEventListener('keydown', event => {
          if (event.repeat) event.preventDefault();
          event.stopPropagation();
        });
        button.addEventListener('dblclick', (event) => {
          event.preventDefault();
          event.stopPropagation();
        });
        button.addEventListener('contextmenu', (event) => event.stopPropagation());
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (layer.hidden || button.hidden || button.inert || !isMapGm(api) || api.vision?.getSource?.()) return;
          const state = api.interaction.stateForFeature(feature.id);
          const action = featureControlAction(state);
          if (!action) {
            syncControls();
            return;
          }
          void run(feature.id, () => api.interaction.execute(action, { featureId: feature.id, source: 'map-control' }));
        });
        track.append(button);
        controls.set(String(feature.id), { feature, descriptor, button, glyph });
      }

      let origin, scale;
      const positionControls = event => {
        // At overview scale a door control can cover several unrelated tokens.
        const compact = 1.5 * 2 ** api.map.getZoom?.() / (api.mapPackage.metersPerUnit || 1) < 36;
        layer.style.visibility = compact ? 'hidden' : '';
        if (compact || !canProjectMapCoordinates(api.map)) { origin = null; return; }
        // CRS.Simple pans translate every projected anchor by the same amount.
        // The outer viewport still clips the moving row of interactive buttons.
        const p = api.map.latLngToContainerPoint([0,0]);
        if (origin && event?.type === 'move' && scale === api.map.getZoom()) {
          track.style.transform = `translate3d(${p.x-origin.x}px,${p.y-origin.y}px,0)`;
          return;
        }
        origin = p;
        scale = api.map.getZoom();
        track.style.transform = '';
        positionFeatureControls(api.map, controls, api.mapPackage.height);
      };

      function syncControls(event) {
        const allowed = !['aoe','action-aim'].includes(api.getTool?.()) && isMapGm(api) && !api.vision?.getSource?.();
        layer.hidden = !allowed;
        const floorId = api.floors?.getActiveFloorId?.();
        let visible;
        for (const { feature, button, glyph, descriptor } of controls.values()) {
          const away = floorId && feature.floorId && feature.floorId !== floorId;
          // On a GM floor switch only the target storey needs fresh controls.
          // Ownership, state and scene changes still refresh every label.
          if (away && allowed && event?.type === 'floor:change') {
            if (!button.hidden) button.hidden = true;
            continue;
          }
          const state = api.interaction.stateForFeature(feature.id);
          const action = featureControlAction(state);
          const covered = feature.interiorZoneId &&
            !(visible ??= api.floors?.getState?.().hiddenZoneIds)?.has(feature.interiorZoneId);
          button.hidden = Boolean(state?.destroyed || covered || away);
          const next = state?.open ? 'open' : state?.locked ? 'locked' : 'closed';
          if (button.dataset.controlState !== next) {
            button.dataset.controlState = next;
            glyph.innerHTML = openingIcon('door', next);
          }
          button.setAttribute('aria-label', featureControlTitle({ name: descriptor.label }, state));
          button.dataset.controlPermission = allowed ? 'allowed' : 'denied';
          button.setAttribute('aria-pressed', state?.open ? 'true' : 'false');
          button.setAttribute('aria-disabled', allowed && action ? 'false' : 'true');
          button.title = featureControlTitle(feature, state) + (allowed ? '' : ' · Player 暂无权限');
        }
        positionControls();
      }

      const mapEvents = ['move', 'zoom', 'viewreset', 'resize'];
      mapEvents.forEach((eventName) => api.map.on?.(eventName, positionControls));
      const unsubscribers = [
        api.on?.('tool:change', syncControls),
        api.on?.('floor:change', syncControls),
        api.on?.('token:select', syncControls),
        api.on?.('vision:source-change', syncControls),
        api.on?.('feature:state-change', syncControls),
        api.on?.('scene:activate', syncControls),
        api.on?.('scene:content-change', event => { if (event.detail?.types?.includes('SceneEvent')) syncControls(); }),
        api.on?.('multiplayer:capabilities', syncControls),
        api.on?.('interaction:state-change', syncControls),
        api.on?.('interaction:executed', syncControls),
        api.on?.('scene:damage', syncControls),
        api.on?.('scene:restore', syncControls),
        api.on?.('state:import', syncControls),
      ].filter(Boolean);

      syncControls();
      api.map.whenReady?.(positionControls);

      api.featureControls = Object.freeze({
        sync: syncControls,
        // The token overlay checks range, line of sight to the near face and
        // lock state. Never render both that action and the GM centre toggle.
        useTokenControls(enabled, drawn) {
          layer.hidden = enabled || !isMapGm(api) || !!api.vision?.getSource?.() || ['aoe','action-aim'].includes(api.getTool?.());
          if (!enabled) for (const [id, { button }] of controls) {
            const custom = Boolean(drawn?.has(id));
            if (button.inert !== custom) {
              button.inert = custom;
              button.style.display = custom ? 'none' : '';
            }
          }
        },
        hasControl: id => isMapGm(api) && !api.vision?.getSource?.() && controls.has(String(id)),
        descriptors: () => !isMapGm(api) || api.vision?.getSource?.() ? [] : [...controls.values()].map(({ feature, descriptor }) => Object.freeze({
          featureId: String(feature.id),
          ...descriptor,
        })),
      });

      api.on?.('app:destroy', () => {
        mapEvents.forEach((eventName) => api.map.off?.(eventName, positionControls));
        unsubscribers.forEach((unsubscribe) => unsubscribe?.());
        layer.remove();
      });
    },
  };
}
