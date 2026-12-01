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
      let sheetRenderFrame = null;
      let panelRenderFrame = null;
      let actorSearch = '';
      let actorScope = 'all';
      const actorCardCache = new Map();
      const rulesetCapabilities = actorUiCapabilities(api.ruleset);

      const panel = api.uiPanels?.actors;
      if (!panel) throw new Error('Entity UI requires canonical Actor panel ownership');
      const toolbar = shell.querySelector('.toolbar-right');
      const importButton = documentNode.createElement('button');
      importButton.type = 'button';
      importButton.className = 'tool-button entity-toolbar-button';
      importButton.textContent = '导入角色卡';
      importButton.title = '导入 XLSX：仅读取角色概览与具体数值表';
      toolbar?.prepend(importButton);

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

      function renderPanelNow() {
        if (!panel) return;
        renderingPanel = true;
        const actors = entityState().actors.filter(actor => String(actor.type || 'pc') === 'pc');
        const counts = new Map();
        for (const token of canonicalTokens()) counts.set(String(token.actorId), (counts.get(String(token.actorId)) || 0) + 1);
        const actorIds = new Set(actors.map(actor => actor.id));
        for (const key of actorCardCache.keys()) if (!actorIds.has(key)) actorCardCache.delete(key);
        const canManageStructure = capabilities().canManageStructure;
        const legacyMarkerCount = Array.isArray(api.getState().markers) ? api.getState().markers.length : 0;
        importButton.hidden = !canManageStructure || !rulesetCapabilities.canImportXlsx;
        const html = `
          <div class="entity-panel" data-entity-panel>
            <div class="entity-directory-heading"><h2>角色库</h2><select aria-label="角色范围" data-entity-scope><option value="all">全部角色</option><option value="placed"${actorScope === 'placed' ? ' selected' : ''}>本场已放置</option><option value="unplaced"${actorScope === 'unplaced' ? ' selected' : ''}>尚未放置</option></select><span data-entity-count>${actors.length} 位角色</span></div>
            <div class="entity-panel-head">
              ${canManageStructure && rulesetCapabilities.canImportXlsx ? '<button type="button" class="small-button primary" data-entity-action="import">导入角色卡</button>' : ''}${canManageStructure ? '<button type="button" class="small-button" data-entity-action="new">新建角色</button>' : ''}
              ${canManageStructure && legacyMarkerCount ? `<button type="button" class="small-button" data-entity-action="migrate-markers">迁移 ${legacyMarkerCount} 个旧标记</button>` : ''}
            </div>
            <label class="entity-directory-search">${renderUiIcon('search')}<span class="entity-visually-hidden">搜索角色</span><input type="search" data-entity-search placeholder="搜索名称或形态" value="${escapeEntityHtml(actorSearch)}" autocomplete="off"></label>
            ${legacyMarkerCount ? `<div class="entity-help">检测到 ${legacyMarkerCount} 个旧标记，等待 GM 确认迁移。</div>` : ''}
            <div data-entity-list>${actors.length ? actors.map(actor => {
              const count = counts.get(String(actor.id)) || 0;
              const canEditActor = capabilities().canEditActor?.(actor.id);
              const canPlaceActor = capabilities().canPlaceActor?.(actor.id);
              const accessKey = `${canManageStructure}:${canEditActor}:${canPlaceActor}`;
              const cached = actorCardCache.get(actor.id);
              if (cached?.actor === actor && cached.count === count && cached.accessKey === accessKey) return cached.html;
              const presentation = describeActor(actor, { ruleset: api.ruleset }) || {};
              const sheetCapabilities = actorUiCapabilities(api.ruleset, describeActorSheet(actor));
              const statusSnapshot = actor.audienceRestricted
                ? { actorStatuses: [], derivedStatuses: [] }
                : resolveStatusUiSnapshot(api, { actorId: actor.id });
              const typeLabel = ({ pc: '玩家角色', monster: '怪物', npc: '非玩家角色', summon: '召唤物', other: '其他' })[actor.type] || '玩家角色';
              const html = `<article class="entity-card" data-actor-id="${escapeEntityHtml(actor.id)}" data-placement="${count ? 'placed' : 'unplaced'}">
                <div class="entity-card-status"><small>${escapeEntityHtml(typeLabel)} · ${['monster', 'npc', 'summon'].includes(String(actor.type)) ? '独立实例' : '共享角色'}</small></div>
                <div class="entity-card-top">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-card-copy"><strong>${escapeEntityHtml(actor.name)}</strong><small>${escapeEntityHtml(presentation.variantLabel || '默认形态')} · ${count ? `${count} 个棋子` : '未放置'}</small></div></div>
                <div class="entity-card-status">${renderStatusStrip([...statusSnapshot.actorStatuses, ...statusSnapshot.derivedStatuses], { limit: 4, emptyText: '无状态' })}</div>
                <div class="entity-card-actions">
                  <button type="button" class="small-button" data-entity-action="open" data-id="${escapeEntityHtml(actor.id)}">${actor.audienceRestricted ? '公开摘要' : '角色卡'}</button>
                  ${count && !actor.audienceRestricted ? `<button type="button" class="small-button" data-entity-action="scene-tokens" data-id="${escapeEntityHtml(actor.id)}">本场棋子 · ${count}</button>` : ''}
                  ${canPlaceActor ? `<button type="button" class="small-button" data-entity-action="place" data-id="${escapeEntityHtml(actor.id)}">放置到地图</button>` : ''}
                  ${!canEditActor ? '<small>只读</small>' : ''}
                </div>
                ${canPlaceActor || canManageStructure ? `<details class="entity-card-more"><summary>更多操作</summary><div class="entity-card-actions">${canPlaceActor ? '<label><input type="checkbox" data-entity-share checked> 共享角色数据</label>' : ''}${canManageStructure && sheetCapabilities.hasVariants && sheetCapabilities.canImportXlsx ? `<button type="button" class="small-button" data-entity-action="add-form" data-id="${escapeEntityHtml(actor.id)}">导入新形态</button>` : ''}${canManageStructure ? `<button type="button" class="small-button danger" data-entity-action="delete" data-id="${escapeEntityHtml(actor.id)}">删除角色</button>` : ''}</div></details>` : ''}
              </article>`;
              actorCardCache.set(actor.id, { actor, count, accessKey, html });
              return html;
            }).join('') : '<div class="entity-empty">还没有角色</div>'}</div>
            <div class="entity-empty" data-entity-search-empty hidden>没有匹配的角色</div>
          </div>`;
        const template = documentNode.createElement('template');
        template.innerHTML = html.trim();
        const existing = panel.querySelector(':scope > [data-entity-panel]');
        if (existing) reconcileSheetNode(existing, template.content.firstElementChild);
        else panel.replaceChildren(template.content.firstElementChild);
        filterActorCards();
        queueMicrotask(() => { renderingPanel = false; });
      }

      function filterActorCards() {
        const query = actorSearch.trim().toLocaleLowerCase();
        let visibleCount = 0;
        for (const card of panel.querySelectorAll('[data-entity-list] > [data-actor-id]')) {
          const text = card.querySelector('.entity-card-copy')?.textContent || '';
          card.hidden = (actorScope !== 'all' && card.dataset.placement !== actorScope) || !matchesEntitySearch(text, query);
          if (!card.hidden) visibleCount++;
        }
        const empty = panel.querySelector('[data-entity-search-empty]');
        if (empty) empty.hidden = (!query && actorScope === 'all') || visibleCount > 0;
        const count = panel.querySelector('[data-entity-count]');
        if (count) count.textContent = `${visibleCount} 位角色`;
      }

      function handleDirectorySearch(event) {
        if (!event.target.matches?.('[data-entity-search]')) return;
        actorSearch = event.target.value;
        filterActorCards();
      }
      panel.addEventListener('input', handleDirectorySearch);
      function handleDirectoryScope(event) {
        if (!event.target.matches?.('[data-entity-scope]')) return;
        actorScope = event.target.value;
        filterActorCards();
      }
      panel.addEventListener('change', handleDirectoryScope);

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
        if (tab === 'token') return tokenController.renderActorTokenSection(actor);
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
        const tabs = [...(sheetDescription.tabs || []).map(item => [item.id, item.label]), ['status', '状态'], ['token', '棋子']];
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
          ? `<section class="entity-section entity-danger-zone" data-sheet-edit-only><h3>危险操作</h3><div class="entity-help">删除模板会同时删除所有 Scene 中的关联 Token，并清理战斗引用。</div><button type="button" class="small-button danger" data-sheet-action="delete-template">删除模板</button></section>`
          : '';
        const html = `<div class="entity-sheet-backdrop entity-sheet-window" ${windowAttrs}><div class="entity-sheet entity-sheet-v3 ${canEdit ? '' : 'entity-sheet-readonly'} ${independentTemplate ? 'entity-template-runtime-readonly' : ''}" ${windowAttrs} data-actor-id="${escapeEntityHtml(actor.id)}" data-token-id="${escapeEntityHtml(token?.id || '')}" data-sheet-kind="${escapeEntityHtml(sheetKind)}" data-sheet-mode="${instanceMode ? 'instance' : 'template'}" data-sheet-interaction-mode="${actorSheet.context.mode}" role="dialog" aria-modal="false">
          ${renderLayoutPart('header', { Actor: ['name', 'type', 'img', 'prototypeToken', 'system', 'effects', 'publicProfile', 'audienceRestricted'], Token: ['actorLink', 'actorDelta', 'effects', 'name', 'img'], StatusDefinition: ['*'] }, () => `<header class="entity-sheet-header">${entityAvatarHtml(actor, api.ruleset)}<div class="entity-sheet-title"><input type="text" aria-label="角色名称" maxlength="80" value="${escapeEntityHtml(actor.name)}" data-actor-name ${actorSheet.context.editable ? '' : 'disabled'}>${actorSheet.renderBadges(sheetDescription)}<div class="entity-formbar">${sheetCapabilities.hasVariants ? `<label class="entity-form-selector"><span>当前形态</span><select data-form-select>${(sheetDescription.variants || []).map(item => `<option value="${escapeEntityHtml(item.id)}" ${id(item.id) === id(sheetDescription.currentVariantId) ? 'selected' : ''}>${escapeEntityHtml(item.label)}</option>`).join('')}</select></label>${sheetCapabilities.canCycleVariants ? '<button type="button" class="small-button" title="切换到下一个形态" data-sheet-action="cycle-form">切换</button>' : ''}${!instanceMode && sheetCapabilities.canImportXlsx && actorSheet.context.editable ? `<button type="button" class="small-button" data-sheet-edit-only data-sheet-action="add-form">${renderUiIcon('plus')}形态</button>` : ''}` : ''}${!instanceMode && actorSheet.context.editable ? '<button type="button" class="small-button" data-sheet-edit-only data-sheet-action="avatar">更换头像</button>' : ''}</div><div class="status-title-band">${renderStatusStrip(titleSnapshot.statuses, { limit: 8, emptyText: '' })}</div></div><button type="button" class="small-button entity-sheet-close" title="关闭角色卡" aria-label="关闭角色卡" data-sheet-action="close">${renderUiIcon('x')}</button></header>`)}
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

      async function handlePanelClick(event) {
        const button = event.target.closest('[data-entity-action]');
        if (!button) return;
        const action = button.dataset.entityAction;
        const actorId = button.dataset.id;
        if (action === 'import') api.entities.requestImport({ actorId: null, actorType: 'pc' });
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
      importButton.addEventListener('click', () => api.entities.requestImport({ actorId: null, actorType: 'pc' }));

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

        const actionNode = event.target.closest('[data-sheet-action]');
        if (!actionNode) return;
        if (await tokenController.handleSheetAction(actionNode, actor)) return;
        const action = actionNode.dataset.sheetAction;
        if (action === 'close') closeSheet(record.key);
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
        });
      }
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
        panel.removeEventListener('click', handlePanelClick);
        panel.removeEventListener('input', handleDirectorySearch);
        panel.removeEventListener('change', handleDirectoryScope);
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
