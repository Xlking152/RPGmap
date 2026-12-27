import { escapeHtml } from '../html.js';
import { settlementLabels } from '../../rule-cards/presentation.js';
import { careerDetails } from '../career-details.js';
import { formatDistance } from '../../measurement/units.js';
import { artwork } from './view.js';
import { folderSpec, modeNames as spellModeNames } from './directory.js';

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

export function renderItemDetailsHtml(record, { unit, spell, supportsCards, ruleset }) {
  const item = record.item || {};
  const categoryLabel = folderSpec(record.folder,ruleset).label;
  const spellTag = !item.spellLevels && record.spellLevel !== null && record.spellLevel !== undefined
    ? `<span class="rpg-cb-badge spell">${escapeHtml(String(record.spellLevel))} 环</span>`
    : '';
  const sourceTag = record.source === 'ruleset' ? '<span class="rpg-cb-badge">随规则提供</span>' : record.source === 'user'
    ? '<span class="rpg-cb-badge user">外置用户包</span>'
    : record.source === 'world' ? '<span class="rpg-cb-badge">世界共享</span>'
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

  const detailBadge = artwork(record,ruleset,52,true);

  return `
    <div class="rpg-cb-detail-head">
      ${detailBadge}
      <div style="display:flex;flex-direction:column;gap:6px;min-width:0;flex:1;">
        <h3 class="rpg-cb-detail-title">${escapeHtml(record.name || item.name || record.id)}</h3>
        ${item.englishName ? `<small>${escapeHtml(item.englishName)}</small>` : ''}
        <div class="rpg-cb-detail-meta">
          <span class="rpg-cb-badge">${escapeHtml(categoryLabel)}</span>
          ${spellTag}
          ${supportsCards && ['actions','features','spells','skills','passives'].includes(record.category) ? '<button type="button" class="rpg-cb-btn" data-cb-card-detail>规则卡详情</button>' : ''}
          ${sourceTag}
          <details><summary>来源与编号</summary>${escapeHtml(record.packName || record.packId)}<br><code>${escapeHtml(record.id)}</code></details>
        </div>
      </div>
    </div>
    <div class="rpg-cb-section">
      <h4>条目说明</h4>
      <p class="rpg-cb-desc">${escapeHtml(desc)}</p>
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
