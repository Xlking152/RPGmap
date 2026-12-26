const lifecycleWrappedApis = new WeakSet();

function reopenHostedRoom(event) {
  if (event.persisted) event.currentTarget.location.reload();
}

/**
 * Close the AppCore/runtime-adapter lifecycle boundary without teaching the
 * legacy app shell about individual tools. Runtime adapters subscribe to the
 * generic `app:destroy` event and clean up their own listeners/observers before
 * Leaflet and the shell are torn down.
 */
export function createAppLifecycleSystem({ hostedWindow } = {}) {
  return Object.freeze({
    register(api) {
      if (!api || lifecycleWrappedApis.has(api) || typeof api.destroy !== 'function') return;

      lifecycleWrappedApis.add(api);
      const destroyCore = api.destroy.bind(api);
      let destroyed = false;

      // A disconnected room can enter the browser's back/forward cache.
      // Drop its live state, then redo the bootstrap if history restores it:
      // the same server address may now serve a different world or version.
      const hide = event => {
        if (!event.persisted) return;
        hostedWindow.addEventListener('pageshow', reopenHostedRoom, { once:true });
        api.destroy();
      };
      hostedWindow?.addEventListener('pagehide', hide);
      api.destroy = () => {
        if (destroyed) return false;
        destroyed = true;
        hostedWindow?.removeEventListener('pagehide', hide);
        api.emit?.('app:destroy', null);
        destroyCore();
        return true;
      };
    },
  });
}
