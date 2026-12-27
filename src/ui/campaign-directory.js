import { escapeHtml } from './html.js';
import { renderUiIcon } from './icons.js';
import { renderIconBadge } from './icon-badge.js';
import { summarizeActionCard } from '../actions/ui/io.js';

const STYLE_ID = 'rpgmap-campaign-directory-style';

export const WORLD_FOLDER_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'pc', label: '人物（PC）', icon: 'user' }),
  Object.freeze({ id: 'npc', label: 'NPC', icon: 'users' }),
  Object.freeze({ id: 'monster', label: '怪物（Monster / Summon）', icon: 'swords' }),
  Object.freeze({ id: 'action', label: '技能与法术', icon: 'sparkles' }),
  Object.freeze({ id: 'marker', label: 'Token / 模板标记', icon: 'map-pin' }),
]);

const VALID_FOLDER_CATEGORY_SET = new Set(WORLD_FOLDER_CATEGORIES.map(item => item.id));
const MARKER_KIND_LABELS = Object.freeze({
  trap: '陷阱',
  target: '目标点',
  area: '区域',
  note: '注释',
});

export function installDirectoryStyles(documentNode) {
  if (!documentNode || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .directory-tree { display:grid; gap:8px; margin-top:8px; }
    .directory-folder { border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); overflow:hidden; }
    .directory-folder-summary { display:flex; align-items:center; gap:6px; padding:7px 10px; cursor:pointer; list-style:none; background:var(--ui-surface-alt,#f5f7f9); font-size:12px; font-weight:650; color:var(--ui-ink,#222c33); user-select:none; }
    .directory-folder-summary::-webkit-details-marker { display:none; }
    .directory-folder-summary .ui-icon { width:14px; height:14px; flex:0 0 14px; color:var(--ui-accent,#087e85); }
    .directory-folder-title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .directory-folder-count { display:inline-grid; place-items:center; min-width:20px; height:18px; padding:0 5px; border-radius:999px; background:var(--ui-accent-soft,#e7f3f5); color:var(--ui-accent,#087e85); font-size:10px; font-weight:700; font-variant-numeric:tabular-nums; }
    .directory-folder-tool { display:inline-grid; place-items:center; width:24px; height:24px; padding:0; border:0; border-radius:var(--ui-radius-sm,4px); background:transparent; color:var(--ui-muted,#64717e); cursor:pointer; }
    .directory-folder-tool:hover { background:var(--ui-accent-soft,#e7f3f5); color:var(--ui-accent,#087e85); }
    .directory-folder-tool.danger:hover { background:color-mix(in srgb,var(--ui-danger,#b94143) 12%,transparent); color:var(--ui-danger,#b94143); }
    .directory-folder-body { display:grid; gap:6px; padding:8px; border-top:1px solid var(--ui-line,#dce3e8); }
    .directory-subfolder { border:1px dashed var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); overflow:hidden; }
    .directory-subfolder > .directory-folder-summary { padding:5px 8px; background:var(--ui-surface-alt,#f5f7f9); font-size:11px; font-weight:600; }
    .directory-subfolder > .directory-folder-body { padding:6px; }
    .directory-folder-body { grid-template-columns:minmax(0,1fr); }
    .directory-subfolder .directory-subfolder > .directory-folder-body { padding:4px 0 4px 4px; }
    .directory-folder-summary[draggable] { cursor:grab; }
    .directory-drop-target > summary { box-shadow:inset 0 0 0 2px var(--ui-accent,#087e85); }
    .directory-entry-row { display:grid; gap:5px; padding:8px; border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); }
    .directory-entry-row[draggable="true"] { cursor:grab; }
    .directory-entry-row[draggable="true"]:active { cursor:grabbing; }
    .directory-entry-row .entity-card-actions { gap:6px; }
    .directory-entry-row .small-button { font-size:12px; padding:4px 8px; min-height:var(--ui-btn-h-sm,28px); border-radius:var(--ui-radius,6px); }
    .directory-entry-meta { font-size:11px; color:var(--ui-muted,#64717e); line-height:1.45; overflow-wrap:anywhere; }
    .directory-folder-select { display:inline-flex; align-items:center; gap:4px; font-size:11px; color:var(--ui-muted,#64717e); }
    .directory-folder-select select { font-size:11px; padding:3px 6px; border-radius:var(--ui-radius-sm,4px); border:1px solid var(--ui-line,#dce3e8); max-width:128px; }
    .directory-empty-note { padding:6px 4px; font-size:11px; color:var(--ui-muted,#64717e); text-align:center; }
    .directory-folder-actions { display:flex; gap:6px; flex-wrap:wrap; margin-bottom:2px; }
    .entity-directory-heading { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .entity-directory-heading h2 { margin:0; font-size:15px; font-weight:700; color:var(--ui-ink,#222c33); flex:1; }
    .entity-directory-heading select { font-size:12px; min-height:var(--ui-btn-h-sm,28px); padding:3px 6px; border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); color:var(--ui-ink,#222c33); }
    .entity-directory-search { display:flex; align-items:center; gap:6px; min-height:34px; padding:0 10px; border:1px solid var(--ui-line,#dce3e8); border-radius:var(--ui-radius,6px); background:var(--ui-surface,#fff); margin:6px 0; }
    .entity-directory-search input { border:0; background:transparent; flex:1; min-width:0; font:inherit; font-size:12px; color:var(--ui-ink,#222c33); outline:none; }
    .entity-directory-search .ui-icon { width:14px; height:14px; color:var(--ui-muted,#64717e); flex:0 0 14px; }
    .entity-visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; }
  `;
  documentNode.head.append(style);
}

export function normalizeDirectoryFolds(saved) {
  const keys = Array.isArray(saved) ? saved : [];
  return new Set(keys.filter(key => typeof key === 'string' && /^(world|subfolder):./.test(key)));
}

export function normalizeWorldFolders(rawFolders) {
  if (!Array.isArray(rawFolders)) return [];
  const seen = new Set();
  const result = [];
  for (const item of rawFolders) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim().slice(0, 160);
    const name = String(item.name || '').trim().slice(0, 60);
    const category = String(item.category || '').trim();
    if (!id || !name || !VALID_FOLDER_CATEGORY_SET.has(category) || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      name,
      category,
      ...(item.parentId ? { parentId: String(item.parentId) } : {}),
      sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : result.length,
    });
  }
  // Older imports may reference a missing parent or even contain a cycle.
  const byId = new Map(result.map(folder => [folder.id, folder]));
  for (const folder of result) {
    const seen = new Set([folder.id]);
    for (let id = folder.parentId; id;) {
      const parent = byId.get(id);
      if (!parent || parent.category !== folder.category || seen.has(id)) {
        delete folder.parentId;
        break;
      }
      seen.add(id);
      id = parent.parentId;
    }
  }
  result.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'zh-CN'));
  return result;
}

export function classifyActorDirectoryCategory(actor) {
  const type = String(actor?.type || 'pc');
  if (type === 'pc') return 'pc';
  if (type === 'npc') return 'npc';
  return 'monster';
}

export function matchesEntitySearch(text, query) {
  const needle = String(query || '').trim().toLocaleLowerCase();
  return !needle || String(text || '').toLocaleLowerCase().includes(needle);
}

function actorMatchesPlacement(actorId, tokenCounts, placementFilter) {
  if (!placementFilter || placementFilter === 'all') return true;
  const placed = (tokenCounts.get(String(actorId)) || 0) > 0;
  return placementFilter === 'placed' ? placed : !placed;
}

function actorSearchText(actor) {
  const tags = Array.isArray(actor?.organization?.tags) ? actor.organization.tags.join(' ') : '';
  const idInfo = actor?.system?.identity || {};
  return `${actor?.name || ''} ${actor?.type || ''} ${idInfo.race || ''} ${idInfo.className || ''} ${idInfo.subtitle || ''} ${idInfo.cr ? `CR ${idInfo.cr}` : ''} ${tags}`;
}

function groupCategoryItems({ category, allFolders, items, getFolderId }) {
  const subfolders = allFolders.filter(folder => folder.category === category);
  const validIds = new Set(subfolders.map(folder => folder.id));
  const rootItems = [];
  const byFolder = new Map(subfolders.map(folder => [folder.id, []]));
  for (const item of items) {
    const folderId = String(getFolderId(item) || '').trim();
    if (folderId && validIds.has(folderId)) {
      byFolder.get(folderId).push(item);
    } else {
      rootItems.push(item);
    }
  }
  return {
    subfolders: subfolders.map(folder => ({
      ...folder,
      items: byFolder.get(folder.id) || [],
    })),
    rootItems,
    totalCount: items.length,
  };
}

/**
 * 构建 FVTT 风格的「当前战役（World 目录）」树形数据模型。
 */
export function buildCampaignDirectoryModel({
  actors = [],
  worldActions = [],
  markers = [],
  folders = [],
  tokenCounts = new Map(),
  query = '',
  placementFilter = 'all',
} = {}) {
  const normalizedFolders = normalizeWorldFolders(folders);
  const paths = new Map();
  const byId = new Map(normalizedFolders.map(folder => [folder.id, folder]));
  for (const folder of normalizedFolders) {
    const names = [];
    for (let current = folder; current; current = byId.get(current.parentId)) names.unshift(current.name);
    paths.set(folder.id, names.join(' / '));
  }
  const counts = tokenCounts instanceof Map ? tokenCounts : new Map(Object.entries(tokenCounts || {}));

  const pcActors = [];
  const npcActors = [];
  const monsterActors = [];
  for (const actor of Array.isArray(actors) ? actors : []) {
    if (!actor || !actor.id) continue;
    const category = classifyActorDirectoryCategory(actor);
    if (!actorMatchesPlacement(actor.id, counts, placementFilter)) continue;
    if (!matchesEntitySearch(actorSearchText(actor) + ' ' + (paths.get(actor.folder) || ''), query)) continue;
    if (category === 'pc') pcActors.push(actor);
    else if (category === 'npc') npcActors.push(actor);
    else monsterActors.push(actor);
  }

  const filteredActions = (Array.isArray(worldActions) ? worldActions : [])
    .filter(action => action && action.id && matchesEntitySearch(
      `${action.name || ''} ${action.description || ''} ${action.category || ''}`,
      query,
    ));

  const filteredMarkers = (Array.isArray(markers) ? markers : [])
    .filter(marker => marker && marker.id && matchesEntitySearch(
      `${marker.name || ''} ${MARKER_KIND_LABELS[marker.kind] || marker.kind || ''} ${marker.note || ''}`,
      query,
    ));

  const itemsByCategory = {
    pc: pcActors,
    npc: npcActors,
    monster: monsterActors,
    action: filteredActions,
    marker: filteredMarkers,
  };

  const categories = WORLD_FOLDER_CATEGORIES.map(meta => ({
    ...meta,
    ...groupCategoryItems({
      category: meta.id,
      allFolders: normalizedFolders.map(folder => ({ ...folder, path: paths.get(folder.id) })),
      items: itemsByCategory[meta.id] || [],
      getFolderId: item => item?.folder || null,
    }),
  }));

  return {
    folders: normalizedFolders,
    categories,
    totalActors: pcActors.length + npcActors.length + monsterActors.length,
    totalItems: categories.reduce((sum, cat) => sum + cat.totalCount, 0),
  };
}

function renderSubfolderControls(folder, canManageStructure) {
  if (!canManageStructure) return '';
  return `<button type="button" class="directory-folder-tool" data-folder-rename="${escapeHtml(folder.id)}" title="重命名子文件夹" aria-label="重命名 ${escapeHtml(folder.name)}">${renderUiIcon('pencil', { size: 13 })}</button>`
    + `<button type="button" class="directory-folder-tool danger" data-folder-delete="${escapeHtml(folder.id)}" title="删除子文件夹" aria-label="删除 ${escapeHtml(folder.name)}">${renderUiIcon('trash-2', { size: 13 })}</button>`;
}

function renderWorldActionCard(action, { ruleset, unit = 'm', canManageStructure = false, hasSelectedToken = false } = {}) {
  const summary = summarizeActionCard(action, unit, ruleset);
  const metaParts = [summary.categoryLabel, summary.rangeText, summary.targetingLabel, summary.checkLabel, summary.effectSummary].filter(Boolean);
  const iconBadge = renderIconBadge(action, { size: 28, variant: 'action', ruleset });
  return `<article class="directory-entry-row" data-world-action-id="${escapeHtml(action.id)}">
    <div class="entity-card-top">${iconBadge}<div class="entity-card-copy">
      <strong>${escapeHtml(action.name || action.id)}</strong>
      <small class="directory-entry-meta">${escapeHtml(metaParts.join(' · '))}</small>
    </div></div>
    <div class="entity-card-actions">
      ${hasSelectedToken ? `<button type="button" class="small-button primary" data-dir-action-grant="${escapeHtml(action.id)}">给选中角色</button>` : ''}
      ${canManageStructure ? `<button type="button" class="small-button" data-dir-action-edit="${escapeHtml(action.id)}">编辑</button>` : ''}
      ${canManageStructure ? `<button type="button" class="small-button danger" data-dir-action-delete="${escapeHtml(action.id)}">删除</button>` : ''}
    </div>
  </article>`;
}

function renderMarkerCard(marker, { canManageStructure = false } = {}) {
  const kindLabel = MARKER_KIND_LABELS[marker.kind] || marker.kind || '标记';
  const coords = Number.isFinite(Number(marker.x)) && Number.isFinite(Number(marker.y))
    ? `x ${Number(marker.x).toFixed(1)} · y ${Number(marker.y).toFixed(1)}`
    : '';
  return `<article class="directory-entry-row" data-dir-marker-id="${escapeHtml(marker.id)}">
    <div class="entity-card-copy">
      <strong>${escapeHtml(marker.name || kindLabel)}</strong>
      <small class="directory-entry-meta">${escapeHtml([kindLabel, coords].filter(Boolean).join(' · '))}</small>
    </div>
    <div class="entity-card-actions">
      <button type="button" class="small-button" data-dir-marker-locate="${escapeHtml(marker.id)}">定位</button>
      <button type="button" class="small-button" data-entity-action="markers">管理</button>
      ${canManageStructure ? `<button type="button" class="small-button danger" data-dir-marker-delete="${escapeHtml(marker.id)}">删除</button>` : ''}
    </div>
  </article>`;
}

export function renderCampaignDirectoryHtml(model, {
  ruleset = null,
  renderActorCard,
  foldedKeys = new Set(),
  forceExpand = false,
  canManageStructure = false,
  unit = 'm',
  hasSelectedToken = false,
} = {}) {
  const renderEntry = (categoryId, item, subfolders) => {
    if (categoryId === 'action') {
      return renderWorldActionCard(item, { ruleset, unit, canManageStructure, hasSelectedToken });
    }
    if (categoryId === 'marker') {
      return renderMarkerCard(item, { canManageStructure });
    }
    return typeof renderActorCard === 'function' ? renderActorCard(item, subfolders) : '';
  };

  const sections = (model?.categories || []).map(category => {
    const folderKey = `world:${category.id}`;
    const isOpen = forceExpand ? (category.totalCount > 0 || category.subfolders.length > 0) : !foldedKeys.has(folderKey);
    const createBtn = canManageStructure
      ? `<button type="button" class="directory-folder-tool" data-folder-create="${escapeHtml(category.id)}" title="新建子文件夹" aria-label="在${escapeHtml(category.label)}下新建子文件夹">${renderUiIcon('folder-plus', { size: 13 })}</button>`
      : '';
    const extraActions = category.id === 'action' && canManageStructure
      ? `<div class="directory-folder-actions"><button type="button" class="small-button" data-dir-action-new>新建共享技能</button></div>`
      : category.id === 'marker'
        ? `<div class="directory-folder-actions"><button type="button" class="small-button" data-entity-action="markers">打开标记与模板管理</button></div>`
        : '';

    const actorTools = canManageStructure && ['pc', 'npc', 'monster'].includes(category.id)
      ? `<button type="button" data-entity-action="new" class="directory-folder-tool" title="在此新建角色" aria-label="在此新建角色">${renderUiIcon('plus', { size: 13 })}</button><button type="button" data-entity-action="import" class="directory-folder-tool" title="导入角色到此处" aria-label="导入角色到此处">${renderUiIcon('upload', { size: 13 })}</button>`
      : '';
    const totals = new Map();
    const renderChildren = parentId => category.subfolders.filter(folder => folder.parentId === parentId).map(subfolder => {
      const children = renderChildren(subfolder.id);
      const total = subfolder.items.length + (totals.get(subfolder.id) || 0);
      totals.set(parentId, total + (totals.get(parentId) || 0));
      const subKey = `subfolder:${subfolder.id}`;
      const subOpen = forceExpand || !foldedKeys.has(subKey);
      const body = subfolder.items.length
        ? subfolder.items.map(item => renderEntry(category.id, item, category.subfolders)).join('')
        : children ? '' : '<div class="directory-empty-note">空子文件夹</div>';
      return `<details class="directory-subfolder" data-directory-fold-key="${escapeHtml(subKey)}" data-subfolder-id="${escapeHtml(subfolder.id)}"${subOpen ? ' open' : ''}>
        <summary class="directory-folder-summary"${canManageStructure ? ' draggable="true" title="拖动以移动文件夹"' : ''}>
          ${renderUiIcon('folder', { size: 13 })}
          <span class="directory-folder-title" title="${escapeHtml(subfolder.path || subfolder.name)}">${escapeHtml(subfolder.name)}</span>
          <span class="directory-folder-count">${total}</span>
          ${actorTools}${createBtn}
          ${renderSubfolderControls(subfolder, canManageStructure)}
        </summary>
        <div class="directory-folder-body">${children}${body}</div>
      </details>`;
    }).join('');
    const subfoldersHtml = renderChildren(undefined);

    const rootHtml = category.rootItems.map(item => renderEntry(category.id, item, category.subfolders)).join('');
    const emptyNote = !subfoldersHtml && !rootHtml
      ? `<div class="directory-empty-note">${category.id === 'action' ? '暂无世界共享技能（可从合集库导入）' : category.id === 'marker' ? '当前场景暂无标记' : '暂无条目'}</div>`
      : '';

    return `<details class="directory-folder" data-directory-fold-key="${escapeHtml(folderKey)}" data-directory-folder="${escapeHtml(category.id)}"${isOpen ? ' open' : ''}>
      <summary class="directory-folder-summary">
        ${renderUiIcon(category.icon, { size: 14 })}
        <span class="directory-folder-title">${escapeHtml(category.label)}</span>
        <span class="directory-folder-count">${category.totalCount}</span>
        ${actorTools}${createBtn}
      </summary>
      <div class="directory-folder-body">${extraActions}${subfoldersHtml}${rootHtml}${emptyNote}</div>
    </details>`;
  }).join('');

  return `<div class="directory-tree" data-entity-list data-directory-world-tree>${sections}</div>`;
}

export function renderDirectoryPanelHtml({
  ruleset = null,
  search = '',
  placementFilter = 'all',
  canManageStructure = false,
  canImportXlsx = false,
  legacyMarkerCount = 0,
  worldModel = null,
  renderActorCard = null,
  foldedKeys = new Set(),
  unit = 'm',
  hasSelectedToken = false,
} = {}) {
  const hasQuery = String(search || '').trim().length > 0;
  const countText = `${worldModel?.totalActors ?? 0} 个角色/怪物`;
  const emptySearch = (hasQuery || placementFilter !== 'all') && (worldModel?.totalItems ?? 0) === 0;

  return `<div class="entity-panel" data-entity-panel>
    <div class="entity-directory-heading">
      <h2>当前战役</h2>
      <select aria-label="角色范围" data-entity-scope><option value="all"${placementFilter === 'all' ? ' selected' : ''}>全部条目</option><option value="placed"${placementFilter === 'placed' ? ' selected' : ''}>本场已放置</option><option value="unplaced"${placementFilter === 'unplaced' ? ' selected' : ''}>尚未放置</option></select>
      <span data-entity-count aria-live="polite">${escapeHtml(countText)}</span>
    </div>
    <div class="entity-panel-head">
      ${canManageStructure && canImportXlsx ? '<button type="button" class="small-button primary" data-entity-action="import">导入角色卡</button>' : ''}
      ${canManageStructure ? '<button type="button" class="small-button" data-entity-action="new">新建角色</button>' : ''}
      <button type="button" class="small-button" data-entity-action="markers">角色模板</button>
      ${canManageStructure && legacyMarkerCount ? `<button type="button" class="small-button" data-entity-action="migrate-markers">迁移 ${legacyMarkerCount} 个旧标记</button>` : ''}
    </div>
    <label class="entity-directory-search">${renderUiIcon('search')}<span class="entity-visually-hidden">搜索目录</span><input type="search" data-entity-search placeholder="搜索人物 / NPC / 怪物 / 技能 / 标记" value="${escapeHtml(search)}" autocomplete="off"></label>
    ${legacyMarkerCount ? `<div class="entity-help">检测到 ${legacyMarkerCount} 个旧标记，等待 GM 确认迁移。</div>` : ''}
    ${renderCampaignDirectoryHtml(worldModel, { ruleset, renderActorCard, foldedKeys, forceExpand: hasQuery, canManageStructure, unit, hasSelectedToken })}
    <div class="entity-empty" data-entity-search-empty ${emptySearch ? '' : 'hidden'}>没有匹配的条目</div>
  </div>`;
}
