const preference = 'rpgmap.localWeather';
export const weatherOptions = new Map([['clear', '晴朗'], ['rain', '薄雨'], ['dust', '风沙']]);

// Only tint already rendered map pixels. No source geometry or token data enters this layer.
export function installAtmosphere(map, doc) {
  if (!map.createPane) return null;
  const win = doc.defaultView;
  const motion = win.matchMedia?.('(prefers-reduced-motion: reduce)');
  const pane = map.getPane('atmospherePane') || map.createPane('atmospherePane');
  Object.assign(pane.style, { zIndex: '485', pointerEvents: 'none' });
  const canvas = doc.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  pane.append(canvas);
  const ctx = canvas.getContext('2d');
  let weather = 'clear', lighting, frame, last = 0;
  try {
    const value = win.localStorage.getItem(preference);
    if (weatherOptions.has(value)) weather = value;
  } catch { /* Storage can be disabled. */ }

  function position() {
    if (canvas.hidden) return;
    const { x, y } = map.containerPointToLayerPoint([0, 0]);
    canvas.style.transform = `translate3d(${x}px,${y}px,0)`;
  }
  function draw(time) {
    const { width, height } = canvas;
    const rain = weather === 'rain';
    ctx.clearRect(0, 0, width, height);
    if (lighting !== 'normal') {
      ctx.fillStyle = lighting === 'dark' ? '#12254680' : '#a253252e';
      ctx.fillRect(0, 0, width, height);
    }
    if (weather === 'clear') return;
    ctx.fillStyle = rain ? '#47748821' : '#d8a45438';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = rain ? '#d5f5ff8c' : '#ffe1a987';
    ctx.lineWidth = rain ? .55 : .85;
    ctx.beginPath();
    for (let n = 1; n < Math.min(380, width * height / 1500); n++) {
      const t = time * (1 + n % 5 * .08);
      const x = (n * 641.3 + t * (rain ? .046 : .084)) % width;
      const y = (n * n * 173.2 + t * (rain ? .24 : .009)) % height;
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rain ? 1.4 : 2 + n % 6), y + (rain ? 7 : .5));
    }
    ctx.stroke();
  }
  function tick(time) {
    if (time - last >= 50) { last = time; draw(time); }
    frame = win.requestAnimationFrame(tick);
  }
  function refresh() {
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = null;
    canvas.hidden = lighting === 'normal' && weather === 'clear';
    if (canvas.hidden || doc.hidden) return;
    const size = map.getSize();
    canvas.width = Math.ceil(size.x / 2);
    canvas.height = Math.ceil(size.y / 2);
    canvas.style.width = size.x + 'px';
    canvas.style.height = size.y + 'px';
    position();
    draw(0);
    if (!motion?.matches && doc.documentElement?.dataset?.reduceMotion !== 'true' && weather !== 'clear') frame = win.requestAnimationFrame(tick);
  }
  motion?.addEventListener('change', refresh);
  doc.addEventListener('rpgmap:display-change', refresh);
  doc.addEventListener('visibilitychange', refresh);
  map.on('move viewreset', position);
  map.on('resize', refresh);
  return {
    get weather() { return weather; },
    setWeather(value) {
      if (!weatherOptions.has(value) || weather === value) return;
      weather = value;
      try { win.localStorage.setItem(preference, value); } catch { /* Current session only. */ }
      refresh();
    },
    setLighting(value = 'normal') {
      if (value === lighting) return;
      lighting = value;
      canvas.dataset.lighting = lighting;
      refresh();
    },
    destroy() {
      if (frame != null) win.cancelAnimationFrame(frame);
      motion?.removeEventListener('change', refresh);
      doc.removeEventListener('rpgmap:display-change', refresh);
      doc.removeEventListener('visibilitychange', refresh);
      map.off('move viewreset', position);
      map.off('resize', refresh);
      canvas.remove();
    },
  };
}
