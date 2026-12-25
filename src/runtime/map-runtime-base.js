import 'leaflet/dist/leaflet.css';
import '../styles.css';
import '../ui/design-tokens.css';
import '../ui/workbench.css';
import '../ui/scene-triggers.css';
import '../ui/scene-parties.css';
import '../actions/ui/spell-aim.css';
import '../ui/inspector-desk.css';
import '../ui/panels.css';
import '../ui/vision-panel.css';
import '../ui/dice-tray.css';
import '../entities/sheet/presentation.css';
import '../ui/portal-controls.css';
import '../ui/rule-card-dialog.css';

import { createRpgMapRuntime } from '../engine/runtime.js';
import { createAppLifecycleSystem } from '../engine/lifecycle.js';
import { createMeasurementSystem } from '../measurement/index.js';
import { createEntitySystem } from '../entities/index.js';
import { createAppShellUi } from '../ui/index.js';
import { createSelectionSystem } from '../selection/index.js';
import { createFeatureInteractionSystem } from '../interaction/index.js';
import { createTokenElevationSystem } from '../elevation/index.js';
import { createHealthSystem } from '../health/index.js';
import { createChatSystem } from '../chat/index.js';
import { createDice3dSystem } from '../ui/dice3d/index.js';
import { createDiceTraySystem } from '../ui/dice-tray.js';
import { createDamageSystem } from '../damage/index.js';
import { createHealingSystem } from '../healing/index.js';
import { createCombatSystem } from '../combat/index.js';
import { createMultiplayerSystem } from '../multiplayer/index.js';
import { createMultiplayerHostBootstrapSystem } from '../multiplayer/host-bootstrap.js';
import { createStatusSystem, createStatusUiSystem } from '../status/index.js';
import {
  createTokenRuntimeSystem,
  createTokenStatusBridgeSystem,
} from '../token/index.js';
import { createTokenRendererSystem } from '../render/token-layer.js';
import { createSceneAreaSystem } from '../scene/areas.js';
import { createSceneAreaHandleSystem } from '../scene/area-handles.js';
import { createActionAimingSystem } from '../actions/ui/aiming-controller.js';
import { createSceneManagerSystem } from '../scene/manager.js';
import { createVisionFogSystem } from '../vision/index.js';
import { createLightweightMarkerSystem } from '../marker/index.js';
import { createPermissionSystem } from '../permissions/index.js';
import { createDocumentBackendSystem } from '../documents/index.js';
import { createPerformanceDiagnosticsSystem } from '../diagnostics/runtime.js';
import { createTemplateLibrarySystem } from '../library/runtime.js';
import { createJournalSystem } from '../journal/runtime.js';
import { resolveRulesetReference, setActiveRuleset } from '../ruleset/index.js';
import { registerPf1eActions } from '../rulesets/pf1e/action-index.js';
import { registerPf1eSpells } from '../rulesets/pf1e/spell-index.js';

async function loadSpellIndex() {
  try {
    const response = await fetch('/api/compendiums/pf1e-spell-index', { cache: 'no-cache' });
    if (!response.ok) throw new Error(String(response.status));
    const { spells, actions } = await response.json();
    registerPf1eSpells(spells);
    registerPf1eActions(actions || []);
  } catch (error) {
    registerPf1eSpells([]);
    registerPf1eActions([]);
    console.warn('未载入 PF1e 规则卡索引，仅可使用基础动作和法术', error);
  }
}

