import { worldToLatLng, latLngToWorld } from '../engine/geometry.js';
import { calibratedGrid,calibratedLines } from '../engine/tactical-grid.js';

export function createMapViewportScheduler({ map, presentation, renderGrid, view = globalThis }) {
  let frame = null, closed = false;
  function schedule() {
    if (closed || frame !== null) return;
    frame = view.requestAnimationFrame(() => {
      frame = null;
      if (closed) return;
      presentation.refresh();
      renderGrid();
    });
  }
  map.on('moveend zoomend resize', schedule);
  return { schedule, dispose() {
    if (closed) return;
    closed = true;
    map.off('moveend zoomend resize', schedule);
    if (frame !== null) view.cancelAnimationFrame(frame);
    frame = null;
  } };
}

// Grid lines depend on the viewport and spacing, not World/Fog revisions.
export function createMapGridRenderer({ map, mapPackage, layer, leaflet, getSpacing }) {
  let lastViewport = null;
  return function renderGrid() {
    const spacing = getSpacing(), bounds = map.getBounds();
    const northWest = latLngToWorld({ lat: bounds.getNorth(), lng: bounds.getWest() }, mapPackage.height);
    const southEast = latLngToWorld({ lat: bounds.getSouth(), lng: bounds.getEast() }, mapPackage.height);
    const clamp = (value, maximum) => Math.min(maximum, Math.max(0, value));
    const minX = clamp(Math.min(northWest.x, southEast.x), mapPackage.width);
    const maxX = clamp(Math.max(northWest.x, southEast.x), mapPackage.width);
    const minY = clamp(Math.min(northWest.y, southEast.y), mapPackage.height);
    const maxY = clamp(Math.max(northWest.y, southEast.y), mapPackage.height);
    const viewport = [spacing, minX, maxX, minY, maxY, mapPackage.height];
    if (lastViewport && viewport.every((value, index) => value === lastViewport[index])) return false;
    lastViewport = null;
    layer.clearLayers();
    const options = { pane: 'gridPane', interactive: false, weight: 0.7, className: 'grid-minor' };
    const vertical = [], horizontal = [];
    const tactical = mapPackage.gridMode === 'tactical';
    const grid = calibratedGrid(mapPackage);
    if (grid && (grid.angle || grid.origin.some(Boolean))) {
      const axes = [[],[]];
      calibratedLines(grid,spacing,[[minX,maxX],[minY,maxY]],axes);
      for (const [i,lines] of axes.entries()) {
        for (const line of lines) (i ? horizontal : vertical).push(line.map(p => worldToLatLng(p,mapPackage.height)));
      }
    } else {
    for (let x = Math.floor(minX / spacing) * spacing; x <= maxX + (tactical ? 1e-7 : spacing); x += spacing) {
      vertical.push([worldToLatLng({ x, y: minY }, mapPackage.height),
        worldToLatLng({ x, y: maxY }, mapPackage.height)]);
    }
    for (let y = Math.floor(minY / spacing) * spacing; y <= maxY + (tactical ? 1e-7 : spacing); y += spacing) {
      horizontal.push([worldToLatLng({ x: minX, y }, mapPackage.height),
        worldToLatLng({ x: maxX, y }, mapPackage.height)]);
    }
    }
    // Dense grids use two Leaflet multi-polylines. Separate axes retain the
    // original opacity at intersections without a layer per visible metre.
    for (const axis of [vertical, horizontal]) {
      if (axis.length > 16) leaflet.polyline(axis, options).addTo(layer);
      else for (const line of axis) leaflet.polyline(line, options).addTo(layer);
    }
    lastViewport = viewport;
    return true;
  };
}
