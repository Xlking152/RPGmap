import {
  extractDice3dRollQueue,
  extractGhostDice3dQueue,
  resolveDiceAppearance,
} from '../../contracts/dice3d.js';

export const DICE3D_STORAGE_KEYS = Object.freeze({
  enabled: 'rpgmap.dice3d.enabled',
  revealOnLand: 'rpgmap.dice3d.revealOnLand',
  soundEnabled: 'rpgmap.dice3d.soundEnabled',
  lowSpecMode: 'rpgmap.dice3d.lowSpecMode',
  userPref: 'rpgmap.dice3d.userPref',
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

function readStoredJson(storage, key, fallback) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {}
  return fallback;
}

function writeStoredJson(storage, key, value) {
  try {
    storage?.setItem?.(key, JSON.stringify(value));
  } catch {}
}

/**
 * 极轻量 3D 骰子系统门面（零 three/cannon-es 静态依赖）。
 * 仅在开启 3D 开关且收到实时掷骰/幽灵骰事件，或用户主动打开外观编辑器时才动态 import 异步分包。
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
      let soundEnabled = readStoredBool(storage, DICE3D_STORAGE_KEYS.soundEnabled, true);
      const prefersReducedMotion = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      let lowSpecMode = readStoredBool(storage, DICE3D_STORAGE_KEYS.lowSpecMode, prefersReducedMotion);
      let userLocalPref = readStoredJson(storage, DICE3D_STORAGE_KEYS.userPref, {
        presetId: '',
        customPreset: null,
        overrideOthers: false,
      });
      let degraded = false;
      let destroyed = false;
      let interactiveTrayEnabled = false;
      let engineInstance = null;
      let enginePromise = null;
      let closeEditor = null;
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
          soundEnabled,
          lowSpecMode,
          interactiveTrayEnabled,
          userLocalPref,
          degraded,
        };
      }

      function setLowSpecMode(next) {
        const value = Boolean(next);
        if (lowSpecMode === value) return;
        lowSpecMode = value;
        writeStoredBool(storage, DICE3D_STORAGE_KEYS.lowSpecMode, lowSpecMode);
        notify();
      }

      /**
       * 预留桌面常驻拖拽甩骰交互扩展点钩子（默认关闭，不干扰 2D 地图交互）。
       */
      function setInteractiveTrayEnabled(next) {
        const value = Boolean(next);
        if (interactiveTrayEnabled === value) return interactiveTrayEnabled;
        interactiveTrayEnabled = value;
        notify();
        return interactiveTrayEnabled;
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

      function setSoundEnabled(next) {
        const value = Boolean(next);
        if (soundEnabled === value) return;
        soundEnabled = value;
        writeStoredBool(storage, DICE3D_STORAGE_KEYS.soundEnabled, soundEnabled);
        notify();
      }

      function setUserLocalPref(nextPref) {
        if (!nextPref || typeof nextPref !== 'object') return;
        userLocalPref = {
          presetId: typeof nextPref.presetId === 'string' ? nextPref.presetId.trim() : '',
          customPreset: nextPref.customPreset && typeof nextPref.customPreset === 'object' ? nextPref.customPreset : null,
          overrideOthers: Boolean(nextPref.overrideOthers),
        };
        writeStoredJson(storage, DICE3D_STORAGE_KEYS.userPref, userLocalPref);
        notify();
      }

      function canAnimate() {
        return enabled && !degraded && !destroyed && documentNode.documentElement?.dataset?.reduceMotion !== 'true';
      }

      function shouldDelayReveal() {
        return Boolean(canAnimate() && revealOnLand);
      }

      function resolveAppearanceForChatData(data, sender = null) {
        const rulesetDiceUi = api.ruleset?.ui?.dice || null;
        const actorId = data?.actorId ? String(data.actorId) : '';
        const actor = actorId ? api.entities?.getActor?.(actorId) : null;
        const actorDicePresetId = actor?.prototypeToken?.dicePresetId || null;
        const selfUserId = api.multiplayer?.getState?.()?.session?.userId
          || api.multiplayer?.getState?.()?.session?.id
          || null;
        const senderId = sender?.id ? String(sender.id) : null;
        const isOwnRoll = !selfUserId || !senderId || senderId === String(selfUserId);
        return resolveDiceAppearance({
          rulesetDiceUi,
          actorDicePresetId,
          userLocalPref,
          rollContext: {
            rollKind: data?.rollKind || data?.roll?.rollKind || '',
            damageType: data?.damageType || data?.roll?.damageType || '',
            isOwnRoll,
          },
        });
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
      function playFromChatData(data, { onSettled, sender = null } = {}) {
        if (!canAnimate()) {
          onSettled?.();
          return false;
        }
        if (data?.ghostDiceHint && !data.roll && !Array.isArray(data.results)) {
          return playGhostHint(data.ghostDiceHint, { onSettled });
        }
        const queue = extractDice3dRollQueue(data);
        if (!queue.items.length) {
          onSettled?.();
          return false;
        }

        const appearance = resolveAppearanceForChatData(data, sender);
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
            const started = engine.playRoll(queue.items, {
              appearance,
              soundEnabled,
              lowSpecMode,
              onSettled: finish,
            });
            if (!started) finish();
          } catch {
            degraded = true;
            notify();
            finish();
          }
        });

        return true;
      }

      /**
       * 播放非 GM 暗骰幽灵骰（仅接收脱敏的 { visibility: 'gm', senderName, dice: [{ sides, count }] }）。
       */
      function playGhostHint(ghostDiceHint, { onSettled } = {}) {
        if (!canAnimate()) {
          onSettled?.();
          return false;
        }
        const queue = extractGhostDice3dQueue(ghostDiceHint);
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
            const started = engine.playRoll(queue.items, {
              ghost: true,
              soundEnabled,
              onSettled: finish,
            });
            if (!started) finish();
          } catch {
            degraded = true;
            notify();
            finish();
          }
        });
        return true;
      }

      async function openAppearanceEditor() {
        if (destroyed) return;
        closeEditor?.();
        try {
          const { openDiceAppearanceEditor } = await import('./editor-modal.js');
          if (destroyed) return;
          closeEditor = openDiceAppearanceEditor({
            documentNode,
            container: shell,
            currentPref: userLocalPref,
            onApply: nextPref => setUserLocalPref(nextPref),
          });
        } catch {}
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
        setSoundEnabled,
        setLowSpecMode,
        setInteractiveTrayEnabled,
        setUserLocalPref,
        shouldDelayReveal,
        playFromChatData,
        playGhostHint,
        openAppearanceEditor,
        subscribe,
      });

      const offDestroy = api.on?.('app:destroy', () => {
        destroyed = true;
        closeEditor?.();
        closeEditor = null;
        listeners.clear();
        engineInstance?.dispose?.();
        engineInstance = null;
        enginePromise = null;
      });

      return () => offDestroy?.();
    },
  });
}
