import { renderUiIcon } from './icons.js';
import { mapViewAdapters } from 'virtual:rpgmap-map-views';

export function createMap25dSwitcher({ serverRuntime = false } = {}) {
  return {
    register(api) {
      const adapter = mapViewAdapters.find(candidate => candidate.supports(api.mapPackage));
      if (!adapter) return;
      const leaf = api.map.getContainer();
      const host = leaf.parentElement;
      const document = host.ownerDocument;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tool-button map-25d-switch';
      button.dataset.map25dSwitch = '';
      Object.assign(button.style, { position: 'absolute', top: '10px', right: '10px', zIndex: '790', minHeight: '34px' });
      host.append(button);
      let opened = null;
      let loading = false;
      let destroyed = false;
      let sceneGeneration = 0;

      function syncButton() {
        const title = loading ? '载入 2.5D 地图' : opened ? '返回 2D 地图' : '打开 2.5D 地图';
        button.disabled = loading;
        button.title = title;
        button.setAttribute('aria-label', title);
        button.setAttribute('aria-pressed', String(Boolean(opened)));
        button.innerHTML = `${renderUiIcon('layers')}<span>${loading ? '载入中' : opened ? '2D' : '2.5D'}</span>`;
      }

      function close() {
        sceneGeneration += 1;
        if (!opened) return;
        const center = opened.center();
        opened.destroy();
        opened = null;
        leaf.style.visibility = '';
        host.removeAttribute('data-map-25d-active');
        api.map.invalidateSize({ pan: false });
        if (center) api.map.panTo([api.mapPackage.height - center.y, center.x], { animate: false });
        syncButton();
      }

      async function toggle() {
        if (loading || destroyed || api.world.isSceneTransitionPending?.()) return;
        if (opened) { close(); return; }
        const generation = sceneGeneration;
        loading = true;
        syncButton();
        try {
          const createGameMap25d = await adapter.load();
          if (destroyed || generation !== sceneGeneration) return;
          const view = await createGameMap25d({ api, host, serverRuntime });
          if (destroyed || generation !== sceneGeneration) { view.destroy(); return; }
          opened = view;
          leaf.style.visibility = 'hidden';
          host.dataset.map25dActive = 'true';
          view.show();
        } catch (error) {
          api.showToast(`2.5D 地图载入失败：${error.message}`, 'error');
        } finally {
          loading = false;
          if (!destroyed) syncButton();
        }
      }

      button.addEventListener('click', () => { void toggle(); });
      const off = ['scene:switch-starting', 'scene:reset-starting', 'scene:activate'].map(event => api.on(event, close));
      if (new URLSearchParams(document.defaultView.location.search).get('mapView') === '25d') {
        off.push(api.on('runtime:ready', () => { void toggle(); }));
      }
      off.push(api.on('app:destroy', () => {
        destroyed = true;
        close();
        button.remove();
        off.forEach(dispose => dispose());
      }));
      syncButton();
    },
  };
}
