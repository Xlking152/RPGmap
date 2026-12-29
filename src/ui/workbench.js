import { renderUiIcon } from './icons.js';
import { installWorkspaceDisplay } from './workspace-display.js';
import { installTableTools } from './table-tools.js';
import { createCombatEffects } from '../effects/combat-effects.js';
import { installSceneTriggers } from './scene-triggers.js';
import { installSceneParties } from './scene-parties.js';
import { installInspectorDesk } from './inspector-desk.js';
import { inspectorLocation } from './object-inspector.js';
import { latLngToWorld } from '../engine/geometry.js';
import { formatDistance, resolveActiveDistanceUnit } from '../measurement/units.js';

// Leaflet CRS.Simple scales world units, not geographic degrees.
export function workbenchScale(zoom, metersPerUnit = 1, maxWidth = 120) {
  const pixelsPerUnit = 2 ** zoom;
  const capacity = maxWidth * metersPerUnit / pixelsPerUnit;
  const power = 10 ** Math.floor(Math.log10(capacity));
  const meters = (capacity >= 5 * power ? 5 : capacity >= 2 * power ? 2 : 1) * power;
  return { meters: Number(meters.toPrecision(2)), width: meters * pixelsPerUnit / metersPerUnit, percent: Math.round(pixelsPerUnit * 100) };
}

function installMapReadout(api, shell, documentNode) {
  const map = api.map;
  const zoom = map.zoomControl?.getContainer();
  const connection = shell.querySelector('[data-ui-connection-label]');
  if (!zoom || !connection) return;
  const scale = documentNode.createElement('span');
  scale.dataset.uiScale = '';
  const percent = documentNode.createElement('span');
  percent.title = '地图缩放 · 100% 为每地图单位 1 像素';
  const controls = documentNode.createElement('div');
  controls.className = 'desk-zoom';
  // Retain Leaflet's native disabled state, focus handling and zoom increments.
  for (const [dir, label, icon] of [['out','缩小','minus'], ['in','放大','plus']]) {
    const button = zoom.querySelector('.leaflet-control-zoom-' + dir);
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('data-ui-zoom-' + dir, '');
    button.innerHTML = renderUiIcon(icon, { size: 16 });
    controls.append(button);
  }
  zoom.hidden = true;
  controls.firstChild.after(percent);
  connection.before(scale, controls);
  let currentUnit;
  const update = () => {
    currentUnit = resolveActiveDistanceUnit(api);
    const metric = workbenchScale(map.getZoom(), api.mapPackage.metersPerUnit || 1, shell.clientWidth <= 760 ? 62 : 120);
    scale.style.width = metric.width + 'px';
    scale.textContent = formatDistance(metric.meters, currentUnit, { style: 'short', showKm: false });
    percent.textContent = metric.percent + '%';
  };
  const updatePlace = () => {
    const pin = shell.querySelector('[data-scene-create-menu]:not([hidden]) summary');
    if (!pin || !api.mapPackage.viewpoints?.length) return;
    const point = latLngToWorld(map.getCenter(), api.mapPackage.height);
    const { name } = inspectorLocation(api.mapPackage, { ...point, placement: 'map' }, false);
    pin.dataset.place = name;
    pin.title = name ? '场景与地点 · ' + name : '场景与地点';
  };
  map.on('zoom resize', update);
  map.on('moveend', updatePlace);
  update();
  const off = [
    api.on('multiplayer:capabilities', updatePlace),
    api.on?.('measurement:unit-change', update),
    // Reading clientWidth after moving markers forces a synchronous layout.
    api.on?.('state:patch', () => {
      if (resolveActiveDistanceUnit(api) !== currentUnit) update();
    }),
  ];
  return () => {
    off.forEach(dispose => dispose?.());
    map.off('zoom resize', update);
    map.off('moveend', updatePlace);
  };
}

export function workbenchConnectionLabel(status) {
  if (status?.connected && status.session?.identityStatus === 'pending') return '等待主持人批准';
  if (status?.connected) return status.session?.role === 'gm' ? '主持人 · 已连接' : '玩家 · 已连接';
  if (status?.joining || status?.connecting) return '正在连接';
  return status?.retainsServerState || status?.serverUrl ? '连接已断开' : '本地模式';
}

export function workbenchWorldLabel(world, mapPackage) {
  return String(world?.name || mapPackage?.name || mapPackage?.title || 'RPGmap');
}

