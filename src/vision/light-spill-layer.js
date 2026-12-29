import { listRoofAutoHideZones, resolveFloorRecord } from '../engine/floors.js';
import {
  buildLightSpillRenderData,
  polygonToSvgPath,
  polygonsToSvgPath,
} from './lighting-composer.js';
import { resolveSceneAmbientMode } from './lighting-model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LIGHT_SPILL_PANE = 'lightSpillPane';

function svgEl(doc, tag, attrs = {}) {
  const el = doc.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    if (val !== undefined && val !== null) el.setAttribute(key, String(val));
  }
  return el;
}

/**
 * Renders FVTT-style illumination polygons clipped by observer V_los via SVG <clipPath>,
 * and masked by closed roofAutoHideZones via SVG <mask> so interior lights spill cleanly
 * through windows onto exterior ground without revealing closed room interiors.
 */
let uidCounter = 0;

export function createLightSpillLayer(api, documentNode) {
  if (!api?.map?.createPane) return null;
  const mapWidth = Math.max(1, Number(api.mapPackage?.width) || 36);
  const mapHeight = Math.max(1, Number(api.mapPackage?.height) || 27);
  const pane = api.map.getPane?.(LIGHT_SPILL_PANE) || api.map.createPane(LIGHT_SPILL_PANE);
  pane.style.zIndex = '475';
  pane.style.pointerEvents = 'none';

  const svg = svgEl(documentNode, 'svg', {
    class: 'rpgmap-light-spill-svg',
    viewBox: `0 0 ${mapWidth} ${mapHeight}`,
    width: '100%',
    height: '100%',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  Object.assign(svg.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    overflow: 'visible',
  });

  const defs = svgEl(documentNode, 'defs');
  const contentRoot = svgEl(documentNode, 'g', { class: 'rpgmap-light-spill-root' });
  svg.append(defs, contentRoot);

  // Mount as Leaflet svgOverlay when available, else direct pane append
  let overlay = null;
  try {
    const L = globalThis.L;
    if (L?.svgOverlay && L?.latLngBounds) {
      const bounds = L.latLngBounds([0, 0], [mapHeight, mapWidth]);
      overlay = L.svgOverlay(svg, bounds, { pane: LIGHT_SPILL_PANE, interactive: false }).addTo(api.map);
    } else {
      pane.append(svg);
    }
  } catch {
    pane.append(svg);
  }

  let lastSig = '', lastLayout, clipPath, selfGradient, selfCircle;
  const prefix = `p6ls-${++uidCounter}`;
  const zones = listRoofAutoHideZones(api.mapPackage);

  function computeClosedRoofPolygons(activeFloorId) {
    if (!zones.length) return [];
    const floorRec = resolveFloorRecord(api.mapPackage, activeFloorId);
    const isViewingRoof = floorRec?.isRoof === true || floorRec?.kind === 'roof';
    const isUpperInterior = Boolean(floorRec && !isViewingRoof && Number(floorRec.floorIndex || 0) > 0);
    if (isUpperInterior && !api.mapPackage?.interiorDetails?.length) return [];
    const floorState = api.floors?.getState?.();
    const roofMode = floorState?.roofMode || 'auto';
    if (roofMode === 'reveal-interior') return [];
    const hiddenZoneIds = floorState?.hiddenZoneIds instanceof Set
      ? floorState.hiddenZoneIds
      : new Set(Array.isArray(floorState?.hiddenZoneIds) ? floorState.hiddenZoneIds : []);
    if (roofMode === 'show-roof') return zones.map(z => z.polygon);
    return zones.filter(z => !hiddenZoneIds.has(z.id)).map(z => z.polygon);
  }

  return {
    clear() {
      if (lastSig === 'empty') return;
      lastLayout = clipPath = selfGradient = selfCircle = null;
      defs.replaceChildren();
      contentRoot.replaceChildren();
      api.floors?.updatePeekPolygons?.([]);
      svg.hidden = true;
      lastSig = 'empty';
    },
    update({ scene, observer, maxVisionMeters, lights, occluders, metersPerUnit, activeFloorId, geometryVersion, lightVersion }) {
      const ambientMode = resolveSceneAmbientMode(scene);
      const hasLit = Array.isArray(lights) && lights.some(l => l && l.enabled !== false && (l.state === undefined || l.state === 'lit'));
      // Daylight still needs a line-of-sight cutout, even with no lamps.
      const peek = observer && zones.length && api.floors?.getRoofMode?.() === 'auto'
        && !resolveFloorRecord(api.mapPackage, activeFloorId)?.isRoof;
      if (ambientMode === 'bright' && !hasLit && !peek) return this.clear();
      // The observer clip already limits light to exactly the exposed area.
      const closedRoofPolygons = peek ? [] : computeClosedRoofPolygons(activeFloorId);
      const layout = JSON.stringify([
        ambientMode,
        geometryVersion ?? occluders,
        lightVersion ?? lights,
        scene?.id,
        metersPerUnit,
        activeFloorId,
        closedRoofPolygons,
        api.floors?.getRoofMode?.() || 'auto',
      ]);
      const sig = layout + JSON.stringify(observer ? [observer.tokenId,observer.x, observer.y, observer.elevationMeters, maxVisionMeters] : null);
      if (sig === lastSig) return;
      lastSig = sig;
      svg.hidden = false;

      const data = buildLightSpillRenderData({
        observer,
        maxVisionMeters,
        lights,
        occluders,
        metersPerUnit,
        floorId: activeFloorId,
        closedRoofPolygons,
        ambientMode,
      });
      if (peek && data.vLosPolygon && data.vLosPolygon.length >= 3) {
        api.floors?.updatePeekPolygons?.([data.vLosPolygon]);
      } else {
        api.floors?.updatePeekPolygons?.([]);
      }

      // Moving the eye only changes the clip path and central light falloff.
      // Keep every stationary fixture, gradient and roof cut in the DOM.
      if (layout === lastLayout && clipPath && data.vLosPolygon?.length >= 3) {
        clipPath.setAttribute('d', polygonToSvgPath(data.vLosPolygon));
        for (const element of [selfGradient, selfCircle]) if (element) {
          element.setAttribute('cx', observer.x);
          element.setAttribute('cy', observer.y);
        }
        return;
      }
      lastLayout = layout;
      clipPath = selfGradient = selfCircle = null;
      defs.replaceChildren();
      contentRoot.replaceChildren();

      // 1) V_los hardware clipPath (only when we have an observer)
      let vLosClipAttr = null;
      if (data.vLosPolygon && data.vLosPolygon.length >= 3) {
        const clipId = `${prefix}-vlos-clip`;
        const clip = svgEl(documentNode, 'clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' });
        clipPath = svgEl(documentNode, 'path', { d: polygonToSvgPath(data.vLosPolygon) });
        clip.append(clipPath);
        defs.append(clip);
        vLosClipAttr = `url(#${clipId})`;
      }

      // 2) Closed roof cutout mask: white everywhere, black inside closed roof footprints.
      // Exterior window light spill stays visible on ground while interior stays hidden.
      let roofMaskAttr = null;
      if (data.closedRoofPolygons.length > 0) {
        const roofMaskId = `${prefix}-roof-cutout`;
        const mask = svgEl(documentNode, 'mask', {
          id: roofMaskId,
          maskUnits: 'userSpaceOnUse',
          x: 0,
          y: 0,
          width: mapWidth,
          height: mapHeight,
        });
        mask.append(svgEl(documentNode, 'rect', { x: 0, y: 0, width: mapWidth, height: mapHeight, fill: '#ffffff' }));
        mask.append(svgEl(documentNode, 'path', { d: polygonsToSvgPath(data.closedRoofPolygons), fill: '#000000' }));
        defs.append(mask);
        roofMaskAttr = `url(#${roofMaskId})`;
      }

      // 2.5) Ambient darkness veil for 'dim' / 'dark' modes with three-stage radial falloff (clipped by V_los)
      if (ambientMode === 'dark' || ambientMode === 'dim') {
        const darknessMaskId = `${prefix}-dark-mask`;
        const dMask = svgEl(documentNode, 'mask', {
          id: darknessMaskId,
          maskUnits: 'userSpaceOnUse',
          x: 0,
          y: 0,
          width: mapWidth,
          height: mapHeight,
        });
        dMask.append(svgEl(documentNode, 'rect', { x: 0, y: 0, width: mapWidth, height: mapHeight, fill: '#ffffff' }));
        const punchGroup = svgEl(documentNode, 'g', vLosClipAttr ? { 'clip-path': vLosClipAttr } : {});
        if (observer && Number.isFinite(Number(observer.x)) && Number.isFinite(Number(observer.y))) {
          const selfRadiusUnits = (ambientMode === 'dim' ? 3.0 : 1.5) / Math.max(1e-6, Number(metersPerUnit) || 1);
          const selfGradId = `${prefix}-self-punch`;
          const sg = svgEl(documentNode, 'radialGradient', {
            id: selfGradId, gradientUnits: 'userSpaceOnUse', cx: observer.x, cy: observer.y, r: Math.max(0.1, selfRadiusUnits * 1.4),
          });
          sg.append(svgEl(documentNode, 'stop', { offset: '0%', 'stop-color': '#000000', 'stop-opacity': '0.96' }));
          sg.append(svgEl(documentNode, 'stop', { offset: '65%', 'stop-color': '#000000', 'stop-opacity': '0.88' }));
          sg.append(svgEl(documentNode, 'stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' }));
          defs.append(sg);
          selfGradient = sg;
          selfCircle = svgEl(documentNode, 'circle', {
            cx: observer.x, cy: observer.y, r: selfRadiusUnits * 1.4, fill: `url(#${selfGradId})`,
          });
          punchGroup.append(selfCircle);
        }
        const lightPunchGroup = svgEl(documentNode, 'g', roofMaskAttr ? { mask: roofMaskAttr } : {});
        data.lightPolygons.forEach((lp, idx) => {
          const outerR = Math.max(0.05, lp.dimRadiusUnits ?? lp.radiusUnits);
          const brightR = Math.max(0, Math.min(outerR, lp.brightRadiusUnits ?? outerR * 0.5));
          const ratio = brightR / outerR;
          const bPct = Math.max(0, Math.min(82, ratio * 100)).toFixed(1);
          const m1Pct = Math.min(92, (ratio + (1 - ratio) * 0.42) * 100).toFixed(1);
          const m2Pct = Math.min(98, (ratio + (1 - ratio) * 0.76) * 100).toFixed(1);
          const punchGradId = `${prefix}-lp-${idx}`;
          const pg = svgEl(documentNode, 'radialGradient', {
            id: punchGradId, gradientUnits: 'userSpaceOnUse', cx: lp.x, cy: lp.y, r: outerR,
          });
          pg.append(svgEl(documentNode, 'stop', { offset: '0%', 'stop-color': '#000000', 'stop-opacity': '1' }));
          pg.append(svgEl(documentNode, 'stop', { offset: `${bPct}%`, 'stop-color': '#000000', 'stop-opacity': '0.95' }));
          pg.append(svgEl(documentNode, 'stop', { offset: `${m1Pct}%`, 'stop-color': '#000000', 'stop-opacity': '0.62' }));
          pg.append(svgEl(documentNode, 'stop', { offset: `${m2Pct}%`, 'stop-color': '#000000', 'stop-opacity': '0.22' }));
          pg.append(svgEl(documentNode, 'stop', { offset: '100%', 'stop-color': '#000000', 'stop-opacity': '0' }));
          defs.append(pg);
          lightPunchGroup.append(svgEl(documentNode, 'path', {
            d: polygonToSvgPath(lp.polygon), fill: `url(#${punchGradId})`,
          }));
        });
        punchGroup.append(lightPunchGroup);
        dMask.append(punchGroup);
        defs.append(dMask);
        contentRoot.append(svgEl(documentNode, 'rect', {
          x: 0, y: 0, width: mapWidth, height: mapHeight,
          fill: ambientMode === 'dark' ? '#060a12' : '#0f1622',
          'fill-opacity': ambientMode === 'dark' ? '0.80' : '0.44',
          mask: `url(#${darknessMaskId})`,
          'data-ambient-veil': ambientMode,
        }));
      }

      // 3) Soft illumination polygons: smooth multi-stop falloff + lighten blend (no hard overlapping arcs, no blowout)
      const lightGroupAttrs = { class: 'rpgmap-light-spill-glows' };
      if (vLosClipAttr) lightGroupAttrs['clip-path'] = vLosClipAttr;
      if (roofMaskAttr) lightGroupAttrs.mask = roofMaskAttr;
      const lightGroup = svgEl(documentNode, 'g', lightGroupAttrs);
      lightGroup.style.isolation = 'isolate';

      data.lightPolygons.forEach((lp, idx) => {
        const outerR = Math.max(0.05, lp.dimRadiusUnits ?? lp.radiusUnits);
        const brightR = Math.max(0, Math.min(outerR, lp.brightRadiusUnits ?? outerR * 0.5));
        const ratio = brightR / outerR;
        const bPct = Math.max(0, Math.min(82, ratio * 100)).toFixed(1);
        const m1Pct = Math.min(92, (ratio + (1 - ratio) * 0.42) * 100).toFixed(1);
        const m2Pct = Math.min(98, (ratio + (1 - ratio) * 0.76) * 100).toFixed(1);
        const gradId = `${prefix}-lg-${idx}`;
        const grad = svgEl(documentNode, 'radialGradient', {
          id: gradId,
          gradientUnits: 'userSpaceOnUse',
          cx: lp.x,
          cy: lp.y,
          r: outerR,
        });
        const peakAlpha = ambientMode === 'bright' ? 0.24 : 0.48;
        grad.append(svgEl(documentNode, 'stop', { offset: '0%', 'stop-color': lp.color, 'stop-opacity': peakAlpha.toFixed(2) }));
        grad.append(svgEl(documentNode, 'stop', { offset: `${bPct}%`, 'stop-color': lp.color, 'stop-opacity': (peakAlpha * 0.72).toFixed(2) }));
        grad.append(svgEl(documentNode, 'stop', { offset: `${m1Pct}%`, 'stop-color': lp.color, 'stop-opacity': (peakAlpha * 0.36).toFixed(2) }));
        grad.append(svgEl(documentNode, 'stop', { offset: `${m2Pct}%`, 'stop-color': lp.color, 'stop-opacity': (peakAlpha * 0.12).toFixed(2) }));
        grad.append(svgEl(documentNode, 'stop', { offset: '100%', 'stop-color': lp.color, 'stop-opacity': '0' }));
        defs.append(grad);

        const polyEl = svgEl(documentNode, 'path', {
          d: polygonToSvgPath(lp.polygon),
          fill: `url(#${gradId})`,
          'data-scene-light-spill': lp.id,
        });
        polyEl.style.mixBlendMode = 'lighten';
        lightGroup.append(polyEl);
      });
      contentRoot.append(lightGroup);
    },
    dispose() {
      lastLayout = clipPath = selfGradient = selfCircle = null;
      svg.replaceChildren();
      if (overlay) {
        try { overlay.remove(); } catch {}
        overlay = null;
      }
      svg.remove();
    },
  };
}
