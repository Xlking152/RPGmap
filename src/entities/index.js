import { readRuntimeState } from '../engine/state-access.js';
import { isKeyboardShortcutBlocked } from '../ui/keyboard-guard.js';

// Receive scene events before the first sheet is opened. An import may
// complete after a scene switch, including a round trip to the same ID.
export function installSceneMedia(api, load) {
  const world = () => readRuntimeState(api)?.preferences?.worldV2;
  let worldId = world()?.id, sceneId = world()?.activeSceneId, generation = 0;
  const resetIfChanged = () => {
    const next = world();
    if (worldId === next?.id && sceneId === next?.activeSceneId) return;
    worldId = next?.id;
    sceneId = next?.activeSceneId;
    generation++;
    api.handoutsPanel?.close();
    api.audioPanel?.close();
    api.audioEngine?.applySync({ paused: true, trackId: null, trackUrl: null, ambienceId: null });
  };
  const listeners = ['scene:activate', 'state:import', 'state:commit'].map(event => api.on?.(event, resetIfChanged));
  listeners.push(api.on?.('app:destroy', () => {
    generation++;
    for (const off of listeners.splice(0)) off?.();
  }));
  for (const type of ['audio:sync', 'handout:push']) {
    listeners.push(api.on?.(type, async ({ detail }) => {
      if (!detail || (detail.sceneId && detail.sceneId !== sceneId)) return;
      const pending = generation;
      await load();
      if (pending !== generation) return;
      if (type === 'audio:sync') api.audioEngine?.applySync(detail);
      else api.handoutsPanel?.show(detail);
    }));
  }
}