export function installWorkbenchChrome(api, { shell, documentNode }) {
  const toolbar = shell.querySelector('.toolbar');
  const toolbarRight = shell.querySelector('.toolbar-right');
  const sidebar = shell.querySelector('.sidebar');
  if (!toolbarRight || !sidebar) return;
  const commands = toolbarRight.querySelector('[data-world-commands] .ui-command-popover');
  const windowNode = documentNode.defaultView;
  let disposed = false;
  shell.querySelector('.brand-mark').innerHTML = renderUiIcon('layers', { size: 26 });
  const toggle = documentNode.createElement('button');
  toggle.type = 'button'; toggle.className = 'tool-button ui-inspector-toggle';
  toggle.dataset.inspectorToggle = 'true';
  toggle.setAttribute('aria-expanded', 'true');
  sidebar.id ||= 'runtime-inspector';
  toggle.setAttribute('aria-controls', sidebar.id);
  toolbarRight.append(toggle);
  const sheetClose = documentNode.createElement('button');
  sheetClose.type = 'button'; sheetClose.className = 'ui-sheet-handle';
  sheetClose.title = '收起面板'; sheetClose.setAttribute('aria-label', '收起面板');
  sidebar.prepend(sheetClose);
  sheetClose.addEventListener('click', () => { setInspectorVisible(false); toggle.focus(); });

  function setInspectorVisible(visible) {
    if (!visible && api.getTool?.() === 'lights') api.setTool('pan');
    if (!visible && api.getTool?.() === 'environment') api.environmentEditor?.close();
    const changed = shell.classList.contains('is-inspector-collapsed') === visible;
    if (!changed && toggle.getAttribute('aria-expanded') === String(visible)) return;
    shell.classList.toggle('is-inspector-collapsed', !visible);
    if (changed) api.emit?.('ui:inspector-visibility', { visible });
    toggle.setAttribute('aria-expanded', String(visible));
    toggle.title = visible ? '收起侧栏' : '展开侧栏';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.innerHTML = renderUiIcon(visible ? 'panel-right-close' : 'panel-right-open');
    syncTools();
    // The inspector grows from the right. Keep the world point under the
    // cursor fixed when the first pointer press selects its token.
    api.map.invalidateSize?.({ animate: false, pan: false });
  }
  toggle.addEventListener('click', () => setInspectorVisible(shell.classList.contains('is-inspector-collapsed')));
  setInspectorVisible(Boolean(api.selection.getPrimaryTokenId?.()));
  api.workbench = Object.freeze({ setInspectorVisible });
  installInspectorDesk(api, { shell, sidebar, documentNode, toggle });
  const removeDisplay = commands && installWorkspaceDisplay(api, shell, sidebar, commands);
  const effects = createCombatEffects({ api, doc: documentNode, commands });
  const removeTableTools = installTableTools(api, shell, toolbarRight, documentNode);
  const removeSceneTriggers = commands && installSceneTriggers(api, shell, commands);
  const removeSceneParties = commands && installSceneParties(api, shell, commands);
  const removeReadout = installMapReadout(api, shell, documentNode);

  function syncTools() {
    const tool = api.getTool?.() || 'pan';
    const panel = !shell.classList.contains('is-inspector-collapsed') && sidebar.querySelector('.panel.active')?.dataset.panel;
    const selected = tool === 'lights' ? 'vision' : tool === 'pan' && ['markers','vision'].includes(panel) ? panel : tool;
    for (const button of toolbar?.querySelectorAll('[data-main-tool],[data-ui-panel],[data-vision-tool]') || []) {
      const match = (button.dataset.mainTool || button.dataset.uiPanel || 'vision') === selected;
      button.classList.toggle('active', match);
      button.setAttribute('aria-pressed', String(match));
    }
  }

  function updateHeading() {
    const heading = shell.querySelector('[data-role="app-title"]');
    if (!heading) return;
    heading.textContent = workbenchWorldLabel(api.world?.get?.(), api.mapPackage);
    heading.title = heading.textContent;
  }

  function decorateTools() {
    if (disposed) return;
    for (const node of toolbar?.querySelectorAll('button') || []) {
      if (node.querySelector('.ui-icon')) continue;
      const label = node.classList.contains('ui-ruler-tool') ? '测距' : node.textContent.trim();
      const icon = node.classList.contains('ui-ruler-tool') ? 'ruler'
        : ({ enter: 'shield', add: 'plus', start: 'check', next: 'chevron-right', end: 'x' })[node.dataset.combatAction];
      if (!icon) continue;
      node.replaceChildren();
      node.insertAdjacentHTML('beforeend', renderUiIcon(icon));
      const text = documentNode.createElement('span'); text.textContent = label;
      node.append(text); node.title = label; node.setAttribute('aria-label', label);
    }
    for (const [selector, icon, label] of [
      ['[data-journal]', 'book-open', '资料页'], ['[data-template-library]', 'users', '模板资料库'],
    ]) {
      const node = toolbarRight.querySelector(selector);
      if (!node || node.querySelector('.ui-icon')) continue;
      node.innerHTML = `${renderUiIcon(icon)}<span class="ui-command-label">${label}</span>`;
      node.title = label; node.setAttribute('aria-label', label);
      commands?.prepend(node);
    }
    syncTools();
  }
  const observer = new windowNode.MutationObserver(decorateTools);
  observer.observe(toolbarRight, { childList: true });
  if (toolbar) observer.observe(toolbar, { childList: true, subtree: true });
  decorateTools();
  const mapStatus = shell.querySelector('.map-status');
  function syncStatus() {
    mapStatus.hidden = ['', '浏览模式', '联机已同步', '连接已恢复'].includes(mapStatus.textContent);
  }
  const feedback = new windowNode.MutationObserver(syncStatus);
  feedback.observe(mapStatus, { childList: true });
  syncStatus();

  function closeMenus(event) {
    for (const menu of shell.querySelectorAll('.ui-command-menu[open]')) {
      if (event.type === 'keydown' && event.key !== 'Escape') continue;
      if (event.type === 'keydown' || !menu.contains(event.target)) {
        menu.open = false;
        if (event.type === 'keydown') menu.querySelector('summary').focus();
      }
    }
  }
  documentNode.addEventListener('pointerdown', closeMenus);
  documentNode.addEventListener('keydown', closeMenus);
  function updateFooter() {
    const count = api.selection.getSelectedTokenIds?.().length || 0;
    const selectionLabel = shell.querySelector('[data-ui-selection-label]');
    if (selectionLabel) selectionLabel.textContent = count ? `已选择 ${count} 个棋子` : '未选择棋子';
    const connection = shell.querySelector('[data-ui-connection-label]');
    if (connection) {
      const status = api.multiplayer?.getConnectionState?.() ?? api.multiplayer?.getStatus?.();
      connection.textContent = workbenchConnectionLabel(status);
      connection.dataset.online = String(Boolean(status?.connected && status.session?.identityStatus !== 'pending'));
    }
  }
  const saved = shell.querySelector('[data-ui-save-label]');
  const waiting = new Set();
  if (saved) toolbarRight.prepend(saved);
  function saveLabel(message) {
    if (!saved) return;
    const confirmed = message === '已保存';
    saved.textContent = message;
    saved.dataset.saved = String(confirmed);
    if (confirmed) saved.insertAdjacentHTML('afterbegin', renderUiIcon('check', { size: 15 }));
  }
  let lastPrimary = api.selection.getPrimaryTokenId?.() || null;
  const off = [api.selection.subscribe?.(() => {
    const next = api.selection.getPrimaryTokenId?.() || null;
    if (next !== lastPrimary) {
      lastPrimary = next;
      if (api.__preservePanelOnce) {
        api.__preservePanelOnce = false;
      } else if (next && ['pan','inspect'].includes(api.getTool?.() || 'pan')) {
        api.setActivePanel?.('current');
      } else if (!next && sidebar.querySelector('[data-panel="current"].active')) {
        setInspectorVisible(false);
      }
    }
    updateFooter();
  }), api.on?.('multiplayer:capabilities', updateFooter),
    api.on?.('multiplayer:status', updateFooter), api.on?.('tool:change', syncTools),
    api.on?.('ui:panel-change', e => {
      setInspectorVisible(e.detail?.panel !== 'current' || Boolean(api.selection.getPrimaryTokenId?.()));
    }),
    api.on?.('world:operation-pending', e => { waiting.add(e.detail.operationId); saveLabel('等待保存'); }),
    api.on?.('world:operation-result', e => {
      waiting.delete(e.detail.operationId);
      saveLabel(waiting.size ? '等待保存' : e.detail.ok ? '已保存' : '未保存');
    }),
    api.on?.('world:operation-pending-clear', () => { if (waiting.size) saveLabel('未保存'); waiting.clear(); }),
    api.on?.('state:saved', () => { if (!waiting.size && !api.multiplayer?.getConnectionState?.().connected) saveLabel('已保存'); }),
    api.on?.('state:save-error', () => saveLabel('保存失败')),
    api.on?.('state:commit', () => { if (!api.multiplayer?.getConnectionState?.().connected) saveLabel('等待保存'); }),
    ...['world:ready', 'state:import', 'scene:activate'].map(event => api.on?.(event, updateHeading))];
  // Other systems register their toolbar buttons after the shell.
  queueMicrotask(() => { if (!disposed) { decorateTools(); updateFooter(); updateHeading(); } });
  off.push(api.on?.('app:destroy', () => {
    disposed = true;
    delete api.workbench;
    observer.disconnect();
    feedback.disconnect();
    removeReadout?.();
    removeDisplay?.();
    effects.destroy();
    removeTableTools();
    removeSceneTriggers?.();
    removeSceneParties?.();
    documentNode.removeEventListener('pointerdown', closeMenus);
    documentNode.removeEventListener('keydown', closeMenus);
    off.splice(0).forEach(dispose => dispose?.());
  }));
}
