// Screen preferences belong to the device, never to the shared World.
const STORAGE_KEY = 'rpgmap.workspace-display.v1';
const SCALES = [90, 100, 110, 125, 150];

export function displayLayout(values, viewport) {
  const scale = viewport > 760 && SCALES.includes(values?.scale) ? values.scale / 100 : 1;
  const max = Math.max(320, Math.min(560, Math.floor(viewport * .46 / scale)));
  const fallback = viewport <= 1100 ? 320 : 352;
  const width = Number.isFinite(values?.width) ? Math.round(values.width) : fallback;
  return { scale, max, width: Math.min(max, Math.max(320, width)) };
}

export function installWorkspaceDisplay(api, shell, sidebar, commands) {
  const doc = shell.ownerDocument, win = doc.defaultView;
  const root = doc.documentElement;
  let prefs;
  try { prefs = JSON.parse(win.localStorage.getItem(STORAGE_KEY)); } catch {}
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) prefs = {};
  const display = doc.createElement('fieldset');
  display.className = 'ui-display';
  display.innerHTML = `<legend>界面显示</legend>
    <label>界面缩放<select aria-label="界面缩放" name="scale">${SCALES.map(s => '<option value="'+s+'">'+s+'%</option>').join('')}</select></label>
    <label><input type="checkbox" name="contrast">高对比度</label>
    <label><input type="checkbox" name="motion">减少动态效果</label>
    <label title="关闭时保留静态火焰、电弧等痕迹"><input type="checkbox" name="rimMotion">动态破坏残留</label>
    <label title="区域内部的火焰与水幕动画，仅本机生效"><input type="checkbox" name="fieldMotion">动态地形与法术墙</label>`;
  commands.prepend(display);
  const { scale, motion, contrast, rimMotion, fieldMotion } = display.elements;
  scale.value = SCALES.includes(prefs.scale) ? prefs.scale : 100;
  motion.checked = prefs.motion === true;
  rimMotion.checked = prefs.rimMotion !== false;
  if (fieldMotion) fieldMotion.checked = prefs.fieldMotion === true;
  contrast.checked = prefs.contrast === true;

  const splitter = doc.createElement('div');
  splitter.className = 'ui-splitter';
  splitter.tabIndex = 0;
  splitter.setAttribute('role', 'separator');
  splitter.setAttribute('aria-orientation', 'vertical');
  splitter.setAttribute('aria-label', '侧栏宽度');
  splitter.setAttribute('aria-controls', sidebar.id);
  splitter.setAttribute('aria-valuemin', '320');
  splitter.title = '拖动或按左右方向键调整宽度，双击恢复默认';
  sidebar.prepend(splitter);

  let drag, layout, frame;
  function save() {
    try { win.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
  }
  function resize() {
    const viewport = root.clientWidth;
    layout = displayLayout(prefs, viewport);
    scale.disabled = viewport <= 760;
    shell.style.setProperty('--ui-scale', layout.scale);
    shell.style.setProperty('--inspector-width', Math.round(layout.width * layout.scale) + 'px');
    splitter.setAttribute('aria-valuenow', layout.width);
    splitter.setAttribute('aria-valuemax', layout.max);
    if (frame == null) frame = win.requestAnimationFrame(() => {
      frame = null;
      api.map.invalidateSize?.({ animate: false });
    });
  }
  function apply() {
    const changed = root.dataset.reduceMotion !== String(motion.checked)
      || root.dataset.rimMotion !== String(rimMotion.checked)
      || root.dataset.fieldMotion !== String(!!fieldMotion?.checked);
    root.dataset.fieldMotion = String(!!fieldMotion?.checked);
    root.dataset.rimMotion = String(rimMotion.checked);
    root.dataset.reduceMotion = String(motion.checked);
    root.dataset.highContrast = String(contrast.checked);
    if (changed) doc.dispatchEvent(new win.Event('rpgmap:display-change'));
    resize();
  }
  display.addEventListener('change', () => {
    prefs = { ...prefs, scale: Number(scale.value), motion: motion.checked, rimMotion: rimMotion.checked, fieldMotion: !!fieldMotion?.checked, contrast: contrast.checked };
    apply();
    save();
  });

  function setWidth(value) {
    prefs.width = value;
    resize();
    if (value !== undefined) prefs.width = layout.width;
  }
  splitter.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    splitter.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, width: layout.width, id: event.pointerId };
  });
  splitter.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) setWidth(drag.width + (drag.x - event.clientX) / layout.scale);
  });
  splitter.addEventListener('lostpointercapture', () => { drag = null; save(); });
  splitter.addEventListener('dblclick', () => { setWidth(); save(); });
  splitter.addEventListener('keydown', event => {
    const width = { ArrowLeft: layout.width + 16, ArrowRight: layout.width - 16, Home: 320, End: layout.max }[event.key];
    if (typeof width !== 'number' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    setWidth(width);
    save();
  });
  apply();
  win.addEventListener('resize', resize);
  return () => {
    win.removeEventListener('resize', resize);
    if (frame != null) win.cancelAnimationFrame(frame);
    delete root.dataset.reduceMotion;
    delete root.dataset.rimMotion;
    delete root.dataset.fieldMotion;
    delete root.dataset.highContrast;
    display.remove();
    splitter.remove();
  };
}