export function createEntitySystem(options = {}) {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView;
      const shell = mapElement.closest('.app-shell') || documentNode;
      const actorTabbar = shell.querySelector('.sidebar .tabbar');
      const abort = new AbortController();
      const dragOptions = { signal: abort.signal };
      const captureOptions = { capture: true, signal: abort.signal };
      let loading = null;
      let destroyed = false;
      let drag = null;
      let geometryPointer = null;
      let pendingImport = null;

      const xlsxInput = documentNode.createElement('input');
      xlsxInput.type = 'file';
      xlsxInput.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      xlsxInput.hidden = true;
      (shell.querySelector('.toolbar-right') || shell).append(xlsxInput);

      function focusWindowFromEvent(event) {
        const sheet = event.target?.closest?.('.entity-sheet');
        const key = String(sheet?.dataset?.sheetWindowKey || '');
        if (key) api.entities?.focusSheet?.(key);
        return { sheet, key };
      }

      function pointerDown(event) {
        const { sheet, key } = focusWindowFromEvent(event);
        geometryPointer = sheet && key ? { sheet, key } : null;
        if (windowNode.innerWidth <= 760 || event.button || event.target.closest('input,button,select,textarea,a')) return;
        const header = event.target.closest('.entity-sheet-header');
        if (!header || !sheet || sheet.classList?.contains('is-pinned') || event.target.closest('summary,.jr-side,.jr-pop,[data-cb-pair]')) return;
        const rect = sheet.getBoundingClientRect();
        drag = { sheet, key, x: event.clientX - rect.left, y: event.clientY - rect.top };
        event.preventDefault();
      }

      function pointerMove(event) {
        if (!drag) return;
        drag.sheet.style.left = `${Math.max(8, Math.min(windowNode.innerWidth - 80, event.clientX - drag.x))}px`;
        drag.sheet.style.top = `${Math.max(8, Math.min(windowNode.innerHeight - 56, event.clientY - drag.y))}px`;
      }

      function pointerUp() {
        const target = drag || geometryPointer;
        drag = null;
        geometryPointer = null;
        if (!target?.sheet?.isConnected || !target.key) return;
        api.entities?.captureSheetGeometry?.(target.key, target.sheet.getBoundingClientRect());
      }

      function pointerCancel() {
        drag = null;
        geometryPointer = null;
      }

      documentNode.addEventListener('pointerdown', pointerDown, dragOptions);
      documentNode.addEventListener('pointermove', pointerMove, dragOptions);
      documentNode.addEventListener('pointerup', pointerUp, dragOptions);
      documentNode.addEventListener('pointercancel', pointerCancel, dragOptions);
      documentNode.addEventListener('focusin', focusWindowFromEvent, dragOptions);
      // Capture submit before the lazy sheet runtime consumes it so keyboard-only
      // form submission always resolves against the form's own live window.
      documentNode.addEventListener('submit', focusWindowFromEvent, captureOptions);

      async function load() {
        if (destroyed) return null;
        if (!loading) loading = import('../ui/lazy-runtime-tools.js').then(({
          createEntityUiTool,
          installActorSheetOpenPolicy,
          createCombatHud,
          createAudioEngine,
          createAudioPanel,
          createHandoutsPanel,
          evaluateAuraEffects,
          applyAuraDiffsToTokens,
          collectSceneAuras,
          hasAuraStatusResidue,
        }) => {
          if (destroyed) return null;
          actorTabbar?.removeEventListener('click', handleActorTabClick, true);
          mapElement.removeEventListener('dblclick', handleTokenDoubleClick, true);
          createEntityUiTool(options).register(api);
          installActorSheetOpenPolicy(api);
          if (typeof createCombatHud === 'function') {
            const hud = createCombatHud(api, { documentNode, windowNode });
            api.combatHud = hud;
            api.on?.('app:destroy', () => hud?.destroy?.());
          }
          // Phase C: Audio mixer & Handouts panels (lazy toolbar triggers)
          const toolbar = shell.querySelector('.toolbar-right') || shell;
          if (typeof createAudioEngine === 'function' && typeof createAudioPanel === 'function' && !api.audioPanel) {
            const audioEngine = createAudioEngine({ windowNode });
            const audioPanel = createAudioPanel({
              documentNode,
              fetchFn: windowNode?.fetch?.bind(windowNode),
              engine: audioEngine,
              isGm: () => Boolean(api.combat?.canManage?.() ?? true),
              onBroadcastSync: payload => api.emit?.('audio:sync', payload),
            });
            api.audioEngine = audioEngine;
            api.audioPanel = audioPanel;
            const audioBtn = documentNode.createElement('button');
            audioBtn.type = 'button';
            audioBtn.className = 'small-button';
            audioBtn.dataset.rpgAudioToggle = '1';
            audioBtn.title = '音频混音面板';
            audioBtn.textContent = '🎵';
            audioBtn.addEventListener('click', () => { void audioPanel.open(); }, { signal: abort.signal });
            toolbar.append(audioBtn);
            api.on?.('app:destroy', () => { audioPanel.destroy(); audioEngine.destroy(); audioBtn.remove(); });
          }
          if (typeof createHandoutsPanel === 'function' && !api.handoutsPanel) {
            const handoutsPanel = createHandoutsPanel({ documentNode });
            api.handoutsPanel = handoutsPanel;
            api.on?.('app:destroy', () => handoutsPanel.destroy());
          }
          // Phase C: Idempotent Aura sync hook on state:commit
          if (typeof evaluateAuraEffects === 'function' && typeof applyAuraDiffsToTokens === 'function') {
            let auraTimer = null;
            const unsubscribeAura = api.on?.('state:commit', () => {
              if (auraTimer) clearTimeout(auraTimer);
              auraTimer = setTimeout(() => {
                auraTimer = null;
                const tokens = api.tokens?.list?.() || [];
                const actors = api.actors?.list?.() || api.world?.get?.()?.actors || [];
                const auras = typeof collectSceneAuras === 'function'
                  ? collectSceneAuras(tokens, actors)
                  : tokens.flatMap(t => Array.isArray(t?.auras)
                    ? t.auras.map(a => ({ ...a, sourceTokenId: t.id }))
                    : []);
                const hasResidue = typeof hasAuraStatusResidue === 'function'
                  ? hasAuraStatusResidue(tokens)
                  : tokens.some(t => Array.isArray(t?.statuses) && t.statuses.some(st => String(st?.source || '').startsWith('aura:')));
                if (!auras.length && !hasResidue) return;
                const diffs = evaluateAuraEffects({
                  tokens,
                  auras,
                  metersPerUnit: Number(api.mapPackage?.metersPerUnit) || 1,
                });
                if (diffs.toAdd.length || diffs.toRemove.length) {
                  api.emit?.('aura:sync', {
                    diffs,
                    nextTokens: applyAuraDiffsToTokens(tokens, diffs),
                  });
                }
              }, 80);
            });
            api.on?.('app:destroy', () => {
              unsubscribeAura?.();
              clearTimeout(auraTimer);
            });
          }
          return api.entities;
        });
        return loading;
      }

      installSceneMedia(api, load);

      function invoke(method, ...args) {
        return load().then(entityApi => entityApi?.[method]?.(...args));
      }

      function requestImport(request = {}) {
        const normalized = typeof request === 'string' ? { actorType: request } : (request || {});
        const actorType = ['pc', 'monster', 'npc', 'summon'].includes(String(normalized.actorType))
          ? String(normalized.actorType)
          : 'pc';
        const defaultDisp = (actorType === 'pc' || actorType === 'summon') ? 'friendly' : actorType === 'monster' ? 'hostile' : 'neutral';
        const disposition = ['friendly', 'neutral', 'hostile'].includes(String(normalized.disposition))
          ? String(normalized.disposition)
          : defaultDisp;
        pendingImport = {
          actorId: String(normalized.actorId || '').trim() || null,
          actorType,
          disposition,
          ...(normalized.folder ? { folder: normalized.folder } : {}),
        };
        // This click must stay in the original trusted user gesture. Loading the
        // XLSX runtime before opening the picker loses activation in Edge/Chrome.
        xlsxInput.value = '';
        xlsxInput.click();
        return true;
      }

      async function handleImportFile() {
        const file = xlsxInput.files?.[0] || null;
        const context = pendingImport || { actorId: null, actorType: 'pc', disposition: 'friendly' };
        pendingImport = null;
        xlsxInput.value = '';
        if (!file) return;
        try {
          const entityApi = await load();
          await entityApi?.importFile?.(file, context);
        } catch (error) {
          console.error('[RPGmap Entity Import] failed', error);
          api.showToast?.(`角色卡导入失败：${error?.message || error}`, 'error');
        }
      }

      function handleActorTabClick(event) {
        if (event.target?.closest?.('[data-ui-panel="actors"]')) void load();
      }

      function handleTokenDoubleClick(event) {
        if (!event.target?.closest?.('.rpg-token-v2')) return;
        const tokenId = api.selection?.getPrimaryTokenId?.();
        if (tokenId) void invoke('openToken', tokenId);
      }

      function handleCharacterSheetKey(event) {
        if (event.code !== 'KeyC'
          || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
          || event.repeat || isKeyboardShortcutBlocked(event, documentNode)) return;
        const tokenId = api.selection?.getPrimaryTokenId?.();
        if (tokenId) void invoke('openToken', tokenId);
      }

      // Auto-load Combat HUD when a token is selected or combat becomes active
      const unsubscribeSelection = api.selection?.subscribe?.(snapshot => {
        if (snapshot?.primaryId || snapshot?.ids?.length) void load();
      });
      const loadCombat = event => {
        if (loading || destroyed) return;
        const combat = event?.detail?.state?.preferences?.combatSystem?.combat || api.combat?.getCombat?.();
        if (combat?.state === 'active') void load();
      };
      const combatListeners = ['state:commit', 'state:import', 'combat:change'].map(name => api.on?.(name, loadCombat));
      if (api.selection?.getPrimaryTokenId?.()) void load();
      else queueMicrotask(() => loadCombat());

      api.entities = {
        canImportXlsx: typeof api.ruleset?.importers?.xlsx?.importFile === 'function',
        openActor: (...args) => invoke('openActor', ...args),
        previewCareer: (...args) => invoke('previewCareer', ...args),
        openToken: (...args) => invoke('openToken', ...args),
        placeActor: (...args) => invoke('placeActor', ...args),
        requestImport,
        removeActor: (...args) => invoke('removeActor', ...args),
      };
      xlsxInput.addEventListener('change', handleImportFile, { signal: abort.signal });
      actorTabbar?.addEventListener('click', handleActorTabClick, true);
      mapElement.addEventListener('dblclick', handleTokenDoubleClick, true);
      documentNode.addEventListener('keydown', handleCharacterSheetKey, true);
      api.on?.('app:destroy', () => {
        destroyed = true;
        abort.abort();
        unsubscribeSelection?.();
        combatListeners.forEach(off => off?.());
        actorTabbar?.removeEventListener('click', handleActorTabClick, true);
        mapElement.removeEventListener('dblclick', handleTokenDoubleClick, true);
        documentNode.removeEventListener('keydown', handleCharacterSheetKey, true);
        pendingImport = null;
        xlsxInput.remove();
      });
    },
  };
}
