import { castingAllocations } from './sheet/casting.js';
import { createCheckController } from './sheet/check-events.js';
import { journalGeometry } from './sheet/journal.js';
import { installJournalStyle } from './sheet/journal-style.js';
import { targetFromSheet } from '../ui/compendium/transfer.js';
import { createActorFromImport, addFormToActor } from './model.js';
import { isKeyboardShortcutBlocked } from '../ui/keyboard-guard.js';
import { captureCardContext, checkCardApproval } from '../ui/cards/context.js';
import {
  describeActor,
  describeActorSheet as describeActorSheetDocument,
  performActorOperation as performActorDocumentOperation,
} from '../actor/index.js';
import { importActorXlsx } from './xlsx-importer.js';
import { imageToAvatarBlob, imageToAvatarDataUrl } from './avatar.js';
import { EntityStore } from './store.js';
import { upsertCanonicalActor } from './actor-operations.js';
import { createEntityTokenController } from './token-controller.js';
import { createActorSheetManager } from './sheet-manager.js';
import { worldStorageId } from './sheet-policy.js';
import { ActorSheet } from './sheet/actor-sheet.js';
import { SheetFieldDrafts } from './sheet/field-drafts.js';
import { initializeSheetFields, readSheetControl, reconcileSheetNode, writeSheetControl } from './sheet/reconcile.js';
import { normalizeActorPublicProfile } from '../actor/public-profile.js';
import { renderUiIcon } from '../ui/icons.js';
import { openInputDialog, openConfirmDialog, openActorClassificationDialog } from '../ui/input-dialog.js';
import { ACTOR_DISPOSITION_LABELS, defaultDispositionForActorType, normalizeDisposition, resolveActorDisposition } from '../actor/classification.js';
import {
  actorUiCapabilities,
  classifyNewImportedActor,
  decodeEntityData,
  editableEntityTarget,
  entityAvatarHtml,
  escapeEntityHtml,
  installEntityStyles,
  renderEntitySheetSections,
} from './sheet-renderer.js';
import {
  canManageStatusDefinitions,
  canManageStatuses,
  createStatusUiController,
  installStatusUiStyles,
  renderActorStatusSheet,
  renderStatusStrip,
  resolveStatusUiSnapshot,
} from '../status/ui.js';
import { resolveActiveDistanceUnit } from '../measurement/units.js';
import { installActionUiStyles, renderActorActionsTab } from '../actions/ui/sheet-panel.js';
import { openActionEditorModal } from '../actions/ui/editor-modal.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { duplicateActionWithNewId, serializeActionsJson } from '../actions/ui/io.js';
import { deriveActorDocument } from '../actor/index.js';
import {
  buildCampaignDirectoryModel,
  classifyActorDirectoryCategory,
  installDirectoryStyles,
  normalizeDirectoryFolds,
  normalizeWorldFolders,
  renderDirectoryPanelHtml,
} from '../ui/campaign-directory.js';
import { createActorTokenAtPoint } from '../token/placement.js';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import {
  exportActorCardJson,
  parseActorCardJson,
} from '../content/exchange-format.js';
import {
  renderModernChecksTab,
  renderModernFeaturesTab,
  renderModernInventoryTab,
  renderModernOverviewTab,
  renderModernSheetHero,
  renderPendingApprovalBar,
  renderSpellSlotsStrip,
  resolveSheetUiConfig,
} from './sheet/modern-tabs.js';
import { ruleControl, rulePanel } from '../ruleset/interface.js';
import { renderRuleSheetTab, ruleSheetIcon } from './sheet/rule-layout.js';

function id(value) {
  return String(value ?? '').trim();
}

function activeSceneId(api) {
  return id(api.tokens?.getActiveSceneId?.() || api.world?.get?.()?.activeSceneId);
}

// The token drawer displays coordinates. Ordinary sheet parts read fresh
// token data when opened or used, and have no dependency on x/y alone.
export function canSkipSheetMovement(changes, record, drawerOpen) {
  if (!record.tokenId || drawerOpen || record.tab === 'token' || record.tab === 'token-vision') return false;
  return Array.isArray(changes) && changes.length > 0 && changes.every(change => {
    if (change.document?.type !== 'Token' || !['move', 'update'].includes(change.action)
      || change.removed?.length) return false;
    const fields = Object.keys(change.changed || {});
    return fields.length > 0 && fields.every(field => field === 'x' || field === 'y');
  });
}

export function sheetStatusToken(tokens, actorId, token, selectedTokenId) {
  if (token || !selectedTokenId) return token;
  const selected = tokens.get(selectedTokenId);
  return selected && id(selected.actorId) === id(actorId) ? selected : null;
}

