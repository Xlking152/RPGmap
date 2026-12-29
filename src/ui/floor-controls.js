import { floorStrip } from './floor-strip.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { listMapFloors } from '../engine/floors.js';

const STYLE_ID = 'rpgmap-floor-controls-style';

function installStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-floor-controls { position:absolute; right:14px; top:16px; z-index:1620; display:flex; flex-direction:column; align-items:flex-end; gap:6px; pointer-events:none; }
    .rpgmap-roof-pill { display:inline-flex; align-items:center; gap:4px; padding:4px 6px; border-radius:999px; border:1px solid rgba(36,60,62,.24); background:rgba(248,250,247,.94); box-shadow:0 4px 14px rgba(16,32,34,.18); pointer-events:auto; backdrop-filter:blur(6px); }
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

      const blocked = () => {
        const phase=api.movementUi?.getState?.()?.phase;
        if ((!phase || phase==='idle') && !api.actions?.isAiming?.() && !api.world?.isSceneTransitionPending?.()) return false;
        api.showToast?.('请先完成或取消移动与瞄准。','warning');
        return true;
      };
      const rail=floorStrip(doc,id => {if (!blocked()) api.floors.setActiveFloor(id,true);},
        () => {if (!blocked()) api.floors.returnToActor();});
      const floorBar=rail.bar;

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

      let previousMode;
      const render = () => {
        const gm = isGmViewer();
        const pin=api.floors.actorFloor?.();
        const ordered=floors.filter(f => gm || f.id===pin && !f.isRoof && f.kind!=='roof')
          .sort((a,b) => a.floorIndex-b.floorIndex);
        rail.update(ordered,api.floors.getActiveFloorId(),pin);
        const roofMode = api.floors.getRoofMode();
        const modeKey = gm + ':' + roofMode;
        if (modeKey === previousMode) return;
        previousMode = modeKey;
        roofBar.hidden = false;
        roofBar.replaceChildren();
        if (gm) {
          for (const mode of ROOF_MODES) {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = `rpgmap-floor-btn${roofMode === mode.id ? ' active' : ''}`;
            btn.dataset.roofMode = mode.id;
            btn.textContent = mode.label;
            btn.onclick = () => { if (isGmViewer() && !blocked()) api.floors.setRoofMode(mode.id); };
            roofBar.append(btn);
          }
        } else {
          const hint = doc.createElement('span');
          hint.className = 'rpgmap-floor-btn';
          hint.style.cursor = 'default';
          hint.dataset.roofStatusHint = roofMode || 'auto';
          hint.textContent = roofMode === 'show-roof' ? '屋顶：显示' : (roofMode === 'reveal-interior' ? '室内透视' : '自动掀顶');
          roofBar.append(hint);
        }
      };

      render();
      const off = [
        api.on?.('floor:change', render),
        ...['token:select','token:move','token:property-change'].map(event => api.on?.(event,render)),
        ...['multiplayer:status','multiplayer:capabilities','vision:source-change','scene:activate'].map(event =>
          api.on?.(event,() => {rail.cancel();api.floors.reconcileAccess?.();render();})),
        api.on?.('app:destroy', () => {
          rail.cancel();
          off.forEach(fn => fn?.());
          root.remove();
        }),
      ];
    },
  });
}
