import { createActorFromImport, addFormToActor } from './model.js';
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
import { ActorSheet } from './sheet/actor-sheet.js';
import { SheetFieldDrafts } from './sheet/field-drafts.js';
import { initializeSheetFields, readSheetControl, reconcileSheetNode, writeSheetControl } from './sheet/reconcile.js';
import { normalizeActorPublicProfile } from '../actor/public-profile.js';
import { renderUiIcon } from '../ui/icons.js';
import {
  actorUiCapabilities,
  classifyNewImportedActor,
  decodeEntityData,
  editableEntityTarget,
  entityAvatarHtml,
  escapeEntityHtml,
  installEntityStyles,
  matchesEntitySearch,
  renderEntitySheetSections,
  renderEntityPlayOverview,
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
import { openActionPresetModal } from '../actions/ui/preset-modal.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { duplicateActionWithNewId, serializeActionsJson } from '../actions/ui/io.js';
import { deriveActorDocument } from '../actor/index.js';
import {
  buildCampaignDirectoryModel,
  buildCompendiumModel,
  installDirectoryStyles,
  normalizeWorldFolders,
  renderDirectoryPanelHtml,
} from '../ui/campaign-directory.js';
import { createActorTokenAtPoint } from '../token/placement.js';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { normalizeActorDocument } from '../actor/index.js';

function id(value) {
  return String(value ?? '').trim();
}

function worldStorageId(api) {
  return String(api.world?.get?.()?.id || 'default').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function activeSceneId(api) {
  return id(api.tokens?.getActiveSceneId?.() || api.world?.get?.()?.activeSceneId);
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
      const performActorOperation = (actor, operation) => performActorDocumentOperation(
        actor,
        operation,
        store.actorContext(actor),
      );
      const sheetManager = createActorSheetManager({
        storage: windowNode?.localStorage || null,
        storageKey: `rpgmap.ui.actor-sheets.v1.${worldStorageId(api)}`,
        initialGeometry: ({ index }) => {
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
      const publicProfilePending = new Set();
      const publicProfilePreview = new Set();
      const publicProfileDrafts = new Map();
      const publicProfileFeedback = new Map();
      const sheetInstances = new Map();
      const fieldDrafts = new Map();
      const pendingSheetRenders = new Map();
      const actionFilters = new Map();
      let sheetRenderFrame = null;
      let panelRenderFrame = null;
      let actorSearch = '';
      let actorScope = 'all';
      let directoryTab = 'world';
      const foldStorageKey = `rpgmap.ui.directory-folds.v1.${worldStorageId(api)}`;
      const foldedDirectoryKeys = new Set();
      try {
        const saved = JSON.parse(windowNode?.localStorage?.getItem?.(foldStorageKey) || '[]');
        if (Array.isArray(saved)) saved.forEach(item => { if (typeof item === 'string') foldedDirectoryKeys.add(item); });
      } catch { /* ignore storage errors */ }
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
        if (!record) return null;
        const baseActor = store.actor(record.actorId);
        if (!baseActor) return null;
        if (!record.tokenId) return { record, actor: baseActor, baseActor, token: null };
        if (id(record.sceneId) !== activeSceneId(api)) return null;
        const token = api.tokens?.get?.(record.tokenId);
        if (!token || id(token.actorId) !== id(record.actorId)) return null;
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
        if (record.left != null) sheet.style.left = `${Math.round(record.left)}px`;
        if (record.top != null) sheet.style.top = `${Math.round(record.top)}px`;
        if (record.width != null) sheet.style.width = `${Math.round(record.width)}px`;
        if (record.height != null) sheet.style.height = `${Math.round(record.height)}px`;
      }
      function captureSheetGeometry(key, rect = {}) {
        const record = sheetManager.capture(key, rect);
        if (record) applyGeometry(record);
        return Boolean(record);
      }
      function closeSheet(key = activeSheetKey) {
        const target = String(key || '');
        if (!target) return false;
        backdropForKey(target)?.remove();
        sheetInstances.get(target)?.dispose?.();
        sheetInstances.delete(target);
        fieldDrafts.delete(target);
        pendingSheetRenders.delete(target);
        publicProfileDrafts.delete(target);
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
          const fieldName = control?.matches('[data-actor-name]') ? '名称' : control?.matches('[data-actor-party]') ? '队伍' : control?.matches('[data-actor-type]') ? '分类' : control?.closest('label')?.textContent?.trim().slice(0, 40) || control?.name || '字段';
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
              ['classification', ':scope > [data-sheet-edit-only]'],
              ['tabs', ':scope > .entity-sheet-tabs'],
              ['body', ':scope > .entity-sheet-body'],
            ];
            for (const [name, selector] of selectors) {
              if (affected && !affected.has(name)) continue;
              const currentPart = currentSheet.querySelector(selector);
              const incomingPart = incomingSheet.querySelector(selector);
              if (!incomingPart) currentPart?.remove();
              else if (!currentPart) { currentSheet.append(incomingPart); initializeSheetFields(incomingPart, draftsFor(record)); }
              else reconcileSheetNode(currentPart, incomingPart, { drafts: draftsFor(record) });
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
        const targetTokenId = id(tokenId || context?.token?.id) || null;
        const targetActorId = id(actorId || context?.record?.actorId) || null;
        const targetSceneId = id(sceneId || context?.record?.sceneId || activeSceneId(api));
        const token = targetTokenId && targetSceneId === activeSceneId(api)
          ? api.tokens?.get?.(targetTokenId)
          : null;
        const actor = store.actor(targetActorId || token?.actorId);
        if (!actor) return false;
        const payload = targetTokenId
          ? { sceneId: targetSceneId, tokenId: targetTokenId, operation }
          : { sceneId: targetSceneId, actorId: actor.id, operation };
        try {
          await api.world.performOperations([{ type: 'actor.runtime.perform', payload }], { source });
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

      function sheetPermissionLevel(actor) {
        if (actor?.audienceRestricted === true) return 'limited';
        return api.permissions?.actorLevel?.(actor?.id)
          || (api.multiplayer?.getStatus?.()?.session?.role === 'gm' ? 'gm' : 'owner');
      }

      function createLiveActorSheet(actor, token, record, { canRuntimeEdit = false } = {}) {
        return new ActorSheet({
          actor,
          token,
          permissionLevel: sheetPermissionLevel(actor),
          mode: record?.interactionMode || 'play',
          canRuntimeEdit,
          canTokenEdit: token ? api.permissions?.can?.('token.edit', { token }) === true : false,
        });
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
        const folderSig = subfolders.map(item => `${item.id}:${item.name}`).join(',');
        const accessKey = `${canManageStructure}:${canEditActor}:${canPlaceActor}:${actor.folder || ''}:${folderSig}`;
        const cached = actorCardCache.get(actor.id);
        if (cached?.actor === actor && cached.count === count && cached.accessKey === accessKey) return cached.html;
        const presentation = describeActor(actor, { ruleset: api.ruleset }) || {};
        const sheetCapabilities = actorUiCapabilities(api.ruleset, describeActorSheet(actor));
        const statusSnapshot = actor.audienceRestricted
          ? { actorStatuses: [], derivedStatuses: [] }
          : resolveStatusUiSnapshot(api, { actorId: actor.id });
        const statuses = [...statusSnapshot.actorStatuses, ...statusSnapshot.derivedStatuses];
        const subtitle = actor.audienceRestricted
          ? '公开摘要'
          : (presentation.variantLabel || (isPc ? '默认形态' : '独立模板'));
        const folderOptions = canManageStructure && subfolders.length
          ? `<label class="directory-folder-select">分组<select data-actor-folder data-actor-id="${escapeEntityHtml(actor.id)}" aria-label="${escapeEntityHtml(actor.name)} 所属分组"><option value="">根目录</option>${subfolders.map(sf => `<option value="${escapeEntityHtml(sf.id)}"${String(actor.folder || '') === sf.id ? ' selected' : ''}>${escapeEntityHtml(sf.name)}</option>`).join('')}</select></label>`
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
        if (!panel) return;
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
        const actorPresets = Array.isArray(api.ruleset?.actor?.templates?.presets) ? api.ruleset.actor.templates.presets : [];
        const actionPresets = Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [];
        const worldModel = buildCampaignDirectoryModel({
          actors,
          worldActions,
          markers: sceneMarkers,
          folders: world.folders,
          tokenCounts: counts,
          query: actorSearch,
          placementFilter: actorScope,
        });
        const compendiumModel = buildCompendiumModel({
          actorPresets,
          actionPresets,
          query: actorSearch,
        });
        const hasSelectedToken = Boolean(currentSelectedActorContext());
        const unit = resolveActiveDistanceUnit(api);
        const html = renderDirectoryPanelHtml({
          activeTab: directoryTab,
          search: actorSearch,
          placementFilter: actorScope,
          canManageStructure,
          canImportXlsx: rulesetCapabilities.canImportXlsx,
          hasPresets: actorPresets.length > 0,
          legacyMarkerCount,
          worldModel,
          compendiumModel,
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
          const actorId = event.target.dataset.actorId;
          const actor = store.actor(actorId);
          if (!actor) return;
          const nextFolder = event.target.value || null;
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

      function handleDirectoryDragStart(event) {
        const card = event.target?.closest?.('[data-actor-id][draggable="true"]');
        if (!card || !panel.contains(card)) return;
        const actorId = card.dataset.actorId;
        const actor = store.actor(actorId);
        if (!actor || !event.dataTransfer) return;
        const shareBox = card.querySelector('[data-entity-share]');
        const actorLink = String(actor.type || 'pc') === 'pc' ? (shareBox ? shareBox.checked !== false : true) : false;
        event.dataTransfer.effectAllowed = 'copy';
        event.dataTransfer.setData('application/x-rpgmap-actor', JSON.stringify({ actorId: actor.id, actorLink }));
        event.dataTransfer.setData('text/plain', actor.name || actor.id);
      }
      panel.addEventListener('dragstart', handleDirectoryDragStart);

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

      function actorSheetBody(context, tab, actorSheet) {
        const { actor, token } = context;
        if (tab === 'public-profile') {
          const draft = publicProfileDrafts.get(context.record.key);
          const editorSheet = createLiveActorSheet(actor, null, context.record);
          return editorSheet.renderPublicProfileEditor({
            statusDefinitions: api.world?.get?.()?.statusDefinitions || [],
            pending: publicProfilePending.has(context.record.key),
            feedback: publicProfileFeedback.get(context.record.key) || '',
            preview: publicProfilePreview.has(context.record.key),
            previewProfile: draft,
          });
        }
        if (tab === 'actions') {
          const canEditActions = actor.audienceRestricted !== true && (token
            ? (api.multiplayer?.getStatus?.()?.connected ? api.multiplayer?.canControlToken?.(token.id) === true : true)
            : capabilities().canEditActor?.(actor.id) !== false);
          const canCastActions = Boolean(token) && canEditActions;
          return renderActorActionsTab({
            actor,
            token,
            unit: resolveActiveDistanceUnit(api),
            canEdit: canEditActions,
            canCast: canCastActions,
            activeCategory: actionFilters.get(context.record.key) || 'all',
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
          return renderActorStatusSheet({
            api,
            actor,
            tokens,
            allTokens,
            selectedTokenIds: api.selection?.getSelectedTokenIds?.() || (selectedTokenId ? [selectedTokenId] : []),
            canManage: canManageStatuses(api) && statusTargetAllowed,
            canManageDefinitions: canManageStatusDefinitions(api),
            pendingKeys: statusUi.pendingKeys,
          });
        }
        if (tab === 'token') return tokenController.renderActorTokenSection(actor, token?.id);
        const description = describeActorSheet(actor) || {};
        const tabDescription = (description.tabs || []).find(item => id(item.id) === id(tab));
        if (tab === 'overview' && actorSheet.context.mode === 'play' && tabDescription) {
          const snapshot = resolveStatusUiSnapshot(api, { actorId: actor.id, ...(token ? { tokenId: token.id } : {}) });
          return renderEntityPlayOverview({
            sections: tabDescription.sections,
            checks: (description.tabs || []).find(item => item.id === 'checks')?.sections || [],
            statuses: snapshot.statuses,
          });
        }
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
            ${renderLayoutPart('header', { Actor: ['name', 'type', 'img', 'publicProfile', 'audienceRestricted'], Token: ['name', 'img', 'publicStatuses'] }, () => `<header class="entity-sheet-header">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-sheet-title"><strong>${escapeEntityHtml(actor.name)}</strong><div class="entity-formbar"><span>${escapeEntityHtml(typeLabel)}</span><strong>公开摘要</strong></div>${actorSheet.renderBadges()}</div><button type="button" class="small-button entity-sheet-close" title="关闭角色卡" aria-label="关闭角色卡" data-sheet-action="close">${renderUiIcon('x')}</button></header>`)}
            ${renderLayoutPart('body', { Actor: ['publicProfile', 'name', 'img', 'audienceRestricted'], Token: ['name', 'img', 'publicStatuses'] }, () => `<main class="entity-sheet-body">${actorSheet.renderLimited()}</main>`)}
          </div></div>`;
          return applySheetParts(record, html, actorSheet, affected);
        }

        const sheetDescription = describeActorSheet(actor) || { variants: [], tabs: [] };
        const sheetKind = String(sheetDescription.kind || ({ pc: 'character', monster: 'monster', npc: 'npc', summon: 'monster' })[actor.type] || 'generic');
        const sheetCapabilities = actorUiCapabilities(api.ruleset, sheetDescription);
        const tabs = [...(sheetDescription.tabs || []).map(item => [item.id, item.label]), ['actions', '技能 / 法术'], ['status', '状态'], ['token', '棋子']];
        if (!token && api.permissions?.can?.('actor.editPublicProfile', { actorId: actor.id, actor })) tabs.push(['public-profile', '公开资料']);
        let tab = record.tab;
        if (!tabs.some(([tabId]) => id(tabId) === id(tab))) {
          tab = tabs[0]?.[0] || 'status';
          sheetManager.update(record.key, { tab });
        }
        const instanceMode = token?.actorLink === false;
        const independentTemplate = !instanceMode && ['monster', 'npc', 'summon'].includes(String(actor.type));
        const canEdit = actor.audienceRestricted !== true && (instanceMode
          ? (api.multiplayer?.getStatus?.()?.connected ? api.multiplayer?.canControlToken?.(token.id) === true : true)
          : capabilities().canEditActor?.(actor.id));
        const actorTokens = tokenController.actorTokens(actor.id);
        const statusToken = token || actorTokens.find(item => id(item.id) === id(selectedTokenId));
        const titleSnapshot = resolveStatusUiSnapshot(api, {
          actorId: actor.id,
          ...(statusToken ? { tokenId: statusToken.id } : {}),
        });
        const classificationControls = !instanceMode && actorSheet.context.editable && capabilities().canManageStructure
          ? `<div class="entity-formbar entity-classification" data-sheet-edit-only><label>类型<select data-actor-type><option value="pc" ${actor.type === 'pc' ? 'selected' : ''}>玩家角色</option><option value="monster" ${actor.type === 'monster' ? 'selected' : ''}>怪物</option><option value="npc" ${actor.type === 'npc' ? 'selected' : ''}>非玩家角色</option><option value="summon" ${actor.type === 'summon' ? 'selected' : ''}>召唤物</option><option value="other" ${actor.type === 'other' ? 'selected' : ''}>其他</option></select></label><label>所属队伍<input data-actor-party maxlength="80" value="${escapeEntityHtml(actor.partyId || '')}"></label></div>`
          : '';
        const deleteTemplateDanger = !instanceMode
          && actorSheet.context.editable
          && capabilities().canManageStructure
          && ['monster', 'npc', 'summon', 'other'].includes(String(actor.type))
          ? `<section class="entity-section entity-danger-zone" data-sheet-edit-only><h3>危险操作</h3><div class="entity-help">删除模板会同时删除所有场景中的关联棋子，并清理战斗引用。</div><button type="button" class="small-button danger" data-sheet-action="delete-template">删除模板</button></section>`
          : '';
        const headerActionsHtml = runtimeAllowed && Array.isArray(sheetDescription.headerActions) && sheetDescription.headerActions.length
          ? sheetDescription.headerActions.map(btn => `<button type="button" class="small-button" data-sheet-action="${escapeEntityHtml(btn.id)}" data-sheet-op-confirm="${escapeEntityHtml(btn.confirm || '')}" title="${escapeEntityHtml(btn.label)}">${escapeEntityHtml(btn.label)}</button>`).join('')
          : '';
        const html = `<div class="entity-sheet-backdrop entity-sheet-window" ${windowAttrs}><div class="entity-sheet entity-sheet-v3 ${canEdit ? '' : 'entity-sheet-readonly'} ${independentTemplate ? 'entity-template-runtime-readonly' : ''}" ${windowAttrs} data-actor-id="${escapeEntityHtml(actor.id)}" data-token-id="${escapeEntityHtml(token?.id || '')}" data-sheet-kind="${escapeEntityHtml(sheetKind)}" data-sheet-mode="${instanceMode ? 'instance' : 'template'}" data-sheet-interaction-mode="${actorSheet.context.mode}" role="dialog" aria-modal="false">
          ${renderLayoutPart('header', { Actor: ['name', 'type', 'img', 'prototypeToken', 'system', 'effects', 'publicProfile', 'audienceRestricted'], Token: ['actorLink', 'actorDelta', 'effects', 'name', 'img'], StatusDefinition: ['*'] }, () => `<header class="entity-sheet-header">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-sheet-title"><input type="text" aria-label="角色名称" maxlength="80" title="${escapeEntityHtml(token?.name || actor.name)}" value="${escapeEntityHtml(actorSheet.context.editable ? actor.name : token?.name || actor.name)}" data-actor-name ${actorSheet.context.editable ? '' : 'disabled'}>${actorSheet.renderBadges(sheetDescription)}<div class="entity-formbar">${sheetCapabilities.hasVariants ? `<label class="entity-form-selector"><span>当前形态</span><select data-form-select>${(sheetDescription.variants || []).map(item => `<option value="${escapeEntityHtml(item.id)}" ${id(item.id) === id(sheetDescription.currentVariantId) ? 'selected' : ''}>${escapeEntityHtml(item.label)}</option>`).join('')}</select></label>${sheetCapabilities.canCycleVariants ? '<button type="button" class="small-button" title="切换到下一个形态" data-sheet-action="cycle-form">切换</button>' : ''}${!instanceMode && sheetCapabilities.canImportXlsx && actorSheet.context.editable ? `<button type="button" class="small-button" data-sheet-edit-only data-sheet-action="add-form">${renderUiIcon('plus')}形态</button>` : ''}` : ''}${!instanceMode && actorSheet.context.editable ? '<button type="button" class="small-button" data-sheet-edit-only data-sheet-action="avatar">更换头像</button>' : ''}${headerActionsHtml}</div><div class="status-title-band">${renderStatusStrip(titleSnapshot.statuses, { limit: 8, emptyText: '' })}</div></div><button type="button" class="small-button entity-sheet-close" title="关闭角色卡" aria-label="关闭角色卡" data-sheet-action="close">${renderUiIcon('x')}</button></header>`)}
          ${renderLayoutPart('classification', { Actor: ['type', 'partyId', 'audienceRestricted'], Token: ['actorLink'] }, () => classificationControls)}${renderLayoutPart('tabs', { Actor: ['type', 'system', 'audienceRestricted'], Token: ['actorLink'] }, () => `<nav class="entity-sheet-tabs" aria-label="角色卡页面">${tabs.map(([tabId, label]) => `<button type="button" class="entity-sheet-tab ${id(tab) === id(tabId) ? 'active' : ''}" aria-current="${id(tab) === id(tabId) ? 'page' : 'false'}" data-sheet-tab="${escapeEntityHtml(tabId)}">${escapeEntityHtml(label)}</button>`).join('')}</nav>`)}
          ${renderLayoutPart('body', { Actor: tab === 'public-profile' ? ['publicProfile', 'audienceRestricted'] : ['system', 'effects', 'name', 'img', 'type', 'prototypeToken', 'audienceRestricted'], Token: tab === 'token' ? ['*'] : tab === 'public-profile' ? [] : ['actorDelta', 'effects', 'actorLink'], StatusDefinition: ['*'] }, () => `<main class="entity-sheet-body">${actorSheetBody(context, tab, actorSheet)}${deleteTemplateDanger}</main>`)}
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
        const actors = new Set(actorIds.map(String));
        const tokens = new Set(tokenIds.map(String));
        for (const record of [...sheetManager.list()]) {
          if (actors.has(String(record.actorId)) || (record.tokenId && tokens.has(String(record.tokenId)))) {
            const affected = changes && sheetInstances.get(record.key)?.affectedParts(changes);
            if (affected && !['header', 'classification', 'tabs', 'body'].some(name => affected.has(name))) continue;
            if (!pendingSheetRenders.has(record.key)) api.diagnostics?.begin('sheet.queue', record.key);
            const pending = pendingSheetRenders.get(record.key);
            pendingSheetRenders.set(record.key, pending === null || changes === null ? null : [...(pending || []), ...changes]);
          }
        }
        if (sheetRenderFrame !== null) return;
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
        const sceneId = tokenId ? activeSceneId(api) : null;
        const opened = sheetManager.open({ actorId, tokenId, sceneId, tab });
        if (!opened.record) return false;
        activeSheetKey = opened.record.key;
        renderSheetRecord(opened.record);
        focusSheet(opened.record.key);
        return true;
      }

      api.entities = {
        ...api.entities,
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
          return parseImport(file, context.actorId || null, context.actorType || 'pc');
        },
        removeActor(actorId) { return tokenController.removeActor(actorId); },
        canImportXlsx: rulesetCapabilities.canImportXlsx,
        closeSheet,
        focusSheet,
        captureSheetGeometry,
        listOpenSheets() { return sheetManager.list().map(record => ({ ...record })); },
      };

      async function parseImport(file, actorId = null, actorType = 'pc') {
        if (!requireStructure('只有 GM 可以导入角色卡或形态')) return;
        if (!file || importBusy) return;
        importBusy = true;
        setStatus('正在读取角色卡…');
        try {
          const imported = await importActorXlsx(file, { ruleset: api.ruleset });
          if (imported.avatarImage) {
            imported.avatarDataUrl = api.content
              ? (await api.content.putImage(await imageToAvatarBlob(imported.avatarImage))).reference
              : await imageToAvatarDataUrl(imported.avatarImage);
          }
          let actor = actorId ? store.actor(actorId) : null;
          if (!actor) {
            const sameName = entityState().actors.find(item => item.name === imported.identity.name);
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
            actor = classifyNewImportedActor(createActorFromImport(imported, { ruleset: api.ruleset }), actorType);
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

      async function importPresetActor(presetId) {
        if (!requireStructure('只有 GM 可以从通用合集导入预设')) return null;
        if (typeof api.library?.importPreset === 'function') {
          const createdId = await api.library.importPreset(presetId);
          store.load({ migrateLegacy: false, dropMarkers: false });
          return createdId;
        }
        const factory = api.ruleset?.actor?.templates?.createFromPreset;
        if (typeof factory !== 'function') {
          setStatus('当前规则包未提供内置角色/怪物预设');
          return null;
        }
        const actor = normalizeActorDocument(factory(presetId), { ruleset: api.ruleset });
        await api.world.performOperations([{
          type: 'actor.upsert',
          payload: { actor },
        }], { source: 'compendium:preset.import', kind: 'actor' });
        store.load({ migrateLegacy: false, dropMarkers: false });
        return actor.id;
      }

      async function handlePanelClick(event) {
        const tabButton = event.target.closest('[data-directory-tab]');
        if (tabButton) {
          const nextTab = tabButton.dataset.directoryTab === 'compendium' ? 'compendium' : 'world';
          if (directoryTab !== nextTab) {
            directoryTab = nextTab;
            renderPanelNow();
          }
          return;
        }
        const folderCreateBtn = event.target.closest('[data-folder-create]');
        if (folderCreateBtn) {
          event.preventDefault();
          event.stopPropagation();
          if (!requireStructure('只有 GM 可以创建子文件夹')) return;
          const category = folderCreateBtn.dataset.folderCreate;
          const name = String(windowNode.prompt?.('新建子文件夹名称：', '新建分组') || '').trim();
          if (!name) return;
          const folderId = `folder-${globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
          try {
            await api.world.performOperations([{
              type: 'world.folder.upsert',
              payload: { folder: { id: folderId, name, category } },
            }], { source: 'directory:folder.create' });
            foldedDirectoryKeys.delete(`world:${category}`);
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
          const name = String(windowNode.prompt?.('重命名子文件夹：', target.name) || '').trim();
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
          if (!windowNode.confirm?.('删除此子文件夹？其中条目将移回大分类根目录，不会丢失。')) return;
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
        const compendiumImportActor = event.target.closest('[data-compendium-import-actor]');
        if (compendiumImportActor) {
          const presetId = compendiumImportActor.dataset.compendiumImportActor;
          const preset = (api.ruleset?.actor?.templates?.presets || []).find(item => item.id === presetId);
          try {
            const actorId = await importPresetActor(presetId);
            if (!actorId) return;
            renderPanelNow();
            setStatus(`已从通用合集导入「${preset?.name || presetId}」到当前战役`);
            if (preset?.type === 'pc') api.entities?.openActor?.(actorId);
          } catch (error) { setStatus(`导入失败：${error?.message || error}`); }
          return;
        }
        const compendiumPlaceActor = event.target.closest('[data-compendium-place-actor]');
        if (compendiumPlaceActor) {
          const presetId = compendiumPlaceActor.dataset.compendiumPlaceActor;
          const preset = (api.ruleset?.actor?.templates?.presets || []).find(item => item.id === presetId);
          try {
            const actorId = await importPresetActor(presetId);
            if (!actorId) return;
            renderPanelNow();
            tokenController.beginPlacement(actorId, { actorLink: preset?.type === 'pc' });
          } catch (error) { setStatus(`导入并放置失败：${error?.message || error}`); }
          return;
        }
        const compendiumImportAction = event.target.closest('[data-compendium-import-action]');
        if (compendiumImportAction) {
          if (!requireStructure('只有 GM 可以导入共享技能')) return;
          const actionId = compendiumImportAction.dataset.compendiumImportAction;
          const preset = (api.ruleset?.actions?.presets || []).find(item => String(item.id) === String(actionId));
          if (!preset) return;
          try {
            await api.world.performOperations([{
              type: 'world.action.upsert',
              payload: { action: structuredClone(preset) },
            }], { source: 'compendium:action.import' });
            renderPanelNow();
            setStatus(`已导入技能「${preset.name}」到当前战役共享库`);
          } catch (error) { setStatus(`导入技能失败：${error?.message || error}`); }
          return;
        }
        const grantActionBtn = event.target.closest('[data-compendium-grant-action],[data-dir-action-grant]');
        if (grantActionBtn) {
          const selected = currentSelectedActorContext();
          if (!selected) { setStatus('请先在地图上选中一个可控制的棋子'); return; }
          const isCompendium = grantActionBtn.hasAttribute('data-compendium-grant-action');
          const actionId = isCompendium
            ? grantActionBtn.dataset.compendiumGrantAction
            : grantActionBtn.dataset.dirActionGrant;
          const sourceList = isCompendium
            ? (api.ruleset?.actions?.presets || [])
            : (api.world?.get?.()?.actions || []);
          const action = sourceList.find(item => String(item?.id) === String(actionId));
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
            documentNode,
            action: null,
            statusDefinitions: worldState.statusDefinitions || [],
            rulesetPresets: Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [],
            worldActions,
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
            documentNode,
            action: match,
            statusDefinitions: worldState.statusDefinitions || [],
            rulesetPresets: Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [],
            worldActions,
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
        if (action === 'markers') {
          api.emit?.('ui:marker-templates');
          api.setActivePanel('markers');
        }
        else if (action === 'presets') api.library?.open?.('presets');
        else if (action === 'import') api.entities.requestImport({ actorId: null, actorType: 'pc' });
        else if (action === 'new') {
          if (!requireStructure()) return;
          const actor = createActorFromImport({}, { ruleset: api.ruleset });
          if (!await persistActorAndRender(actor, { source: 'entities:actor.create' })) return;
          openSheet(actor.id);
        } else if (action === 'open') api.entities.openActor(actorId);
        else if (action === 'scene-tokens') {
          const tokens = canonicalTokens().filter(token => String(token.actorId) === actorId);
          if (!tokens.length || store.actor(actorId)?.audienceRestricted) return;
          if (tokens.length === 1) api.entities.openToken(tokens[0].id);
          else api.entities.openActor(actorId, 'token');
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

      documentNode.addEventListener('click', async event => {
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

        const rollBtn = event.target.closest('[data-sheet-roll]');
        if (rollBtn) {
          const spec = decodeEntityData(rollBtn.dataset.sheetRoll);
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

        const operationNode = event.target.closest('[data-actor-operation]');
        if (operationNode && operationNode.tagName !== 'INPUT') {
          if (!requireRuntimeEdit(actor, record)) return;
          const operation = decodeEntityData(operationNode.dataset.actorOperation);
          if (!operation) return;
          const confirmation = operationNode.dataset.operationConfirm;
          if (confirmation && !windowNode.confirm?.(confirmation)) return;
          const prompts = decodeEntityData(operationNode.dataset.operationPrompts);
          if (Array.isArray(prompts)) {
            const answers = {};
            for (const field of prompts) {
              const fallback = field.defaultFrom ? answers[field.defaultFrom] : field.defaultValue;
              const answer = windowNode.prompt?.(field.label || `${field.key}：`, fallback ?? '');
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

        const tab = event.target.closest('[data-sheet-tab], [data-sheet-overview-target]');
        if (tab) {
          sheetManager.update(record.key, { tab: tab.dataset.sheetTab || tab.dataset.sheetOverviewTarget });
          renderSheetRecord(sheetManager.get(record.key));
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
          const saveActorAction = async (nextAction, { saveToWorld = false } = {}) => {
            const ops = [{ type: 'actor.action.upsert', payload: { ...targetPayload, action: nextAction } }];
            if (saveToWorld && isGmRole) ops.push({ type: 'world.action.upsert', payload: { action: nextAction } });
            await api.world.performOperations(ops, { source: 'entities:actor.action.upsert' });
          };

          const rulesetPresets = Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [];
          const worldActions = Array.isArray(worldState.actions) ? worldState.actions : [];
          let actorResources = [];
          try { actorResources = deriveActorDocument(actor, store.actorContext(actor))?.resources || []; } catch { actorResources = []; }

          if (op === 'cast') {
            const match = actorActions.find(item => String(item?.id) === targetActionId);
            if (!match) return;
            if (!targetToken) { setStatus('请从地图上的具体棋子角色卡施放技能'); return; }
            const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
            openCastDialog({
              documentNode,
              action: match,
              casterActor: actor,
              casterToken: targetToken,
              selectedTargetIds: selectedIds,
              ruleset: api.ruleset,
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
              documentNode,
              action: null,
              statusDefinitions: worldState.statusDefinitions || [],
              rulesetPresets,
              worldActions,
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
              documentNode,
              action: match,
              statusDefinitions: worldState.statusDefinitions || [],
              rulesetPresets,
              worldActions,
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
          } else if (op === 'presets') {
            openActionPresetModal({
              documentNode,
              rulesetPresets: Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [],
              worldActions: Array.isArray(worldState.actions) ? worldState.actions : [],
              actorActions,
              unit: resolveActiveDistanceUnit(api),
              isGm: isGmRole,
              onAddActions: async list => {
                const ops = list.map(item => ({ type: 'actor.action.upsert', payload: { ...targetPayload, action: item } }));
                if (ops.length) await api.world.performOperations(ops, { source: 'entities:actor.action.import' });
              },
              onRemoveWorldAction: async actionId => {
                await api.world.performOperations([{
                  type: 'world.action.remove',
                  payload: { actionId },
                }], { source: 'entities:world.action.remove' });
              },
            });
          } else if (op === 'export') {
            const json = serializeActionsJson(actorActions);
            try {
              const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = documentNode.createElement('a');
              a.href = url;
              a.download = `${String(actor.name || 'actor').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')}-actions.json`;
              a.click();
              URL.revokeObjectURL(url);
              setStatus(`已导出 ${actorActions.length} 条技能 JSON`);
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
        else if (action === 'long-rest') {
          if (!requireRuntimeEdit(actor, record)) return;
          const confirmMsg = actionNode.dataset.sheetOpConfirm || '执行长休恢复？将补满 HP、清零非致命伤害，并重置全部法术位与职业资源。';
          if (!windowNode.confirm?.(confirmMsg)) return;
          const targetPayload = context.token
            ? { sceneId: record.sceneId || activeSceneId(api), tokenId: context.token.id, operation: { type: 'rest.long' } }
            : { sceneId: record.sceneId || activeSceneId(api), actorId: actor.id, operation: { type: 'rest.long' } };
          try {
            await api.world.performOperations([{ type: 'actor.runtime.perform', payload: targetPayload }], { source: 'entities:actor.rest.long' });
            api.chat?.system?.(`${actor.name} 完成长休恢复（已补满 HP、清零非致命伤并重置全部法术位与资源）`);
            indicator(`${actor.name} 长休恢复完成`);
            setStatus(`${actor.name} 已完成长休恢复`);
          } catch (error) {
            if (error?.code === 'already_rested') {
              setStatus(`${actor.name} 当前生命与资源已满，无需长休`);
            } else {
              setStatus(`长休恢复失败：${error?.message || error}`);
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
          await performCanonicalRuntimeOperation({ type: 'variant.cycle', direction: 1 }, {
            source: 'entities:actor.form.cycle',
            record,
          });
        } else if (action === 'add-form') {
          if (requireActorStructureEdit(record)) api.entities.requestImport({ actorId: record.actorId, actorType: 'pc' });
        }
        else if (action === 'avatar') {
          if (!record.tokenId && requireActorStructureEdit(record)) {
            pendingAvatarSheetKey = record.key;
            avatarInput.click();
          }
        }
      });

      documentNode.addEventListener('submit', event => { statusUi.handleSubmit(event); });

      function trackFieldInput(event) {
        const record = recordForNode(event.target);
        const key = event.target.dataset?.sheetFieldKey;
        if (!record || !key || !draftsFor(record).get(key)) return;
        draftsFor(record).edit(key, readSheetControl(event.target));
        if (event.target.closest('[data-public-profile-editor]')) publicProfileDrafts.set(record.key, publicProfileFromSheet(record));
      }
      documentNode.addEventListener('input', trackFieldInput);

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

      documentNode.addEventListener('change', async event => {
        const record = activateEventSheet(event);
        trackFieldInput(event);
        if (statusUi.handleChange(event)) return;
        if (await tokenController.handleChange(event.target)) return;
        if (!record) return;
        const context = resolveSheetRecord(record);
        const actor = context?.actor;
        if (!actor) return;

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
        } else if (event.target.matches('[data-actor-party]')) {
          const baseActor = store.actor(record.actorId);
          if (!baseActor || record.tokenId || !requireActorStructureEdit(record) || !requireStructure()) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, ({ value, expected }) => api.world.performOperations([{
            type: 'actor.metadata.update', payload: { actorId: baseActor.id, changes: { partyId: value }, expected: { partyId: expected } },
          }], { source: 'entities:actor.party' }));
        } else if (event.target.matches('[data-form-select]')) {
          if (!requireRuntimeEdit(actor, record)) { renderSheetRecord(record); return; }
          await submitSheetField(record, event.target, ({ value, expected }) => performCanonicalRuntimeOperation({ type: 'variant.set', variantId: value, expectedValue: expected }, {
            source: 'entities:actor.form.select',
            record,
          }));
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

      avatarInput.addEventListener('change', async () => {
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

      documentNode.addEventListener('keydown', async event => {
        if (tokenController.handleKeydown(event)) return;
        if (event.defaultPrevented || editableEntityTarget(event.target)
          || event.key.toLowerCase() !== 'v' || event.ctrlKey || event.metaKey || event.altKey) return;
        if (!selectedTokenId) return;
        const token = api.tokens.get?.(selectedTokenId);
        const actor = token ? store.actor(token.actorId) : null;
        if (!actor || (describeActorSheet(actor)?.variants?.length || 0) < 2) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        await performCanonicalRuntimeOperation({ type: 'variant.cycle', direction: 1 }, {
          source: 'entities:actor.form.shortcut',
          tokenId: token.id,
          actorId: actor.id,
          sceneId: activeSceneId(api),
        });
      }, true);

      mapElement.addEventListener('dblclick', event => {
        if (!event.target.closest?.('.rpg-token-v2')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        queueMicrotask(() => {
          const token = selectedTokenId ? api.tokens.get?.(selectedTokenId) : null;
          if (token?.actorId) api.entities.openToken(token.id);
        });
      }, true);
      mapElement.addEventListener('click', tokenController.handleMapClick, true);

      api.on('token:select', event => {
        selectedTokenId = event.detail?.tokenId || event.detail?.id || null;
        renderPanel();
        renderAllSheets();
      });
      api.on('token:create', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderPanel();
        renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      });
      api.on('token:delete', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        if (selectedTokenId && id(event.detail?.tokenId || event.detail?.id) === id(selectedTokenId)) selectedTokenId = null;
        renderPanel();
        renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      });
      api.on('token:move', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderRelatedSheets({ tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean), changes: [{ document: { type: 'Token' }, changed: { x: 0, y: 0 } }] });
      });
      api.on('token:property-change', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderPanel(); renderRelatedSheets({ actorIds: [event.detail?.actorId].filter(Boolean), tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) });
      });
      api.on('elevation:token-change', event => { renderPanel(); renderRelatedSheets({ tokenIds: [event.detail?.tokenId || event.detail?.id].filter(Boolean) }); });
      api.on('state:commit', event => {
        if (store.saving) return;
        store.load({ migrateLegacy: false, dropMarkers: false });
        renderPanel();
        if (String(event.detail?.source || '').startsWith('document.')) return;
        renderAllSheets();
      });
      api.on('state:import', () => {
        tokenController.clearPlacement({ restoreTool: false });
        if (store.saving) return;
        store.load({ migrateLegacy: false, dropMarkers: false });
        renderPanel();
        renderAllSheets();
      });
      api.on('status:change', event => {
        if (String(event.detail?.source || '').startsWith('document.')) return;
        refreshStatusViews();
        renderRelatedSheets({
          actorIds: [...(event.detail?.actorIds || []), event.detail?.actorId].filter(Boolean),
          tokenIds: [...(event.detail?.tokenIds || []), event.detail?.tokenId].filter(Boolean),
        });
      });
      for (const eventName of ['document:create', 'document:update', 'document:delete', 'document:move']) {
        api.on(eventName, event => {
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
            for (const record of sheetManager.list()) if (record.tab === 'actions') renderSheetRecord(record);
          }
          if (address.type === 'Marker') {
            renderPanel();
          }
        });
      }
      api.on('measurement:unit-change', () => {
        for (const record of sheetManager.list()) if (record.tab === 'actions') renderSheetRecord(record);
      });
      api.on('multiplayer:capabilities', () => { renderPanel(); renderAllSheets(); });
      api.on('app:destroy', () => {
        destroyed = true;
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
        panelObserver?.disconnect();
      });

      if (migration.droppedMarkers || migration.migratedCharacters
        || migration.migratedTokenLocations || migration.blockedTokenLocations) {
        setStatus(`角色系统已就绪：迁移 ${migration.migratedCharacters} 个旧角色${migration.migratedTokenLocations ? `，吸附 ${migration.migratedTokenLocations} 个棋子到 1m 格子` : ''}${migration.blockedTokenLocations ? `，${migration.blockedTokenLocations} 个棋子位于阻挡格，需 GM 重新放置` : ''}${migration.droppedMarkers ? `，移除 ${migration.droppedMarkers} 个旧标记` : ''}`);
      }
      renderPanel();
    },
  };
}
