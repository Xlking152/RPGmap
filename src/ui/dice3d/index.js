import { extractDice3dRollQueue } from '../../contracts/dice3d.js';

export const DICE3D_STORAGE_KEYS = Object.freeze({
  enabled: 'rpgmap.dice3d.enabled',
  revealOnLand: 'rpgmap.dice3d.revealOnLand',
});

function readStoredBool(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {}
  return fallback;
}

function writeStoredBool(storage, key, value) {
  try {
    storage?.setItem?.(key, value ? 'true' : 'false');
  } catch {}
}

/**
 * 极轻量 3D 骰子系统门面（零 three/cannon-es 静态依赖）。
 * 仅在开启 3D 开关且收到实时掷骰事件时才动态 import('./engine.js')。
 */
export function createDice3dSystem() {
  return Object.freeze({
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const win = documentNode.defaultView || globalThis;
      const storage = win.localStorage;
      const shell = mapElement.closest('.app-shell') || documentNode.body || documentNode;

      let enabled = readStoredBool(storage, DICE3D_STORAGE_KEYS.enabled, true);
      let revealOnLand = readStoredBool(storage, DICE3D_STORAGE_KEYS.revealOnLand, true);
      let degraded = false;
      let destroyed = false;
      let engineInstance = null;
      let enginePromise = null;
      const listeners = new Set();

      function notify() {
        const snapshot = getSettings();
        for (const fn of listeners) {
          try { fn(snapshot); } catch {}
        }
      }

      function getSettings() {
        return {
          enabled,
          revealOnLand,
          degraded,
        };
      }

      function setEnabled(next) {
        const value = Boolean(next);
        if (enabled === value) return;
        enabled = value;
        writeStoredBool(storage, DICE3D_STORAGE_KEYS.enabled, enabled);
        notify();
      }

      function setRevealOnLand(next) {
        const value = Boolean(next);
        if (revealOnLand === value) return;
        revealOnLand = value;
        writeStoredBool(storage, DICE3D_STORAGE_KEYS.revealOnLand, revealOnLand);
        notify();
      }

      function shouldDelayReveal() {
        return Boolean(enabled && revealOnLand && !degraded && !destroyed);
      }

      async function ensureEngine() {
        if (destroyed || degraded) return null;
        if (engineInstance) return engineInstance;
        if (!enginePromise) {
          enginePromise = import('./engine.js')
            .then(({ createDice3dEngine }) => {
              if (destroyed) return null;
              engineInstance = createDice3dEngine({ container: shell, documentNode });
              return engineInstance;
            })
            .catch(() => {
              degraded = true;
              notify();
              return null;
            });
        }
        return enginePromise;
      }

      /**
       * 对单条实时掷骰消息载荷触发 3D 播放。
       * 返回 true 表示已接管播放（后续将通过 onSettled 回调）；返回 false 表示跳过/降级。
       */
      function playFromChatData(data, { onSettled } = {}) {
        if (destroyed || degraded || !enabled) {
          onSettled?.();
          return false;
        }
        const queue = extractDice3dRollQueue(data);
        if (!queue.items.length) {
          onSettled?.();
          return false;
        }

        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          try { onSettled?.(); } catch {}
        };

        void ensureEngine().then(engine => {
          if (destroyed || degraded || !engine || engine.isDegraded?.()) {
            degraded = degraded || Boolean(engine?.isDegraded?.());
            finish();
            return;
          }
          try {
            const started = engine.playRoll(queue.items, { onSettled: finish });
            if (!started) finish();
          } catch {
            degraded = true;
            notify();
            finish();
          }
        });

        return true;
      }

      function subscribe(listener) {
        if (typeof listener !== 'function') return () => {};
        listeners.add(listener);
        return () => listeners.delete(listener);
      }

      api.dice3d = Object.freeze({
        getSettings,
        setEnabled,
        setRevealOnLand,
        shouldDelayReveal,
        playFromChatData,
        subscribe,
      });

      const offDestroy = api.on?.('app:destroy', () => {
        destroyed = true;
        listeners.clear();
        engineInstance?.dispose?.();
        engineInstance = null;
        enginePromise = null;
      });

      return () => offDestroy?.();
    },
  });
}
