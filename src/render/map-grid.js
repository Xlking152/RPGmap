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
export function createMapGridRenderer({ map, mapPackage, layer, leaflet, getSpacing, padding = 0 }) {
  let lastViewport = null;
  const renderer = padding && leaflet.svg?.({pane:'gridPane',padding});
  if (renderer) {
    // The default SVG renderer re-clips every polyline at every moveend.
    // Only this grid can reuse the padded clip. Reset on a new pixel origin.
    const events = renderer.getEvents.bind(renderer);
    const update = events().moveend;
    let clip;
    const pan = () => {
      const bounds = map.getBounds();
      if (clip?.contains(bounds)) return;
      update.call(renderer);
      clip = bounds.pad(padding * .95);
    };
    renderer.getEvents = () => ({...events(),moveend:pan});
    map.on('zoomstart viewreset resize', () => { clip = null; });
  }
  return function renderGrid() {
    const spacing = getSpacing(), bounds = map.getBounds();
    const northWest = latLngToWorld({ lat: bounds.getNorth(), lng: bounds.getWest() }, mapPackage.height);
    const southEast = latLngToWorld({ lat: bounds.getSouth(), lng: bounds.getEast() }, mapPackage.height);
    const clamp = (value, maximum) => Math.min(maximum, Math.max(0, value));
    let minX = clamp(Math.min(northWest.x, southEast.x), mapPackage.width);
    let maxX = clamp(Math.max(northWest.x, southEast.x), mapPackage.width);
    let minY = clamp(Math.min(northWest.y, southEast.y), mapPackage.height);
    let maxY = clamp(Math.max(northWest.y, southEast.y), mapPackage.height);
    if (maxX <= minX || maxY <= minY) {
      if (lastViewport?.empty) return false;
      layer.clearLayers();
      lastViewport = {empty:true};
      return true;
    }
    const grid = calibratedGrid(mapPackage);
    const key = [spacing,mapPackage.width,mapPackage.height,mapPackage.gridMode,grid?.angle,...(grid?.origin||[])];
    if (lastViewport?.key && key.every((v,i)=>v===lastViewport.key[i]) &&
        minX>=lastViewport.minX && minY>=lastViewport.minY && maxX<=lastViewport.maxX && maxY<=lastViewport.maxY &&
        (padding || minX===lastViewport.minX && minY===lastViewport.minY && maxX===lastViewport.maxX && maxY===lastViewport.maxY)) return false;
    // Leaflet reprojects the existing lines during a pan. Generate a bounded
    // margin once and replace it only on leaving the covered rectangle.
    if (padding) {
      const x=(maxX-minX)*padding,y=(maxY-minY)*padding;
      minX=Math.max(0,minX-x); maxX=Math.min(mapPackage.width,maxX+x);
      minY=Math.max(0,minY-y); maxY=Math.min(mapPackage.height,maxY+y);
    }
    const viewport={key,minX,maxX,minY,maxY};
    lastViewport = null;
    layer.clearLayers();
    const options = { renderer, pane: 'gridPane', interactive: false, weight: 0.7, className: 'grid-minor' };
    const vertical = [], horizontal = [];
    const tactical = mapPackage.gridMode === 'tactical';
    if (grid && (grid.angle || grid.origin.some(Boolean))) {
      const axes = [[],[]];
      calibratedLines(grid,spacing,[[minX,maxX],[minY,maxY]],axes);
      for (const [i,lines] of axes.entries()) {
        for (const line of lines) (i ? horizontal : vertical).push(line.map(p => worldToLatLng(p,mapPackage.height)));
      }
    } else {
    for (let x = Math.floor(minX / spacing) * spacing; x <= mapPackage.width && x <= maxX + (tactical ? 1e-7 : spacing); x += spacing) {
      vertical.push([worldToLatLng({ x, y: minY }, mapPackage.height),
        worldToLatLng({ x, y: maxY }, mapPackage.height)]);
    }
    for (let y = Math.floor(minY / spacing) * spacing; y <= mapPackage.height && y <= maxY + (tactical ? 1e-7 : spacing); y += spacing) {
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
