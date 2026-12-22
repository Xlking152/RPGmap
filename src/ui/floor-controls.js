import { readConnectionState } from '../multiplayer/connection-state.js';
import { listMapFloors } from '../engine/floors.js';

const STYLE_ID = 'rpgmap-floor-controls-style';

function installStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-floor-controls { position:absolute; right:14px; bottom:52px; z-index:1620; display:flex; flex-direction:column; align-items:flex-end; gap:6px; pointer-events:none; }
    .rpgmap-floor-pill, .rpgmap-roof-pill { display:inline-flex; align-items:center; gap:4px; padding:4px 6px; border-radius:999px; border:1px solid rgba(36,60,62,.24); background:rgba(248,250,247,.94); box-shadow:0 4px 14px rgba(16,32,34,.18); pointer-events:auto; backdrop-filter:blur(6px); }
    .rpgmap-floor-btn { border:0; border-radius:999px; padding:4px 9px; font:700 11px/1.2 "Microsoft YaHei",system-ui,sans-serif; color:#274044; background:transparent; cursor:pointer; transition:background 120ms,color 120ms; }
    .rpgmap-floor-btn:hover { background:#e2f0ef; }
    .rpgmap-floor-btn.active { background:#0d6e66; color:#fff; }
  `;
  doc.head.append(style);
}

const ROOF_MODES = [
  { id: 'auto', label: '屋顶：自动' },
  { id: 'show-roof', label: '强制屋顶' },
  { id: 'reveal-interior', label: '透视室内' },
];

export function createFloorControlsSystem() {
  return Object.freeze({
    register(api) {
      const floors = listMapFloors(api.mapPackage);
      if (floors.length <= 1 || !api.floors) return;

      const doc = api.map.getContainer().ownerDocument || document;
      installStyles(doc);
      const host = api.map.getContainer().parentElement || doc.body;
      const root = doc.createElement('div');
      root.className = 'rpgmap-floor-controls';
      root.dataset.rpgmapFloorControls = 'true';

      const floorBar = doc.createElement('div');
      floorBar.className = 'rpgmap-floor-pill';
      floorBar.setAttribute('role', 'group');
      floorBar.setAttribute('aria-label', '楼层切换');

      const roofBar = doc.createElement('div');
      roofBar.className = 'rpgmap-roof-pill';
      roofBar.setAttribute('role', 'group');
      roofBar.setAttribute('aria-label', 'GM 屋顶模式');

      root.append(roofBar, floorBar);
      host.append(root);

      const isGmViewer = () => {
        const mp = readConnectionState(api) || {};
        return (!mp.connected && !mp.retainsServerState) || mp.session?.role === 'gm' || mp.role === 'gm';
      };

      const render = () => {
        const state = api.floors.getState();
        const gm = isGmViewer();
        floorBar.replaceChildren();
        const ordered = [...floors].sort((a, b) => Number(b.floorIndex ?? 0) - Number(a.floorIndex ?? 0));
        for (const floor of ordered) {
          if (!gm && (floor.isRoof || floor.kind === 'roof')) continue;
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = `rpgmap-floor-btn${state.activeFloorId === floor.id ? ' active' : ''}`;
          btn.dataset.floorId = floor.id;
          btn.textContent = floor.label || floor.name || floor.id;
          btn.onclick = () => api.floors.setActiveFloor(floor.id);
          floorBar.append(btn);
        }

        roofBar.hidden = false;
        roofBar.replaceChildren();
        if (gm) {
          for (const mode of ROOF_MODES) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = `rpgmap-floor-btn${state.roofMode === mode.id ? ' active' : ''}`;
            btn.dataset.roofMode = mode.id;
            btn.textContent = mode.label;
            btn.onclick = () => api.floors.setRoofMode(mode.id);
            roofBar.append(btn);
          }
        } else {
          const hint = doc.createElement('span');
          hint.className = 'rpgmap-floor-btn';
          hint.style.cursor = 'default';
          hint.dataset.roofStatusHint = state.roofMode || 'auto';
          hint.textContent = state.roofMode === 'show-roof' ? '屋顶：显示' : (state.roofMode === 'reveal-interior' ? '室内透视' : '自动掀顶');
          roofBar.append(hint);
        }
      };

      render();
      const off = [
        api.on?.('floor:change', render),
        api.on?.('multiplayer:status', render),
        api.on?.('app:destroy', () => {
          off.forEach(fn => fn?.());
          root.remove();
        }),
      ];
    },
  });
}
