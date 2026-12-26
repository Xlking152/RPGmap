import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import { CATEGORY_LABELS, compendiumTabs, nativeEntries } from './compendium-categories.js';
import { escapeHtml } from './html.js';
import { isCardSource } from './cards/inputs.js';
import { settlementLabels } from '../rule-cards/presentation.js';
import { careerDetails } from './career-details.js';
import { renderUiIcon } from './icons.js';
import { renderIconBadge } from './icon-badge.js';
import { exportCompendiumPackJson, parseCompendiumPackJson } from '../content/exchange-format.js';
import { allowsActionUi } from '../actions/ui/io.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { resolveActiveDistanceUnit, formatDistance } from '../measurement/units.js';
import { createActorFromCompendium } from '../entities/model.js';
import { encounterFiltersHtml, mountEncounterEditor } from './encounter-editor.js';

const STYLE_ID = 'rpgmap-compendium-browser-style';
const PAGE_SIZE = 50;
const spellModeNames = { automatic: '自动', assisted: '辅助', manual: '手动' };

const TARGETING_MODE_LABELS = Object.freeze({
  single: '单体目标',
  multi: '多目标',
  self: '自身',
  circle: '圆形范围',
  cone: '锥形/扇形',
  sector: '扇形范围',
  line: '直线范围',
  rect: '矩形范围',
});

function installCompendiumBrowserStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-cb-window {
      position: fixed;
      z-index: 4350;
      width: min(980px, calc(100vw - 32px));
      height: min(680px, calc(100vh - 48px));
      min-width: 560px;
      min-height: 420px;
      display: flex;
      flex-direction: column;
      font-family: var(--ui-font, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif);
      color: var(--ui-ink, #222c33);
      background: var(--ui-surface, #ffffff);
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: var(--ui-radius-lg, 10px);
      box-shadow: var(--ui-shadow, 0 8px 30px #17293218), 0 18px 44px rgba(17, 29, 36, 0.22);
      overflow: hidden;
    }
    .rpg-cb-window[hidden] { display: none !important; }
    .rpg-cb-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: var(--ui-surface-alt, #f5f7f9);
      border-bottom: 1px solid var(--ui-line, #dce3e8);
      cursor: move;
      user-select: none;
    }
    .rpg-cb-title-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }
    .rpg-cb-title {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .rpg-cb-ruleset-pill {
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      color: var(--ui-accent, #087e85);
      background: var(--ui-accent-soft, #e7f3f5);
      border-radius: 999px;
      white-space: nowrap;
    }
    .rpg-cb-header-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .rpg-cb-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: var(--ui-btn-h-sm, 28px);
      padding: 0 10px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      color: var(--ui-ink, #222c33);
      background: var(--ui-surface, #ffffff);
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: var(--ui-radius, 6px);
      cursor: pointer;
      white-space: nowrap;
      transition: background 0.12s, border-color 0.12s, color 0.12s;
    }
    .rpg-cb-btn:hover:not(:disabled) {
      border-color: var(--ui-accent, #087e85);
      background: var(--ui-accent-soft, #e7f3f5);
    }
    .rpg-cb-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }
    .rpg-cb-btn.primary {
      color: #ffffff;
      background: var(--ui-accent, #087e85);
      border-color: var(--ui-accent, #087e85);
    }
    .rpg-cb-btn.primary:hover:not(:disabled) {
      background: var(--ui-accent-hover, #066775);
      border-color: var(--ui-accent-hover, #066775);
    }
    .rpg-cb-btn.danger {
      color: var(--ui-danger, #b94143);
      border-color: #e4b5b6;
    }
    .rpg-cb-btn.danger:hover:not(:disabled) {
      background: #fdf0f0;
      border-color: var(--ui-danger, #b94143);
    }
    .rpg-cb-close {
      width: 28px;
      padding: 0;
    }
    .rpg-cb-filters {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 10px 14px;
      background: var(--ui-surface, #ffffff);
      border-bottom: 1px solid var(--ui-line, #dce3e8);
    }
    .rpg-cb-filter-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .rpg-cb-select[data-cb-group] { min-width:120px; max-width:min(200px,100%); }
    .rpg-cb-select[data-cb-group][hidden] { display:none; }
    .rpg-cb-select {
      height: 30px;
      min-width: 180px;
      max-width: 280px;
      padding: 0 8px;
      font: inherit;
      font-size: 12px;
      color: var(--ui-ink, #222c33);
      background: var(--ui-surface, #ffffff);
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: var(--ui-radius, 6px);
    }
    .rpg-cb-search-wrap {
      position: relative;
      display: flex;
      align-items: center;
      flex: 1;
      min-width: 180px;
    }
    .rpg-cb-search-wrap .ui-icon {
      position: absolute;
      left: 8px;
      color: var(--ui-muted, #64717e);
      pointer-events: none;
    }
    .rpg-cb-search {
      width: 100%;
      height: 30px;
      padding: 0 10px 0 30px;
      font: inherit;
      font-size: 12px;
      color: var(--ui-ink, #222c33);
      background: var(--ui-surface-alt, #f5f7f9);
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: var(--ui-radius, 6px);
    }
    .rpg-cb-search:focus {
      outline: none;
      background: var(--ui-surface, #ffffff);
      border-color: var(--ui-accent, #087e85);
    }
    .rpg-cb-pills {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .rpg-cb-pill {
      height: 26px;
      padding: 0 10px;
      font: inherit;
      font-size: 12px;
      font-weight: 600;
      color: var(--ui-muted, #64717e);
      background: var(--ui-surface-alt, #f5f7f9);
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: 999px;
      cursor: pointer;
    }
    .rpg-cb-pill:hover {
      color: var(--ui-ink, #222c33);
      border-color: var(--ui-line-strong, #c5cfd7);
    }
    .rpg-cb-pill.active {
      color: #ffffff;
      background: var(--ui-accent, #087e85);
      border-color: var(--ui-accent, #087e85);
    }
    .rpg-cb-spell-pills {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .rpg-cb-spell-pills[hidden] { display: none !important; }
    .rpg-cb-spell-pills .rpg-cb-select { flex: 0 1 auto; max-width: 130px; min-width: 0; padding: 4px 6px; }
    [data-encounter-filters] select, [data-encounter-panel] select {
      flex: 0 1 auto; min-width: 0; max-width: 145px; padding: 5px 7px;
    }
    [data-encounter-panel] {
      border-top: 1px solid var(--ui-line, #dce3e8); background: var(--ui-surface-alt, #f5f7f9);
      padding: 9px 14px; max-height: 42%; overflow: auto; font-size: 12px;
    }
    [data-encounter-panel] .rpg-cb-actions-group { gap: 5px; }
    [data-encounter-list] { display: flex; flex-wrap: wrap; gap: 5px 12px; margin-bottom: 8px; }
    [data-encounter-list] .rpg-cb-btn { padding: 2px 7px; }
    [data-encounter-add][hidden], [data-encounter-panel] [hidden] { display:none !important; }
    .rpg-cb-spell-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--ui-muted, #64717e);
      margin-right: 2px;
    }
    .rpg-cb-body {
      display: grid;
      grid-template-columns: minmax(250px, 340px) minmax(0, 1fr);
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .rpg-cb-list-pane {
      display: flex;
      flex-direction: column;
      border-right: 1px solid var(--ui-line, #dce3e8);
      background: var(--ui-surface-alt, #f5f7f9);
      min-height: 0;
    }
    .rpg-cb-list-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 10px;
      font-size: 11px;
      color: var(--ui-muted, #64717e);
      border-bottom: 1px solid var(--ui-line, #dce3e8);
    }
    .rpg-cb-list {
      flex: 1;
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .rpg-cb-item {
      display: flex;
      flex-direction: column;
      gap: 3px;
      width: 100%;
      padding: 8px 10px;
      text-align: left;
      font: inherit;
      color: var(--ui-ink, #222c33);
      background: var(--ui-surface, #ffffff);
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: var(--ui-radius, 6px);
      cursor: pointer;
    }
    .rpg-cb-item:hover {
      border-color: var(--ui-accent, #087e85);
    }
    .rpg-cb-item.active {
      border-color: var(--ui-accent, #087e85);
      background: var(--ui-accent-soft, #e7f3f5);
    }
    .rpg-cb-item-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .rpg-cb-item-name {
      font-size: 13px;
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .rpg-cb-badges {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .rpg-cb-badge {
      padding: 1px 6px;
      font-size: 10px;
      font-weight: 700;
      border-radius: 999px;
      background: var(--ui-surface-alt, #f5f7f9);
      color: var(--ui-muted, #64717e);
      border: 1px solid var(--ui-line, #dce3e8);
      white-space: nowrap;
    }
    .rpg-cb-badge.spell {
      color: #4f46a5;
      background: #eef0ff;
      border-color: #d2d6ff;
    }
    .rpg-cb-badge.user {
      color: var(--ui-success, #27815b);
      background: #e9f6ef;
      border-color: #bde4cf;
    }
    .rpg-cb-item-summary {
      font-size: 11px;
      color: var(--ui-muted, #64717e);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .rpg-cb-pager {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 10px;
      border-top: 1px solid var(--ui-line, #dce3e8);
      background: var(--ui-surface, #ffffff);
      font-size: 11px;
      color: var(--ui-muted, #64717e);
    }
    .rpg-cb-detail-pane {
      display: flex;
      flex-direction: column;
      min-height: 0;
      background: var(--ui-surface, #ffffff);
    }
    .rpg-cb-detail-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 16px 18px;
    }
    .rpg-cb-detail-empty {
      height: 100%;
      display: grid;
      place-items: center;
      color: var(--ui-muted, #64717e);
      font-size: 13px;
      text-align: center;
      padding: 24px;
    }
    .rpg-cb-detail-head {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--ui-line, #dce3e8);
      margin-bottom: 12px;
    }
    .rpg-cb-detail-title {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
    }
    .rpg-cb-detail-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--ui-muted, #64717e);
    }
    .rpg-cb-stats-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      gap: 8px;
      margin-bottom: 14px;
    }
    .rpg-cb-stat-card {
      padding: 8px 10px;
      background: var(--ui-surface-alt, #f5f7f9);
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: var(--ui-radius, 6px);
    }
    .rpg-cb-stat-label {
      font-size: 11px;
      color: var(--ui-muted, #64717e);
      margin-bottom: 2px;
    }
    .rpg-cb-stat-val {
      font-size: 12px;
      font-weight: 700;
      overflow-wrap: anywhere;
    }
    .rpg-cb-section {
      margin-bottom: 14px;
    }
    .rpg-cb-section h4 {
      margin: 0 0 6px;
      font-size: 12px;
      font-weight: 700;
      color: var(--ui-muted, #64717e);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .rpg-cb-desc {
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .rpg-cb-effect-list {
      margin: 0;
      padding-left: 18px;
      font-size: 13px;
      line-height: 1.55;
    }
    .rpg-cb-actions-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      padding: 10px 16px;
      background: var(--ui-surface-alt, #f5f7f9);
      border-top: 1px solid var(--ui-line, #dce3e8);
    }
    .rpg-cb-actions-group {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .rpg-cb-status {
      padding: 5px 14px;
      font-size: 11px;
      color: var(--ui-muted, #64717e);
      background: var(--ui-surface, #ffffff);
      border-top: 1px solid var(--ui-line, #dce3e8);
      min-height: 24px;
      display: flex;
      align-items: center;
    }
    @media (max-width: 780px) {
      .rpg-cb-window {
        left: 8px !important;
        top: 8px !important;
        width: calc(100vw - 16px);
        height: calc(100vh - 16px);
        min-width: 0;
      }
      .rpg-cb-body {
        grid-template-columns: 1fr;
        grid-template-rows: 42% 58%;
      }
      .rpg-cb-list-pane {
        border-right: 0;
        border-bottom: 1px solid var(--ui-line, #dce3e8);
      }
    }
  `;
  documentNode.head.append(style);
}

function isUserGm(api) {
  const mp = readConnectionState(api);
  if (!mp?.connected) return !readRuntimeState(api).audienceProjection;
  return mp?.session?.role === 'gm';
}

function resolveSelectedActorContext(api) {
  const tokenId = api.selection?.getPrimaryTokenId?.();
  if (tokenId) {
    const token = api.tokens?.get?.(tokenId);
    if (token) {
      let resolvedActor = null;
      let synthetic = false;
      try {
        const res = api.tokens.resolveActor(token.id);
        resolvedActor = res?.actor || null;
        synthetic = res?.synthetic === true;
      } catch {
        resolvedActor = null;
      }
      const actorId = String(token.actorId || resolvedActor?.id || '').trim();
      if (actorId) {
        return {
          actorId,
          actor: resolvedActor,
          token,
          synthetic,
          sceneId: String(api.tokens?.getActiveSceneId?.() || readRuntimeState(api).preferences?.worldV2?.activeSceneId || api.world?.get?.()?.activeSceneId || ''),
        };
      }
    }
  }
  const defaultActorId = readConnectionState(api)?.session?.defaultActorId;
  if (defaultActorId) {
    const actors = readRuntimeState(api).preferences?.worldV2?.actors || api.world?.get?.()?.actors || [];
    const actor = actors.find(a => String(a?.id) === String(defaultActorId)) || null;
    if (actor) {
      return {
        actorId: String(actor.id),
        actor,
        token: null,
        synthetic: false,
        sceneId: String(api.tokens?.getActiveSceneId?.() || readRuntimeState(api).preferences?.worldV2?.activeSceneId || api.world?.get?.()?.activeSceneId || ''),
      };
    }
  }
  return null;
}

async function copyTextToClipboard(documentNode, windowNode, text) {
  if (windowNode?.navigator?.clipboard?.writeText) {
    await windowNode.navigator.clipboard.writeText(text);
    return true;
  }
  const area = documentNode.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  documentNode.body?.append(area);
  area.focus();
  area.select();
  const ok = documentNode.execCommand?.('copy') === true;
  area.remove();
  return ok;
}

function downloadJson(documentNode, windowNode, filename, data) {
  const text = `${JSON.stringify(data, null, 2)}\n`;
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

function buildFallbackLocalItems(api) {
  const rulesetId = api.ruleset?.id || 'default';
  const items = [];
  const actions = Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [];
  for (const act of actions) {
    const spellLevel = act?.cost?.spellLevel ?? act?.spellLevel ?? null;
    const category = act?.category === 'spell' || spellLevel !== null ? 'spells' : 'actions';
    items.push({
      packId: `${rulesetId}-builtin-actions`,
      packName: '规则内置动作与法术',
      source: 'builtin',
      id: String(act.id || act.name),
      name: String(act.name || act.id),
      category,
      spellLevel: spellLevel != null && Number.isInteger(Number(spellLevel)) ? Number(spellLevel) : null,
      summary: String(act.description || '').slice(0, 80),
      item: structuredClone(act),
    });
  }
  const actors = Array.isArray(api.ruleset?.actor?.templates?.presets) ? api.ruleset.actor.templates.presets : [];
  for (const [category, presets, packName] of [
    ['items', api.ruleset?.ui?.itemPresets, '规则内置物品'],
    ['features', api.ruleset?.ui?.featPresets, '规则内置专长'],
    ['statuses', api.ruleset?.ui?.layout && api.ruleset.statuses.definitions, '规则内置状态'],
  ]) {
    for (const item of presets || []) items.push({
      packId: `${rulesetId}-builtin-${category}`, packName, category, source: 'builtin',
      id: String(item.id || item.name), name: item.name, item: structuredClone(item),
      spellLevel: null, summary: String(item.description || '').slice(0, 80),
    });
  }
  for (const actor of actors) {
    items.push({
      packId: `${rulesetId}-builtin-actors`,
      packName: '规则内置角色与怪物',
      source: 'builtin',
      id: String(actor.id || actor.name),
      name: String(actor.name || actor.id),
      category: actor.type === 'pc' ? 'actors' : 'monsters',
      spellLevel: null,
      summary: String(actor.summary || '').slice(0, 80),
      item: structuredClone(actor),
    });
  }
  if (api.ruleset?.ui?.layout) {
    for (const row of items) {
      row.packId = '@layout.' + row.category;
      row.packName = api.ruleset.title;
      row.source = 'ruleset';
      row.icon = row.item.icon;
    }
  }
  return items;
}

function renderItemDetailsHtml(record, { unit, spell, supportsCards, ruleset }) {
  const item = record.item || {};
  const categoryLabel = compendiumTabs(ruleset).find(tab => tab.id === record.category)?.label || CATEGORY_LABELS[record.category] || record.category || '条目';
  const spellTag = !item.spellLevels && record.spellLevel !== null && record.spellLevel !== undefined
    ? `<span class="rpg-cb-badge spell">${escapeHtml(String(record.spellLevel))} 环</span>`
    : '';
  const sourceTag = record.source === 'ruleset' ? '<span class="rpg-cb-badge">随规则提供</span>' : record.source === 'user'
    ? '<span class="rpg-cb-badge user">外置用户包</span>'
    : record.source === 'local' ? '<span class="rpg-cb-badge">本机规则书</span>'
    : '<span class="rpg-cb-badge">内置基线</span>';

  const stats = [];
  if (record.category === 'monsters') {
    const system = item.system || {};
    const identity = system.identity || {};
    stats.push({ label:'挑战等级', value:identity.cr || '未评级' });
    if (item.creatureType) stats.push({ label:'生物类型', value:item.creatureType });
    if (system.health?.max) stats.push({ label:'生命上限', value:String(system.health.max) });
    const ac = item.summary?.match?.(/\bAC\s*(\d+)/)?.[1];
    if (ac) stats.push({ label:'防御等级', value:ac });
  }
  if (record.category === 'spells') {
    for (const [key, label] of [['school','学派'], ['element','属性'], ['castingTime','施法时间'], ['rangeText','射程'], ['targetText','目标'], ['areaText','区域'], ['effectText','效果'],
      ['duration','持续时间'], ['saveText','豁免'], ['spellResistance','法术抗力'], ['components','成分']]) {
      if (item[key]) stats.push({ label, value: String(item[key]) });
    }
  }
  if (!item.spellLevels && item.cost && typeof item.cost === 'object') {
    const costText = [
      item.cost.label,
      !item.cost.label && item.cost.spellLevel != null ? `${item.cost.spellLevel} 环法术位` : '',
      item.cost.amount ? `消耗 ${item.cost.amount}` : '',
    ].filter(Boolean).join(' · ') || item.cost.type || '无';
    stats.push({ label: '消耗', value: costText });
  }
  if (!item.rangeText && Number.isFinite(Number(item.rangeMeters)) && Number(item.rangeMeters) > 0) {
    stats.push({ label: '射程', value: formatDistance(Number(item.rangeMeters), unit) });
  }
  if (spell?.mode !== 'manual' && item.targeting && typeof item.targeting === 'object') {
    const mode = TARGETING_MODE_LABELS[item.targeting.mode] || item.targeting.mode || '单体';
    const size = !['self','single','multi'].includes(item.targeting.mode) && Number(item.targeting.sizeMeters) > 0
      ? ` ${formatDistance(Number(item.targeting.sizeMeters), unit)}` : '';
    const width = Number(item.targeting.widthMeters) > 0 ? ` × 宽 ${formatDistance(Number(item.targeting.widthMeters), unit)}` : '';
    const angle = item.targeting.mode === 'cone' || item.targeting.mode === 'sector'
      ? (Number(item.targeting.angleDeg) > 0 ? ` (${item.targeting.angleDeg}°)` : '')
      : '';
    stats.push({ label: '目标 / 范围', value: `${mode}${size}${width}${angle}` });
  }
  if (!spell && item.check && typeof item.check === 'object' && item.check.kind && item.check.kind !== 'none') {
    const parts = [];
    if (item.check.attackType) parts.push(`攻击：${item.check.attackType}`);
    if (item.check.bonusFormula) parts.push(`加值 ${item.check.bonusFormula}`);
    if (item.check.defenseStat) parts.push(`对抗 ${item.check.defenseStat}`);
    if (item.check.saveAbility) parts.push(`豁免 ${item.check.saveAbility}`);
    if (item.check.dc !== undefined && item.check.dc !== null && item.check.dc !== '') parts.push(`DC ${item.check.dc}`);
    if (item.check.saveOutcome) parts.push(`(${item.check.saveOutcome})`);
    if (item.check.critThreatMin) parts.push(`重击 ${item.check.critThreatMin}–20/×${item.check.critMultiplier || 2}`);
    if (item.check.expression) parts.push(`公式 ${item.check.expression}`);
    stats.push({ label: '判定公式', value: parts.join(' · ') || item.check.kind });
  }
  if (item.weight !== undefined && item.weight !== null) {
    stats.push({ label: '重量', value: String(item.weight) });
  }
  if (item.quantity !== undefined && item.quantity !== null) {
    stats.push({ label: '数量', value: String(item.quantity) });
  }
  if (record.category === 'features' && item.ruleSummary) {
    stats.push({label:'规则卡',value:(settlementLabels[item.automation] || settlementLabels.assisted) + ' · ' + item.ruleSummary});
  }
  if (record.category === 'features' && !item.ruleSummary && supportsCards) {
    stats.push({label:'规则卡',value:'此条目没有自动结算说明，请查阅详情并由 GM 核对。'});
  }
  if (record.category === 'classes' && Array.isArray(item.classFeatures)) {
    const linked = item.classFeatures.filter(f=>f?.ruleSummary);
    if (linked.length) stats.push({label:'升级时自动绑定',value:linked.map(f=>f.name).join('、')});
  }
  if (item.featureType || item.source) {
    stats.push({ label: '类型 / 来源', value: [item.featureType, item.source].filter(Boolean).join(' · ') });
  }
  if (item.sourceFile) stats.push({ label:'出处', value:[item.sourceFile,item.sourceAnchor].filter(Boolean).join('#') });
  if (item.sourceTitle) stats.push({ label:'原书标题', value:item.sourceTitle });
  if (item.pfsNote) stats.push({ label:'协会规则', value:item.pfsNote });
  if (Array.isArray(item.aliases) && item.aliases.length) stats.push({ label:'别名',value:item.aliases.join('、') });
  if (Array.isArray(item.levelNotes)) for (const v of item.levelNotes) {
    if (v?.role) stats.push({label:v.role+' 环位待核',value:'采用 '+v.current+' 环。'+v.file+' 另列 '+v.rank+' 环，请由 GM 核对。'});
  }

  const effectLines = [];
  if (record.category === 'monsters' && Array.isArray(item.system?.actions)) {
    for (const action of item.system.actions) {
      const parts = [action.name];
      if (action.check?.kind === 'attack' && action.check.bonusFormula != null) parts.push('攻击 ' + action.check.bonusFormula);
      if (action.check?.kind === 'save') parts.push('豁免 DC ' + action.check.dc);
      if (Array.isArray(action.effects?.damage)) for (const damage of action.effects.damage) parts.push('伤害 ' + damage.formula);
      if (action.description) parts.push(action.description);
      effectLines.push(parts.join(' · '));
    }
  }
  if (Array.isArray(item.effects?.damage)) {
    for (const dmg of item.effects.damage) {
      if (!dmg) continue;
      effectLines.push(`伤害：${[dmg.formula, dmg.damageType, dmg.label ? `(${dmg.label})` : ''].filter(Boolean).join(' ')}`);
    }
  }
  if (item.effects?.healing && (typeof item.effects.healing === 'string' || item.effects.healing.formula)) {
    effectLines.push(`治疗 · ${item.effects.healing.formula || item.effects.healing}`);
  }
  if (Array.isArray(item.effects?.applyStatuses) && item.effects.applyStatuses.length) {
    const names = item.effects.applyStatuses.map(s => s?.name || s?.statusId || String(s)).filter(Boolean);
    if (names.length) effectLines.push(`附加状态：${names.join('、')}`);
  }
  if (Array.isArray(item.effects?.removeStatuses) && item.effects.removeStatuses.length) {
    effectLines.push(`移除状态 · ${item.effects.removeStatuses.map(s => s?.statusId || s).join('、')}`);
  }
  if (Array.isArray(item.modifiers) && item.modifiers.length) {
    for (const mod of item.modifiers) {
      if (!mod) continue;
      const sign = Number(mod.value) >= 0 ? '+' : '';
      effectLines.push(`被动修正：${mod.target || mod.attribute || '属性'} ${sign}${mod.value}${mod.bonusType ? ` (${mod.bonusType})` : ''}`);
    }
  }

  const desc = item.description || item.summary || item.notes || record.summary || '暂无详细说明。';

  const detailBadge = renderIconBadge({
    ...item,
    name: record.name || item.name || record.id,
    category: record.category || item.category,
  }, { size: 42, ruleset });

  return `
    <div class="rpg-cb-detail-head" style="flex-direction:row;align-items:center;gap:12px;">
      ${detailBadge}
      <div style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1;">
        <h3 class="rpg-cb-detail-title">${escapeHtml(record.name || item.name || record.id)}</h3>
        ${item.englishName ? `<small>${escapeHtml(item.englishName)}</small>` : ''}
        <div class="rpg-cb-detail-meta">
          <span class="rpg-cb-badge">${escapeHtml(categoryLabel)}</span>
          ${spellTag}
          ${supportsCards && ['actions','features','spells','skills','passives'].includes(record.category) ? '<button type="button" class="rpg-cb-btn" data-cb-card-detail>规则卡详情</button>' : ''}
          ${sourceTag}
          <span>所属包：${escapeHtml(record.packName || record.packId)}</span>
          <span>ID：<code>${escapeHtml(record.id)}</code></span>
        </div>
      </div>
    </div>
    ${['classes', 'archetypes'].includes(record.category) ? careerDetails(item) : ''}
    ${spell ? `<div class="spell-guide">${spell.mode === 'manual' ? '自动效果待做 · GM 裁定' : spellModeNames[spell.mode] + '结算'} · ${escapeHtml(spell.gmNotes?.join(' ') || '选中施法者，瞄准时按职业和施法者等级计算实际效果。')}</div>` : ''}
    ${item.spellLevels ? `<div class="rpg-cb-detail-meta">${Object.entries(item.spellLevels).map(([name, level]) =>
      `<span class="rpg-cb-badge spell">${escapeHtml(name)} ${escapeHtml(String(level))} 环${item.minClassLevels?.[name] ? '（职业 ' + escapeHtml(item.minClassLevels[name]) + ' 级起）' : ''}</span>`).join('')}</div>` : ''}
    ${stats.length ? `
      <div class="rpg-cb-stats-grid">
        ${stats.map(s => `<div class="rpg-cb-stat-card"><div class="rpg-cb-stat-label">${escapeHtml(s.label)}</div><div class="rpg-cb-stat-val">${escapeHtml(s.value)}</div></div>`).join('')}
      </div>
    ` : ''}
    <div class="rpg-cb-section">
      <h4>效果描述</h4>
      <p class="rpg-cb-desc">${escapeHtml(desc)}</p>
    </div>
    ${effectLines.length ? `
      <div class="rpg-cb-section">
        <h4>${item.spellRule ? '施法者 1 级示例，实际数值见瞄准预览' : '数值与效果'}</h4>
        <ul class="rpg-cb-effect-list">
          ${effectLines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}
        </ul>
      </div>
    ` : ''}
  `;
}

const controllersByDocument = new WeakMap();

export function createCompendiumBrowser(api) {
  const mapElement = api.map.getContainer();
  const documentNode = mapElement.ownerDocument || document;
  const windowNode = documentNode.defaultView || globalThis;
  const ruleset = api.ruleset;
  const worldId = () => readRuntimeState(api).preferences?.worldV2?.id || api.world?.get?.()?.id;
  const origin = worldId();
  const abort = new AbortController();
  const current = value => !abort.signal.aborted && api === value && api.ruleset === ruleset && worldId() === origin;
  const tabs = compendiumTabs(ruleset);
  function requestCatalog(url,options = {}) {
    if (!current(api)) throw new Error('当前世界已变化，请重新打开合集');
    const init = {...options,cache:'no-store',signal:abort.signal};
    return readConnectionState(api)?.connected && api.multiplayer?.fetchCompendium
      ? api.multiplayer.fetchCompendium(url,init)
      : windowNode.fetch(url,init);
  }
  function readCatalog(url) {
    if (ruleset?.ui?.layout) url += (url.includes('?') ? '&' : '?') + 'userOnly=1';
    return requestCatalog(url);
  }
  const cardsLabel = ruleset?.ui?.layout?.aliases.cards || '规则卡';
  installCompendiumBrowserStyles(documentNode);

  const root = documentNode.createElement('section');
  root.className = 'rpg-cb-window';
  root.dataset.compendiumBrowser = 'true';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '合集浏览器');
  root.hidden = true;

  const fileInput = documentNode.createElement('input');
  const spellFilters = api.actions?.spellFilters?.();
  fileInput.type = 'file';
  fileInput.accept = '.json,application/json';
  fileInput.hidden = true;

  root.innerHTML = `
    <header class="rpg-cb-header" data-cb-drag-handle>
      <div class="rpg-cb-title-wrap">
        ${renderUiIcon('book-open', { size: 18 })}
        <h2 class="rpg-cb-title">合集浏览器</h2>
        <span class="rpg-cb-ruleset-pill" data-cb-ruleset-badge></span>
      </div>
      <div class="rpg-cb-header-actions">
        ${api.ruleset?.actor?.cardLibrary ? '<button type="button" class="rpg-cb-btn primary" data-cb-cards>' + escapeHtml(cardsLabel) + '</button>' : ''}
        <button type="button" class="rpg-cb-btn primary" data-cb-import>${renderUiIcon('upload', { size: 14 })}<span>导入合集 JSON 包</span></button>
        <button type="button" class="rpg-cb-btn" data-cb-export>${renderUiIcon('download', { size: 14 })}<span>导出当前包</span></button>
        <button type="button" class="rpg-cb-btn danger" data-cb-delete-pack hidden title="删除选中的用户外置合集包">${renderUiIcon('trash-2', { size: 14 })}<span>删除外置包</span></button>
        <button type="button" class="rpg-cb-btn rpg-cb-close" data-cb-close title="关闭 (Esc)" aria-label="关闭">${renderUiIcon('x', { size: 16 })}</button>
      </div>
    </header>
    <div class="rpg-cb-filters">
      <div class="rpg-cb-filter-row">
        <select class="rpg-cb-select" data-cb-pack aria-label="选择合集包">
          <option value="">全部合集包</option>
        </select>
        <select class="rpg-cb-select" data-cb-group aria-label="筛选子类" hidden></select>
        <div class="rpg-cb-search-wrap">
          ${renderUiIcon('search', { size: 14 })}
          <input type="search" class="rpg-cb-search" data-cb-search placeholder="实时搜索名称、效果、伤害类型或 ID…" autocomplete="off" />
        </div>
      </div>
      <div class="rpg-cb-filter-row">
        <div class="rpg-cb-pills" role="tablist" aria-label="合集分类" data-cb-categories>
          ${tabs.map(tab => `<button type="button" role="tab" class="rpg-cb-pill${tab.id === 'all' ? ' active' : ''}" data-cb-category="${tab.id}" aria-selected="${tab.id === 'all'}">${escapeHtml(tab.label)}</button>`).join('')}
        </div>
      </div>
      ${encounterFiltersHtml()}
      <div class="rpg-cb-spell-pills" data-cb-spell-levels hidden>
        ${spellFilters ? `
          <select class="rpg-cb-select" data-cb-filter="spellClass" aria-label="施法职业">
            <option value="">全部职业</option>${spellFilters.classes.map(name => `<option>${escapeHtml(name)}</option>`).join('')}
          </select>
          <select class="rpg-cb-select" data-cb-filter="school" aria-label="法术学派">
            <option value="">全部学派</option>${spellFilters.schools.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}系</option>`).join('')}
          </select>
          <select class="rpg-cb-select" data-cb-filter="element" aria-label="法术属性">
            <option value="">全部属性</option>${['火','寒冷','酸','电','音波','力场','土','水','死亡','黑暗'].map(name => `<option>${name}</option>`).join('')}
          </select>
          <select class="rpg-cb-select" data-cb-filter="book" aria-label="规则书来源">
            <option value="">全部书目</option>${Object.entries({CRB:'核心规则书', APG:'进阶玩家手册', ARG:'进阶种族手册', ACG:'进化职业手册', UC:'极限战斗', UM:'极限魔法', OA:'异能魔法', UI:'极限诡道', TG:'科技指南', SUP:'补遗'}).map(([id,title]) => `<option value="${id}">${title} · ${id}</option>`).join('')}
          </select>
          <select class="rpg-cb-select" data-cb-filter="spellMode" aria-label="结算方式">
            <option value="">全部结算</option>${Object.entries(spellModeNames).map(([id, name]) => `<option value="${id}">${name}结算</option>`).join('')}
          </select>` : ''}
        <span class="rpg-cb-spell-label">环位：</span>
        <button type="button" class="rpg-cb-pill active" data-cb-spell-level="">全部</button>
        ${Array.from({ length: 10 }, (_, lvl) => `<button type="button" class="rpg-cb-pill" data-cb-spell-level="${lvl}">${lvl}环</button>`).join('')}
      </div>
    </div>
    <div class="rpg-cb-body">
      <div class="rpg-cb-list-pane">
        <div class="rpg-cb-list-meta">
          <span data-cb-count>加载中…</span>
          <span data-cb-page-info></span>
        </div>
        <div class="rpg-cb-list" data-cb-list></div>
        <div class="rpg-cb-pager" data-cb-pager hidden>
          <button type="button" class="rpg-cb-btn" data-cb-prev>上一页</button>
          <span data-cb-pager-label></span>
          <button type="button" class="rpg-cb-btn" data-cb-next>下一页</button>
        </div>
      </div>
      <div class="rpg-cb-detail-pane">
        <div class="rpg-cb-detail-scroll" data-cb-detail>
          <div class="rpg-cb-detail-empty">从左侧选择一个条目查看完整效果与判定公式</div>
        </div>
        <div data-encounter-panel hidden></div>
        <div class="rpg-cb-actions-bar" data-cb-actions hidden>
          <div class="rpg-cb-actions-group">
            <select class="rpg-cb-btn" data-cb-rule-choice hidden aria-label="导入规则选项"></select>
            <button type="button" class="rpg-cb-btn primary" data-cb-grant>复制到选中角色</button>
            <button type="button" class="rpg-cb-btn" data-cb-copy-json>复制 JSON 模板</button>
          </div>
          <div class="rpg-cb-actions-group">
            <button type="button" class="rpg-cb-btn" data-cb-import-world hidden>导入至当前世界</button>
            <button type="button" class="rpg-cb-btn primary" data-encounter-add hidden>加入遭遇</button>
            <button type="button" class="rpg-cb-btn primary" data-cb-cast-now hidden>直接施放</button>
          </div>
        </div>
      </div>
    </div>
    <div class="rpg-cb-status" role="status" aria-live="polite" data-cb-status>就绪</div>
  `;
  root.append(fileInput);
  documentNode.body?.append(root);

  const packSelect = root.querySelector('[data-cb-pack]');
  const groupSelect = root.querySelector('[data-cb-group]');
  const searchInput = root.querySelector('[data-cb-search]');
  const categoryBar = root.querySelector('[data-cb-categories]');
  const spellLevelsBar = root.querySelector('[data-cb-spell-levels]');
  const listEl = root.querySelector('[data-cb-list]');
  const countEl = root.querySelector('[data-cb-count]');
  const pageInfoEl = root.querySelector('[data-cb-page-info]');
  const pagerEl = root.querySelector('[data-cb-pager]');
  const pagerLabelEl = root.querySelector('[data-cb-pager-label]');
  const prevBtn = root.querySelector('[data-cb-prev]');
  const nextBtn = root.querySelector('[data-cb-next]');
  const detailEl = root.querySelector('[data-cb-detail]');
  const actionsBar = root.querySelector('[data-cb-actions]');
  const bindingSelect = root.querySelector('[data-cb-rule-choice]');
  const grantBtn = root.querySelector('[data-cb-grant]');
  const copyJsonBtn = root.querySelector('[data-cb-copy-json]');
  const importWorldBtn = root.querySelector('[data-cb-import-world]');
  const castNowBtn = root.querySelector('[data-cb-cast-now]');
  const importPackBtn = root.querySelector('[data-cb-import]');
  const exportPackBtn = root.querySelector('[data-cb-export]');
  const deletePackBtn = root.querySelector('[data-cb-delete-pack]');
  const rulesetBadge = root.querySelector('[data-cb-ruleset-badge]');
  const statusEl = root.querySelector('[data-cb-status]');

  let packs = [];
  let items = [];
  let total = 0;
  let offset = 0;
  let selectedPackId = '';
  let selectedCategory = 'all';
  let selectedGroup = '';
  let selectedSpellLevel = '';
  let searchQuery = '';
  const itemKey = (pack,id) => JSON.stringify([String(pack),String(id)]);
  let selectedKey = '';
  let activeDetail = null;
  const encounterFilters = root.querySelector('[data-encounter-filters]');
  const encounter = mountEncounterEditor({ api, root, getRecord:() => activeDetail, isGm:() => isUserGm(api), setStatus });
  encounterFilters.addEventListener('change', () => void loadSearch({ resetOffset:true }));
  let searchTimer = null;
  let searchGeneration = 0;
  let offlineFallback = false;
  let fallbackItemsCache = [];
  let positioned = false;

  function setStatus(text) {
    statusEl.textContent = String(text || '');
  }

  function currentRulesetId() {
    return String(api.ruleset?.id || api.world?.get?.()?.ruleset?.id || 'default').trim();
  }

  function positionCenter() {
    if (positioned) return;
    const width = Math.min(980, Math.max(560, windowNode.innerWidth - 32));
    const height = Math.min(680, Math.max(420, windowNode.innerHeight - 48));
    const left = Math.max(12, Math.round((windowNode.innerWidth - width) / 2));
    const top = Math.max(16, Math.round((windowNode.innerHeight - height) / 2));
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    positioned = true;
  }

  // Draggable header
  let dragState = null;
  const dragHandle = root.querySelector('[data-cb-drag-handle]');
  dragHandle?.addEventListener('pointerdown', event => {
    if (windowNode.innerWidth <= 780 || event.button !== 0 || event.target.closest('button,input,select')) return;
    const rect = root.getBoundingClientRect();
    dragState = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    event.preventDefault();
  });
  const onPointerMove = event => {
    if (!dragState) return;
    const maxLeft = Math.max(8, windowNode.innerWidth - 120);
    const maxTop = Math.max(8, windowNode.innerHeight - 64);
    root.style.left = `${Math.max(8, Math.min(maxLeft, event.clientX - dragState.dx))}px`;
    root.style.top = `${Math.max(8, Math.min(maxTop, event.clientY - dragState.dy))}px`;
  };
  const onPointerUp = () => { dragState = null; };
  const onKeyDown = event => {
    if (event.key === 'Escape' && !root.hidden) {
      event.preventDefault();
      close();
    }
  };
  documentNode.addEventListener('pointermove', onPointerMove);
  documentNode.addEventListener('pointerup', onPointerUp);
  documentNode.addEventListener('pointercancel', onPointerUp);
  documentNode.addEventListener('keydown', onKeyDown);

  function syncPermissions() {
    const gm = isUserGm(api);
    importPackBtn.hidden = !gm;
    const selectedPack = packs.find(p => p.packId === selectedPackId);
    deletePackBtn.hidden = !(gm && selectedPack && selectedPack.source === 'user');
    syncActionButtons();
  }

  function syncActionButtons() {
    encounter.render();
    if (!activeDetail) {
      actionsBar.hidden = true;
      return;
    }
    actionsBar.hidden = false;
    const gm = isUserGm(api);
    const cat = activeDetail.category;
    const isActionLike = cat === 'spells' || cat === 'actions';
    const isGrantable = isActionLike || cat === 'items' || cat === 'features';
    const isActorLike = cat === 'actors' || cat === 'monsters';

    grantBtn.hidden = !isGrantable;
    importWorldBtn.hidden = !(gm && (isActionLike || isActorLike));
    const spell = isActionLike && api.actions?.quickSpell?.(activeDetail.item);
    const target = (cat === 'features' || isActionLike) && resolveSelectedActorContext(api);
    const resource = api.ruleset?.actor?.ruleCards?.binding?.(cat, activeDetail.item, target?.actor);
    const choice = resource?.choice;
    if (bindingSelect) {
      bindingSelect.hidden = !choice;
      if (choice) {
        const key = JSON.stringify([selectedKey, target?.sceneId, target?.actorId, target?.token?.id]);
        const previous = bindingSelect.dataset.for === key && bindingSelect.value;
        bindingSelect.dataset.for = key;
        bindingSelect.name = choice.key;
        bindingSelect.innerHTML = `<option value="">${escapeHtml(choice.label)} · 稍后选择</option>` +
          choice.options.map(([id, name]) => `<option value="${escapeHtml(id)}"${previous === id ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
      }
    }
    grantBtn.textContent = resource ? '导入规则卡' : '复制到选中角色';
    const learned = target?.actor?.system?.actions?.some(a => a.id === activeDetail.item.id);
    castNowBtn.hidden = !(gm && isActionLike || spell && api.multiplayer?.canControlToken?.(target?.token?.id)) ||
      !allowsActionUi(ruleset, activeDetail.item);
    castNowBtn.textContent = !spell ? '直接施放' : learned ? '瞄准施放'
      : gm || api.world.get().settings?.playerSheetEditMode === 'direct' ? '学习并瞄准' : '申请学习';
  }

  function renderPackOptions() {
    const prev = selectedPackId;
    const options = ['<option value="">全部合集包</option>'];
    for (const [source, label] of [['user','外置用户包'], ['local','本机规则书'], ['builtin','内置资料']]) {
      const group = packs.filter(pack => pack.source === source);
      if (!group.length) continue;
      options.push(`<optgroup label="${label}">`);
      for (const pack of group) {
        const selected = pack.packId === prev ? ' selected' : '';
        options.push(`<option value="${escapeHtml(pack.packId)}"${selected}>${escapeHtml(pack.name)}（${Number(pack.count)}）</option>`);
      }
      options.push('</optgroup>');
    }
    packSelect.innerHTML = options.join('');
    if (prev && !packs.some(p => p.packId === prev)) {
      selectedPackId = '';
      packSelect.value = '';
    }
    syncPermissions();
  }

  function renderList() {
    // A click can arrive while a new query is pending. Keep the exact
    // pack/item pair only if the refreshed page still contains that row.
    if (selectedKey && !items.some(e => itemKey(e.packId,e.id) === selectedKey)) {
      selectedKey = '';
      activeDetail = null;
      renderDetail();
    }
    countEl.textContent = `共 ${total} 条结果`;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const currentPage = Math.floor(offset / PAGE_SIZE) + 1;
    pageInfoEl.textContent = total > PAGE_SIZE ? `第 ${currentPage}/${totalPages} 页` : '';
    pagerEl.hidden = total <= PAGE_SIZE;
    pagerLabelEl.textContent = `${currentPage} / ${totalPages}`;
    prevBtn.disabled = offset <= 0;
    nextBtn.disabled = offset + PAGE_SIZE >= total;

    if (!items.length) {
      listEl.innerHTML = '<div class="rpg-cb-detail-empty">没有符合筛选条件的合集条目</div>';
      return;
    }

    const selectedClass = root.querySelector('[data-cb-filter="spellClass"]')?.value;
    listEl.innerHTML = items.map(entry => {
      const key = itemKey(entry.packId,entry.id);
      const activeClass = key === selectedKey ? ' active' : '';
      const catLabel = tabs.find(tab=>tab.id === entry.category)?.label || CATEGORY_LABELS[entry.category] || entry.category;
      const levelSet = entry.spellLevels && !selectedClass && !selectedSpellLevel
        ? [...new Set(Object.values(entry.spellLevels))].sort().join('/') : entry.spellLevel;
      const spellBadge = levelSet !== null && levelSet !== undefined
        ? `<span class="rpg-cb-badge spell">${escapeHtml(String(levelSet))}环</span>`
        : '';
      const badge = renderIconBadge({
        id: entry.id,
        icon: entry.icon || '',
        iconTone: entry.iconTone || '',
        name: entry.name,
        category: entry.category,
        spellLevel: entry.spellLevel,
      }, { size: 30, ruleset });
      return `
        <button type="button" class="rpg-cb-item${activeClass}" data-cb-item-pack="${escapeHtml(entry.packId)}" data-cb-item-id="${escapeHtml(entry.id)}">
          <div style="display:flex;align-items:center;gap:8px;width:100%;">
            ${badge}
            <div style="display:flex;flex-direction:column;gap:3px;flex:1;min-width:0;">
              <div class="rpg-cb-item-top">
                <span class="rpg-cb-item-name">${escapeHtml(entry.name)}</span>
                <span class="rpg-cb-badges">
                  ${spellBadge}
                  <span class="rpg-cb-badge">${escapeHtml(spellModeNames[entry.spellMode] || catLabel)}</span>
                </span>
              </div>
              ${entry.summary ? `<div class="rpg-cb-item-summary">${escapeHtml(entry.summary)}</div>` : ''}
            </div>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderDetail() {
    if (!activeDetail) {
      detailEl.innerHTML = '<div class="rpg-cb-detail-empty">从左侧选择一个条目查看完整效果与判定公式</div>';
      syncActionButtons();
      return;
    }
    detailEl.innerHTML = renderItemDetailsHtml(activeDetail, {
      unit: resolveActiveDistanceUnit(api), spell: api.actions?.quickSpell?.(activeDetail.item),
      supportsCards: Boolean(ruleset?.actor?.cardLibrary || activeDetail.source === 'ruleset'), ruleset,
    });
    syncActionButtons();
  }

  detailEl.addEventListener('click', async event => {
    const record = activeDetail;
    if (!event.target.closest?.('[data-cb-card-detail]') || !record || !current(api)) return;
    const { openCardDetail } = await import('./cards/detail.js');
    if (activeDetail !== record || !current(api) || root.hidden) return;
    const target = resolveSelectedActorContext(api);
    const control = !api.multiplayer?.getStatus?.()?.connected || isUserGm(api) ||
      (target?.token ? api.multiplayer.canControlToken?.(target.token.id) : target?.actorId === api.multiplayer.getStatus()?.session?.defaultActorId);
    const actor = control && !target?.actor?.audienceRestricted && !target?.token?.audienceRestricted &&
      !target?.token?.publicHealthBand ? target?.actor : null;
    openCardDetail(documentNode, { api, ruleset, actor, collection: record.category,
      item: record.item, source: record.packName || record.packId, unit: resolveActiveDistanceUnit(api),
      worldSettings: readRuntimeState(api).preferences?.worldV2?.settings });
  });

  async function loadPacks() {
    const rulesetId = currentRulesetId();
    rulesetBadge.textContent = api.ruleset?.title || rulesetId;
    try {
      const res = await readCatalog(`/api/compendiums?rulesetId=${encodeURIComponent(rulesetId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!current(api)) return;
      offlineFallback = false;
      fallbackItemsCache = ruleset?.ui?.layout ? buildFallbackLocalItems(api) : [];
      packs = Array.isArray(data.packs) ? data.packs : [];
      renderPackOptions();
    } catch {
      if (!current(api)) return;
      offlineFallback = true;
      fallbackItemsCache = buildFallbackLocalItems(api);
      const map = new Map();
      for (const entry of fallbackItemsCache) {
        const curr = map.get(entry.packId) || {
          packId: entry.packId,
          rulesetId,
          name: entry.packName,
          category: 'mixed',
          count: 0,
          source: 'builtin',
          readonly: true,
          hasSpellLevels: false,
        };
        curr.count += 1;
        if (entry.spellLevel !== null) curr.hasSpellLevels = true;
        map.set(entry.packId, curr);
      }
      packs = [...map.values()];
      renderPackOptions();
      setStatus('当前为离线本地模式，已加载内置规则合集');
    }
  }

  function renderGroups(categoryIndex = {}) {
    const groups = Object.entries(categoryIndex[selectedCategory]?.groups || {});
    groupSelect.hidden = selectedCategory === 'all' || (!groups.length && !selectedGroup);
    if (selectedGroup && !groups.some(([key]) => key === selectedGroup)) groups.push([selectedGroup, 0]);
    groupSelect.innerHTML = '<option value="">全部子类</option>' + groups.map(([key, count]) =>
      `<option value="${escapeHtml(key)}">${escapeHtml(key)}（${Number(count)}）</option>`).join('');
    groupSelect.value = selectedGroup;
  }

  async function loadSearch({ resetOffset = false, keepSelection = false } = {}) {
    if (searchTimer) windowNode.clearTimeout(searchTimer);
    searchTimer = null;
    encounterFilters.hidden = selectedCategory !== 'monsters' || offlineFallback;
    const generation = ++searchGeneration;
    if (!keepSelection) {
      selectedKey = '';
      activeDetail = null;
      renderDetail();
    }
    if (resetOffset) offset = 0;
    const rulesetId = currentRulesetId();
    const hasFilter = ruleset?.ui?.layout && (selectedGroup || [...root.querySelectorAll('[data-cb-filter],[data-encounter-filter]')]
      .some(field => !field.closest('[hidden]') && field.value));
    const native = selectedPackId || selectedSpellLevel || hasFilter ? [] : nativeEntries(ruleset, selectedCategory, searchQuery);
    if (offlineFallback || !hasFilter) {
      const q = searchQuery.trim().toLocaleLowerCase();
      const filtered = fallbackItemsCache.filter(entry => {
        if (selectedPackId && entry.packId !== selectedPackId) return false;
        if (selectedCategory !== 'all') {
          if (selectedCategory === 'actors_monsters') {
            if (entry.category !== 'actors' && entry.category !== 'monsters') return false;
          } else if (entry.category !== selectedCategory) return false;
        }
        if (selectedSpellLevel !== '' && String(entry.spellLevel) !== selectedSpellLevel) return false;
        if (q && !`${entry.name} ${entry.id} ${entry.summary}`.toLocaleLowerCase().includes(q)) return false;
        return true;
      });
      native.push(...filtered);
    }
    const hasSpells = fallbackItemsCache.some(e => e.spellLevel !== null);
    if (offlineFallback || ['skills','passives'].includes(selectedCategory)) {
      selectedGroup = '';
      renderGroups();
      spellLevelsBar.hidden = !hasSpells || !['spells', 'all'].includes(selectedCategory);
      total = native.length;
      items = native.slice(offset, offset + PAGE_SIZE);
      renderList();
      return;
    }

    const params = new URLSearchParams({
      rulesetId,
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (selectedPackId) params.set('packId', selectedPackId);
    if (selectedCategory !== 'all') params.set('includeIndex', '1');
    if (selectedGroup) params.set('group', selectedGroup);
    if (!encounterFilters.hidden) {
      for (const select of encounterFilters.querySelectorAll('[data-encounter-filter]')) {
        if (select.value) params.set(select.dataset.encounterFilter, select.value);
      }
    }
    if (selectedCategory && selectedCategory !== 'all') params.set('category', selectedCategory);
    if (selectedSpellLevel !== '') params.set('spellLevel', selectedSpellLevel);
    for (const filter of spellLevelsBar.querySelectorAll('[data-cb-filter]')) {
      if (filter.value) params.set(filter.dataset.cbFilter, filter.value);
    }
    if (searchQuery.trim()) params.set('q', searchQuery.trim());

    try {
      const res = await readCatalog(`/api/compendiums/search?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (generation !== searchGeneration || !current(api)) return;
      renderGroups(data.categoryIndex);
      const remoteCount = Number(data.total) || 0;
      total = remoteCount + native.length;
      items = Array.isArray(data.items) ? data.items : [];
      if (offset + PAGE_SIZE > remoteCount) {
        items.push(...native.slice(Math.max(0,offset - remoteCount), offset + PAGE_SIZE - remoteCount));
      }
      const anyPackHasSpells = hasSpells || packs.some(p => p.hasSpellLevels) || data.hasSpellLevels === true;
      spellLevelsBar.hidden = !anyPackHasSpells || !['spells', 'all'].includes(selectedCategory);
      renderList();
    } catch (error) {
      if (generation === searchGeneration) setStatus(`检索合集失败：${error?.message || error}`);
    }
  }

  async function selectItem(packId, itemId) {
    const key = itemKey(packId,itemId);
    selectedKey = key;
    activeDetail = null;
    syncActionButtons();
    renderList();
    const local = items.find(e => e.packId === packId && e.id === itemId);
    if (offlineFallback || local?.source === 'ruleset') {
      const found = local;
      activeDetail = found ? { ...found, rulesetId: currentRulesetId() } : null;
      renderDetail();
      return;
    }
    const rulesetId = currentRulesetId();
    detailEl.innerHTML = '<div class="rpg-cb-detail-empty">正在读取条目详情…</div>';
    try {
      const url = `/api/compendiums/item/${encodeURIComponent(packId)}/${encodeURIComponent(itemId)}?rulesetId=${encodeURIComponent(rulesetId)}`;
      const res = await readCatalog(url);
      const data = await res.json().catch(() => ({}));
      if (selectedKey !== key || !current(api)) return;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      }
      activeDetail = data;
      renderDetail();
    } catch (error) {
      if (selectedKey !== key || !current(api)) return;
      activeDetail = null;
      detailEl.innerHTML = `<div class="rpg-cb-detail-empty">读取条目失败：${escapeHtml(error?.message || String(error))}</div>`;
      syncActionButtons();
    }
  }

  async function handleGrantToSelectedActor() {
    if (!activeDetail?.item || !current(api)) return;
    const target = resolveSelectedActorContext(api);
    if (!target) {
      setStatus('请先在地图上选中一个可控制的棋子（或确认已分配默认角色）');
      api.showToast?.('请先选中一个角色棋子', 'info');
      return;
    }
    const gm = isUserGm(api);
    const mpConnected = api.multiplayer?.getStatus?.()?.connected === true;
    const editMode = api.world?.get?.()?.settings?.playerSheetEditMode || 'approval';
    const itemClone = structuredClone(activeDetail.item);
    const cat = activeDetail.category;

    try {
      const selection = bindingSelect && !bindingSelect.hidden && bindingSelect.value ? { [bindingSelect.name]: bindingSelect.value } : {};
      const grant = target.actor && api.ruleset?.actor?.ruleCards?.grant?.(target.actor, cat, itemClone, selection);
      if (grant && !grant.changed) {
        setStatus('角色已持有相同规则，未重复添加');
        api.showToast?.('已有相同规则', 'info');
        return;
      }
      if (!grant && (cat === 'spells' || cat === 'actions')) {
        const payload = target.synthetic
          ? { actorId: target.actorId, tokenId: target.token.id, sceneId: target.sceneId, action: itemClone }
          : { actorId: target.actorId, action: itemClone };
        if (mpConnected && !gm && editMode === 'approval' && typeof api.multiplayer?.requestActorEdit === 'function') {
          await api.multiplayer.requestActorEdit({
            actorId: target.actorId,
            ...(target.token ? { tokenId: target.token.id } : {}),
            patch: { operations: [{ type: 'action.upsert', action: itemClone }] },
            summaryLines: [`从合集添加${cat === 'spells' ? '法术' : '动作'}：${activeDetail.name}`],
          });
          setStatus(`已向 GM 提交审批：将「${activeDetail.name}」添加到角色`);
          api.showToast?.(`已提交审批：添加「${activeDetail.name}」`, 'info');
          return;
        }
        await api.world.performOperations([{ type: 'actor.action.upsert', payload }], { source: 'compendium-browser:grant-action' });
        setStatus(`已将「${activeDetail.name}」复制到选中角色`);
        api.showToast?.(`已复制「${activeDetail.name}」到选中角色`, 'success');
        syncActionButtons();
        return true;
      }

      const op = grant ? grant.operation : cat === 'items'
        ? { type: 'item.upsert', item: itemClone, grant: true }
        : { type: 'feature.upsert', feature: itemClone };
      const label = grant ? '规则卡' : cat === 'items' ? '物品' : '专长/特性';

      if (mpConnected && !gm && typeof api.multiplayer?.requestActorEdit === 'function') {
        await api.multiplayer.requestActorEdit({
          actorId: target.actorId,
          ...(target.token ? { tokenId: target.token.id } : {}),
          patch: { operations: [op] },
          summaryLines: [`从合集添加${label}：${activeDetail.name}`],
        });
        const msg = editMode === 'direct'
          ? `已将${label}「${activeDetail.name}」添加到选中角色`
          : `已向 GM 提交审批：添加${label}「${activeDetail.name}」`;
        setStatus(msg);
        api.showToast?.(msg, 'success');
        return;
      }

      const payload = target.synthetic
        ? { actorId: target.actorId, tokenId: target.token.id, sceneId: target.sceneId, operation: op }
        : { actorId: target.actorId, operation: op };
      await api.world.performOperations([{ type: 'actor.runtime.perform', payload }], { source: `compendium-browser:grant-${cat}` });
      const note = grant?.rows[0]?.notes?.join(' · ');
      setStatus(`已将${label}「${activeDetail.name}」复制到选中角色` + (note ? ' · ' + note : ''));
      api.showToast?.(`已复制「${activeDetail.name}」到选中角色`, 'success');
    } catch (error) {
      setStatus(`复制到选中角色失败：${error?.message || error}`);
      api.showToast?.(`复制失败：${error?.message || error}`, 'error');
    }
  }

  async function handleCopyJsonTemplate() {
    if (!activeDetail?.item || !current(api)) return;
    try {
      const jsonText = JSON.stringify(activeDetail.item, null, 2);
      await copyTextToClipboard(documentNode, windowNode, jsonText);
      setStatus(`已复制「${activeDetail.name}」的标准 JSON 模板到剪贴板`);
      api.showToast?.('已复制 JSON 模板到剪贴板', 'success');
    } catch (error) {
      setStatus(`复制 JSON 失败：${error?.message || error}`);
    }
  }

  async function handleImportToWorld() {
    if (!activeDetail?.item || !current(api)) return;
    if (!isUserGm(api)) {
      setStatus('仅 GM 可导入至当前世界');
      return;
    }
    const cat = activeDetail.category;
    try {
      if (cat === 'spells' || cat === 'actions') {
        await api.world.performOperations([{
          type: 'world.action.upsert',
          payload: { action: structuredClone(activeDetail.item) },
        }], { source: 'compendium-browser:world-action-import' });
        setStatus(`已将「${activeDetail.name}」加入当前世界共享技能库`);
        api.showToast?.(`已加入世界共享库：${activeDetail.name}`, 'success');
        return;
      }
      if (cat === 'actors' || cat === 'monsters') {
        const templates = api.ruleset.actor?.templates;
        const imported = offlineFallback && templates?.createFromPreset
          ? templates.createFromPreset(activeDetail.id)
          : createActorFromCompendium(activeDetail.item, { ruleset: api.ruleset, type: cat === 'actors' ? 'pc' : 'monster' });
        await api.world.performOperations([{
          type: 'actor.upsert',
          payload: { actor: imported },
        }], { source: 'compendium-browser:world-actor-import' });
        setStatus(`已将「${activeDetail.name}」导入至当前世界角色列表`);
        api.showToast?.(`已导入角色：${activeDetail.name}`, 'success');
      }
    } catch (error) {
      setStatus(`导入至当前世界失败：${error?.message || error}`);
      api.showToast?.(`导入失败：${error?.message || error}`, 'error');
    }
  }

  async function handleCastNow() {
    if (!activeDetail?.item || !current(api) || castNowBtn.hidden || !allowsActionUi(ruleset,activeDetail.item)) return;
    const spell = api.actions?.quickSpell?.(activeDetail.item);
    if (!isUserGm(api) && !spell) {
      setStatus('仅 GM 可从合集直接施放');
      return;
    }
    const target = resolveSelectedActorContext(api);
    if (!target?.token || !target?.actor) {
      setStatus('请先在地图上选中一个施法者棋子后再点击「直接施放」');
      api.showToast?.('请先在地图上选中施法者棋子', 'info');
      return;
    }
    const action = structuredClone(activeDetail.item);
    if (spell) {
      if (!isUserGm(api) && !api.multiplayer?.canControlToken?.(target.token.id)) return;
      castNowBtn.disabled = true;
      try {
        if (!target.actor.system?.actions?.some(a => a.id === action.id) && !await handleGrantToSelectedActor()) return;
        if (activeDetail?.item?.id !== action.id || root.hidden || !current(api)) return;
        if (api.actions.beginCast({ action, casterTokenId: target.token.id, casterActorId: target.actor.id })) close();
      } finally { castNowBtn.disabled = false; }
      return;
    }
    const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
    openCastDialog({
      api, documentNode,
      action,
      casterActor: target.actor,
      casterToken: target.token,
      selectedTargetIds: selectedIds,
      ruleset: api.ruleset,
      worldSettings: api.getState?.()?.preferences?.worldV2?.settings || null,
      isGm: true,
      bypassIfPreferred: true,
      onAim: opts => {
        close();
        api.actions?.beginCast?.({
          action,
          casterTokenId: target.token.id,
          casterActorId: target.actor.id,
          ...opts,
        });
      },
      onCastNow: opts => {
        close();
        void api.actions?.castImmediate?.({
          action,
          casterTokenId: target.token.id,
          casterActorId: target.actor.id,
          ...opts,
        });
      },
    });
  }

  async function handleExportCurrentPack() {
    const rulesetId = currentRulesetId();
    const local = selectedPackId ? packs.find(p => p.packId === selectedPackId)?.source === 'local'
      : activeDetail ? activeDetail.source === 'local' : items.some(entry => entry.source === 'local');
    if (local && windowNode.confirm?.('这次导出含本机规则书内容，可能包括个人译文。确认保存到本机？') !== true) return;
    try {
      if (selectedPackId && !offlineFallback) {
        const res = await readCatalog(`/api/compendiums/pack/${encodeURIComponent(rulesetId)}/${encodeURIComponent(selectedPackId)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const packJson = await res.json();
        if (!current(api)) return;
        downloadJson(documentNode, windowNode, `${selectedPackId}.json`, packJson);
        setStatus(`已导出合集包「${packJson.name || selectedPackId}」`);
        return;
      }
      const packJson = exportCompendiumPackJson({
        rulesetId,
        category: selectedCategory === 'all' || selectedCategory === 'actors_monsters' ? 'mixed' : selectedCategory,
        packId: selectedPackId || `${rulesetId}-compendium-export`,
        name: `${api.ruleset?.title || rulesetId} 合集导出包`,
        version: '1.0.0',
        items: activeDetail?.item ? [activeDetail.item] : items.map(e => ({ id: e.id, name: e.name, category: e.category, description: e.summary })),
      });
      downloadJson(documentNode, windowNode, `${packJson.packId}.json`, packJson);
      setStatus(`已导出当前视图合集（${packJson.items.length} 项）`);
    } catch (error) {
      setStatus(`导出合集包失败：${error?.message || error}`);
    }
  }

  async function handleDeleteUserPack() {
    const selectedPack = packs.find(p => p.packId === selectedPackId && p.source === 'user');
    if (!selectedPack || !isUserGm(api)) return;
    if (windowNode.confirm?.(`确定删除外置合集包「${selectedPack.name}」吗？（不会影响内置基线包）`) !== true) return;
    try {
      const rulesetId = currentRulesetId();
      const res = await requestCatalog(`/api/compendiums/${encodeURIComponent(rulesetId)}/${encodeURIComponent(selectedPack.packId)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      selectedPackId = '';
      activeDetail = null;
      selectedKey = '';
      selectedGroup = '';
      await loadPacks();
      api.emit?.('compendium:packs-change');
      await loadSearch({ resetOffset: true });
      renderDetail();
      setStatus(`已删除外置合集包「${selectedPack.name}」`);
    } catch (error) {
      setStatus(`删除外置合集包失败：${error?.message || error}`);
    }
  }

  root.querySelector('[data-cb-cards]')?.addEventListener('click', () => openCards(api, documentNode));

  // Event bindings
  root.querySelector('[data-cb-close]')?.addEventListener('click', close);
  importPackBtn.addEventListener('click', () => {
    if (!isUserGm(api)) return;
    fileInput.value = '';
    fileInput.click();
  });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      if (file.size > 8 * 1024 * 1024) {
        setStatus('导入失败：合集包体积超过 8 MB 上限');
        return;
      }
      const text = await file.text();
      if (!current(api) || root.hidden || !isUserGm(api)) return;
      if (api.ruleset?.actor?.cardLibrary && isCardSource(text)) {
        await openCards(api, documentNode, text);
        return;
      }
      const parsed = parseCompendiumPackJson(text, currentRulesetId());
      if (!parsed.ok) {
        setStatus(`导入校验失败：${parsed.error}`);
        api.showToast?.(parsed.error, 'error');
        return;
      }
      const res = await requestCatalog(`/api/compendiums/import?rulesetId=${encodeURIComponent(currentRulesetId())}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: text,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
      }
      selectedGroup = '';
      await loadPacks();
      api.emit?.('compendium:packs-change');
      selectedPackId = data.pack?.packId || '';
      packSelect.value = selectedPackId;
      syncPermissions();
      await loadSearch({ resetOffset: true });
      setStatus(`已持久化导入外置合集包「${data.pack?.name || parsed.name}」（共 ${data.pack?.count ?? parsed.items.length} 条），新建同规则世界可直接复用`);
      api.showToast?.(`已导入合集包「${data.pack?.name || parsed.name}」`, 'success');
    } catch (error) {
      setStatus(`导入合集包失败：${error?.message || error}`);
      api.showToast?.(`导入失败：${error?.message || error}`, 'error');
    }
  });
  exportPackBtn.addEventListener('click', () => void handleExportCurrentPack());
  deletePackBtn.addEventListener('click', () => void handleDeleteUserPack());

  groupSelect.addEventListener('change', () => {
    selectedGroup = groupSelect.value;
    void loadSearch({ resetOffset: true });
  });
  packSelect.addEventListener('change', () => {
    selectedGroup = '';
    selectedPackId = packSelect.value;
    syncPermissions();
    void loadSearch({ resetOffset: true });
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    ++searchGeneration;
    if (searchTimer) windowNode.clearTimeout(searchTimer);
    searchTimer = windowNode.setTimeout(() => void loadSearch({ resetOffset:true, keepSelection:true }), 140);
  });

  categoryBar?.addEventListener('click', event => {
    const btn = event.target.closest('[data-cb-category]');
    if (!btn) return;
    selectedCategory = btn.dataset.cbCategory || 'all';
    selectedGroup = '';
    renderGroups();
    if (selectedCategory !== 'spells') {
      selectedSpellLevel = '';
      for (const filter of spellLevelsBar.querySelectorAll('[data-cb-filter]')) filter.value = '';
      for (const pill of spellLevelsBar.querySelectorAll('[data-cb-spell-level]')) pill.classList.toggle('active', !pill.dataset.cbSpellLevel);
    }
    for (const tab of categoryBar.querySelectorAll('[data-cb-category]')) {
      const active = tab === btn;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
    }
    void loadSearch({ resetOffset: true });
  });

  spellLevelsBar?.addEventListener('change', () => void loadSearch({ resetOffset: true }));
  spellLevelsBar?.addEventListener('click', event => {
    const btn = event.target.closest('[data-cb-spell-level]');
    if (!btn) return;
    selectedSpellLevel = btn.dataset.cbSpellLevel ?? '';
    for (const pill of spellLevelsBar.querySelectorAll('[data-cb-spell-level]')) {
      pill.classList.toggle('active', pill === btn);
    }
    void loadSearch({ resetOffset: true });
  });

  listEl.addEventListener('click', event => {
    const row = event.target.closest('[data-cb-item-id]');
    if (!row) return;
    void selectItem(row.dataset.cbItemPack || '', row.dataset.cbItemId || '');
  });

  prevBtn.addEventListener('click', () => {
    if (offset <= 0) return;
    offset = Math.max(0, offset - PAGE_SIZE);
    void loadSearch({ resetOffset: false });
  });

  nextBtn.addEventListener('click', () => {
    if (offset + PAGE_SIZE >= total) return;
    offset += PAGE_SIZE;
    void loadSearch({ resetOffset: false });
  });

  grantBtn.addEventListener('click', () => void handleGrantToSelectedActor());
  copyJsonBtn.addEventListener('click', () => void handleCopyJsonTemplate());
  importWorldBtn.addEventListener('click', () => void handleImportToWorld());
  castNowBtn.addEventListener('click', () => handleCastNow());

  async function open(filter) {
    if (filter && tabs.some(tab => tab.id === filter.category)) {
      if (searchTimer) windowNode.clearTimeout(searchTimer);
      selectedCategory = filter.category;
      selectedGroup = '';
      selectedPackId = '';
      selectedSpellLevel = '';
      searchInput.value = searchQuery = String(filter.query || '');
      for (const select of root.querySelectorAll('[data-cb-filter],[data-encounter-filter]')) select.value = '';
      for (const pill of spellLevelsBar.querySelectorAll('[data-cb-spell-level]')) pill.classList.toggle('active', !pill.dataset.cbSpellLevel);
      for (const tab of categoryBar.querySelectorAll('[data-cb-category]')) {
        const active = tab.dataset.cbCategory === selectedCategory;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
      }
      renderGroups();
    }
    positionCenter();
    root.hidden = false;
    syncPermissions();
    setStatus('正在加载合集库…');
    const opening = ++searchGeneration;
    await loadPacks();
    if (root.hidden || !current(api)) return;
    await loadSearch({ resetOffset:true, keepSelection:opening !== searchGeneration });
    setStatus('就绪');
    searchInput.focus?.();
  }

  function close() {
    if (searchTimer) windowNode.clearTimeout(searchTimer);
    ++searchGeneration;
    root.hidden = true;
  }

  function destroy() {
    if (abort.signal.aborted) return;
    close();
    abort.abort();
    if (typeof off === 'function') off();
    if (controllersByDocument.get(documentNode)?.element === root) controllersByDocument.delete(documentNode);
    activeDetail = null;
    encounter.destroy();
    documentNode.removeEventListener('pointermove', onPointerMove);
    documentNode.removeEventListener('pointerup', onPointerUp);
    documentNode.removeEventListener('pointercancel', onPointerUp);
    documentNode.removeEventListener('keydown', onKeyDown);
    root.remove();
  }

  const off = api.on?.('app:destroy', destroy);

  return { open, close, destroy, current, element: root };
}

async function openCards(api, doc, input) {
  const { ruleset } = api;
  let disposed = false;
  const off = api.on?.('app:destroy', () => { disposed = true; });
  try {
    const { openRuleCardBrowser } = await import('./cards/browser.js');
    if (disposed || ruleset !== api.ruleset) return;
    return openRuleCardBrowser({ api, documentNode:doc, input, gm:() => isUserGm(api), target:() => resolveSelectedActorContext(api) });
  } finally { if (typeof off === 'function') off(); }
}

export async function openCompendiumBrowser(api, filter) {
  const mapElement = api.map.getContainer();
  const documentNode = mapElement.ownerDocument || document;
  let controller = controllersByDocument.get(documentNode);
  if (controller && !controller.current(api)) {
    controller.destroy();
    controller = null;
  }
  if (filter?.category === 'cards' && api.ruleset?.actor?.cardLibrary) return openCards(api,documentNode,filter.input);
  if (!controller) {
    controller = createCompendiumBrowser(api);
    controllersByDocument.set(documentNode, controller);
  }
  await controller.open(filter);
  return controller;
}