export function createEntityUiTool(options = {}) {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const shell = mapElement.closest('.app-shell') || documentNode;
      installEntityStyles(documentNode);
      installStatusUiStyles(documentNode);
      installActionUiStyles(documentNode);
      installDirectoryStyles(documentNode);

      const store = new EntityStore(api, { canonicalTokenReads: true });
      const migration = store.load({
        migrateLegacy: api.isLocalWorldActive?.() !== false,
        dropMarkers: options.dropLegacyMarkers !== false,
      });
      const describeActorSheet = actor => describeActorSheetDocument(actor, store.actorContext(actor));
      function nextFormOperation(actor) {
        const { variants = [], currentVariantId } = describeActorSheet(actor) || {};
        if (variants.length < 2) return null;
        const current = variants.findIndex(v => v.id === currentVariantId);
        if (current < 0) return { type: 'variant.cycle', direction: 1 };
        // Use the same guarded change as the form selector and the battle HUD.
        // A second click on the old form must not advance another step.
        return { type: 'variant.set', variantId: variants[(current + 1) % variants.length].id, expectedValue: currentVariantId };
      }
      const performActorOperation = (actor, operation) => performActorDocumentOperation(
        actor,
        operation,
        store.actorContext(actor),
      );
      const sheetManager = createActorSheetManager({
        storage: windowNode?.localStorage || null,
        storageKey: `rpgmap.ui.actor-sheets.v1.${worldStorageId(api)}`,
        initialGeometry: ({ index }) => {
          if (api.ruleset?.catalogue?.compendium?.checks && !api.ruleset.ui?.layout) return journalGeometry(windowNode,index);
          const width = Math.min(740, Math.max(560, windowNode.innerWidth * .52));
          return { left: Math.max(8, windowNode.innerWidth - width - index * 22), top: 56 + index * 8, width, height: Math.max(360, windowNode.innerHeight - 84 - index * 8) };
        },
      });

      let selectedTokenId = null;
      let activeSheetKey = null;
      let pendingAvatarSheetKey = null;
      let renderingPanel = false;
      let importBusy = false;
      let destroyed = false;
      const lifetime = new AbortController();
      const subscriptions = [];
      function listen(node, type, handler, capture = false) {
        node.addEventListener(type, handler, capture);
        subscriptions.push(() => node.removeEventListener(type, handler, capture));
      }
      const publicProfilePending = new Set();
      const publicProfilePreview = new Set();
      const publicProfileDrafts = new Map();
      const publicProfileFeedback = new Map();
      const sheetInstances = new Map();
      const fieldDrafts = new Map();
      const pendingSheetRenders = new Map();
      const actionFilters = new Map();
      const skillSearchMap = new Map();
      const deriveChecks = actor => deriveActorDocument(actor,store.actorContext(actor,{includeStandardSkills:true}));
      const checks = createCheckController({api,derive:deriveChecks,status:setStatus,update:refreshCheckView});
      const invFilterMap = new Map();
      const invSearchMap = new Map();
      const featFilterMap = new Map();
      const statusLibFilterMap = new Map();
      const statusLibQueryMap = new Map();
      const editingItemMap = new Map();
      const editingFeatureMap = new Map();
      const editingClassMap = new Map();
      const pendingApprovalDrafts = new Map();
      const tokenSettingsOpenMap = new Map();
      let sheetRenderFrame = null;
      let panelRenderFrame = null;
      let actorSearch = '';
      let actorScope = 'all';

      const foldStorageKey = `rpgmap.ui.directory-folds.v1.${worldStorageId(api)}`;
      let savedFolds;
      try {
        savedFolds = JSON.parse(windowNode?.localStorage?.getItem?.(foldStorageKey) || '[]');
      } catch { /* ignore storage errors */ }
      const foldedDirectoryKeys = normalizeDirectoryFolds(savedFolds);
      function persistDirectoryFolds() {
        try { windowNode?.localStorage?.setItem?.(foldStorageKey, JSON.stringify([...foldedDirectoryKeys])); } catch { /* ignore */ }
      }
      const actorCardCache = new Map();
      const rulesetCapabilities = actorUiCapabilities(api.ruleset);

      const panel = api.uiPanels?.actors;
      if (!panel) throw new Error('Entity UI requires canonical Actor panel ownership');
      const toolbar = shell.querySelector('.toolbar-right');

      const avatarInput = documentNode.createElement('input');
      avatarInput.type = 'file';
      avatarInput.dataset.entityAvatarFile = '';
      avatarInput.accept = 'image/png,image/jpeg,image/webp';
      avatarInput.hidden = true;
      toolbar?.append(avatarInput);

      const actorJsonInput = documentNode.createElement('input');
      actorJsonInput.type = 'file';
      actorJsonInput.dataset.entityActorJsonFile = '';
      actorJsonInput.accept = '.json,application/json';
      actorJsonInput.hidden = true;
      toolbar?.append(actorJsonInput);
      let pendingActorJsonSheetKey = null;
      let pendingNewActorJsonMeta = null;

      function downloadJsonFile(filename, data) {
        const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
        const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
        const url = windowNode.URL?.createObjectURL?.(blob);
        if (!url) return false;
        const link = documentNode.createElement('a');
        link.href = url;
        link.download = filename;
        documentNode.body?.append(link);
        link.click();
        link.remove();
        windowNode.setTimeout?.(() => windowNode.URL?.revokeObjectURL?.(url), 1000);
        return true;
      }

      function entityState() { return store.state; }
      function canonicalTokens() { return api.tokens?.list?.() || []; }
      function setStatus(message) {
        const node = shell.querySelector('[data-role="map-status"]');
        if (node) node.textContent = message;
      }
      function indicator(message) {
        const node = documentNode.createElement('div');
        node.className = 'entity-indicator';
        node.textContent = message;
        (mapElement.parentElement || mapElement).append(node);
        windowNode.setTimeout?.(() => node.remove(), 1300);
      }
      function backdropForKey(key) {
        return [...documentNode.querySelectorAll('.entity-sheet-backdrop[data-sheet-window-key]')]
          .find(node => node.dataset.sheetWindowKey === String(key || '')) || null;
      }
      function recordForSheet(sheet) {
        return sheetManager.get(sheet?.dataset?.sheetWindowKey || '') || null;
      }
      function recordForNode(node) {
        return recordForSheet(node?.closest?.('.entity-sheet'));
      }
      function resolveSheetRecord(record) {
        if (!record || destroyed) return null;
        const baseActor = store.actor(record.actorId);
        if (!baseActor) return null;
        if (!record.tokenId) return { record, actor: baseActor, baseActor, token: null };
        if (id(record.sceneId) !== activeSceneId(api)) return null;
        const token = api.tokens?.get?.(record.tokenId);
        if (!token || id(token.actorId) !== id(record.actorId)) return null;
        if (token.audienceVisibility === 'vague') return null;
        if (token.audienceRestricted || baseActor.audienceRestricted) {
          // A public instance and an explicitly readable template can share an
          // actor id. Do not merge an empty public delta into the private base.
          const actor = baseActor.audienceRestricted ? baseActor : {
            id:baseActor.id, name:baseActor.name, img:baseActor.img, type:baseActor.type,
            publicProfile:baseActor.publicProfile, audienceRestricted:true, system:{}, effects:[],
          };
          return { record, actor, baseActor, token };
        }
        if (token.actorLink !== false) return { record, actor: baseActor, baseActor, token };
        try {
          const actor = api.tokens?.resolveActor?.(token.id)?.actor || baseActor;
          return { record, actor, baseActor, token };
        } catch {
          return { record, actor: baseActor, baseActor, token };
        }
      }
      function activeSheetContext() {
        return resolveSheetRecord(sheetManager.get(activeSheetKey));
      }
      function contextForNode(node) {
        return resolveSheetRecord(recordForNode(node)) || activeSheetContext();
      }
      function refreshZOrder() {
        for (const record of sheetManager.list()) {
          const backdrop = backdropForKey(record.key);
          if (backdrop) backdrop.style.zIndex = String(record.zIndex);
        }
      }
      function focusSheet(key) {
        const record = sheetManager.activate(key);
        if (!record) return false;
        activeSheetKey = record.key;
        refreshZOrder();
        return true;
      }
      function applyGeometry(record) {
        const backdrop = backdropForKey(record?.key);
        const sheet = backdrop?.querySelector?.('.entity-sheet');
        if (!backdrop || !sheet || !record) return;
        backdrop.style.zIndex = String(record.zIndex);
        if (sheet.classList.contains('entity-limited-sheet')) {
          // A public summary fits above the battle HUD. Keep its drag position
          // separate so a temporary access change never shrinks the full card.
          const width=Math.min(windowNode.innerWidth-16,410);
          sheet.style.width=width+'px';
          sheet.style.height='auto';
          sheet.style.left=Math.max(8,Math.min(windowNode.innerWidth-width-8,record.summaryPos?.left ?? 84))+'px';
          sheet.style.top=Math.max(8,Math.min(windowNode.innerHeight-sheet.offsetHeight-8,record.summaryPos?.top ?? 108))+'px';
          return;
        }
        if (sheet.classList.contains('jr-sheet')) {
          const vw=windowNode.innerWidth,vh=windowNode.innerHeight;
          const width=Math.min(record.width,vw-12), height=Math.min(record.height,vh-12);
          sheet.style.left=Math.round(Math.max(6,Math.min(vw-width-6,record.left)))+'px';
          sheet.style.top=Math.round(Math.max(6,Math.min(vh-height-6,record.top)))+'px';
          sheet.style.width=Math.round(width)+'px';
          sheet.style.height=Math.round(height)+'px';
          return;
        }
        if (record.left != null) sheet.style.left = `${Math.round(record.left)}px`;
        if (record.top != null) sheet.style.top = `${Math.round(record.top)}px`;
        if (record.width != null) sheet.style.width = `${Math.round(record.width)}px`;
        if (record.height != null) sheet.style.height = `${Math.round(record.height)}px`;
      }
      function captureSheetGeometry(key, rect = {}) {
        const parent = backdropForKey(key);
        if (parent?.hasAttribute('data-cb-pair') || parent?.querySelector('.jr-sheet.is-pinned')) return false;
        if (parent?.querySelector('.entity-limited-sheet')) {
          const active=sheetManager.get(key);
          if (active) {
            active.summaryPos={left:rect.left,top:rect.top};
            applyGeometry(active);
          }
          return Boolean(active);
        }
        const record = sheetManager.capture(key, rect);
        if (record) applyGeometry(record);
        return Boolean(record);
      }
      function closeSheet(key = activeSheetKey, { ifClean = false } = {}) {
        const target = String(key || '');
        if (!target) return false;
        if (ifClean && (sheetManager.get(target)?.pinned
          || [publicProfileDrafts, pendingApprovalDrafts, editingItemMap, editingFeatureMap, editingClassMap].some(m => m.has(target))
          || [...(fieldDrafts.get(target)?.fields.values() || [])].some(f => f.dirty || f.pending || f.error || f.conflict))) return false;
        backdropForKey(target)?.remove();
        sheetInstances.get(target)?.dispose?.();
        sheetInstances.delete(target);
        fieldDrafts.delete(target);
        pendingSheetRenders.delete(target);
        publicProfileDrafts.delete(target);
        pendingApprovalDrafts.delete(target);
        tokenSettingsOpenMap.delete(target);
        editingItemMap.delete(target);
        editingFeatureMap.delete(target);
        editingClassMap.delete(target);
        checks.clear(target);
        for (const map of [publicProfileFeedback, publicProfilePreview, actionFilters, skillSearchMap,
          invFilterMap, invSearchMap, featFilterMap, statusLibFilterMap, statusLibQueryMap]) map.delete(target);
        const closed = sheetManager.close(target);
        if (!closed) return false;
        if (activeSheetKey === target) activeSheetKey = sheetManager.list().at(-1)?.key || null;
        refreshZOrder();
        return true;
      }

      function draftsFor(record) {
        if (!fieldDrafts.has(record.key)) fieldDrafts.set(record.key, new SheetFieldDrafts());
        return fieldDrafts.get(record.key);
      }

      function renderFieldNotices(record) {
        const sheet = backdropForKey(record.key)?.querySelector('.entity-sheet');
        if (!sheet) return;
        let host = sheet.querySelector(':scope > [data-sheet-field-notices]');
        if (!host) {
          host = documentNode.createElement('div');
          host.dataset.sheetFieldNotices = '';
          host.className = 'entity-field-notices';
          host.setAttribute('role', 'status');
          sheet.append(host);
        }
        const notices = draftsFor(record).notices();
        host.hidden = !notices.length;
        host.replaceChildren(...notices.map(notice => {
          const row = documentNode.createElement('div');
          const label = documentNode.createElement('span');
          const control = [...sheet.querySelectorAll('input,textarea,select')].find(node => node.dataset.sheetFieldKey === notice.key);
          const fieldName = control?.matches('[data-actor-name]') ? '名称' : control?.matches('[data-actor-party]') ? '队伍' : control?.matches('[data-actor-type]') ? '分类' : control?.matches('[data-actor-disposition]') ? '阵营倾向' : control?.closest('label')?.textContent?.trim().slice(0, 40) || control?.name || '字段';
          label.textContent = `${fieldName}：${notice.error || '服务器已更新，已保留你的输入'}`;
          row.append(label);
          for (const [action, text] of [['adopt', '采用服务器值'], ['retry', '重新提交']]) {
            const button = documentNode.createElement('button');
            button.type = 'button'; button.className = 'small-button'; button.textContent = text;
            button.dataset.sheetFieldResolution = action;
            button.dataset.sheetFieldKey = notice.key;
            button.disabled = notice.pending;
            row.append(button);
          }
          return row;
        }));
      }

      function applySheetParts(record, html, actorSheet, affected = null) {
        const started = api.diagnostics?.enabled ? windowNode.performance.now() : null;
        const template = documentNode.createElement('template');
        template.innerHTML = String(html || '').trim();
        const incomingBackdrop = template.content.firstElementChild;
        const incomingSheet = incomingBackdrop?.querySelector?.('.entity-sheet');
        if (!incomingBackdrop || !incomingSheet) return false;
        let backdrop = backdropForKey(record.key);
        if (!backdrop) {
          documentNode.body.append(incomingBackdrop);
          backdrop = incomingBackdrop;
          initializeSheetFields(backdrop, draftsFor(record));
        } else {
          const currentSheet = backdrop.querySelector('.entity-sheet');
          backdrop.className = incomingBackdrop.className;
          for (const attribute of [...incomingBackdrop.attributes]) {
            if (attribute.name !== 'style') backdrop.setAttribute(attribute.name, attribute.value);
          }
          if (!currentSheet) backdrop.append(incomingSheet);
          else {
            currentSheet.className = incomingSheet.className;
            for (const attribute of [...currentSheet.attributes]) {
              if (attribute.name !== 'style' && !incomingSheet.hasAttribute(attribute.name)) currentSheet.removeAttribute(attribute.name);
            }
            for (const attribute of [...incomingSheet.attributes]) {
              if (attribute.name !== 'style') currentSheet.setAttribute(attribute.name, attribute.value);
            }
            const selectors = [
              ['header', ':scope > .entity-sheet-header'],
              ['classification', ':scope > .sheet-token-drawer'],
              ['classification', ':scope > .entity-classification'],
              ['tabs', ':scope > .entity-sheet-tabs'],
              ['body', ':scope > .entity-sheet-body'],
              ['approval', ':scope > .sheet-approval-bar'],
            ];
            // A lazily opened drawer must be inserted before the tabs, not after the body.
            let nextPart = null;
            for (const [name, selector] of selectors.reverse()) {
              const currentPart = currentSheet.querySelector(selector);
              if (affected && !affected.has(name)) {
                nextPart = currentPart || nextPart;
                continue;
              }
              const incomingPart = incomingSheet.querySelector(selector);
              if (!incomingPart) {
                currentPart?.remove();
                continue;
              }
              if (!currentPart) {
                currentSheet.insertBefore(incomingPart, nextPart);
                initializeSheetFields(incomingPart, draftsFor(record));
              } else reconcileSheetNode(currentPart, incomingPart, { drafts: draftsFor(record) });
              nextPart = currentPart || incomingPart;
            }
          }
        }
        const previous = sheetInstances.get(record.key);
        if (previous !== actorSheet) previous?.dispose?.();
        sheetInstances.set(record.key, actorSheet);
        applyGeometry(sheetManager.get(record.key) || record);
        if (backdrop.dataset.renderedTab !== String(record.tab || '')) {
          backdrop.dataset.renderedTab = String(record.tab || '');
          const tabs = backdrop.querySelector('.entity-sheet-tabs');
          const selected = tabs?.querySelector('.entity-sheet-tab.active');
          if (selected) {
            const tabRect = selected.getBoundingClientRect();
            const hostRect = tabs.getBoundingClientRect();
            if (tabRect.right > hostRect.right) tabs.scrollLeft += tabRect.right - hostRect.right;
            else if (tabRect.left < hostRect.left) tabs.scrollLeft -= hostRect.left - tabRect.left;
          }
        }
        renderFieldNotices(record);
        if (started !== null) api.diagnostics.record('sheet.dom', windowNode.performance.now() - started);
        return true;
      }
      function closeAllSheets() {
        for (const record of [...sheetManager.list()]) closeSheet(record.key);
      }

      async function persistActorAndRender(actor, { source = 'entities:actor.edit', render = false } = {}) {
        if (destroyed) return false;
        try {
          await upsertCanonicalActor(api, actor, { source, render });
          return true;
        } catch (error) {
          console.error('[RPGmap Entity UI] canonical Actor update failed', error);
          setStatus(`角色更新失败：${error?.message || error}`);
          return false;
        } finally {
          store.load({ migrateLegacy: false, dropMarkers: false });
          renderPanel();
          renderRelatedSheets({ actorIds: [actor?.id].filter(Boolean) });
        }
      }

      async function performCanonicalRuntimeOperation(operation, {
        source = 'actor.runtime.perform',
        record = null,
        tokenId = null,
        actorId = null,
        sceneId = null,
      } = {}) {
        const context = record ? resolveSheetRecord(record) : null;
        if (destroyed || (record && !context)) return false;
        const targetTokenId = id(tokenId || context?.token?.id) || null;
        const targetActorId = id(actorId || context?.record?.actorId) || null;
        const targetSceneId = id(sceneId || context?.record?.sceneId || activeSceneId(api));
        const token = targetTokenId && targetSceneId === activeSceneId(api)
          ? api.tokens?.get?.(targetTokenId)
          : null;
        const actor = store.actor(targetActorId || token?.actorId);
        if (!actor) return false;
        const ops = (Array.isArray(operation) ? operation : [operation]).map(op => ({
          type: 'actor.runtime.perform',
          payload: targetTokenId
            ? { sceneId: targetSceneId, tokenId: targetTokenId, actorId: actor.id, operation: op }
            : { sceneId: targetSceneId, actorId: actor.id, operation:op },
        }));
        try {
          await api.world.performOperations(ops, { source });
          return true;
        } catch (error) {
          setStatus(`角色运行状态更新失败：${error?.message || error}`);
          return false;
        } finally {
          store.load({ migrateLegacy: false, dropMarkers: false });
          renderPanel();
          renderRelatedSheets({
            actorIds: [targetActorId, actor?.id].filter(Boolean),
            tokenIds: [targetTokenId].filter(Boolean),
          });
        }
      }

      function capabilities() {
        return api.multiplayer?.getCapabilities?.() || {
          canManageStructure: true,
          canImportActors: true,
          canEditActor: () => true,
          canPlaceActor: () => true,
        };
      }
      function canEditSheetActions(actor, token) {
        return actor.audienceRestricted !== true && (token
          ? !api.multiplayer?.getStatus?.()?.connected || api.multiplayer?.canControlToken?.(token.id) === true
          : capabilities().canEditActor?.(actor.id) !== false);
      }
      function requireStructure(message = '只有 GM 可以修改角色或 Token 结构') {
        if (capabilities().canManageStructure) return true;
        setStatus(message);
        return false;
      }
      function requireActorEdit(actorId) {
        if (capabilities().canEditActor?.(actorId)) return true;
        setStatus('当前只能查看该角色：需要 OWNER 权限且必须轮到该角色行动');
        return false;
      }
      function requireActorStructureEdit(record) {
        if (!record || record.tokenId || record.interactionMode !== 'edit') {
          setStatus('请先切换到“编辑卡片”模式');
          return false;
        }
        return requireActorEdit(record.actorId);
      }

      function currentSheetEditMode() {
        const mode = api.world?.get?.()?.settings?.playerSheetEditMode;
        return mode === 'direct' ? 'direct' : 'approval';
      }
      function isCurrentUserGm() {
        const mp = api.multiplayer?.getStatus?.();
        return !mp?.connected || mp?.session?.role === 'gm';
      }
      function sheetPermissionLevel(actor) {
        if (actor?.audienceRestricted === true) return 'limited';
        return api.permissions?.actorLevel?.(actor?.id)
          || (isCurrentUserGm() ? 'gm' : 'owner');
      }

      function createLiveActorSheet(actor, token, record, { canRuntimeEdit = false } = {}) {
        return new ActorSheet({
          actor,
          token,
          permissionLevel: sheetPermissionLevel(actor),
          mode: record?.interactionMode || 'play',
          canRuntimeEdit,
          canTokenEdit: token ? api.permissions?.can?.('token.edit', { token }) === true : false,
          sheetEditMode: currentSheetEditMode(),
        });
      }

      function previewActorWithDraft(actor, record) {
        const draft = pendingApprovalDrafts.get(record?.key);
        if (!draft?.operations?.length) return actor;
        const clone = structuredClone(actor);
        for (const op of draft.operations) {
          try { performActorOperation(clone, op); } catch { /* ignore preview error */ }
        }
        return clone;
      }

      function stageApproval(record, operations, summary) {
        const draft = pendingApprovalDrafts.get(record.key) || { operations: [], summaryLines: [], submitting: false };
        if (draft.submitting || draft.operations.length + operations.length > 64) {
          setStatus('请先完成当前审批草稿，每份最多 64 项操作');
          return false;
        }
        draft.operations.push(...operations);
        draft.summaryLines.push(summary);
        pendingApprovalDrafts.set(record.key, draft);
        setStatus(`已暂存修改（共 ${draft.operations.length} 项），点击底部「提交 GM 审批」生效`);
        renderSheetRecord(record);
        return true;
      }

      function editableSkillContext(record,actorId) {
        const live = sheetManager.get(record.key)===record && resolveSheetRecord(record);
        if (live?.actor?.id!==actorId || record.interactionMode!=='edit' ||
            live.actor.audienceRestricted || live.token?.audienceRestricted ||
            !(live.token ? requireRuntimeEdit(live.actor,record) : requireActorEdit(actorId))) return null;
        return live;
      }
      async function stageOrApplyEdit(record, context, { operation, summaryLine, source = 'entities:actor.edit' }) {
        const actor = context?.actor;
        if (!actor || !operation) return false;
        const runtimeAllowed = context.token
          ? (!api.multiplayer?.getStatus?.()?.connected || api.permissions?.can?.('token.control', { token: context.token }) === true)
          : api.permissions?.can?.('actor.edit', { actorId: actor.id, actor }) === true;
        const sheet = createLiveActorSheet(actor, context.token, record, { canRuntimeEdit: runtimeAllowed });
        if (sheet.context.requiresApproval) {
          return stageApproval(record,[operation],summaryLine || operation.type);
        }
        const mpConnected = api.multiplayer?.getStatus?.()?.connected === true;
        if (mpConnected && !isCurrentUserGm() && typeof api.multiplayer?.requestActorEdit === 'function') {
          try {
            await api.multiplayer.requestActorEdit({
              actorId: actor.id,
              ...(context.token ? { tokenId: context.token.id } : {}),
              patch: { operations: [operation] },
              summaryLines: [summaryLine || operation.type],
            });
            setStatus(`已直接应用修改：${summaryLine || operation.type}`);
            store.load({ migrateLegacy: false, dropMarkers: false });
            renderSheetRecord(record);
            return true;
          } catch (error) {
            setStatus(`修改失败：${error?.message || error}`);
            return false;
          }
        }
        return performCanonicalRuntimeOperation(operation, { source, record });
      }

      async function submitApprovalDraft(record) {
        const draft = pendingApprovalDrafts.get(record?.key);
        const context = resolveSheetRecord(record);
        if (!draft?.operations?.length || !context?.actor || draft.submitting) return false;
        draft.submitting = true;
        renderSheetRecord(record);
        try {
          if (typeof api.multiplayer?.requestActorEdit === 'function') {
            await api.multiplayer.requestActorEdit({
              actorId: context.actor.id,
              ...(context.token ? { tokenId: context.token.id } : {}),
              patch: { operations: draft.operations },
              summaryLines: draft.summaryLines,
            });
            pendingApprovalDrafts.delete(record.key);
            setStatus(`已向 GM 提交改卡审批申请（共 ${draft.operations.length} 项）`);
            return true;
          }
          for (const op of draft.operations) {
            await performCanonicalRuntimeOperation(op, { source: 'entities:actor.approval-fallback', record });
          }
          pendingApprovalDrafts.delete(record.key);
          return true;
        } catch (error) {
          draft.submitting = false;
          setStatus(`提交改卡审批失败：${error?.message || error}`);
          return false;
        } finally {
          renderSheetRecord(record);
        }
      }

      function collectModifiersFromForm(form) {
        const rows = [...form.querySelectorAll('[data-mod-row]')];
        const ids = new Set(rows.map(row => row.dataset.modId).filter(Boolean));
        return rows.map((row, idx) => {
          const target = String(row.querySelector('[data-mod-target]')?.value || '').trim();
          const value = Number(row.querySelector('[data-mod-value]')?.value || 0);
          const bonusType = String(row.querySelector('[data-mod-bonus-type]')?.value || 'untyped').trim();
          if (!target || !Number.isFinite(value)) return null;
          let modId = row.dataset.modId;
          if (!modId) {
            let i = idx + 1;
            while (ids.has(`mod-${i}`)) i++;
            modId = `mod-${i}`;
            ids.add(modId);
          }
          return { id: modId, target, value, bonusType, mode: row.dataset.modMode || 'add', label: row.dataset.modLabel || '' };
        }).filter(Boolean);
      }
      function requireRuntimeEdit(actor, record) {
        const context = resolveSheetRecord(record);
        if (context?.token) {
          const connected = api.multiplayer?.getStatus?.()?.connected;
          if (!connected || api.multiplayer?.canControlToken?.(context.token.id) === true) return true;
          setStatus('当前没有该 Token 实例的控制权限');
          return false;
        }
        if (['monster', 'npc', 'summon'].includes(String(actor?.type || ''))) {
          setStatus('怪物、NPC 与召唤物的运行状态必须从地图 Token 实例卡修改');
          return false;
        }
        return requireActorEdit(actor?.id);
      }

      const statusUi = createStatusUiController({
        api,
        documentNode,
        getContext: node => {
          const context = contextForNode(node);
          const actor = context?.actor || null;
          const allTokens = canonicalTokens();
          return {
            actor,
            token:context?.token,
            allTokens,
            tokens: context?.token
              ? [context.token]
              : actor
                ? allTokens.filter(token => id(token.actorId) === id(actor.id))
                : [],
          };
        },
        render: refreshStatusViews,
        setStatus,
      });

      const tokenController = createEntityTokenController({
        api,
        documentNode,
        mapElement,
        store,
        capabilities,
        setStatus,
        // Multi-window sheets no longer need to disappear while the map is in
        // placement mode. The wrapper is deliberately a no-op.
        closeSheet: () => {},
        renderPanel,
        renderSheet: renderAllSheets,
        onSelectToken(tokenId) { selectedTokenId = tokenId ? String(tokenId) : null; },
      });

      function renderPanel() {
        if (panelRenderFrame !== null || destroyed) return;
        panelRenderFrame = windowNode.requestAnimationFrame(() => {
          panelRenderFrame = null;
          renderPanelNow();
        });
      }

      function renderActorDirectoryCard(actor, subfolders = [], counts = new Map(), canManageStructure = false) {
        const count = counts.get(String(actor.id)) || 0;
        const canEditActor = capabilities().canEditActor?.(actor.id);
        const canPlaceActor = capabilities().canPlaceActor?.(actor.id);
        const isPc = String(actor.type || 'pc') === 'pc';
        const folderSig = subfolders.map(item => `${item.id}:${item.path || item.name}`).join(',');
        const accessKey = `${canManageStructure}:${canEditActor}:${canPlaceActor}:${actor.folder || ''}:${actor.disposition || ''}:${folderSig}`;
        const cached = actorCardCache.get(actor.id);
        if (cached?.actor === actor && cached.count === count && cached.accessKey === accessKey) return cached.html;
        const presentation = describeActor(actor, { ruleset: api.ruleset }) || {};
        const sheetCapabilities = actorUiCapabilities(api.ruleset, describeActorSheet(actor));
        const statusSnapshot = actor.audienceRestricted
          ? { actorStatuses: [], derivedStatuses: [] }
          : resolveStatusUiSnapshot(api, { actorId: actor.id });
        const statuses = [...statusSnapshot.actorStatuses, ...statusSnapshot.derivedStatuses];
        const dispLabel = ACTOR_DISPOSITION_LABELS[resolveActorDisposition(actor)] || '';
        const subtitle = actor.audienceRestricted
          ? '公开摘要'
          : [presentation.variantLabel || (api.ruleset?.ui?.layout ? api.ruleset.title : isPc ? '默认形态' : '独立模板'), dispLabel].filter(Boolean).join(' · ');
        const folderOptions = canManageStructure && subfolders.length
          ? `<label class="directory-folder-select">分组<select data-actor-folder data-actor-id="${escapeEntityHtml(actor.id)}" aria-label="${escapeEntityHtml(actor.name)} 所属分组"><option value="">根目录</option>${subfolders.map(sf => `<option value="${escapeEntityHtml(sf.id)}"${String(actor.folder || '') === sf.id ? ' selected' : ''}>${escapeEntityHtml(sf.path || sf.name)}</option>`).join('')}</select></label>`
          : '';
        const cardHtml = `<article class="entity-card directory-entry-row" data-actor-id="${escapeEntityHtml(actor.id)}" data-actor-type="${escapeEntityHtml(actor.type || 'pc')}" data-placement="${count ? 'placed' : 'unplaced'}" draggable="${canPlaceActor ? 'true' : 'false'}">
          <div class="entity-card-top">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-card-copy">
            <strong>${escapeEntityHtml(actor.name)}</strong>
            <small>${escapeEntityHtml(subtitle)} · ${count ? '本场 ' + count + ' 个棋子' : '尚未放置'}</small>
          </div></div>
          ${statuses.length ? `<div class="entity-card-status">${renderStatusStrip(statuses, { limit: 4 })}</div>` : ''}
          <div class="entity-card-actions">
            ${canPlaceActor ? `<button type="button" class="small-button primary" data-entity-action="place" data-id="${escapeEntityHtml(actor.id)}">放上地图</button>` : ''}
            <button type="button" class="small-button" data-entity-action="open" data-id="${escapeEntityHtml(actor.id)}">${actor.audienceRestricted ? '公开摘要' : '角色卡'}</button>
            ${count && !actor.audienceRestricted ? `<button type="button" class="small-button" data-entity-action="scene-tokens" data-id="${escapeEntityHtml(actor.id)}">本场 · ${count}</button>` : ''}
            ${!canEditActor ? '<small>只读</small>' : ''}
          </div>
          ${canPlaceActor || canManageStructure ? `<details class="entity-card-more"><summary>更多操作</summary><div class="entity-card-actions">${canPlaceActor && isPc ? '<label><input type="checkbox" data-entity-share checked> 共享角色数据</label>' : canPlaceActor ? '<small>独立实例</small>' : ''}${folderOptions}${canManageStructure && sheetCapabilities.hasVariants && sheetCapabilities.canImportXlsx ? `<button type="button" class="small-button" data-entity-action="add-form" data-id="${escapeEntityHtml(actor.id)}">导入新形态</button>` : ''}${canManageStructure ? `<button type="button" class="small-button danger" data-entity-action="delete" data-id="${escapeEntityHtml(actor.id)}">${isPc ? '删除角色' : '删除模板'}</button>` : ''}</div></details>` : ''}
        </article>`;
        actorCardCache.set(actor.id, { actor, count, accessKey, html: cardHtml });
        return cardHtml;
      }

      function currentSelectedActorContext() {
        const tokenId = selectedTokenId || api.selection?.getPrimaryTokenId?.() || null;
        if (!tokenId) return null;
        const token = api.tokens?.get?.(tokenId);
        if (!token) return null;
        const canControl = !api.multiplayer?.getStatus?.()?.connected || api.multiplayer?.canControlToken?.(token.id) === true;
        if (!canControl) return null;
        return {
          token,
          actorId: String(token.actorId || ''),
          synthetic: token.actorLink === false,
          sceneId: activeSceneId(api),
        };
      }

      function renderPanelNow() {
        if (destroyed || !panel) return;
        renderingPanel = true;
        const world = api.world?.get?.() || api.getState?.()?.preferences?.worldV2 || {};
        const actors = Array.isArray(entityState().actors) ? entityState().actors : [];
        const counts = new Map();
        for (const token of canonicalTokens()) counts.set(String(token.actorId), (counts.get(String(token.actorId)) || 0) + 1);
        const actorIds = new Set(actors.map(actor => actor.id));
        for (const key of actorCardCache.keys()) if (!actorIds.has(key)) actorCardCache.delete(key);
        const canManageStructure = capabilities().canManageStructure;
        const legacyMarkerCount = Array.isArray(api.getState().markers) ? api.getState().markers.length : 0;
        const worldActions = Array.isArray(world.actions) ? world.actions : [];
        const activeScene = (world.scenes || []).find(item => String(item.id) === String(world.activeSceneId)) || null;
        const sceneMarkers = Array.isArray(activeScene?.markers) ? activeScene.markers : (api.markers?.list?.() || []);

        const worldModel = buildCampaignDirectoryModel({
          actors,
          worldActions,
          markers: sceneMarkers,
          folders: world.folders,
          tokenCounts: counts,
          query: actorSearch,
          placementFilter: actorScope,
        });

        const hasSelectedToken = Boolean(currentSelectedActorContext());
        const unit = resolveActiveDistanceUnit(api);
        const html = renderDirectoryPanelHtml({
          ruleset: api.ruleset,
          search: actorSearch,
          placementFilter: actorScope,
          canManageStructure,
          canImportXlsx: rulesetCapabilities.canImportXlsx,
          legacyMarkerCount,
          worldModel,
          renderActorCard: (actor, subfolders) => renderActorDirectoryCard(actor, subfolders, counts, canManageStructure),
          foldedKeys: foldedDirectoryKeys,
          unit,
          hasSelectedToken,
        });
        const template = documentNode.createElement('template');
        template.innerHTML = html.trim();
        const existing = panel.querySelector(':scope > [data-entity-panel]');
        if (existing) reconcileSheetNode(existing, template.content.firstElementChild);
        else panel.replaceChildren(template.content.firstElementChild);
        queueMicrotask(() => { renderingPanel = false; });
      }

      function handleDirectorySearch(event) {
        if (!event.target.matches?.('[data-entity-search]')) return;
        actorSearch = event.target.value;
        renderPanelNow();
      }
      panel.addEventListener('input', handleDirectorySearch);
      async function handleDirectoryChange(event) {
        if (event.target.matches?.('[data-entity-scope]')) {
          actorScope = event.target.value;
          renderPanelNow();
          return;
        }
        if (event.target.matches?.('[data-actor-folder]')) {
          if (!requireStructure('只有 GM 可以移动角色分组')) { renderPanelNow(); return; }
          await moveActorToFolder(store.actor(event.target.dataset.actorId), event.target.value || null);
        }
      }
      async function moveActorToFolder(actor, nextFolder) {
          if (!actor || (actor.folder || null) === nextFolder) return;
          const expectedFolder = actor.folder || null;
          try {
            await api.world.performOperations([{
              type: 'actor.metadata.update',
              payload: {
                actorId: actor.id,
                changes: { folder: nextFolder },
                expected: { folder: expectedFolder },
              },
            }], { source: 'directory:actor.folder' });
            store.load({ migrateLegacy: false, dropMarkers: false });
            setStatus(`已移动「${actor.name}」到${nextFolder ? '子文件夹' : '分类根目录'}`);
          } catch (error) {
            setStatus(`移动分组失败：${error?.message || error}`);
          } finally {
            renderPanelNow();
          }
      }
      panel.addEventListener('change', handleDirectoryChange);

      function handleDirectoryToggle(event) {
        if (actorSearch.trim()) return;
        const details = event.target;
        if (!details?.matches?.('details[data-directory-fold-key]')) return;
        const key = details.dataset.directoryFoldKey;
        if (!key) return;
        if (details.open) foldedDirectoryKeys.delete(key);
        else foldedDirectoryKeys.add(key);
        persistDirectoryFolds();
      }
      panel.addEventListener('toggle', handleDirectoryToggle, true);

      let movingEntry = null;
      const clearDrop = () => panel.querySelector('.directory-drop-target')?.classList.remove('directory-drop-target');
      function endDirectoryDrag() { movingEntry = null; clearDrop(); }
      function handleDirectoryDragStart(event) {
        const summary = event.target.closest?.('summary[draggable="true"]');
        if (summary && event.dataTransfer) {
          const folderId = summary.closest('[data-subfolder-id]')?.dataset.subfolderId;
          if (!folderId || !capabilities().canManageStructure) return;
          movingEntry = { folderId };
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-rpgmap-folder', folderId);
          return;
        }
        const card = event.target?.closest?.('[data-actor-id][draggable="true"]');
        if (!card || !panel.contains(card)) return;
        const actorId = card.dataset.actorId;
        const actor = store.actor(actorId);
        if (!actor || !event.dataTransfer) return;
        const shareBox = card.querySelector('[data-entity-share]');
        const actorLink = String(actor.type || 'pc') === 'pc' ? (shareBox ? shareBox.checked !== false : true) : false;
        if (capabilities().canManageStructure) movingEntry = { actorId };
        event.dataTransfer.effectAllowed = movingEntry ? 'copyMove' : 'copy';
        event.dataTransfer.setData('application/x-rpgmap-actor', JSON.stringify({ actorId: actor.id, actorLink }));
        event.dataTransfer.setData('text/plain', actor.name || actor.id);
      }
      panel.addEventListener('dragstart', handleDirectoryDragStart);
      async function handleDirectoryDrop(event) {
        if (!movingEntry || !capabilities().canManageStructure) return;
        const target = event.target.closest?.('[data-subfolder-id],[data-directory-folder]');
        if (!target) { clearDrop(); return; }
        event.preventDefault();
        event.stopPropagation();
        const { actorId, folderId } = movingEntry;
        const parentId = target.dataset.subfolderId || null;
        if (event.type === 'dragover') {
          if (!target.classList.contains('directory-drop-target')) {
            clearDrop();
            target.classList.add('directory-drop-target');
          }
          return;
        }
        endDirectoryDrag();
        const category = target.closest('[data-directory-folder]').dataset.directoryFolder;
        const actor = actorId && store.actor(actorId);
        const folder = folderId && normalizeWorldFolders(api.world.get().folders).find(item => item.id === folderId);
        if ((actor ? classifyActorDirectoryCategory(actor) : folder?.category) !== category) {
          setStatus('只能移动到同一分类下的文件夹');
          return;
        }
        foldedDirectoryKeys.delete(parentId ? 'subfolder:' + parentId : 'world:' + category);
        persistDirectoryFolds();
        if (actor) return moveActorToFolder(actor, parentId);
        if (folderId === parentId || (folder.parentId || null) === parentId) return;
        try {
          await api.world.performOperations([{
            type: 'world.folder.upsert', payload: { folder: { ...folder, parentId } },
          }], { source: 'directory:folder.move' });
          renderPanelNow();
        } catch (error) { setStatus(`移动文件夹失败：${error?.message || error}`); }
      }
      panel.addEventListener('dragover', handleDirectoryDrop);
      panel.addEventListener('drop', handleDirectoryDrop);
      panel.addEventListener('dragend', endDirectoryDrag);

      function handleMapDragOver(event) {
        const types = [...(event.dataTransfer?.types || [])];
        if (!types.includes('application/x-rpgmap-actor')) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      }
      async function handleMapDrop(event) {
        const raw = event.dataTransfer?.getData?.('application/x-rpgmap-actor');
        if (!raw) return;
        event.preventDefault();
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch { return; }
        const actorId = String(parsed?.actorId || '').trim();
        if (!actorId || !store.actor(actorId)) return;
        if (!capabilities().canPlaceActor?.(actorId)) {
          setStatus('当前没有该角色的放置权限');
          return;
        }
        const latlng = api.map.mouseEventToLatLng?.(event);
        if (!latlng) return;
        const point = latLngToWorld(latlng, api.mapPackage.height);
        try {
          const result = await createActorTokenAtPoint(api, actorId, point, {
            actorLink: parsed.actorLink !== false,
          });
          if (!result.ok || !result.token) {
            setStatus('该位置不可放置棋子，请拖到地图可通行位置');
            return;
          }
          api.selection?.replace?.([result.token.id], result.token.id);
          selectedTokenId = String(result.token.id);
          setStatus(`已拖放棋子「${result.token.name || store.actor(actorId)?.name || actorId}」到地图`);
          renderPanel();
        } catch (error) {
          setStatus(`拖放棋子失败：${error?.message || error}`);
        }
      }
      mapElement.addEventListener('dragover', handleMapDragOver);
      mapElement.addEventListener('drop', handleMapDrop);

      const panelObserver = panel ? new MutationObserver(() => {
        if (!renderingPanel && !panel.querySelector('[data-entity-panel]')) queueMicrotask(renderPanel);
      }) : null;
      panelObserver?.observe(panel, { childList: true, subtree: false });

      function actorSheetBody(context, tab, actorSheet, previewActor, derived, panel, interactive, description) {
        const { actor, token, record } = context;
        const unit = resolveActiveDistanceUnit(api);
        if (tab === 'public-profile') {
          const draft = publicProfileDrafts.get(record.key);
          const editorSheet = createLiveActorSheet(actor, null, record);
          return editorSheet.renderPublicProfileEditor({
            statusDefinitions: api.world?.get?.()?.statusDefinitions || [],
            pending: publicProfilePending.has(record.key),
            feedback: publicProfileFeedback.get(record.key) || '',
            preview: publicProfilePreview.has(record.key),
            previewProfile: draft,
          });
        }
        const declared = panel ? renderRuleSheetTab({ ruleset: api.ruleset, panel, tab, actor: previewActor,
          description, interactive, gm: actorSheet.context.isGm, editable: actorSheet.context.editable }) : '';
        if (panel && tab !== 'status' && tab !== 'actions') return declared;
        if (tab === 'overview') {
          const snapshot = resolveStatusUiSnapshot(api, { actorId: actor.id, ...(token ? { tokenId: token.id } : {}) });
          return renderModernOverviewTab({
            actor: previewActor,
            token,
            derived,
            ruleset: api.ruleset,
            editable: actorSheet.context.editable,
            runtimeInteractive: actorSheet.context.runtimeInteractive,
            canEditDisposition: capabilities().canManageStructure,
            statuses: snapshot.statuses,
            unit,
          });
        }
        if (tab === 'checks') {
          return renderModernChecksTab({
            actor: previewActor,
            derived,
            ruleset: api.ruleset,
            editable: actorSheet.context.editable,
            canRoll: interactive && !pendingApprovalDrafts.get(record.key)?.operations?.length,
            instanceMode: token?.actorLink === false,
            ...checks.props(record),
            searchQuery: skillSearchMap.get(record.key) || '',
          });
        }
        if (tab === 'actions') {
          const canEditActions = canEditSheetActions(actor, token);
          const canCastActions = Boolean(token) && canEditActions;
          const spellStrip = renderSpellSlotsStrip({
            actor: previewActor,
            canManage: capabilities().canManageStructure,
            derived,
            ruleset: api.ruleset,
            editable: actorSheet.context.editable,
            runtimeInteractive: actorSheet.context.runtimeInteractive,
          });
          return `${declared}${spellStrip}${renderActorActionsTab({
            actor: previewActor,
            ruleset: api.ruleset,
            token,
            unit,
            canEdit: canEditActions,
            canCast: canCastActions,
            quickSpell: api.actions?.quickSpell,
            cardPack: api.ruleset?.actor?.ruleCards?.pack,
            cardLibrary: !actor.audienceRestricted && api.ruleset?.actor?.cardLibrary,
            canReadCards: !actor.audienceRestricted && !!(api.ruleset?.actor?.cardLibrary || api.ruleset?.catalogue?.compendium),
            derived,
            canEditCards: canEditActions && actorSheet.context.editable,
            spellcasting: derived?.spellcasting,
            activeCategory: actionFilters.get(record.key) || 'all',
          })}`;
        }
        if (tab === 'inventory') {
          return renderModernInventoryTab({
            actor: previewActor,
            derived,
            ruleset: api.ruleset,
            editable: actorSheet.context.editable,
            runtimeInteractive: actorSheet.context.runtimeInteractive,
            categoryFilter: invFilterMap.get(record.key) || 'all',
            searchQuery: invSearchMap.get(record.key) || '',
            unit,
            editingItem: editingItemMap.get(record.key) || null,
          });
        }
        if (tab === 'features') {
          return renderModernFeaturesTab({
            actor: previewActor,
            token,
            derived,
            ruleset: api.ruleset,
            editable: actorSheet.context.editable,
            categoryFilter: featFilterMap.get(record.key) || 'all',
            editingFeature: editingFeatureMap.get(record.key) || null,
            editingClass: editingClassMap.get(record.key) || null,
          });
        }
        if (tab === 'status') {
          const allTokens = canonicalTokens();
          const tokens = token
            ? [token]
            : allTokens.filter(item => id(item.actorId) === id(actor.id));
          const statusTargetAllowed = token
            ? capabilities().canControlToken?.(token.id) !== false
            : capabilities().canEditActor?.(actor.id) !== false;
          return declared + renderActorStatusSheet({
            api,
            actor,
            tokens,
            allTokens,
            selectedTokenIds: api.selection?.getSelectedTokenIds?.() || (selectedTokenId ? [selectedTokenId] : []),
            canManage: canManageStatuses(api) && statusTargetAllowed,
            canManageDefinitions: canManageStatusDefinitions(api),
            pendingKeys: statusUi.pendingKeys,
            libraryFilter: statusLibFilterMap.get(record.key) || 'all',
            libraryQuery: statusLibQueryMap.get(record.key) || '',
          });
        }
        if (tab === 'token') return tokenController.renderActorTokenSection(actor, token?.id);
        const tabDescription = (description.tabs || []).find(item => id(item.id) === id(tab));
        return tabDescription
          ? renderEntitySheetSections(tabDescription.sections)
          : '<div class="entity-empty">规则包没有提供这个角色卡页签。</div>';
      }

      function publicProfileFromSheet(record, { baseline = false } = {}) {
        const root = backdropForKey(record?.key)?.querySelector('[data-public-profile-editor]');
        if (!root) return null;
        const value = control => baseline ? draftsFor(record).get(control?.dataset.sheetFieldKey)?.base ?? readSheetControl(control) : readSheetControl(control);
        return normalizeActorPublicProfile({
          summary: value(root.querySelector('[name="summary"]')) || '',
          appearance: value(root.querySelector('[name="appearance"]')) || '',
          knownFacts: String(value(root.querySelector('[name="knownFacts"]')) || '').split(/\r?\n/),
          visibleStatusDefinitionIds: [...root.querySelectorAll('[name="visibleStatusDefinitionIds"]')].filter(control => value(control)).map(input => input.value),
        }, { statusDefinitionIds: (api.world?.get?.()?.statusDefinitions || []).map(definition => definition.id) });
      }

      async function savePublicProfile(record) {
        const actor = record && !record.tokenId ? store.actor(record.actorId) : null;
        const profile = publicProfileFromSheet(record);
        if (!actor || !profile || !api.permissions?.can?.('actor.editPublicProfile', { actorId: actor.id, actor })) {
          setStatus('只有 GM 可以修改公开资料');
          return false;
        }
        if (publicProfilePending.has(record.key)) return false;
        const controls = [...backdropForKey(record.key).querySelectorAll('[data-public-profile-editor] input,[data-public-profile-editor] textarea')];
        controls.forEach(control => trackFieldInput({ target: control }));
        const drafts = draftsFor(record);
        const keys = controls.map(control => control.dataset.sheetFieldKey).filter(key => drafts.get(key)?.dirty);
        if (keys.some(key => drafts.get(key)?.conflict || drafts.get(key)?.pending)) { renderFieldNotices(record); return false; }
        const baseline = publicProfileFromSheet(record, { baseline: true });
        const changed = Object.keys(profile).filter(key => JSON.stringify(profile[key]) !== JSON.stringify(baseline[key]));
        if (!changed.length) return true;
        keys.forEach(key => drafts.begin(key));
        publicProfilePending.add(record.key);
        publicProfileFeedback.set(record.key, '正在等待服务器确认…');
        renderSheetRecord(record);
        try {
          await api.world.performOperations([{ type: 'actor.publicProfile.update', payload: {
            actorId: actor.id,
            publicProfile: Object.fromEntries(changed.map(key => [key, profile[key]])),
            expected: Object.fromEntries(changed.map(key => [key, baseline[key]])),
          } }], { source: 'entities:actor.public-profile' });
          keys.forEach(key => drafts.settle(key, { success: true }));
          publicProfileDrafts.delete(record.key);
          publicProfileFeedback.set(record.key, '已由服务器确认');
          setStatus(`${actor.name} 的公开资料已更新`);
          return true;
        } catch (error) {
          keys.forEach(key => drafts.settle(key, { success: false, error: String(error?.message || error) }));
          publicProfileFeedback.set(record.key, `保存失败：${error?.message || error}`);
          setStatus(`公开资料保存失败：${error?.message || error}`);
          return false;
        } finally {
          publicProfilePending.delete(record.key);
          renderPanel();
          renderSheetRecord(record);
        }
      }

      // Search, sorting and expanding rows only change the view. Reuse the
      // last projected body until the normal document update replaces it.
      function refreshCheckView(record,top) {
        const sheet=sheetInstances.get(record.key);
        const current=backdropForKey(record.key)?.querySelector('.jc-table');
        if (record.tab==='checks' && current && sheet && checks.enabled()) {
          const template=documentNode.createElement('template');
          template.innerHTML=sheet.renderPart('body');
          const next=template.content.querySelector('.jc-table');
          if (next) {
            // Draft keys include the token on the enclosing sheet.
            template.content.firstElementChild.dataset.tokenId=record.tokenId || '';
            reconcileSheetNode(current,next,{drafts:draftsFor(record)});
            if (top) current.querySelector('.jc-scroll')?.scrollTo(0,0);
            return;
          }
        }
        renderSheetRecord(record);
      }
      function renderSheetRecord(record, changes = null) {
        if (destroyed || !record) return false;
        const previous = sheetInstances.get(record.key);
        let affected = previous?.affectedParts(changes) || null;
        if (affected && !['header', 'classification', 'tabs', 'body'].some(name => affected.has(name))) return false;
        const context = resolveSheetRecord(record);
        if (!context) {
          closeSheet(record.key);
          return false;
        }
        const { actor, token } = context;
        if (previous && previous.actor.audienceRestricted !== actor.audienceRestricted) affected = null;
        const runtimeAllowed = token
          ? (!api.multiplayer?.getStatus?.()?.connected || api.permissions?.can?.('token.control', { token }) === true)
          : api.permissions?.can?.('actor.edit', { actorId: actor.id, actor }) === true;
        const actorSheet = createLiveActorSheet(actor, token, record, { canRuntimeEdit: runtimeAllowed });
        if (previous && (actor.audienceRestricted === true || (['observer', 'limited', 'none'].includes(actorSheet.context.level) && actorSheet.context.level !== previous.context.level))) {
          draftsFor(record).clear();
          publicProfileDrafts.delete(record.key);
        }
        function renderLayoutPart(name, dependencies, render) {
          actorSheet.definePart(name, { dependencies, render });
          return !affected || affected.has(name) ? actorSheet.renderPart(name) : '';
        }
        const windowAttrs = `data-sheet-window-key="${escapeEntityHtml(record.key)}" data-scene-id="${escapeEntityHtml(record.sceneId || '')}"`;
        if (actor.audienceRestricted === true) {
          const typeLabel = ({ pc: 'PC', monster: '怪物', npc: 'NPC', summon: '召唤物', other: '其他' })[actor.type] || '其他';
          const html = `<div class="entity-sheet-backdrop entity-sheet-window" ${windowAttrs}><div class="entity-sheet entity-sheet-v3 entity-limited-sheet" ${windowAttrs} data-actor-id="${escapeEntityHtml(actor.id)}" data-token-id="${escapeEntityHtml(token?.id || '')}" data-sheet-mode="limited" data-sheet-interaction-mode="limited" role="dialog" aria-modal="false">
            ${renderLayoutPart('header', { Actor: ['name', 'type', 'img', 'publicProfile', 'audienceRestricted'], Token: ['name', 'img', 'publicStatuses', 'audienceRestricted'] }, () => `<header class="entity-sheet-header">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-sheet-title"><strong>${escapeEntityHtml(token?.name || actor.name)}</strong><div class="entity-formbar"><span>${escapeEntityHtml(typeLabel)}</span><strong>公开摘要</strong></div></div><button type="button" class="small-button entity-sheet-close" title="关闭角色卡" aria-label="关闭角色卡" data-sheet-action="close">${renderUiIcon('x')}</button></header>`)}
            ${renderLayoutPart('body', { Actor: ['publicProfile', 'name', 'img', 'audienceRestricted'], Token: ['name', 'img', 'publicStatuses', 'audienceRestricted', 'audienceVisibility', 'publicHealthBand', 'visibleHealth'] }, () => `<main class="entity-sheet-body">${actorSheet.renderLimited()}</main>`)}
          </div></div>`;
          return applySheetParts(record, html, actorSheet, affected);
        }

        const previewActor = previewActorWithDraft(actor, record);
        const sheetDescription = describeActorSheet(previewActor) || { variants: [], tabs: [] };
        const sheetKind = String(sheetDescription.kind || ({ pc: 'character', monster: 'monster', npc: 'npc', summon: 'monster' })[actor.type] || 'generic');
        const sheetCapabilities = actorUiCapabilities(api.ruleset, sheetDescription);
        const tabs = api.ruleset?.ui?.layout?.tabs.map(item => [item.id, item.label, item.icon]) || [
          ['overview', '概览'],
          ['checks', '技能与检定'],
          ['actions', '动作与法术'],
          ['inventory', '物品与负重'],
          ['features', '职业与专长'],
          ['status', '状态'],
        ];
        const journal=checks.enabled();
        if (journal) for (const item of tabs) item[1]=journal.tabs[item[0]] || item[1];
        if (!token && api.permissions?.can?.('actor.editPublicProfile', { actorId: actor.id, actor })) tabs.push(['public-profile', '公开资料']);
        let tab = record.tab;
        if (!tabs.some(([tabId]) => id(tabId) === id(tab))) {
          tab = tabs[0]?.[0] || 'overview';
          sheetManager.update(record.key, { tab });
        }
        const instanceMode = token?.actorLink === false;
        const independentTemplate = !instanceMode && ['monster', 'npc', 'summon'].includes(String(actor.type));
        const canEdit = actor.audienceRestricted !== true && (instanceMode
          ? (api.multiplayer?.getStatus?.()?.connected ? api.multiplayer?.canControlToken?.(token.id) === true : true)
          : capabilities().canEditActor?.(actor.id));
        function titleStatuses() {
          const statusToken = sheetStatusToken(api.tokens, actor.id, token, selectedTokenId);
          return resolveStatusUiSnapshot(api, {
            actorId: actor.id,
            ...(statusToken ? { tokenId: statusToken.id } : {}),
          }).statuses;
        }
        let heroDerived = {};
        try {
          heroDerived = (tab==='checks' && checks.enabled() ? deriveChecks(previewActor)
            : deriveActorDocument(previewActor,store.actorContext(previewActor))) || {};
        } catch { heroDerived = {}; }
        const unit = resolveActiveDistanceUnit(api);
        const canManageOwnership = isCurrentUserGm();
        const panel = rulePanel(api.ruleset, heroDerived, { gm: canManageOwnership });
        const interactive = actorSheet.context.runtimeInteractive && !independentTemplate;
        const approvalDraft = pendingApprovalDrafts.get(record.key) || null;
        const activeDisposition = resolveActorDisposition(actor, token);
        const classificationControls = (!journal || tab==='overview') && !instanceMode && actorSheet.context.editable && capabilities().canManageStructure
          ? `<div class="entity-formbar entity-classification" data-sheet-edit-only><label>类型<select data-actor-type><option value="pc" ${actor.type === 'pc' ? 'selected' : ''}>玩家角色</option><option value="monster" ${actor.type === 'monster' ? 'selected' : ''}>怪物</option><option value="npc" ${actor.type === 'npc' ? 'selected' : ''}>非玩家角色</option><option value="summon" ${actor.type === 'summon' ? 'selected' : ''}>召唤物</option><option value="other" ${actor.type === 'other' ? 'selected' : ''}>其他</option></select></label><label>阵营倾向<select data-actor-disposition><option value="friendly" ${activeDisposition === 'friendly' ? 'selected' : ''}>友方</option><option value="neutral" ${activeDisposition === 'neutral' ? 'selected' : ''}>中立</option><option value="hostile" ${activeDisposition === 'hostile' ? 'selected' : ''}>敌方</option></select></label><label>所属队伍<input data-actor-party maxlength="80" value="${escapeEntityHtml(actor.partyId || '')}"></label></div>`
          : '';
        const deleteTemplateDanger = !instanceMode
          && actorSheet.context.editable
          && capabilities().canManageStructure
          && ['monster', 'npc', 'summon', 'other'].includes(String(actor.type))
          ? `<section class="entity-section entity-danger-zone" data-sheet-edit-only><h3>危险操作</h3><div class="entity-help">删除模板会同时删除所有场景中的关联棋子，并清理战斗引用。</div><button type="button" class="small-button danger" data-sheet-action="delete-template">删除模板</button></section>`
          : '';
        const tokenSettingsOpen = Boolean(token && tokenSettingsOpenMap.get(record.key));
        const tokenDrawerHtml = tokenSettingsOpen
          ? `<section class="sheet-token-drawer" data-sheet-token-drawer><div class="sheet-token-drawer-head"><strong>棋子外观、缩放与高程设置</strong><button type="button" class="small-button" data-sheet-action="toggle-token-settings">收起</button></div>${tokenController.renderActorTokenSection(actor, token.id)}</section>`
          : '';
        if (journal) installJournalStyle(documentNode);
        const html = `<div class="entity-sheet-backdrop entity-sheet-window" ${windowAttrs}><div class="entity-sheet entity-sheet-v3 ${journal?'jr-sheet':''} ${record.pinned?'is-pinned':''} ${record.profileOpen?'is-profile':''} ${canEdit ? '' : 'entity-sheet-readonly'} ${independentTemplate ? 'entity-template-runtime-readonly' : ''}" ${windowAttrs} data-actor-id="${escapeEntityHtml(actor.id)}" data-token-id="${escapeEntityHtml(token?.id || '')}" data-sheet-kind="${escapeEntityHtml(sheetKind)}" data-sheet-mode="${instanceMode ? 'instance' : 'template'}" data-sheet-interaction-mode="${actorSheet.context.mode}" role="dialog" aria-modal="false" ${journal?'tabindex="-1" aria-label="角色卡"':''}>
          ${renderLayoutPart('header', { Actor: ['name', 'type', 'img', 'prototypeToken', 'system', 'effects', 'publicProfile', 'audienceRestricted'], Token: ['actorLink', 'actorDelta', 'effects', 'name', 'img'], StatusDefinition: ['*'] }, () => renderModernSheetHero({ actor: previewActor, token, derived: heroDerived, sheetDescription, sheetContext: { ...actorSheet.context, tokenSettingsOpen, pinned:record.pinned, previewOnly:!!approvalDraft?.operations?.length }, sheetCapabilities, ruleset: api.ruleset, unit, statusStripHtml: `<div class="status-title-band">${renderStatusStrip(titleStatuses(), { limit: 8, emptyText: '' })}</div>`, canManageOwnership, panel, runtimeAllowed: panel || journal ? interactive : runtimeAllowed }))}
          ${renderLayoutPart('classification', { Actor: ['type', 'partyId', 'disposition', 'audienceRestricted'], Token: ['*'] }, () => `${tokenDrawerHtml}${classificationControls}`)}${renderLayoutPart('tabs', { Actor: ['type', 'system', 'audienceRestricted'], Token: ['actorLink'] }, () => `<nav class="entity-sheet-tabs" aria-label="角色卡页面">${tabs.map(([tabId, label, icon]) => `<button type="button" class="entity-sheet-tab ${id(tab) === id(tabId) ? 'active' : ''}" aria-current="${id(tab) === id(tabId) ? 'page' : 'false'}" data-sheet-tab="${escapeEntityHtml(tabId)}">${ruleSheetIcon(api.ruleset, icon)}${escapeEntityHtml(label)}</button>`).join('')}</nav>`)}
          ${renderLayoutPart('body', { Actor: tab === 'public-profile' ? ['publicProfile', 'audienceRestricted'] : ['system', 'effects', 'name', 'img', 'type', 'disposition', 'prototypeToken', 'audienceRestricted'], Token: tab === 'public-profile' ? [] : ['actorDelta', 'effects', 'actorLink', 'disposition'], StatusDefinition: ['*'] }, () => `<main class="entity-sheet-body">${actorSheetBody(context, tab, actorSheet, previewActor, heroDerived, panel, interactive, sheetDescription)}${deleteTemplateDanger}</main>`)}
          ${renderLayoutPart('approval', { Actor: ['system'] }, () => renderPendingApprovalBar({ count: approvalDraft?.operations?.length || 0, summaryLines: approvalDraft?.summaryLines || [], submitting: Boolean(approvalDraft?.submitting) }))}
        </div></div>`;
        return applySheetParts(record, html, actorSheet, affected);
      }

      function renderAllSheets() {
        for (const record of [...sheetManager.list()]) renderSheetRecord(record);
        refreshZOrder();
      }

      function refreshStatusViews() {
        renderPanel();
        // Local pending state settles after the authoritative document event.
        // Reconcile open status pages again without replacing their draft controls.
        for (const record of sheetManager.list()) {
          if (record.tab === 'status') renderSheetRecord(record);
        }
      }

      function renderRelatedSheets({ actorIds = [], tokenIds = [], changes = null } = {}) {
        if (destroyed) return;
        const actors = new Set(actorIds.map(String));
        const tokens = new Set(tokenIds.map(String));
        for (const record of [...sheetManager.list()]) {
          if (actors.has(String(record.actorId)) || (record.tokenId && tokens.has(String(record.tokenId)))) {
            if (canSkipSheetMovement(changes, record, tokenSettingsOpenMap.get(record.key))) continue;
            const affected = changes && sheetInstances.get(record.key)?.affectedParts(changes);
            if (affected && !['header', 'classification', 'tabs', 'body'].some(name => affected.has(name))) continue;
            if (!pendingSheetRenders.has(record.key)) api.diagnostics?.begin('sheet.queue', record.key);
            const pending = pendingSheetRenders.get(record.key);
            pendingSheetRenders.set(record.key, pending === null || changes === null ? null : [...(pending || []), ...changes]);
          }
        }
        if (!pendingSheetRenders.size || sheetRenderFrame !== null) return;
        sheetRenderFrame = windowNode.requestAnimationFrame(() => {
          sheetRenderFrame = null;
          const requests = [...pendingSheetRenders];
          pendingSheetRenders.clear();
          for (const [key, updates] of requests) {
            renderSheetRecord(sheetManager.get(key), updates);
            api.diagnostics?.end('sheet.queue', key);
          }
          refreshZOrder();
        });
      }

      function openSheet(actorId, tab = null, tokenId = null) {
        if (destroyed) return false;
        const sceneId = tokenId ? activeSceneId(api) : null;
        const opened = sheetManager.open({ actorId, tokenId, sceneId, tab });
        if (!opened.record) return false;
        activeSheetKey = opened.record.key;
        if (tokenId && (tab === 'token' || tab === 'token-vision')) {
          tokenSettingsOpenMap.set(activeSheetKey, true);
          if (tab === 'token-vision') tokenController.showVisionTab(tokenId);
        }
        renderSheetRecord(opened.record);
        focusSheet(opened.record.key);
        const sheet=backdropForKey(opened.record.key)?.querySelector('.jr-sheet');
        if (sheet && !sheet.contains(documentNode.activeElement)) sheet.focus({preventScroll:true});
        return true;
      }

      async function previewCareer(record, initialClassId, initialArchetypeId = '') {
        const context = resolveSheetRecord(record);
        if (!context?.actor || !requireRuntimeEdit(context.actor,record)) return false;
        if (context.actor.audienceRestricted || context.token?.audienceRestricted) return false;
        const actor = structuredClone(previewActorWithDraft(context.actor,record));
        const before = JSON.stringify(actor.system);
        const needsReview = target=>createLiveActorSheet(target.actor,target.token,record,{canRuntimeEdit:true}).context.requiresApproval;
        const requiresApproval = needsReview(context);
        const { openLevelUpWizard } = await import('../ui/level-up-wizard.js');
        if (destroyed || sheetManager.get(record.key) !== record) return false;
        await openLevelUpWizard({
          api, documentNode, actor, initialClassId, initialArchetypeId, requiresApproval,
          ruleset: api.ruleset, signal: lifetime.signal,
          onCommit: async ({ plan, context: wizardCtx }) => {
            const live = sheetManager.get(record.key) === record && resolveSheetRecord(record);
            if (!live?.actor || live.actor.audienceRestricted || live.token?.audienceRestricted ||
                !requireRuntimeEdit(live.actor,record)) throw new Error('目标角色或权限已变化');
            if (requiresApproval!==needsReview(live)) throw new Error('审批模式已变更，请重新打开升级向导。');
            if (JSON.stringify(previewActorWithDraft(live.actor,record).system)!==before) {
              throw new Error('角色数据已变化，请关闭向导并重新预览后再升级。');
            }
            const saved = await stageOrApplyEdit(record, live, {
              operation: { type: 'progression.applyLevelUp', plan, context: wizardCtx },
              summaryLine: `角色升级：${actor.name}`,
              source: 'entities:progression.applyLevelUp',
            });
            if (!saved) throw new Error('升级未成功，请检查权限与连接。');
          },
        });
        return true;
      }

      api.entities = {
        ...api.entities,
        previewCareer(actorId, tokenId, classId, archetypeId) {
          if (!openSheet(actorId, 'features', tokenId)) return false;
          return previewCareer(sheetManager.get(activeSheetKey), classId, archetypeId);
        },
        openActor(actorId, tab = null) {
          const actor = store.actor(actorId);
          if (!actor) return false;
          return openSheet(actor.id, tab, null);
        },
        openToken(tokenId, tab = null) {
          const token = api.tokens?.get?.(tokenId);
          if (!token) return false;
          let resolved = null;
          try { resolved = api.tokens?.resolveActor?.(token.id)?.actor || store.actor(token.actorId); }
          catch { resolved = store.actor(token.actorId); }
          if (!resolved) return false;
          return openSheet(token.actorId, tab, token.id);
        },
        placeActor(actorId, placementOptions = {}) { tokenController.beginPlacement(actorId, placementOptions); },
        importFile(file, context = {}) {
          return parseImport(file, context.actorId || null, context.actorType || 'pc', context.disposition, context.folder);
        },
        removeActor(actorId) { return tokenController.removeActor(actorId); },
        canImportXlsx: rulesetCapabilities.canImportXlsx,
        closeSheet,
        focusSheet,
        captureSheetGeometry,
        listOpenSheets() { return sheetManager.list().map(record => ({ ...record })); },
      };

      async function parseImport(file, actorId = null, actorType = 'pc', disposition = undefined, folder = null) {
        if (!requireStructure('只有 GM 可以导入角色卡或形态')) return;
        if (!file || importBusy) return;
        importBusy = true;
        setStatus('正在读取角色卡…');
        try {
          const imported = await importActorXlsx(file, { ruleset: api.ruleset });
          if (destroyed) return;
          if (imported.avatarImage) {
            imported.avatarDataUrl = api.content
              ? (await api.content.putImage(await imageToAvatarBlob(imported.avatarImage))).reference
              : await imageToAvatarDataUrl(imported.avatarImage);
          }
          if (destroyed) return;
          let actor = actorId ? store.actor(actorId) : null;
          const supportsMultiForm = api.ruleset?.ui?.features?.forms === true;
          if (!actor && supportsMultiForm && imported.formName) {
            const sameName = entityState().actors.find(item => item.name === imported.identity?.name);
            if (sameName && windowNode.confirm?.(`检测到已有角色“${sameName.name}”。是否把“${imported.formName}”添加为该角色的新形态？`)) actor = sameName;
          }
          if (actor) {
            let formName = imported.formName;
            const beforeSheet = describeActorSheet(actor) || { variants: [] };
            if (beforeSheet.variants.some(variant => variant.label === formName)) formName += ` ${beforeSheet.variants.length + 1}`;
            const form = addFormToActor(actor, imported, { name: formName, ruleset: api.ruleset });
            if (!await persistActorAndRender(actor, { source: 'entities:actor.form.import' })) return;
            openSheet(actor.id);
            indicator(`${actor.name} · ${form?.name || formName}`);
            setStatus(`已导入 ${actor.name} 的新形态“${form?.name || formName}”`);
          } else {
            const resolvedDisp = disposition !== undefined ? normalizeDisposition(disposition, actorType) : defaultDispositionForActorType(actorType);
            actor = classifyNewImportedActor(createActorFromImport(imported, { ruleset: api.ruleset }), actorType, resolvedDisp);
            if (folder) actor.folder = folder;
            if (!await persistActorAndRender(actor, { source: 'entities:actor.create' })) return;
            openSheet(actor.id);
            setStatus(`已创建角色“${actor.name}” · 可点击“放置棋子”放到地图`);
          }
          renderPanel();
        } catch (error) {
          console.error(error);
          windowNode.alert?.('角色卡导入失败：' + error.message);
          setStatus('角色卡导入失败');
        } finally {
          importBusy = false;
        }
      }

      async function migrateLegacyMarkers() {
        if (!requireStructure('只有 GM 可以迁移旧标记')) return;
        const next = api.getState();
        const markers = Array.isArray(next.markers) ? next.markers : [];
        if (!markers.length) return;
        if (!windowNode.confirm?.(`迁移会删除 ${markers.length} 个旧标记，并把关联范围保留在当前坐标作为自由锚点。服务器会先建立备份。是否继续？`)) return;
        const markerById = new Map(markers.map(marker => [String(marker.id), marker]));
        for (const area of next.attackAreas || []) {
          if (area.anchor?.type !== 'marker') continue;
          const marker = markerById.get(String(area.anchor.markerId));
          if (marker) area.origin = { x: marker.x, y: marker.y };
          area.anchor = { type: 'free', markerId: null };
        }
        next.markers = [];
        try {
          await store.persist({ appState: next });
          setStatus('旧标记已迁移；关联范围已转换为自由锚点');
        } catch (error) { setStatus(`旧标记迁移失败：${error.message}`); }
      }

      async function handlePanelClick(event) {
        const folderCreateBtn = event.target.closest('[data-folder-create]');
        if (folderCreateBtn) {
          event.preventDefault();
          event.stopPropagation();
          if (!requireStructure('只有 GM 可以创建子文件夹')) return;
          const category = folderCreateBtn.dataset.folderCreate;
          const parentId = folderCreateBtn.closest('[data-subfolder-id]')?.dataset.subfolderId;
          const rawName = await openInputDialog(documentNode, {
            title: '新建子文件夹',
            message: '输入子文件夹名称：',
            defaultValue: '新建分组',
            confirmLabel: '创建',
          });
          const name = String(rawName || '').trim();
          if (!name) return;
          const folderId = `folder-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
          try {
            await api.world.performOperations([{
              type: 'world.folder.upsert',
              payload: { folder: { id: folderId, name, category, ...(parentId ? { parentId } : {}) } },
            }], { source: 'directory:folder.create' });
            foldedDirectoryKeys.delete(`world:${category}`);
            if (parentId) foldedDirectoryKeys.delete('subfolder:' + parentId);
            persistDirectoryFolds();
            renderPanelNow();
            setStatus(`已创建子文件夹「${name}」`);
          } catch (error) { setStatus(`创建子文件夹失败：${error?.message || error}`); }
          return;
        }
        const folderRenameBtn = event.target.closest('[data-folder-rename]');
        if (folderRenameBtn) {
          event.preventDefault();
          event.stopPropagation();
          if (!requireStructure('只有 GM 可以重命名子文件夹')) return;
          const folderId = folderRenameBtn.dataset.folderRename;
          const folders = normalizeWorldFolders(api.world?.get?.()?.folders);
          const target = folders.find(item => item.id === folderId);
          if (!target) return;
          const rawName = await openInputDialog(documentNode, {
            title: '重命名子文件夹',
            message: '输入新的文件夹名称：',
            defaultValue: target.name,
            confirmLabel: '保存',
          });
          const name = String(rawName || '').trim();
          if (!name || name === target.name) return;
          try {
            await api.world.performOperations([{
              type: 'world.folder.upsert',
              payload: { folder: { ...target, name } },
            }], { source: 'directory:folder.rename' });
            renderPanelNow();
            setStatus(`已重命名为「${name}」`);
          } catch (error) { setStatus(`重命名失败：${error?.message || error}`); }
          return;
        }
        const folderDeleteBtn = event.target.closest('[data-folder-delete]');
        if (folderDeleteBtn) {
          event.preventDefault();
          event.stopPropagation();
          if (!requireStructure('只有 GM 可以删除子文件夹')) return;
          const folderId = folderDeleteBtn.dataset.folderDelete;
          const confirmed = await openConfirmDialog(documentNode, {
            title: '删除子文件夹',
            message: '删除此子文件夹？其中条目将移回大分类根目录，不会丢失。',
            confirmLabel: '删除',
            danger: true,
          });
          if (!confirmed) return;
          try {
            await api.world.performOperations([{
              type: 'world.folder.remove',
              payload: { folderId },
            }], { source: 'directory:folder.remove' });
            store.load({ migrateLegacy: false, dropMarkers: false });
            renderPanelNow();
            setStatus('已删除子文件夹');
          } catch (error) { setStatus(`删除子文件夹失败：${error?.message || error}`); }
          return;
        }
        const grantActionBtn = event.target.closest('[data-dir-action-grant]');
        if (grantActionBtn) {
          const selected = currentSelectedActorContext();
          if (!selected) { setStatus('请先在地图上选中一个可控制的棋子'); return; }
          const actionId = grantActionBtn.dataset.dirActionGrant;
          const action = api.world?.get?.()?.actions?.find(item => String(item?.id) === actionId);
          if (!action) return;
          const payload = selected.synthetic
            ? { actorId: selected.actorId, tokenId: selected.token.id, sceneId: selected.sceneId, action: structuredClone(action) }
            : { actorId: selected.actorId, action: structuredClone(action) };
          try {
            await api.world.performOperations([{ type: 'actor.action.upsert', payload }], { source: 'directory:action.grant' });
            setStatus(`已将「${action.name}」添加到选中角色`);
          } catch (error) { setStatus(`添加技能失败：${error?.message || error}`); }
          return;
        }
        if (event.target.closest('[data-dir-action-new]')) {
          if (!requireStructure('只有 GM 可以新建世界共享技能')) return;
          const worldState = api.world?.get?.() || {};
          const worldActions = Array.isArray(worldState.actions) ? worldState.actions : [];
          openActionEditorModal({
            api, ruleset: api.ruleset, documentNode,
            action: null,
            statusDefinitions: worldState.statusDefinitions || [],
            unit: resolveActiveDistanceUnit(api),
            isGm: true,
            isNew: true,
            existingIds: new Set(worldActions.map(item => String(item?.id))),
            onSave: async nextAction => {
              await api.world.performOperations([{ type: 'world.action.upsert', payload: { action: nextAction } }], { source: 'directory:world.action.upsert' });
              renderPanelNow();
            },
          });
          return;
        }
        const editWorldAction = event.target.closest('[data-dir-action-edit]');
        if (editWorldAction) {
          if (!requireStructure('只有 GM 可以编辑世界共享技能')) return;
          const actionId = editWorldAction.dataset.dirActionEdit;
          const worldState = api.world?.get?.() || {};
          const worldActions = Array.isArray(worldState.actions) ? worldState.actions : [];
          const match = worldActions.find(item => String(item?.id) === String(actionId));
          if (!match) return;
          openActionEditorModal({
            api, ruleset: api.ruleset, documentNode,
            action: match,
            statusDefinitions: worldState.statusDefinitions || [],
            unit: resolveActiveDistanceUnit(api),
            isGm: true,
            isNew: false,
            existingIds: new Set(worldActions.map(item => String(item?.id))),
            onSave: async nextAction => {
              await api.world.performOperations([{ type: 'world.action.upsert', payload: { action: nextAction } }], { source: 'directory:world.action.upsert' });
              renderPanelNow();
            },
          });
          return;
        }
        const deleteWorldAction = event.target.closest('[data-dir-action-delete]');
        if (deleteWorldAction) {
          if (!requireStructure('只有 GM 可以删除世界共享技能')) return;
          const actionId = deleteWorldAction.dataset.dirActionDelete;
          if (!windowNode.confirm?.('从当前战役共享技能库中删除此技能？')) return;
          try {
            await api.world.performOperations([{ type: 'world.action.remove', payload: { actionId } }], { source: 'directory:world.action.remove' });
            renderPanelNow();
            setStatus('已删除共享技能');
          } catch (error) { setStatus(`删除共享技能失败：${error?.message || error}`); }
          return;
        }
        const locateMarkerBtn = event.target.closest('[data-dir-marker-locate]');
        if (locateMarkerBtn) {
          const markerId = locateMarkerBtn.dataset.dirMarkerLocate;
          const marker = (api.markers?.list?.() || []).find(item => String(item?.id) === String(markerId));
          if (marker) api.map.panTo?.(worldToLatLng(marker, api.mapPackage.height));
          return;
        }
        const deleteMarkerBtn = event.target.closest('[data-dir-marker-delete]');
        if (deleteMarkerBtn) {
          if (!requireStructure('只有 GM 可以删除标记')) return;
          const markerId = deleteMarkerBtn.dataset.dirMarkerDelete;
          try {
            await api.markers?.remove?.(markerId);
            renderPanelNow();
            setStatus('已删除标记');
          } catch (error) { setStatus(`删除标记失败：${error?.message || error}`); }
          return;
        }

        const button = event.target.closest('[data-entity-action]');
        if (!button) return;
        const action = button.dataset.entityAction;
        const actorId = button.dataset.id;
        const category = button.closest('[data-directory-folder]')?.dataset.directoryFolder || 'pc';
        const targetFolder = button.closest('[data-subfolder-id]')?.dataset.subfolderId;
        const importLocation = type => targetFolder && classifyActorDirectoryCategory({ type }) === category ? { folder: targetFolder } : {};
        if (action === 'markers') {
          api.emit?.('ui:marker-templates');
          api.setActivePanel('markers');
        }
        else if (action === 'import') {
          if (!requireStructure('只有 GM 可以导入角色卡')) return;
          void openActorClassificationDialog(documentNode, {
            mode: 'import',
            title: '导入角色卡（选择类型与阵营）',
            defaultType: category,
            allowXlsx: rulesetCapabilities.canImportXlsx,
            allowJson: true,
            onPickSource: ({ actorType, disposition, format }) => {
              if (format === 'json') {
                pendingActorJsonSheetKey = null;
                pendingNewActorJsonMeta = { actorType, disposition, ...importLocation(actorType) };
                actorJsonInput.value = '';
                actorJsonInput.click();
              } else {
                api.entities.requestImport({ actorId: null, actorType, disposition, ...importLocation(actorType) });
              }
            },
          });
        }
        else if (action === 'new') {
          if (!requireStructure()) return;
          const choice = await openActorClassificationDialog(documentNode, {
            mode: 'new',
            title: '新建角色（选择类型与阵营）',
            defaultType: category,
            allowGuidedCreation: Boolean(api.ruleset?.progression?.characterBuilder && api.ruleset?.presentation?.openLevelUpWizard),
          });
          if (!choice || destroyed) return;
          const created = createActorFromImport({}, { ruleset: api.ruleset });
          if (choice.name) created.name = choice.name;
          const actor = classifyNewImportedActor(created, choice.actorType, choice.disposition);
          Object.assign(actor, importLocation(actor.type));
          if (choice.guided && actor.type==='pc') {
            const { openLevelUpWizard } = await import('../ui/level-up-wizard.js');
            await openLevelUpWizard({
              actor, ruleset:api.ruleset, documentNode, creation:true, signal:lifetime.signal,
              onCommit:async ({result})=>{
                if (!requireStructure()) throw new Error('当前用户不能新建角色');
                if (store.actor(actor.id)) throw new Error('该角色已经创建，请刷新角色目录');
                if (!await persistActorAndRender(result.actor,{source:'entities:actor.create'})) {
                  throw new Error('创建未成功，草稿已保留。');
                }
                openSheet(result.actor.id);
              },
            });
            return;
          }
          if (!await persistActorAndRender(actor, { source: 'entities:actor.create' })) return;
          openSheet(actor.id);
        } else if (action === 'open') api.entities.openActor(actorId);
        else if (action === 'scene-tokens') {
          const tokens = canonicalTokens().filter(token => String(token.actorId) === actorId);
          if (!tokens.length || store.actor(actorId)?.audienceRestricted) return;
          api.entities.openToken(tokens[0].id);
        }
        else if (action === 'place') {
          const shared = button.closest('[data-actor-id]')?.querySelector('[data-entity-share]')?.checked !== false;
          tokenController.beginPlacement(actorId, { actorLink: shared });
        } else if (action === 'add-form') api.entities.requestImport({ actorId, actorType: 'pc' });
        else if (action === 'delete') tokenController.removeActor(actorId).catch(error => {
          console.error('[RPGmap Entity UI] Actor delete failed', error);
          setStatus(`删除失败：${error?.message || error}`);
        });
        else if (action === 'migrate-markers') migrateLegacyMarkers();
      }

      panel.addEventListener('click', handlePanelClick);

      function activateEventSheet(event) {
        const record = recordForNode(event.target);
        if (record) focusSheet(record.key);
        return record;
      }

      documentNode.addEventListener('pointerdown', activateEventSheet, true);

      listen(documentNode, 'click', async event => {
        const record = activateEventSheet(event);
        const resolution = event.target.closest?.('[data-sheet-field-resolution]');
        if (record && resolution) {
          const key = resolution.dataset.sheetFieldKey;
          const drafts = draftsFor(record);
          const control = [...backdropForKey(record.key).querySelectorAll('input,textarea,select')].find(node => node.dataset.sheetFieldKey === key);
          if (resolution.dataset.sheetFieldResolution === 'adopt') {
            const field = drafts.adopt(key);
            if (control && field) writeSheetControl(control, field.value);
          } else if (drafts.retry(key) && control) {
            if (control.closest('[data-public-profile-editor]')) await savePublicProfile(record);
            else control.dispatchEvent(new windowNode.Event('change', { bubbles: true }));
          }
          renderFieldNotices(record);
          return;
        }
        if (statusUi.handleClick(event)) return;
        if (event.target.closest?.('[data-entity-placement-cancel]')) {
          event.preventDefault();
          tokenController.clearPlacement({ message: '已取消 Token 放置' });
          return;
        }
        if (!record) return;
        const context = resolveSheetRecord(record);
        const actor = context?.actor;
        if (!actor) return;

        const control = event.target.closest('[data-sheet-control]');
        if (control) {
          event.preventDefault();
          if (control.disabled || actor.audienceRestricted || context.token?.audienceRestricted || !requireRuntimeEdit(actor, record)) return;
          const derived = deriveActorDocument(actor, store.actorContext(actor));
          const panel = rulePanel(api.ruleset, derived, { gm: isCurrentUserGm() });
          const { sheetControl, controlId, step } = control.dataset;
          const operation = ruleControl(panel, sheetControl, controlId, Number(step));
          if (!operation) return;
          await performCanonicalRuntimeOperation(operation, { source: 'entities:actor.operation', record });
          return;
        }

        if (event.target.closest('[data-journal-bars]')) {
          if (actor.audienceRestricted || context.token?.audienceRestricted || !requireRuntimeEdit(actor,record)) return;
          const {openBarEditor}=await import('../ui/battle/bar-editor.js');
          const live=()=>{
            if (destroyed || !sheetManager.get(record.key)) return null;
            const n=resolveSheetRecord(record);
            return n?.actor?.id===actor.id && n.token?.id===context.token?.id &&
              !n.actor.audienceRestricted && !n.token?.audienceRestricted && requireRuntimeEdit(n.actor,record) ? n.actor : null;
          };
          const target=live();
          if (!target) return;
          const derived=deriveChecks(target);
          openBarEditor(event.target.ownerDocument,{actor:target,derived,battle:api.ruleset.catalogue.compendium.battle,save:ops=>{
            const next=live();
            if (!next || deriveChecks(next).currentVariantId!==derived.currentVariantId) throw Error('角色或形态已切换，请重新打开');
            return performCanonicalRuntimeOperation(ops,{source:'entities:actor.hud.bars',record});
          }});
          return;
        }
        if (event.target.closest('[data-journal-profile],[data-journal-close-profile],[data-journal-pin],[data-journal-size]')) {
          if (event.target.closest('[data-journal-pin]')) record.pinned=!record.pinned;
          else if (event.target.closest('[data-journal-size]')) {
            record.pinned=false;
            record.profileOpen=false;
            sheetManager.update(record.key,journalGeometry(windowNode,0,record.width>860));
          } else record.profileOpen=!record.profileOpen;
          renderSheetRecord(record);
          return;
        }
        const modeToggle = event.target.closest('[data-sheet-mode-toggle]');
        if (modeToggle) {
          sheetManager.update(record.key, { interactionMode: record.interactionMode === 'edit' ? 'play' : 'edit' });
          renderSheetRecord(sheetManager.get(record.key));
          return;
        }
        if (event.target.closest('[data-public-profile-preview]')) {
          const draft = publicProfileFromSheet(record);
          if (draft) publicProfileDrafts.set(record.key, draft);
          if (publicProfilePreview.has(record.key)) publicProfilePreview.delete(record.key);
          else publicProfilePreview.add(record.key);
          renderSheetRecord(record);
          return;
        }
        if (event.target.closest('[data-public-profile-save]')) {
          await savePublicProfile(record);
          return;
        }

        if (event.target.closest('[data-check-library]')) {
          const targetRef=targetFromSheet(event.target.closest('.entity-sheet'));
          const {openCompendiumBrowser}=await import('../ui/compendium-browser.js');
          if (!destroyed && sheetManager.get(record.key)===record) {
            await openCompendiumBrowser(api,{category:'skills',targetRef});
          }
          return;
        }
        if (event.target.closest('[data-check-reset]')) skillSearchMap.delete(record.key);
        if (event.target.closest('.jc-table') && checks.click(event,record,previewActorWithDraft(actor,record))) return;
        const rollBtn = event.target.closest('[data-sheet-roll]');
        if (rollBtn) {
          let spec = decodeEntityData(rollBtn.dataset.sheetRoll);
          if (checks.enabled() && (actor.audienceRestricted || context.token?.audienceRestricted ||
              !requireRuntimeEdit(actor,record) || rollBtn.closest('[aria-disabled=true]') || rollBtn.disabled)) return;
          if (checks.enabled() && checks.busy(actor.id)) {
            setStatus('正在保存角色修改，请稍后检定');
            return;
          }
          if (checks.enabled() && pendingApprovalDrafts.get(record.key)?.operations?.length) {
            setStatus('当前显示待审批的数值，请先提交或放弃草稿');
            return;
          }
          if (rollBtn.closest('.jc-table')) spec=checks.liveRoll(actor,spec || {});
          if (!spec?.expression) return;
          const targetToken = context.token || null;
          const rollLabel = `${actor.name} · ${spec.label || '检定'}`;
          if (typeof api.dice?.roll === 'function') {
            const rolled = await api.dice.roll({
              expression: spec.expression,
              mode: spec.mode || 'auto',
              label: rollLabel,
              actorId: actor.id,
              ...(targetToken ? { tokenId: targetToken.id } : {}),
              ...(spec.kind ? { rollKind: spec.kind } : {}),
            });
            const total = Number(rolled?.result?.total ?? rolled?.total);
            if (spec.kind === 'initiative' && targetToken && Number.isFinite(total)) {
              if (api.combat?.hasToken?.(targetToken.id)) {
                if (api.combat?.canManage?.()) {
                  api.combat.setInitiative(targetToken.id, total);
                  indicator(`${actor.name} 先攻 ${total}`);
                } else {
                  setStatus(`${actor.name} 先攻检定：${total}（待 GM 点击聊天记录中的「写入先攻」）`);
                }
              } else {
                indicator(`${actor.name} 先攻 ${total}`);
              }
            } else if (rolled && !rolled.redacted) {
              setStatus(`已掷骰：${rollLabel}（${spec.expression}）`);
            }
          } else {
            setStatus(`掷骰面板未就绪：${rollLabel}（${spec.expression}）`);
          }
          return;
        }

        const allocate = event.target.closest('[data-casting-allocate]');
        const savePool = event.target.closest('[data-casting-save]');
        if (allocate || savePool) {
          if (!capabilities().canManageStructure || !requireRuntimeEdit(actor, record)) return;
          const pool = savePool?.closest('[data-casting-pool]');
          const operation = allocate
            ? { type: 'casting.migrate', allocations: castingAllocations(allocate.closest('[data-casting-migration]')) }
            : { type: 'casting.pool', castingSourceId: pool.closest('[data-casting-source]').dataset.castingSource,
              name: savePool.dataset.castingSave, poolId: pool.dataset.castingPool,
              spellIds: Array.from(pool.querySelectorAll('input:checked'), input => input.value) };
          await performCanonicalRuntimeOperation(operation, { source: 'entities:actor.operation', record });
          return;
        }
        const operationNode = event.target.closest('[data-actor-operation]');
        if (operationNode && !['INPUT','SELECT'].includes(operationNode.tagName)) {
          if (!requireRuntimeEdit(actor, record)) return;
          const operation = decodeEntityData(operationNode.dataset.actorOperation);
          if (!operation) return;
          if (operation.type === 'casting.prepare') {
            const options = operationNode.closest('[data-prepare-options]');
            if (options) operation.metamagic = Array.from(options.querySelectorAll('[data-prepare-meta]:checked'), node => node.value);
          }
          const confirmation = operationNode.dataset.operationConfirm;
          if (confirmation && !windowNode.confirm?.(confirmation)) return;
          const prompts = decodeEntityData(operationNode.dataset.operationPrompts);
          if (Array.isArray(prompts)) {
            const answers = {};
            for (const field of prompts) {
              const fallback = field.defaultFrom ? answers[field.defaultFrom] : field.defaultValue;
              const answer = await openInputDialog(documentNode, { title: field.label || '输入参数', defaultValue: String(fallback ?? '') });
              if (answer === null || answer === undefined) return;
              answers[field.key] = field.number ? Number(answer || 0) : answer;
            }
            Object.assign(operation, answers);
          }
          await performCanonicalRuntimeOperation(operation, {
            source: 'entities:actor.operation',
            record,
          });
          return;
        }

        const healthLink = event.target.closest('[data-sheet-show-health]');
        const tab = event.target.closest('[data-sheet-tab]');
        if (tab || healthLink) {
          if (healthLink) {
            healthLink.closest('details')?.removeAttribute('open');
            record.profileOpen = false;
          }
          sheetManager.update(record.key, { tab: healthLink ? 'overview' : tab.dataset.sheetTab });
          renderSheetRecord(sheetManager.get(record.key));
          // The health extension adds its panel after the sheet body reconciles.
          if (healthLink) windowNode.requestAnimationFrame(() => {
            const panel = backdropForKey(record.key)?.querySelector('[data-health-panel]');
            if (!panel) return;
            const details = panel.querySelector('.entity-health-adjustments');
            if (details) details.open = true;
            panel.tabIndex = -1;
            panel.focus({ preventScroll: true });
            panel.scrollIntoView({ block: 'nearest' });
          });
          return;
        }

        const filterBtn = event.target.closest('[data-action-filter]');
        if (filterBtn) {
          actionFilters.set(record.key, filterBtn.dataset.actionFilter || 'all');
          renderSheetRecord(sheetManager.get(record.key));
          return;
        }
        const actorActionBtn = event.target.closest('[data-actor-action-btn]');
        if (actorActionBtn) {
          const op = actorActionBtn.dataset.actorActionBtn;
          const targetActionId = actorActionBtn.dataset.actionId || '';
          const worldState = api.getState?.()?.preferences?.worldV2 || {};
          const isGmRole = !api.multiplayer?.getStatus?.()?.connected || api.multiplayer.getStatus()?.session?.role === 'gm';
          const targetToken = context.token;
          const synthetic = targetToken?.actorLink === false;
          const actorActions = Array.isArray(actor?.system?.actions) ? actor.system.actions : [];
          const targetPayload = synthetic
            ? { actorId: actor.id, tokenId: targetToken.id, sceneId: record.sceneId || activeSceneId(api) }
            : { actorId: actor.id };
          const current = ['edit','create','import-json'].includes(op) && captureCardContext(api);
          const formId = actor.system?.currentFormId;
          const currentActions = () => {
            const live = resolveSheetRecord(record);
            if (!current() || live?.actor?.id !== actor.id || live.token?.id !== targetToken?.id ||
                (live.token?.actorLink === false) !== synthetic || live.actor.system?.currentFormId !== formId ||
                !canEditSheetActions(live.actor, live.token)) {
              throw Error('角色、形态或权限已变化，请重新打开窗口');
            }
            return live.actor.system?.actions || [];
          };
          const saveActorAction = async (nextAction, { saveToWorld = false } = {}) => {
            if (current) {
              // An incoming edit can already be in our local revision. Compare
              // the definition the player opened, not the entire actor.
              const byId = item => String(item.id) === String(nextAction.id);
              if (JSON.stringify(currentActions().find(byId)) !== JSON.stringify(actorActions.find(byId))) {
                throw Error('该动作已变化，请核对最新内容后重新编辑');
              }
            }
            const ops = [{ type: 'actor.action.upsert', payload: { ...targetPayload, action: nextAction } }];
            if (saveToWorld && isGmRole) ops.push({ type: 'world.action.upsert', payload: { action: nextAction } });
            await api.world.performOperations(ops, { source: 'entities:actor.action.upsert' });
          };

          let actorResources = [];
          try { actorResources = deriveActorDocument(actor, store.actorContext(actor))?.resources || []; } catch { actorResources = []; }

          if (op === 'cast') {
            const match = actorActions.find(item => String(item?.id) === targetActionId);
            if (!match) return;
            if (!targetToken) { setStatus('请从地图上的具体棋子角色卡施放技能'); return; }
            if (api.actions?.quickSpell?.(match) || api.actions?.activeAbility?.(match, actor)) {
              api.actions.beginCast({ action: match, casterTokenId: targetToken.id, casterActorId: actor.id });
              return;
            }
            const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
            openCastDialog({
              api, documentNode,
              action: match,
              casterActor: actor,
              casterToken: targetToken,
              selectedTargetIds: selectedIds,
              ruleset: api.ruleset,
              worldSettings: api.getState?.()?.preferences?.worldV2?.settings || null,
              isGm: isGmRole,
              bypassIfPreferred: true,
              onAim: opts => {
                api.actions?.beginCast?.({
                  action: match,
                  casterTokenId: targetToken.id,
                  casterActorId: actor.id,
                  ...opts,
                });
              },
              onCastNow: opts => {
                void api.actions?.castImmediate?.({
                  action: match,
                  casterTokenId: targetToken.id,
                  casterActorId: actor.id,
                  ...opts,
                });
              },
            });
          } else if (op === 'create') {
            openActionEditorModal({
              api, ruleset: api.ruleset, documentNode,
              action: null,
              statusDefinitions: worldState.statusDefinitions || [],
              actorResources,
              unit: resolveActiveDistanceUnit(api),
              isGm: isGmRole,
              isNew: true,
              existingIds: new Set(actorActions.map(item => String(item?.id))),
              onSave: saveActorAction,
            });
          } else if (op === 'edit') {
            const match = actorActions.find(item => String(item?.id) === targetActionId);
            if (!match) return;
            openActionEditorModal({
              api, ruleset: api.ruleset, documentNode,
              action: match,
              statusDefinitions: worldState.statusDefinitions || [],
              actorResources,
              unit: resolveActiveDistanceUnit(api),
              isGm: isGmRole,
              isNew: false,
              existingIds: new Set(actorActions.map(item => String(item?.id))),
              onSave: saveActorAction,
            });
          } else if (op === 'duplicate') {
            const match = actorActions.find(item => String(item?.id) === targetActionId);
            if (!match) return;
            const copy = duplicateActionWithNewId(match, new Set(actorActions.map(item => String(item?.id))));
            await saveActorAction(copy);
          } else if (op === 'delete') {
            if (!targetActionId) return;
            await api.world.performOperations([{
              type: 'actor.action.remove',
              payload: { ...targetPayload, actionId: targetActionId },
            }], { source: 'entities:actor.action.remove' });
          } else if (op === 'import-json') {
            const { openActionJsonImport } = await import('../actions/ui/json-import.js');
            if (destroyed || !current() || sheetManager.get(record.key) !== record) return;
            openActionJsonImport({
              api, documentNode, actorName: actor.name,
              currentActions: () => {
                if (sheetManager.get(record.key) !== record) throw Error('角色卡已关闭，请重新打开导入窗口');
                return currentActions();
              },
              onAddActions: async list => {
                const ops = list.map(item => ({ type: 'actor.action.upsert', payload: { ...targetPayload, action: item } }));
                await api.world.performOperations(ops, { source: 'entities:actor.action.import' });
                setStatus(`已导入 ${ops.length} 条动作`);
              },
            });
          } else if (op === 'export') {
            try {
              const name = String(actor.name || 'actor').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_');
              const ok = downloadJsonFile(`${name}-actions.json`, serializeActionsJson(actorActions));
              setStatus(ok ? `已导出 ${actorActions.length} 条动作 JSON` : '导出 JSON 失败');
            } catch {
              setStatus('导出 JSON 失败');
            }
          }
          return;
        }
        const actionNode = event.target.closest('[data-sheet-action]');
        if (!actionNode) return;
        if (await tokenController.handleSheetAction(actionNode, actor)) return;
        const action = actionNode.dataset.sheetAction;
        if (action === 'close') closeSheet(record.key);
        else if (action === 'toggle-token-settings') {
          tokenSettingsOpenMap.set(record.key, !tokenSettingsOpenMap.get(record.key));
          renderSheetRecord(record);
        }
        else if (action === 'long-rest' || action === 'short-rest') {
          if (!requireRuntimeEdit(actor, record)) return;
          const label = action === 'short-rest' ? '短休' : '长休';
          const operation = { type: action === 'short-rest' ? 'rest.short' : 'rest.long' };
          const confirmMsg = actionNode.dataset.sheetOpConfirm || `执行${label}？`;
          if (!windowNode.confirm?.(confirmMsg)) return;
          const subject = context.token ? { tokenId: context.token.id } : { actorId: actor.id };
          const targetPayload = { sceneId: record.sceneId || activeSceneId(api), ...subject, operation };
          try {
            await api.world.performOperations([{ type: 'actor.runtime.perform', payload: targetPayload }], { source: `entities:actor.${operation.type}` });
            api.chat?.system?.(`${actor.name} 完成${label}`, subject);
            indicator(`${actor.name} ${label}恢复完成`);
            setStatus(`${actor.name} 已完成${label}`);
          } catch (error) {
            if (error?.code === 'already_rested') {
              setStatus(`${actor.name} 没有可通过${label}恢复的项目`);
            } else {
              setStatus(`${label}恢复失败：${error?.message || error}`);
            }
          } finally {
            store.load({ migrateLegacy: false, dropMarkers: false });
            renderPanel();
            renderRelatedSheets({ actorIds: [actor.id], tokenIds: [context.token?.id].filter(Boolean) });
          }
        }
        else if (action === 'delete-template') {
          if (!record.tokenId && requireActorStructureEdit(record) && requireStructure()) {
            await tokenController.removeActor(record.actorId);
          }
        }
        else if (action === 'cycle-form') {
          if (!requireRuntimeEdit(actor, record)) return;
          if (checks.busy(actor.id)) { setStatus('正在保存角色修改，请稍后切换形态'); return; }
          const next = nextFormOperation(actor);
          if (!next) return;
          await checks.enqueue(actor.id,()=>performCanonicalRuntimeOperation(next, {
            source: 'entities:actor.form.cycle',
            record,
          }));
        } else if (action === 'add-form') {
          if (requireActorStructureEdit(record)) api.entities.requestImport({ actorId: record.actorId, actorType: 'pc' });
        }
        else if (action === 'toggle-custom-res-form') {
          const form = sheet.querySelector('[data-custom-res-form]');
          if (form) {
            const willOpen = form.hasAttribute('hidden');
            if (willOpen) {
              form.removeAttribute('hidden');
              form.style.display = 'flex';
              form.querySelector('[data-custom-res-name]')?.focus?.();
            } else {
              form.setAttribute('hidden', '');
              form.style.display = 'none';
            }
          }
        }
        else if (action === 'add-custom-res') {
          if (!requireRuntimeEdit(actor, record)) return;
          const form = sheet.querySelector('[data-custom-res-form]');
          const name = String(form?.querySelector('[data-custom-res-name]')?.value || '').trim();
          if (!name) {
            setStatus('请先输入自定义资源名称');
            return;
          }
          const max = Math.max(0, Math.round(Number(form?.querySelector('[data-custom-res-max]')?.value) || 0));
          const color = String(form?.querySelector('[data-custom-res-color]')?.value || '#38bdf8');
          const effect = String(form?.querySelector('[data-custom-res-effect]')?.value || 'liquid');
          const showInHud = form?.querySelector('[data-custom-res-hud]')?.checked !== false;
          await performCanonicalRuntimeOperation({
            type: 'resource.add-custom',
            name,
            max,
            current: max,
            color,
            effect,
            showInHud,
          }, { source: 'entities:actor.resource.add-custom', record });
        }
        else if (action === 'remove-custom-res') {
          if (!requireRuntimeEdit(actor, record)) return;
          const resourceId = actionNode.dataset.resourceId || '';
          if (!resourceId) return;
          await performCanonicalRuntimeOperation({
            type: 'resource.remove-custom',
            resourceId,
          }, { source: 'entities:actor.resource.customRemove', record });
        }
        else if (action === 'export-json') {
          const envelope = exportActorCardJson(actor, api.ruleset?.id || actor.rulesetId || 'unknown');
          const safeName = String(actor.name || 'actor').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'actor';
          downloadJsonFile(`${safeName}.actor.json`, envelope);
          setStatus(`已导出角色卡「${actor.name}」JSON`);
        }
        else if (action === 'import-json') {
          pendingActorJsonSheetKey = record.key;
          actorJsonInput.value = '';
          actorJsonInput.click();
        }
        else if (action === 'avatar') {
          if (!record.tokenId && requireActorStructureEdit(record)) {
            pendingAvatarSheetKey = record.key;
            avatarInput.click();
          }
        }
      });

      // Phase C.7b modern sheet interactive click handlers
      listen(documentNode, 'click', async event => {
        const record = recordForNode(event.target);
        if (!record) return;
        const context = resolveSheetRecord(record);
        const actor = context?.actor;
        if (!actor) return;
        const previewActor = previewActorWithDraft(actor, record);

        if (event.target.closest('[data-sheet-approval-submit]')) {
          event.preventDefault();
          await submitApprovalDraft(record);
          return;
        }
        if (event.target.closest('[data-sheet-approval-discard]')) {
          event.preventDefault();
          pendingApprovalDrafts.delete(record.key);
          setStatus('已放弃暂存的改卡草稿');
          renderSheetRecord(record);
          return;
        }
        const statusFilterBtn = event.target.closest('[data-status-lib-filter]');
        if (statusFilterBtn) {
          event.preventDefault();
          statusLibFilterMap.set(record.key, statusFilterBtn.dataset.statusLibFilter || 'all');
          renderSheetRecord(record);
          return;
        }
        if (event.target.closest('[data-sheet-skill-add]')) {
          const config=checks.enabled();
          if (config && !editableSkillContext(record,actor.id)) return;
          const presetId = !config && event.target.closest('.sheet-toolbar')?.querySelector('[data-sheet-skill-preset]')?.value;
          const preset = presetId && api.ruleset.ui?.skillPresets?.find(p=>p.id===presetId);
          if (presetId && (!preset || previewActor.system.skills?.some(s=>s.id===presetId))) {
            setStatus('技能已登记或条目已失效，请核对当前角色');
            return;
          }
          const name = preset ? preset.name : String((await openInputDialog(documentNode, {
            title:config?'自定义技能':'新增技能', message:'输入技能名称', placeholder:config?'例如 工艺（制弓）':'如 察觉',
          })) || '').trim();
          if (!name) return;
          if (config?.hasSkill?.(previewActor,name)) { setStatus('已有该技能，请直接在技能表中调整等级'); return; }
          const labels=Object.entries(config?.abilities || {});
          const input = preset ? preset.ability : await openInputDialog(documentNode, {
            title:'关联属性', message:labels.length ? labels.map(([k,v])=>v+' '+k).join('　') : '输入关联属性代码', defaultValue:'wis',
          });
          if (!input?.trim()) return;
          const value=input.trim().toLowerCase();
          const ability=labels.find(([k,v])=>k===value || v===value)?.[0] || value;
          if (labels.length && !Object.hasOwn(config.abilities,ability)) { setStatus('未识别的关联属性，未新增技能'); return; }
          const skillId = preset ? preset.id : `skill_${Date.now().toString(36)}`;
          await checks.enqueue(actor.id,()=>{
            const live=config?editableSkillContext(record,actor.id):context;
            if (!live) return false;
            const current=previewActorWithDraft(live.actor,record);
            if (config?.hasSkill?.(current,name) || current.system.skills?.some(s=>s.id===skillId)) return false;
            return stageOrApplyEdit(record, live, {
              operation: { type: 'skill.upsert', skill: { id: skillId, name, ability, ranks: 1, classSkill: false, misc: 0 } },
              summaryLine: `新增技能：${name}`,
              source: 'entities:skill.upsert',
            });
          });
          return;
        }
        const skillDelBtn = event.target.closest('[data-sheet-skill-delete]');
        if (skillDelBtn) {
          const skillId = skillDelBtn.dataset.sheetSkillDelete;
          if (!skillId) return;
          const config=checks.enabled();
          const previous=previewActor.system.skills?.find(s=>s.id===skillId);
          if (config && (!editableSkillContext(record,actor.id) || !previous ||
              api.ruleset.actor?.cardLibrary?.linkedCard?.(previewActor.system,'skills',skillId))) return;
          if (config && !(await openConfirmDialog(documentNode,{
            title:'删除技能记录', message:`删除「${previous.name}」的等级、手动本职与杂项等记录？标准技能仍会显示在表中。`,
            confirmLabel:'删除记录',danger:true,
          }))) return;
          await checks.enqueue(actor.id,()=>{
            const live=config?editableSkillContext(record,actor.id):context;
            if (!live) return false;
            if (config) {
              const system=previewActorWithDraft(live.actor,record).system;
              if (JSON.stringify(system.skills.find(s=>s.id===skillId))!==JSON.stringify(previous) ||
                  api.ruleset.actor?.cardLibrary?.linkedCard?.(system,'skills',skillId)) {
                setStatus('技能已变化，请重新核对'); return false;
              }
            }
            return stageOrApplyEdit(record, live, {
              operation: { type: 'skill.delete', skillId },
              summaryLine: `删除技能：${previous?.name || skillId}`,
              source: 'entities:skill.delete',
            });
          });
          return;
        }
        const invFilterBtn = event.target.closest('[data-sheet-inv-filter]');
        if (invFilterBtn) {
          invFilterMap.set(record.key, invFilterBtn.dataset.sheetInvFilter || 'all');
          renderSheetRecord(record);
          return;
        }
        const resistAddBtn = event.target.closest('[data-sheet-resist-add]');
        if (resistAddBtn) {
          const host = resistAddBtn.closest('[data-sheet-resist-editor]');
          const typeKey = String(host?.querySelector('[data-sheet-resist-type]')?.value || '').trim();
          const val = Math.max(0, Math.trunc(Number(host?.querySelector('[data-sheet-resist-value]')?.value) || 0));
          if (!typeKey) return;
          const prevRes = (previewActor.system?.defense?.resistances && typeof previewActor.system.defense.resistances === 'object') ? previewActor.system.defense.resistances : {};
          await stageOrApplyEdit(record, context, {
            operation: { type: 'stats.patch', patch: { defense: { resistances: { ...prevRes, [typeKey]: val } } } },
            summaryLine: `设置能量抗力 ${typeKey} = ${val}`,
            source: 'entities:defense.resistances',
          });
          return;
        }
        const resistRemoveBtn = event.target.closest('[data-sheet-resist-remove]');
        if (resistRemoveBtn) {
          const typeKey = String(resistRemoveBtn.dataset.sheetResistRemove || '').trim();
          if (!typeKey) return;
          const prevRes = (previewActor.system?.defense?.resistances && typeof previewActor.system.defense.resistances === 'object') ? previewActor.system.defense.resistances : {};
          await stageOrApplyEdit(record, context, {
            operation: { type: 'stats.patch', patch: { defense: { resistances: { ...prevRes, [typeKey]: 0 } } } },
            summaryLine: `移除能量抗力 ${typeKey}`,
            source: 'entities:defense.resistances',
          });
          return;
        }
        if (event.target.closest('[data-sheet-level-up]')) {
          await previewCareer(record, event.target.closest('[data-sheet-level-up]').dataset.sheetLevelUp);
          return;
        }
        if (event.target.closest('[data-sheet-level-revert]')) {
          const mythic = event.target.closest('[data-sheet-level-revert]').dataset.sheetLevelRevert === 'mythic';
          const ok = typeof window?.confirm === 'function'
            ? window.confirm(`确认撤销「${previewActor.name}」的最近一次${mythic?'神话升阶':'升级'}？`)
            : true;
          if (!ok) return;
          await stageOrApplyEdit(record, context, {
            operation: { type: 'progression.revertLastLevelUp', mythic },
            summaryLine: `撤销升级：${previewActor.name}`,
            source: 'entities:progression.revertLastLevelUp',
          });
          return;
        }
        const pickIconBtn = event.target.closest('[data-sheet-pick-icon]');
        if (pickIconBtn) {
          const kind = pickIconBtn.dataset.sheetPickIcon || 'item';
          const form = pickIconBtn.closest('form');
          const iconInput = form?.querySelector('[data-sheet-icon-input]');
          const toneInput = form?.querySelector('[data-sheet-icon-tone-input]');
          const previewEl = form?.querySelector('[data-sheet-icon-preview]');
          const initialIcon = iconInput?.value || '';
          const initialTone = toneInput?.value || '';
          const [{ openIconPicker }, { renderIconBadge }] = await Promise.all([
            import('../ui/icon-picker.js'),
            import('../ui/icon-badge.js'),
          ]);
          if (destroyed) return;
          const picked = await openIconPicker({
            ruleset: api.ruleset,
            documentNode,
            initialIcon,
            initialTone,
            title: kind === 'feature' ? '选择专长 / 特质图标' : '选择物品图标',
          });
          if (picked) {
            if (iconInput) iconInput.value = picked.icon || '';
            if (toneInput) toneInput.value = picked.iconTone || '';
            if (previewEl) {
              previewEl.innerHTML = renderIconBadge({
                icon: picked.icon || '',
                iconTone: picked.iconTone || '',
                category: kind,
                name: String(form?.querySelector('input[name="name"]')?.value || ''),
              }, { ruleset: api.ruleset, size: 32 });
            }
          }
          return;
        }
        if (event.target.closest('[data-sheet-item-new]')) {
          editingItemMap.set(record.key, { id: '', name: '', category: 'gear', quantity: 1, weight: 0, valueGp: 0, equipped: false, usable: false, charges: null, useEffect: '', description: '', modifiers: [] });
          renderSheetRecord(record);
          return;
        }
        const itemEditBtn = event.target.closest('[data-sheet-item-edit]');
        if (itemEditBtn) {
          const itemId = itemEditBtn.dataset.sheetItemEdit;
          const match = (previewActor.system?.inventory || []).find(i => String(i.id) === String(itemId));
          if (match) { editingItemMap.set(record.key, structuredClone(match)); renderSheetRecord(record); }
          return;
        }
        if (event.target.closest('[data-sheet-item-cancel]')) {
          editingItemMap.delete(record.key);
          renderSheetRecord(record);
          return;
        }
        const itemQtyBtn = event.target.closest('[data-sheet-item-qty]');
        if (itemQtyBtn) {
          const itemId = itemQtyBtn.dataset.sheetItemQty;
          const delta = Math.trunc(Number(itemQtyBtn.dataset.delta) || 0);
          const match = (previewActor.system?.inventory || []).find(i => String(i.id) === String(itemId));
          if (!match) return;
          const nextQty = Math.max(0, (Number(match.quantity) || 0) + delta);
          await stageOrApplyEdit(record, context, {
            operation: { type: 'item.upsert', item: { ...match, quantity: nextQty } },
            summaryLine: `调整物品「${match.name}」数量为 ${nextQty}`,
            source: 'entities:item.qty',
          });
          return;
        }
        const itemEquipBtn = event.target.closest('[data-sheet-item-equip]');
        if (itemEquipBtn) {
          const itemId = itemEquipBtn.dataset.sheetItemEquip;
          const match = (previewActor.system?.inventory || []).find(i => String(i.id) === String(itemId));
          if (!match) return;
          await stageOrApplyEdit(record, context, {
            operation: { type: 'item.toggle-equip', itemId: match.id },
            summaryLine: `${match.equipped ? '卸下' : '装备'}物品「${match.name}」`,
            source: 'entities:item.equip',
          });
          return;
        }
        const itemIgniteBtn = event.target.closest('[data-sheet-item-ignite]');
        if (itemIgniteBtn) {
          const itemId = itemIgniteBtn.dataset.sheetItemIgnite;
          const inventory = Array.isArray(previewActor.system?.inventory) ? previewActor.system.inventory : [];
          const match = inventory.find(i => String(i.id) === String(itemId));
          if (!match) return;
          const curLight = match.lighting || match.lightSource;
          if (!curLight) return;
          const nextLit = !curLight.lit;
          const actor = context.actor;
          await api.world.performOperations([{
            type: 'actor.itemLight', payload: { actorId: actor.id, itemId: match.id, active: nextLit },
          }], { source: 'entities:item.ignite' });
          setStatus(`${actor.name} ${nextLit ? '点燃' : '熄灭'}了「${match.name}」`);
          return;
        }
        const itemConsumeBtn = event.target.closest('[data-sheet-item-consume]');
        if (itemConsumeBtn) {
          const itemId = itemConsumeBtn.dataset.sheetItemConsume;
          const match = (previewActor.system?.inventory || []).find(i => String(i.id) === String(itemId));
          if (!match) return;
          if (!requireRuntimeEdit(actor, record)) return;
          const hasCharges = Boolean(match.charges && Number(match.charges.max) > 0);
          if (!match.unlimited && hasCharges && Number(match.charges.current || 0) <= 0) {
            setStatus(`「${match.name}」充能已耗尽，请核对该物品的恢复条件`);
            return;
          }
          const use = match.usable && api.ruleset?.actor?.itemUseOperation;
          if ((use || !match.unlimited) && !await performCanonicalRuntimeOperation(
            { type: use || 'item.consume', itemId: match.id, amount: 1 }, { source: 'entities:item.consume', record })) return;
          const effectText = match.useEffect || match.description || '';
          const remainText = match.unlimited ? '，免消耗' : hasCharges
            ? `，剩余充能 ${Math.max(0, Number(match.charges.current || 0) - 1)}/${match.charges.max}`
            : `，剩余数量 ${Math.max(0, Number(match.quantity || 0) - 1)}`;
          api.chat?.system?.(`${actor.name} 使用了「${match.name}」${effectText ? `（${effectText}）` : ''}${remainText}`);
          setStatus(`${actor.name} 使用了「${match.name}」${remainText}`);
          return;
        }
        const itemDelBtn = event.target.closest('[data-sheet-item-delete]');
        if (itemDelBtn) {
          const itemId = itemDelBtn.dataset.sheetItemDelete;
          const match = (previewActor.system?.inventory || []).find(i => String(i.id) === String(itemId));
          await stageOrApplyEdit(record, context, {
            operation: { type: 'item.delete', itemId },
            summaryLine: `删除物品「${match?.name || itemId}」`,
            source: 'entities:item.delete',
          });
          return;
        }
        const featFilterBtn = event.target.closest('[data-sheet-feat-filter]');
        if (featFilterBtn) {
          featFilterMap.set(record.key, featFilterBtn.dataset.sheetFeatFilter || 'all');
          renderSheetRecord(record);
          return;
        }
        const cards = api.ruleset?.actor?.ruleCards;
        const library = api.ruleset?.actor?.cardLibrary;
        const cardButton = event.target.closest('[data-sheet-detail], [data-sheet-change], [data-sheet-rule-card-new], [data-sheet-card-export]');
        if (cardButton && (library || (cardButton.dataset.sheetDetail && api.ruleset?.catalogue?.compendium))) {
          event.preventDefault();
          if (actor.audienceRestricted || context.token?.audienceRestricted) return;
          const { sheetDetail, rcId, sheetChange, sheetRuleCardNew } = cardButton.dataset;
          const currentRecord = () => {
            const now = resolveSheetRecord(record);
            if (!now?.actor || now.actor.id !== actor.id || now.token?.id !== context.token?.id ||
                now.actor.audienceRestricted || now.token?.audienceRestricted) throw new Error('角色或权限已变化，请重新打开');
            return now;
          };
          try {
            const options = { api, actor: previewActor, documentNode, ruleset: api.ruleset, unit: resolveActiveDistanceUnit(api),
              worldSettings: api.getState?.()?.preferences?.worldV2?.settings };
            try {
              options.derived = sheetDetail==='skills' && checks.enabled() ? deriveChecks(previewActor)
                : deriveActorDocument(previewActor, store.actorContext(previewActor));
            } catch { /* show base values */ }
            if (sheetDetail) {
              const { openCardDetail } = await import('../ui/cards/detail.js');
              currentRecord();
              const panel = rulePanel(api.ruleset, options.derived);
              const item = ['skills', 'passives'].includes(sheetDetail) && panel?.[sheetDetail].find(entry => entry.id === rcId);
              if (sheetDetail==='skills' && checks.enabled()) Object.assign(options,checks.detail(previewActor,rcId,options.derived));
              openCardDetail(documentNode, { ...options, token:context.token, ...(sheetDetail === 'held' ?
                { instanceId: rcId } : { collection: sheetDetail, id: rcId, ...(item && { item }) }) });
              return;
            }
            const editContext = () => {
              const current = currentRecord();
              const sheet = createLiveActorSheet(current.actor, current.token, record, { canRuntimeEdit: true });
              if (!sheet.context.editable) throw new Error('当前没有编辑角色的权限');
              return { current, approval: sheet.context.requiresApproval };
            };
            const { approval } = editContext();
            const save = async (operation, summaryLine) => {
              const { current, approval:now } = editContext();
              checkCardApproval(approval,now);
              actionFilters.set(record.key, 'all');
              featFilterMap.set(record.key, 'all');
              return stageOrApplyEdit(record, current, { operation, source: 'entities:' + operation.type, summaryLine });
            };
            if (sheetChange) {
              const onChange = plan => save(plan.operation, ({ enable: '启用', disable: '停用', remove: '移除', customize: '个性化' })[sheetChange] + '规则卡「' + plan.name + '」');
              if (sheetChange === 'customize') {
                const { openPersonalization } = await import('../ui/cards/studio.js');
                editContext();
                openPersonalization({ ...options, instanceId: rcId, onChange });
              } else {
                const plan = library.change(previewActor, rcId, sheetChange);
                if (sheetChange !== 'remove' || windowNode.confirm?.('移除规则卡「' + plan.name + '」及仅由它提供的能力？')) await onChange(plan);
              }
              return;
            }
            if (sheetRuleCardNew !== undefined) {
              const { openCardStudio } = await import('../ui/cards/studio.js');
              const onPack = (op, plan) => save(op, plan.rows.length === 1 ? '学习规则卡「' + plan.rows[0].name + '」 · ' + plan.rows[0].detail :
                '导入 ' + plan.changed + ' 张规则卡，跳过 ' + plan.skipped + ' 张');
              editContext();
              openCardStudio({ ...options, isGm: isCurrentUserGm(), requiresApproval: approval,
                effects:resolveStatusUiSnapshot(api,{actorId:actor.id,...(context.token && {tokenId:context.token.id})}).statuses,
                localTemplates: !api.multiplayer?.getStatus?.()?.connected,
                startTemplate: sheetRuleCardNew || 'passive', onPack,
                onPreview:async pack => {
                  const { openRuleCardBrowser } = await import('../ui/cards/browser.js');
                  if (editContext().approval !== approval) throw Error('角色审批模式已变化，请重新打开');
                  let applied = false;
                  const browser = await openRuleCardBrowser({api,documentNode,gm:isCurrentUserGm,input:pack,
                    onApplied:()=>{ applied = true; },
                    stage:operations=>{
                      const {current,approval:pending} = editContext();
                      if (!pending) throw Error('审批模式已变化');
                      const candidate = structuredClone(previewActorWithDraft(current.actor,record));
                      for (const op of operations) {
                        const result = performActorOperation(candidate,op);
                        if (!result.changed) throw Error(result.message || '角色已变化，请重新预览');
                      }
                      return stageApproval(record,operations,'批量导入规则卡 · ' + operations.length + ' 项');
                    },target:()=>{
                    const now = currentRecord();
                    const token = now.token;
                    return {actor:previewActorWithDraft(now.actor,record),actorId:now.actor.id,token,sceneId:api.world.get().activeSceneId,
                      synthetic:token && api.tokens.resolveActor(token.id)?.synthetic === true};
                  }});
                  if (!browser.open) return applied;
                  return new Promise(resolve=>browser.addEventListener('close',()=>resolve(applied),{once:true}));
                } });
              return;
            }
          } catch (err) { setStatus(err.message); return; }
        }
        if ((library || cards?.pack) && event.target.closest('[data-sheet-card-export]')) {
          const current = captureCardContext(api);
          const legacy = !library && cards.pack.exportActor(previewActor);
          const { packs, unsupported } = library ? library.exportActor(previewActor) : { packs: [legacy.pack], unsupported: legacy.unsupported };
          const total = packs.reduce((n, p) => n + p.cards.length, 0);
          if (!total) { setStatus('尚无可导出的规则卡。旧自定义动作可用「导出 JSON」保存。'); return; }
          if (unsupported.length && !windowNode.confirm?.(`${unsupported.length} 个旧动作或无效卡片无法转换为规则卡，包括「${unsupported.slice(0, 3).join('、')}」。可用原有导出功能另存。继续导出其余 ${total} 张？`)) return;
          const { downloadCardPack } = await import('../ui/cards/download.js');
          const now = resolveSheetRecord(record);
          if (!current() || !now?.actor || now.actor.id !== actor.id || now.token?.id !== context.token?.id ||
              now.actor.audienceRestricted || now.token?.audienceRestricted) {
            setStatus('角色或权限已变化，请重新打开');
            return;
          }
          const count = downloadCardPack(library ? packs : legacy.pack, documentNode, undefined, api);
          setStatus(count === 1 ? `已导出 ${total} 张规则卡` : `卡包较大，请分别下载 ${count} 份`);
          return;
        }
        const cardEditor = event.target.closest('[data-sheet-feature-edit], [data-sheet-active-card], [data-sheet-card-remove]');
        const cardFeatureId = cardEditor?.dataset.sheetFeatureEdit;
        const featureToEdit = cardFeatureId && previewActor.system.features?.find(f => f.id === cardFeatureId);
        if (cards && cardEditor && (!cardFeatureId || featureToEdit?.ruleCard)) {
          event.preventDefault();
          const sheet = createLiveActorSheet(actor, context.token, record, { canRuntimeEdit: true });
          if (!sheet.context.editable) return;
          const snapshot = resolveStatusUiSnapshot(api, { actorId: actor.id, ...(context.token ? { tokenId: context.token.id } : {}) });
          try {
            const actionId = cardEditor.dataset.sheetActiveCard || cardEditor.dataset.sheetCardRemove;
            const savedAction = actionId && previewActor.system.actions?.find(a => a.id === actionId);
            const activeCard = savedAction && cards.pack?.active.fromAction(savedAction);
            if (actionId && activeCard?.type !== 'ability') return;
            if (cardEditor.dataset.sheetCardRemove) {
              if (!windowNode.confirm?.('确定移除规则卡「' + activeCard.name + '」？')) return;
              const op = cards.pack.operation(cards.pack.wrap([activeCard]), { expected: activeCard, remove: true });
              await stageOrApplyEdit(record, context, { operation: op, source: 'entities:ruleCard.remove',
                summaryLine: '移除主动卡「' + activeCard.name + '」' });
              return;
            }
            const { openRuleCardDialog } = await import('../ui/rule-card-dialog.js');
            if (destroyed) return;
            openRuleCardDialog({
              api, activeCard,
              onPack: async (operation, preview) => {
                const current = resolveSheetRecord(record);
                if (!current?.actor || current.actor.id !== actor.id || current.token?.id !== context.token?.id) return false;
                actionFilters.set(record.key, 'all');
                featFilterMap.set(record.key, 'all');
                const summaryLine = preview.rows.length === 1 ? (preview.rows[0].mode === 'passive' ? '被动卡' : '主动卡') +
                  '「' + preview.rows[0].name + '」 · ' + preview.rows[0].detail
                  : `导入 ${preview.changed} 张规则卡，跳过 ${preview.skipped} 张相同卡片`;
                return stageOrApplyEdit(record, current, { operation, source: 'entities:ruleCard.import', summaryLine });
              },
              service: cards, actor: previewActor, effects: snapshot.statuses, feature: featureToEdit,
              documentNode, requiresApproval: sheet.context.requiresApproval,
              onSave: async (card, cardId, original) => {
                const current = resolveSheetRecord(record);
                if (!current?.actor || current.actor.id !== actor.id || current.token?.id !== context.token?.id) return false;
                const operation = { type:'ruleCard.upsert', card, cardId, expectedCard:original };
                featFilterMap.set(record.key, 'all');
                return stageOrApplyEdit(record, current, {
                  operation, source: 'entities:ruleCard.upsert',
                  summaryLine: `规则卡「${card.name}」 · ${cards.describe(card, previewActor)}`,
                });
              },
            });
          } catch (error) { setStatus('无法打开规则卡 · ' + error.message); }
          return;
        }
        if (event.target.closest('[data-sheet-feature-new]')) {
          editingFeatureMap.set(record.key, { id: '', name: '', category: 'feat', enabled: true, description: '', modifiers: [] });
          renderSheetRecord(record);
          return;
        }
        const featEditBtn = event.target.closest('[data-sheet-feature-edit]');
        if (featEditBtn) {
          const featId = featEditBtn.dataset.sheetFeatureEdit;
          const match = (previewActor.system?.features || []).find(f => String(f.id) === String(featId));
          if (match) { editingFeatureMap.set(record.key, structuredClone(match)); renderSheetRecord(record); }
          return;
        }
        if (event.target.closest('[data-sheet-feature-cancel]')) {
          editingFeatureMap.delete(record.key);
          renderSheetRecord(record);
          return;
        }
        const featToggleBtn = event.target.closest('[data-sheet-feature-toggle]');
        if (featToggleBtn) {
          const featId = featToggleBtn.dataset.sheetFeatureToggle;
          const match = (previewActor.system?.features || []).find(f => String(f.id) === String(featId));
          if (!match) return;
          const nextEnabled = match.enabled === false;
          await stageOrApplyEdit(record, context, {
            operation: match.ruleCard && cards
              ? { type: 'ruleCard.upsert', cardId: match.id, expectedCard: cards.export(match), card: { ...cards.export(match), enabled: nextEnabled } }
              : { type: 'feature.upsert', feature: { ...match, enabled: nextEnabled } },
            summaryLine: `${nextEnabled ? '启用' : '停用'}特质「${match.name}」`,
            source: 'entities:feature.toggle',
          });
          return;
        }
        const featDelBtn = event.target.closest('[data-sheet-feature-delete]');
        if (featDelBtn) {
          const featId = featDelBtn.dataset.sheetFeatureDelete;
          const match = (previewActor.system?.features || []).find(f => String(f.id) === String(featId));
          await stageOrApplyEdit(record, context, {
            operation: match?.ruleCard && cards
              ? { type: 'ruleCard.delete', cardId: featId, expectedCard: cards.export(match) }
              : { type: 'feature.delete', featureId: featId },
            summaryLine: `删除${match?.ruleCard ? '规则卡' : '特质'}「${match?.name || featId}」`,
            source: 'entities:feature.delete',
          });
          return;
        }
        if (event.target.closest('[data-sheet-class-new]')) {
          editingClassMap.set(record.key, { id: '', name: '', level: 1, hitDie: 'd8', babBonus: 0, fortBonus: 0, refBonus: 0, willBonus: 0, notes: '', modifiers: [] });
          renderSheetRecord(record);
          return;
        }
        const clsEditBtn = event.target.closest('[data-sheet-class-edit]');
        if (clsEditBtn) {
          const clsId = clsEditBtn.dataset.sheetClassEdit;
          const match = (previewActor.system?.classes || []).find(c => String(c.id) === String(clsId));
          if (match) { editingClassMap.set(record.key, structuredClone(match)); renderSheetRecord(record); }
          return;
        }
        if (event.target.closest('[data-sheet-class-cancel]')) {
          editingClassMap.delete(record.key);
          renderSheetRecord(record);
          return;
        }
        const clsDelBtn = event.target.closest('[data-sheet-class-delete]');
        if (clsDelBtn) {
          const clsId = clsDelBtn.dataset.sheetClassDelete;
          const match = (previewActor.system?.classes || []).find(c => String(c.id) === String(clsId));
          await stageOrApplyEdit(record, context, {
            operation: { type: 'class.delete', classId: clsId },
            summaryLine: `删除职业「${match?.name || clsId}」`,
            source: 'entities:class.delete',
          });
          return;
        }
        if (event.target.closest('[data-sheet-mod-add]')) {
          const editor = event.target.closest('[data-sheet-mod-editor]');
          const rowsHost = editor?.querySelector('[data-sheet-mod-rows]');
          if (!rowsHost) return;
          const uiCfg = resolveSheetUiConfig({ ruleset: api.ruleset, actor: context.actor });
          rowsHost.querySelector('small.sheet-muted')?.remove();
          const idx = rowsHost.querySelectorAll('[data-mod-row]').length;
          const rowHtml = `<div class="sheet-mod-edit-row" data-mod-row="${idx}"><select data-mod-target>${uiCfg.modifierTargetOptions.map(([v, l]) => `<option value="${escapeEntityHtml(v)}">${escapeEntityHtml(l)}</option>`).join('')}</select><input type="number" step="1" data-mod-value value="1" placeholder="数值"><select data-mod-bonus-type>${uiCfg.bonusTypeOptions.map(([v, l]) => `<option value="${escapeEntityHtml(v)}">${escapeEntityHtml(l)}</option>`).join('')}</select><button type="button" class="small-button danger" data-sheet-mod-remove="${idx}" title="移除此修正">×</button></div>`;
          rowsHost.insertAdjacentHTML('beforeend', rowHtml);
          return;
        }
        const modRemoveBtn = event.target.closest('[data-sheet-mod-remove]');
        if (modRemoveBtn) {
          modRemoveBtn.closest('[data-mod-row]')?.remove();
          return;
        }
      });

      listen(documentNode, 'submit', async event => {
        if (statusUi.handleSubmit(event)) return;
        const record = recordForNode(event.target);
        if (!record) return;
        const context = resolveSheetRecord(record);
        if (!context?.actor) return;
        const itemForm = event.target.closest?.('[data-sheet-item-form]');
        if (itemForm) {
          event.preventDefault();
          const fd = new FormData(itemForm);
          const name = String(fd.get('name') || '').trim();
          if (!name) return;
          const itemId = itemForm.dataset.itemId || `item_${Date.now().toString(36)}`;
          const usable = fd.get('usable') === 'on';
          const rawMax = String(fd.get('chargesMax') ?? '').trim();
          const rawCur = String(fd.get('chargesCurrent') ?? '').trim();
          const chargesMax = usable && rawMax !== '' ? Math.max(0, Math.floor(Number(rawMax) || 0)) : 0;
          const charges = chargesMax > 0
            ? { max: chargesMax, current: Math.min(chargesMax, Math.max(0, Math.floor(rawCur === '' ? chargesMax : (Number(rawCur) || 0)))) }
            : null;
          const useEffect = usable ? String(fd.get('useEffect') || '').trim() : '';
          const category = String(fd.get('category') || 'gear');
          const icon = String(fd.get('icon') || '').trim();
          const iconTone = String(fd.get('iconTone') || '').trim();
          let weapon = null;
          if (category === 'weapon') {
            const dmgFormula = String(fd.get('weaponDamageFormula') || '').trim();
            const dmgType = String(fd.get('weaponDamageType') || '').trim();
            const attackType = String(fd.get('weaponAttackType') || 'melee').trim();
            const rangeRaw = String(fd.get('weaponRangeMeters') ?? '').trim();
            const critMinRaw = String(fd.get('weaponCritThreatMin') ?? '').trim();
            const critMulRaw = String(fd.get('weaponCritMultiplier') ?? '').trim();
            const ammoItemId = String(fd.get('weaponAmmoItemId') || '').trim();
            const ammoName = String(fd.get('weaponAmmoName') || '').trim();
            const ammoPerShotRaw = String(fd.get('weaponAmmoPerShot') ?? '').trim();
            const infiniteAmmo = fd.get('weaponInfiniteAmmo') === 'on';
            weapon = {
              ...(dmgFormula ? { damageFormula: dmgFormula } : {}),
              ...(dmgType ? { damageType: dmgType } : {}),
              attackType,
              ...(rangeRaw !== '' ? { rangeMeters: Math.max(0, Number(rangeRaw) || 0) } : {}),
              ...(critMinRaw !== '' ? { critThreatMin: Math.max(2, Math.min(20, Math.trunc(Number(critMinRaw) || 20))) } : {}),
              ...(critMulRaw !== '' ? { critMultiplier: Math.max(1, Math.min(6, Math.trunc(Number(critMulRaw) || 2))) } : {}),
              ...(icon ? { icon } : {}),
              ...(ammoItemId ? { ammoItemId } : {}),
              ...(ammoName ? { ammoName } : {}),
              ...(ammoItemId || ammoName || infiniteAmmo || Number(ammoPerShotRaw) > 1
                ? { ammoPerShot: Math.max(1, Math.floor(Number(ammoPerShotRaw) || 1)) }
                : {}),
              ...(infiniteAmmo ? { infiniteAmmo: true } : {}),
            };
          }
          const lightEnabled = fd.get('lightEnabled') === 'on';
          const lighting = lightEnabled
            ? {
                brightCells: Math.max(0, Number(fd.get('lightBrightCells')) || 4),
                dimCells: Math.max(0.5, Number(fd.get('lightDimCells')) || 8),
                color: String(fd.get('lightColor') || '#ffcf7a'),
                lit: Boolean(editingItemMap.get(record.key)?.lighting?.lit),
              }
            : null;
          const hasValuePoints = fd.has('valuePoints');
          const priorItem = editingItemMap.get(record.key);
          const item = {
            ...(priorItem?.category === category && priorItem.actionId ? { actionId: priorItem.actionId } : {}),
            ...(priorItem?.category === category && priorItem.slot ? { slot: priorItem.slot } : {}),
            id: itemId,
            name,
            category,
            ...(icon ? { icon } : {}),
            ...(iconTone ? { iconTone } : {}),
            quantity: Math.max(0, Math.floor(Number(fd.get('quantity')) || 0)),
            weight: Math.max(0, Number(fd.get('weight')) || 0),
            ...(hasValuePoints
              ? { valuePoints: Math.max(0, Number(fd.get('valuePoints')) || 0) }
              : { valueGp: Math.max(0, Number(fd.get('valueGp')) || 0) }),
            equipped: fd.get('equipped') === 'on',
            ...(category === 'weapon' && fd.get('isPrimary') === 'on' ? { isPrimary: true } : {}),
            ...(weapon ? { weapon } : {}),
            ...(lighting ? { lighting } : {}),
            usable,
            unlimited: fd.get('unlimited') === 'on',
            charges,
            useEffect,
            description: String(fd.get('description') || '').trim(),
            modifiers: collectModifiersFromForm(itemForm),
          };
          editingItemMap.delete(record.key);
          await stageOrApplyEdit(record, context, {
            operation: { type: 'item.upsert', item },
            summaryLine: `${itemForm.dataset.itemId ? '更新' : '添加'}物品「${name}」`,
            source: 'entities:item.upsert',
          });
          return;
        }
        const featForm = event.target.closest?.('[data-sheet-feature-form]');
        if (featForm) {
          event.preventDefault();
          const fd = new FormData(featForm);
          const name = String(fd.get('name') || '').trim();
          if (!name) return;
          const featId = featForm.dataset.featureId || `feat_${Date.now().toString(36)}`;
          const feature = {
            id: featId,
            ...(fd.has('choice') ? { choice: String(fd.get('choice') || '') } : {}),
            ...(fd.has('weaponActionId') ? { weaponActionId: String(fd.get('weaponActionId') || '') } : {}),
            name,
            category: String(fd.get('category') || 'feat'),
            ...(String(fd.get('icon') || '').trim() ? { icon: String(fd.get('icon')).trim() } : {}),
            ...(String(fd.get('iconTone') || '').trim() ? { iconTone: String(fd.get('iconTone')).trim() } : {}),
            enabled: fd.get('enabled') === 'on',
            description: String(fd.get('description') || '').trim(),
            ...(featForm.querySelector('[data-sheet-mod-rows]') ? { modifiers: collectModifiersFromForm(featForm) } : {}),
          };
          editingFeatureMap.delete(record.key);
          await stageOrApplyEdit(record, context, {
            operation: { type: 'feature.upsert', feature },
            summaryLine: `${featForm.dataset.featureId ? '更新' : '添加'}特质「${name}」`,
            source: 'entities:feature.upsert',
          });
          return;
        }
        const clsForm = event.target.closest?.('[data-sheet-class-form]');
        if (clsForm) {
          event.preventDefault();
          const fd = new FormData(clsForm);
          const name = String(fd.get('name') || '').trim();
          if (!name) return;
          const clsId = clsForm.dataset.classId || `class_${Date.now().toString(36)}`;
          const cls = {
            id: clsId,
            name,
            level: Math.max(1, Math.floor(Number(fd.get('level')) || 1)),
            ...api.ruleset?.presentation?.sheet?.classFields?.(fd),
            notes: String(fd.get('notes') || '').trim(),
            modifiers: collectModifiersFromForm(clsForm),
          };
          editingClassMap.delete(record.key);
          await stageOrApplyEdit(record, context, {
            operation: { type: 'class.upsert', classEntry: cls },
            summaryLine: `${clsForm.dataset.classId ? '更新' : '添加'}职业「${name} Lv.${cls.level}」`,
            source: 'entities:class.upsert',
          });
        }
      });

      function trackFieldInput(event) {
        const record = recordForNode(event.target);
        if (record && event.target.matches?.('[data-sheet-skill-search]')) {
          const query=event.target.value || '';
          if (event.isComposing || skillSearchMap.get(record.key)===query) return;
          skillSearchMap.set(record.key,query);
          refreshCheckView(record,true);
          return;
        }
        if (record && event.target.matches?.('[data-sheet-inv-search]')) {
          invSearchMap.set(record.key, event.target.value || '');
          renderSheetRecord(record);
          return;
        }
        if (record && event.target.matches?.('[data-status-lib-search]')) {
          statusLibQueryMap.set(record.key, event.target.value || '');
          renderSheetRecord(record);
          return;
        }
        if (event.target.matches?.('[data-check-order],[data-check-rollable]')) return;
        const key = event.target.dataset?.sheetFieldKey;
        if (!record || !key || !draftsFor(record).get(key)) return;
        draftsFor(record).edit(key, readSheetControl(event.target));
        if (event.target.closest('[data-public-profile-editor]')) publicProfileDrafts.set(record.key, publicProfileFromSheet(record));
      }
      documentNode.addEventListener('input', trackFieldInput);
      listen(documentNode,'compositionend',event=>{
        if (event.target.matches?.('[data-sheet-skill-search]')) trackFieldInput(event);
      });

      async function submitSheetField(record, control, submit) {
        const drafts = draftsFor(record);
        const key = control.dataset.sheetFieldKey;
        trackFieldInput({ target: control });
        const pending = drafts.begin(key);
        if (!pending) { renderFieldNotices(record); return false; }
        try {
          const result = await submit(pending);
          if (result === false) throw new Error('字段更新被拒绝');
          drafts.settle(key, { success: true });
          return true;
        } catch (error) {
          drafts.settle(key, { success: false, error: error?.code === 'document_field_conflict' ? '此字段已更新，请选择服务器值或重新提交' : String(error?.message || error) });
          return false;
        } finally {
          renderSheetRecord(record);
          renderFieldNotices(record);
        }
      }

      listen(documentNode, 'change', async event => {
        const record = activateEventSheet(event);
        trackFieldInput(event);
        if (statusUi.handleChange(event)) return;
        if (await tokenController.handleChange(event.target)) return;
        if (!record) return;
        const context = resolveSheetRecord(record);
        const actor = context?.actor;
        if (!actor) return;
        const previewActor = previewActorWithDraft(actor, record);

        if (checks.change(event.target,record)) return;
        if (event.target.matches('[data-sheet-item-category]')) {
          const form = event.target.closest('[data-sheet-item-form]');
          const cat = event.target.value;
          const isW = cat === 'weapon';
          const isA = cat === 'ammo';
          form?.querySelectorAll('[data-sheet-item-weapon-extra]').forEach(el => { el.hidden = !isW; });
          const wLbl = form?.querySelector('[data-sheet-item-weight-label]');
          if (wLbl) wLbl.textContent = isA ? '单发重量 (lb)' : '单重 (lb)';
          const vLbl = form?.querySelector('[data-sheet-item-value-label]');
          if (vLbl) vLbl.textContent = vLbl.textContent.replace(/^(单发)?价值/, isA ? '单发价值' : '价值');
          return;
        }
        if (event.target.matches('[data-sheet-item-usable-toggle]')) {
          const form = event.target.closest('[data-sheet-item-form]');
          const checked = event.target.checked;
          form?.querySelectorAll('[data-sheet-item-usable-extra]').forEach(el => { el.hidden = !checked; });
          return;
        }
        if (event.target.matches('[data-sheet-item-light-toggle]')) {
          const form = event.target.closest('[data-sheet-item-form]');
          const checked = event.target.checked;
          form?.querySelectorAll('[data-sheet-item-light-extra]').forEach(el => { el.hidden = !checked; });
          return;
        }
        if (event.target.matches('[data-sheet-sense-toggle]')) {
          const field = String(event.target.dataset.sheetSenseToggle || '').trim();
          if (!field) return;
          const checked = event.target.checked;
          const defVal = event.target.dataset.defaultVal;
          const value = field === 'lowLightVision' ? checked : (checked ? Math.max(5, Math.trunc(Number(defVal) || 60)) : 0);
          await stageOrApplyEdit(record, context, {
            operation: { type: 'senses.set', field, value },
            summaryLine: `切换感官 ${field} = ${value}`,
            source: 'entities:senses.set',
          });
          return;
        }
        if (event.target.matches('[data-sheet-sense-range]')) {
          const field = String(event.target.dataset.sheetSenseRange || '').trim();
          if (!field) return;
          const value = Math.max(0, Math.trunc(Number(event.target.value) || 0));
          await stageOrApplyEdit(record, context, {
            operation: { type: 'senses.set', field, value },
            summaryLine: `调整感官 ${field} 视距为 ${value} ft`,
            source: 'entities:senses.set',
          });
          return;
        }
        if (event.target.matches('[data-sheet-edit-field]')) {
          const fieldPath = String(event.target.dataset.sheetEditField || '').trim();
          if (!fieldPath) return;
          const rawVal = event.target.type === 'number' ? Number(event.target.value) : String(event.target.value ?? '');
          const parts = fieldPath.split('.');
          const patch = {};
          let cur = patch;
          for (let i = 0; i < parts.length - 1; i += 1) { cur[parts[i]] = {}; cur = cur[parts[i]]; }
          cur[parts[parts.length - 1]] = rawVal;
          const opType = parts[0] === 'identity' ? 'profile.patch' : 'stats.patch';
          const operation = opType === 'profile.patch' ? { type: 'profile.patch', patch: patch.identity } : { type: 'stats.patch', patch };
          await stageOrApplyEdit(record, context, {
            operation,
            summaryLine: `修改 ${fieldPath} 为 ${rawVal}`,
            source: 'entities:sheet.field',
          });
          return;
        }
        if (event.target.matches('[data-sheet-skill-field]')) {
          if (checks.enabled()) {
            if (!editableSkillContext(record,actor.id)) { renderSheetRecord(record);return; }
            const edit=checks.edit(previewActor,context.token,event.target);
            if (!edit) { renderSheetRecord(record); return; }
            await submitSheetField(record,event.target,()=>checks.enqueue(actor.id,()=>{
              const live=editableSkillContext(record,actor.id);
              if (!live) return false;
              return stageOrApplyEdit(record,live,edit);
            }));
            return;
          }
          const skillId = event.target.dataset.skillId;
          const field = event.target.dataset.sheetSkillField;
          const existing = (previewActor.system?.skills || []).find(s => String(s.id || s.key) === String(skillId));
          if (!existing) return;
          const nextVal = event.target.type === 'checkbox' ? event.target.checked : Math.trunc(Number(event.target.value) || 0);
          const updated = { ...existing, [field]: nextVal };
          await stageOrApplyEdit(record, context, {
            operation: { type: 'skill.upsert', skill: updated },
            summaryLine: `修改技能「${existing.name || skillId}」${field} 为 ${nextVal}`,
            source: 'entities:skill.field',
          });
          return;
        }
        if (event.target.matches('[data-sheet-spellslot-max]')) {
          const lvl = Math.trunc(Number(event.target.dataset.sheetSpellslotMax));
          const maxVal = Math.max(0, Math.trunc(Number(event.target.value) || 0));
          await stageOrApplyEdit(record, context, {
            operation: { type: 'stats.patch', patch: { spellcasting: { spellSlots: { [String(lvl)]: { max: maxVal } } } } },
            summaryLine: `设置 ${lvl} 环法术位上限为 ${maxVal}`,
            source: 'entities:spellslot.max',
          });
          return;
        }

        if (event.target.matches('[data-actor-name]')) {
          const baseActor = store.actor(record.actorId);
          if (!baseActor || record.tokenId || !requireActorStructureEdit(record)) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, ({ value, expected }) => api.world.performOperations([{
            type: 'actor.metadata.update', payload: { actorId: baseActor.id, changes: { name: value }, expected: { name: expected } },
          }], { source: 'entities:actor.rename' }));
        } else if (event.target.matches('[data-actor-type]')) {
          const baseActor = store.actor(record.actorId);
          if (!baseActor || record.tokenId || !requireActorStructureEdit(record) || !requireStructure()) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, async ({ value: nextType, expected }) => {
            if (['monster', 'npc', 'summon'].includes(nextType)) {
              await api.world.performOperations([{ type: 'actor.instances.detach', payload: {
                actorId: baseActor.id,
                actorType: nextType,
                expectedType: expected,
              } }], { source: 'entities:actor.instances.detach' });
            } else {
              await api.world.performOperations([{ type: 'actor.metadata.update', payload: {
                actorId: baseActor.id, changes: { type: nextType }, expected: { type: expected },
              } }], { source: 'entities:actor.classification' });
            }
          });
        } else if (event.target.matches('[data-actor-disposition]')) {
          if (!requireStructure('只有 GM 可以调整角色阵营倾向')) { renderSheetRecord(record); return; }
          const nextDisp = normalizeDisposition(event.target.value, actor.type);
          const tokenObj = context.token;
          if (tokenObj && tokenObj.actorLink === false) {
            try {
              const nextToken = { ...structuredClone(tokenObj), disposition: nextDisp };
              await api.world.performOperations([{
                type: 'token.upsert',
                payload: { sceneId: record.sceneId || activeSceneId(api), token: nextToken },
              }], { source: 'entities:token.disposition' });
              setStatus(`已将棋子「${tokenObj.name || actor.name}」阵营倾向调整为「${ACTOR_DISPOSITION_LABELS[nextDisp]}」`);
            } catch (error) {
              setStatus(`调整阵营倾向失败：${error?.message || error}`);
            } finally {
              store.load({ migrateLegacy: false, dropMarkers: false });
              renderPanel();
              renderRelatedSheets({ actorIds: [actor.id], tokenIds: [tokenObj.id] });
            }
            return;
          }
          const baseActor = store.actor(record.actorId);
          if (!baseActor) { renderSheetRecord(record); return; }
          const expectedDisp = baseActor.disposition ?? '';
          try {
            await api.world.performOperations([{
              type: 'actor.metadata.update',
              payload: {
                actorId: baseActor.id,
                changes: { disposition: nextDisp },
                expected: { disposition: expectedDisp },
              },
            }], { source: 'entities:actor.disposition' });
            setStatus(`已将角色「${baseActor.name}」阵营倾向调整为「${ACTOR_DISPOSITION_LABELS[nextDisp]}」`);
          } catch (error) {
            setStatus(`调整阵营倾向失败：${error?.message || error}`);
          } finally {
            store.load({ migrateLegacy: false, dropMarkers: false });
            renderPanel();
            renderRelatedSheets({ actorIds: [baseActor.id] });
          }
        } else if (event.target.matches('[data-actor-party]')) {
          const baseActor = store.actor(record.actorId);
          if (!baseActor || record.tokenId || !requireActorStructureEdit(record) || !requireStructure()) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, ({ value, expected }) => api.world.performOperations([{
            type: 'actor.metadata.update', payload: { actorId: baseActor.id, changes: { partyId: value }, expected: { partyId: expected } },
          }], { source: 'entities:actor.party' }));
        } else if (event.target.matches('[data-form-select]')) {
          if (!requireRuntimeEdit(actor, record)) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, ({ value, expected }) => checks.enqueue(actor.id,()=>
            performCanonicalRuntimeOperation({ type: 'variant.set', variantId: value, expectedValue: expected }, {
              source: 'entities:actor.form.select',
              record,
            })));
        } else if (event.target.matches('[data-actor-operation]')) {
          if (!requireRuntimeEdit(actor, record)) { renderSheetRecord(record); return; }
          const operation = decodeEntityData(event.target.dataset.actorOperation);
          if (!operation) return;
          await submitSheetField(record, event.target, ({ value, expected }) => performCanonicalRuntimeOperation({ ...operation, value, expectedValue: expected }, {
            source: 'entities:actor.operation',
            record,
          }));
        }
      });

      listen(avatarInput, 'change', async () => {
        const record = sheetManager.get(pendingAvatarSheetKey);
        const actor = record && !record.tokenId ? store.actor(record.actorId) : null;
        const file = avatarInput.files?.[0];
        if (!actor || !file) {
          avatarInput.value = '';
          pendingAvatarSheetKey = null;
          return;
        }
        try {
          const portrait = api.ruleset.actor.portrait.describe(actor);
          const avatarReference = api.content
            ? (await api.content.putImage(await imageToAvatarBlob(file))).reference
            : await imageToAvatarDataUrl(file);
          if (destroyed) return;
          const current = store.actor(actor.id);
          if (!current) throw new Error('角色已删除');
          if (api.content) {
            await api.world.performOperations([{ type: 'actor.portrait.update', payload: {
              actorId: actor.id, reference: avatarReference,
              expectedReference: portrait.reference, variantId: portrait.variantId,
            } }], { source: 'entities:actor.avatar' });
            return;
          }
          const result = performActorOperation(current, {
            type: 'avatar.set',
            avatarDataUrl: avatarReference,
          });
          if (result.changed) await persistActorAndRender(current, { source: 'entities:actor.avatar' });
        } catch (error) {
          windowNode.alert?.('头像处理失败：' + error.message);
        } finally {
          avatarInput.value = '';
          pendingAvatarSheetKey = null;
        }
      });

      listen(actorJsonInput, 'change', async () => {
        const newMeta = pendingNewActorJsonMeta;
        pendingNewActorJsonMeta = null;
        const file = actorJsonInput.files?.[0];
        if (newMeta) {
          if (!file) {
            actorJsonInput.value = '';
            pendingActorJsonSheetKey = null;
            return;
          }
          try {
            const text = await file.text();
            if (destroyed) return;
            const parsed = parseActorCardJson(text, api.ruleset?.id || null);
            if (!parsed.ok) {
              windowNode.alert?.(parsed.error);
              setStatus(parsed.error);
              return;
            }
            const importedSystem = typeof api.ruleset?.actor?.normalizeSystem === 'function'
              ? api.ruleset.actor.normalizeSystem(parsed.actor.system)
              : structuredClone(parsed.actor.system);
            const rawActor = createActorFromImport({}, { ruleset: api.ruleset });
            rawActor.name = parsed.actor.name;
            if (parsed.actor.img) rawActor.img = parsed.actor.img;
            rawActor.system = importedSystem;
            if (Array.isArray(parsed.actor.effects)) rawActor.effects = structuredClone(parsed.actor.effects);
            if (parsed.actor.prototypeToken) rawActor.prototypeToken = structuredClone(parsed.actor.prototypeToken);
            const targetType = newMeta.actorType || parsed.actor.type || 'pc';
            const targetDisp = newMeta.disposition || parsed.actor.disposition || defaultDispositionForActorType(targetType);
            const classified = classifyNewImportedActor(rawActor, targetType, targetDisp);
            if (newMeta.folder) classified.folder = newMeta.folder;
            if (!await persistActorAndRender(classified, { source: 'entities:actor.json-create' })) return;
            openSheet(classified.id);
            setStatus(`已导入新角色「${classified.name}」（${ACTOR_DISPOSITION_LABELS[classified.disposition]}）`);
          } catch (error) {
            windowNode.alert?.(`角色卡 JSON 导入失败：${error?.message || error}`);
            setStatus(`角色卡 JSON 导入失败：${error?.message || error}`);
          } finally {
            actorJsonInput.value = '';
            pendingActorJsonSheetKey = null;
          }
          return;
        }
        const record = sheetManager.get(pendingActorJsonSheetKey);
        const context = record ? resolveSheetRecord(record) : null;
        const actor = context?.actor || null;
        if (!record || !actor || !file) {
          actorJsonInput.value = '';
          pendingActorJsonSheetKey = null;
          return;
        }
        try {
          const text = await file.text();
          if (destroyed) return;
          const parsed = parseActorCardJson(text, api.ruleset?.id || null);
          if (!parsed.ok) {
            windowNode.alert?.(parsed.error);
            setStatus(parsed.error);
            return;
          }
          const runtimeAllowed = context.token
            ? (!api.multiplayer?.getStatus?.()?.connected || api.permissions?.can?.('token.control', { token: context.token }) === true)
            : api.permissions?.can?.('actor.edit', { actorId: actor.id, actor }) === true;
          const sheet = createLiveActorSheet(actor, context.token, record, { canRuntimeEdit: runtimeAllowed });
          const importedSystem = typeof api.ruleset?.actor?.normalizeSystem === 'function'
            ? api.ruleset.actor.normalizeSystem(parsed.actor.system)
            : structuredClone(parsed.actor.system);
          const patch = {
            name: parsed.actor.name,
            ...importedSystem,
          };
          if (sheet.context.requiresApproval) {
            await stageOrApplyEdit(record, context, {
              operation: { type: 'stats.patch', patch },
              summaryLine: `导入角色卡 JSON：${parsed.actor.name}`,
              source: 'entities:actor.json-import',
            });
          } else if (!record.tokenId && isCurrentUserGm()) {
            const current = store.actor(actor.id);
            if (!current) throw new Error('角色已删除');
            current.name = parsed.actor.name;
            if (parsed.actor.img) current.img = parsed.actor.img;
            current.system = importedSystem;
            if (Array.isArray(parsed.actor.effects)) current.effects = structuredClone(parsed.actor.effects);
            if (parsed.actor.prototypeToken) current.prototypeToken = structuredClone(parsed.actor.prototypeToken);
            await persistActorAndRender(current, { source: 'entities:actor.json-import' });
            setStatus(`已导入角色卡 JSON：${parsed.actor.name}`);
          } else {
            await stageOrApplyEdit(record, context, {
              operation: { type: 'stats.patch', patch },
              summaryLine: `导入角色卡 JSON：${parsed.actor.name}`,
              source: 'entities:actor.json-import',
            });
          }
        } catch (error) {
          windowNode.alert?.(`角色卡 JSON 导入失败：${error?.message || error}`);
          setStatus(`角色卡 JSON 导入失败：${error?.message || error}`);
        } finally {
          actorJsonInput.value = '';
          pendingActorJsonSheetKey = null;
        }
      });

      listen(windowNode,'resize',()=>{ for (const record of sheetManager.list()) applyGeometry(record); });
      listen(documentNode,'pointerdown',event=>{
        for (const menu of documentNode.querySelectorAll('.jr-menu[open],.jc-options[open]')) {
          if (!menu.contains(event.target)) menu.open=false;
        }
      },true);
      listen(documentNode, 'keydown', async event => {
        if (event.defaultPrevented || event.isComposing) return;
        const focusedSheet=event.target.closest?.('.jr-sheet');
        const windowKey=event.key==='Escape' || event.key==='/';
        if (windowKey && documentNode.querySelector('dialog:modal,.rpg-lu-backdrop')) return;
        if (event.key==='Escape' && focusedSheet && !event.repeat) {
          const parent=focusedSheet;
          const menu=parent?.querySelector('.jr-menu[open],.jc-options[open]');
          const profile=parent?.querySelector('.is-profile [data-journal-close-profile]');
          if (menu || profile) {
            event.preventDefault();event.stopImmediatePropagation();
            if (menu) {
              menu.open=false;
              menu.querySelector('summary')?.focus({preventScroll:true});
            } else profile.click();
            return;
          }
          const search=parent.querySelector('[data-sheet-skill-search]');
          if (search?.value || event.target===search) {
            event.preventDefault();event.stopImmediatePropagation();
            if (search.value) {
              search.value='';
              trackFieldInput({target:search});
            } else parent.focus({preventScroll:true});
            return;
          }
          if (!editableEntityTarget(event.target) && !parent.matches('.is-pinned') &&
              !parent.querySelector('[data-sheet-mode-toggle][aria-pressed=true]')) {
            event.preventDefault();event.stopImmediatePropagation();
            closeSheet(parent.dataset.sheetWindowKey);
            return;
          }
        }
        const vertex=event.target.closest?.('.sheet-radar-vertex[data-sheet-roll]');
        if (vertex && ['Enter',' '].includes(event.key) && !event.repeat) {
          event.preventDefault();
          vertex.dispatchEvent(new windowNode.MouseEvent('click',{bubbles:true}));
          return;
        }
        if (event.key==='/' && !editableEntityTarget(event.target) && !event.ctrlKey && !event.metaKey &&
            !event.altKey && !event.repeat && !api.actions?.isAiming?.()) {
          const fallback=event.target===documentNode.body && !documentNode.querySelector('.cb-library:not([hidden]):not(.is-behind)');
          const panel=focusedSheet || (fallback && backdropForKey(activeSheetKey));
          const query=panel?.querySelector?.('.jc-table [data-sheet-skill-search]');
          if (query) {
            event.preventDefault();
            query.focus();
            query.select();
            return;
          }
        }
        if (tokenController.handleKeydown(event)) return;
        if (event.repeat || editableEntityTarget(event.target)
          || event.key.toLowerCase() !== 'v' || isKeyboardShortcutBlocked(event, documentNode)) return;
        if (!selectedTokenId) return;
        const token = api.tokens.get?.(selectedTokenId);
        if (!token || token.audienceRestricted || (api.multiplayer?.getStatus?.()?.connected && !api.multiplayer.canControlToken?.(token.id))) return;
        const actor = token.actorLink === false ? api.tokens.resolveActor?.(token.id)?.actor : store.actor(token.actorId);
        if (!actor || actor.audienceRestricted) return;
        let operation;
        if (api.ruleset.ui?.layout) {
          const panel = rulePanel(api.ruleset, deriveActorDocument(actor, store.actorContext(actor)));
          if (panel.forms.length < 2) return;
          const next = (panel.forms.findIndex(form => form.active) + 1) % panel.forms.length;
          operation = ruleControl(panel, 'form', panel.forms[next].id);
        } else operation = nextFormOperation(actor);
        if (!operation) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        await performCanonicalRuntimeOperation(operation, {
          source: 'entities:actor.form.shortcut',
          tokenId: token.id,
          actorId: actor.id,
          sceneId: activeSceneId(api),
        });
      }, true);

      listen(mapElement, 'dblclick', event => {
        if (!event.target.closest?.('.rpg-token-v2')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        queueMicrotask(() => {
          if (destroyed) return;
          const token = selectedTokenId ? api.tokens.get?.(selectedTokenId) : null;
          if (token?.actorId) api.entities.openToken(token.id);
        });
      }, true);
      mapElement.addEventListener('click', tokenController.handleMapClick, true);

      subscriptions.push(api.on('token:select', event => {
        selectedTokenId = event.detail?.tokenId || event.detail?.id || null;
        renderPanel();
        renderAllSheets();
      }));
      subscriptions.push(api.on('token:create', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderPanel();
        renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      }));
      subscriptions.push(api.on('token:delete', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        if (selectedTokenId && id(event.detail?.tokenId || event.detail?.id) === id(selectedTokenId)) selectedTokenId = null;
        renderPanel();
        renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      }));
      subscriptions.push(api.on('token:move', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderRelatedSheets({ tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean), changes: [{ document: { type: 'Token' }, changed: { x: 0, y: 0 } }] });
      }));
      subscriptions.push(api.on('token:property-change', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderPanel(); renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      }));
      subscriptions.push(api.on('elevation:token-change', event => { renderPanel(); renderRelatedSheets({ tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) }); }));
      subscriptions.push(api.on('state:commit', event => {
        if (store.saving) return;
        store.load({ migrateLegacy: false, dropMarkers: false });
        renderPanel();
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderAllSheets();
      }));
      subscriptions.push(api.on('state:import', () => {
        tokenController.clearPlacement({ restoreTool: false });
        if (store.saving) return;
        store.load({ migrateLegacy: false, dropMarkers: false });
        renderPanel();
        renderAllSheets();
      }));
      subscriptions.push(api.on('status:change', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        refreshStatusViews();
        renderRelatedSheets({
          actorIds: [...(event.detail?.actorIds || []), event.detail?.actorId].filter(Boolean),
          tokenIds: [...(event.detail?.tokenIds || []), event.detail?.tokenId].filter(Boolean),
        });
      }));
      for (const eventName of ['document:create', 'document:update', 'document:delete', 'document:move']) {
        subscriptions.push(api.on(eventName, event => {
          const address = event.detail?.document || {};
          store.applyDocumentChange(event.detail);
          if (address.type === 'Actor') {
            renderPanel();
            renderRelatedSheets({ actorIds: [address.id], changes: [event.detail] });
          }
          if (address.type === 'Token' && address.parent?.id === activeSceneId(api)) {
            if (['create', 'delete'].includes(event.detail.action)) {
              renderPanel();
              if (event.detail.action === 'delete' && selectedTokenId === address.id) selectedTokenId = null;
              renderRelatedSheets({ actorIds: [event.detail.changed?.actorId].filter(Boolean) });
            }
            renderRelatedSheets({ tokenIds: [address.id], changes: [event.detail] });
          }
          if (address.type === 'StatusDefinition') { actorCardCache.clear(); renderPanel(); renderAllSheets(); }
          if (address.type === 'World') {
            renderPanel();
            renderAllSheets();
          }
          if (address.type === 'Marker') {
            renderPanel();
          }
        }));
      }

      subscriptions.push(api.on('compendium:favorite', () => {
        for (const record of sheetManager.list()) if (record.tab==='checks') renderSheetRecord(record);
      }));
      subscriptions.push(api.on('measurement:unit-change', () => {
        renderAllSheets();
      }));
      subscriptions.push(api.on('multiplayer:capabilities', () => { renderPanel(); renderAllSheets(); }));
      subscriptions.push(api.on('app:destroy', () => {
        destroyed = true;
        lifetime.abort();

        for (const off of subscriptions.splice(0)) off?.();
        for (const input of [avatarInput, actorJsonInput]) input.remove();
        if (sheetRenderFrame !== null) windowNode.cancelAnimationFrame(sheetRenderFrame);
        if (panelRenderFrame !== null) windowNode.cancelAnimationFrame(panelRenderFrame);
        tokenController.destroy();
        statusUi.closeDefinitionEditor();
        statusUi.closeDetailEditor();
        closeAllSheets();
        documentNode.removeEventListener('pointerdown', activateEventSheet, true);
        documentNode.removeEventListener('input', trackFieldInput);
        mapElement.removeEventListener('click', tokenController.handleMapClick, true);
        mapElement.removeEventListener('dragover', handleMapDragOver);
        mapElement.removeEventListener('drop', handleMapDrop);
        panel.removeEventListener('click', handlePanelClick);
        panel.removeEventListener('input', handleDirectorySearch);
        panel.removeEventListener('change', handleDirectoryChange);
        panel.removeEventListener('toggle', handleDirectoryToggle, true);
        panel.removeEventListener('dragstart', handleDirectoryDragStart);
        panel.removeEventListener('dragover', handleDirectoryDrop);
        panel.removeEventListener('drop', handleDirectoryDrop);
        panel.removeEventListener('dragend', endDirectoryDrag);
        panelObserver?.disconnect();
        panel.querySelector(':scope > [data-entity-panel]')?.remove();
        actorCardCache.clear();
      }));

      if (migration.droppedMarkers || migration.migratedCharacters
        || migration.migratedTokenLocations || migration.blockedTokenLocations) {
        setStatus(`角色系统已就绪：迁移 ${migration.migratedCharacters} 个旧角色${migration.migratedTokenLocations ? `，吸附 ${migration.migratedTokenLocations} 个棋子到 1m 格子` : ''}${migration.blockedTokenLocations ? `，${migration.blockedTokenLocations} 个棋子位于阻挡格，需 GM 重新放置` : ''}${migration.droppedMarkers ? `，移除 ${migration.droppedMarkers} 个旧标记` : ''}`);
      }
      renderPanel();
    },
  };
}