export async function startMapRuntimeBase({
  appContainer,
  bootstrapStorage,
  mapPackageRegistry,
  mapReference,
  raw,
  rulesetReference,
  serverRuntime,
  worldId,
  worldManager,
  worldName,
  setBootStatus = () => {},
  runtimeAdapters,
  storageAdapter,
  createWorldSystem,
  createMovementSystem,
  createContentSystem,
  bindRuntimeWorldCatalog = () => {},
} = {}) {
  const ruleset = resolveRulesetReference(rulesetReference);
  setActiveRuleset({ id: ruleset.id, version: ruleset.version });
  const [mapPackage] = await Promise.all([mapPackageRegistry.load(mapReference),
    ruleset.id === 'pf1e' && serverRuntime && loadSpellIndex()]);
  const initialLoad = await runtimeAdapters.prepare({ worldId, worldName, mapPackage, ruleset, storageAdapter,
    indexedDB: appContainer.ownerDocument.defaultView.indexedDB, raw: serverRuntime ? null : raw });

  setBootStatus(serverRuntime
    ? `World：${worldName} · ${ruleset.title} · 正在连接服务器…`
    : `World：${worldName} · ${ruleset.title} · 正在载入 ${mapPackage.title || mapPackage.id}…`);

  const selectionSystem = createSelectionSystem();
  const runtime = createRpgMapRuntime({
    container: appContainer,
    worldId,
    worldName,
    mapPackage,
    ruleset,
    storageAdapter,
    initialLoad,
    runtimeAdapters,
    loadPortalMap: reference => mapPackageRegistry.load(reference),
    tools: [
      createAppLifecycleSystem(),
      createPerformanceDiagnosticsSystem(),
      createContentSystem({ serverRuntime, worldId }),
      createWorldSystem({ worldId, worldName }),
      createDocumentBackendSystem(),
      createTokenRuntimeSystem(),
      selectionSystem,
      createPermissionSystem(),
      createMovementSystem({ defaultStep: 5, autoStep: true }),
      createEntitySystem({ dropLegacyMarkers: false }),
      createStatusSystem(),
      createTokenStatusBridgeSystem(),
      createStatusUiSystem(),
      createVisionFogSystem(),
      createTokenRendererSystem(),
      createFeatureInteractionSystem(),
      createTokenElevationSystem(),
      createSceneAreaSystem(),
      createSceneAreaHandleSystem(),
      createActionAimingSystem(),
      {
        register(api) {
          let loaded = false;
          let destroyed = false;
          const ensure = () => {
            if (loaded || destroyed) return;
            loaded = true;
            void import('../ui/action-hotbar.js').then(({ createActionHotbarSystem }) => {
              if (!destroyed) createActionHotbarSystem().register(api);
            });
          };
          const unsub = api.selection?.subscribe?.(snapshot => {
            if (snapshot?.ids?.length) {
              unsub?.();
              ensure();
            }
          });
          if (api.selection?.getSelectedTokenIds?.()?.length) {
            unsub?.();
            ensure();
          }
          api.on?.('app:destroy', () => {
            destroyed = true;
            unsub?.();
          });
        },
      },
      {
        register(api) {
          // Hosted worlds receive runtime return portals after boot. Even a
          // single-floor map without authored portals can have exits or pits.
          let destroyed = false;
          if (api.floors?.hasMultiFloor?.()) {
            void import('../ui/floor-controls.js').then(({ createFloorControlsSystem }) => {
              if (!destroyed) createFloorControlsSystem().register(api);
            });
          }
          if (api.portals) {
            void import('../ui/portal-controls.js').then(({ createPortalControlsSystem }) => {
              if (!destroyed) createPortalControlsSystem().register(api);
            });
          }
          const unsubSelect = api.on?.('token:select', (event) => {
            const tokenId = event?.detail?.tokenId || event?.detail?.id;
            const token = tokenId ? api.tokens?.get?.(tokenId) : null;
            if (token) api.floors?.syncFromToken?.(token);
          });
          api.on?.('app:destroy', () => {
            destroyed = true;
            unsubSelect?.();
          });
        },
      },
      createAppShellUi(),
      createSceneManagerSystem({
        mapPackages: mapPackageRegistry,
        worldCatalogManager: worldManager,
        worldId,
      }),
      createTemplateLibrarySystem({ serverRuntime }),
      createJournalSystem({ serverRuntime }),
      createLightweightMarkerSystem(),
      createMeasurementSystem(),
      createHealthSystem(),
      createDice3dSystem(),
      createChatSystem({ selection: selectionSystem }),
      createDiceTraySystem(),
      createDamageSystem({ selection: selectionSystem }),
      createHealingSystem({ selection: selectionSystem }),
      createCombatSystem({ selection: selectionSystem }),
      createMultiplayerSystem(),
      createMultiplayerHostBootstrapSystem(),
    ],
  });

  bindRuntimeWorldCatalog({ runtime, worldManager, worldId });
  return runtime;
}
