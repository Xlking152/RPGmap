import { escapeHtml as escapeEntityHtml } from '../../ui/html.js';

const SIZE_OPTIONS = [
  ['fine', '超微型'], ['diminutive', '微型'], ['tiny', '超小型'], ['small', '小型'],
  ['medium', '中型'], ['large', '大型'], ['huge', '超大型'], ['gargantuan', '巨型'], ['colossal', '超巨型'],
];

function buildAcTooltip(derived, ui, signed) {
  const def = derived?.defense || {};
  const lines = [`总 AC：${def.ac ?? 10}（接触 ${def.touchAc ?? 10} / 措手不及 ${def.flatFootedAc ?? 10}）`];
  const calc = def.calculations?.ac;
  const applied = Array.isArray(calc?.sources)
    ? calc.sources.filter(item => item && item.applied !== false)
    : (Array.isArray(calc?.applied) ? calc.applied : []);
  if (applied.length) {
    for (const item of applied) {
      const val = Number(item?.value ?? item?.delta ?? 0);
      if (!val && item?.mode !== 'set') continue;
      const src = item.sourceLabel || item.label || item.source || '加值';
      const typeName = item.bonusType ? `（${ui.bonusLabelMap[item.bonusType] || item.bonusType}）` : '';
      lines.push(`${src} ${item.mode === 'set' ? `=${val}` : signed(val)}${typeName}`);
    }
    const suppressed = Array.isArray(calc?.superseded)
      ? calc.superseded
      : (Array.isArray(calc?.suppressed) ? calc.suppressed : []);
    if (suppressed.length) {
      lines.push(`同类不叠加已忽略 ${suppressed.length} 项`);
    }
  }
  return lines.join('\n');
}

function identityPills({ actor, identity, derived }) {
  const pills = [];
  if (identity.race) pills.push(identity.race);
  const classes = Array.isArray(derived?.classes) && derived.classes.length
    ? derived.classes.map(c => `${c.name} ${c.level}`).join(' / ')
    : (identity.className ? `${identity.className}${identity.level ? ` Lv.${identity.level}` : ''}` : (identity.level ? `Lv.${identity.level}` : ''));
  if (classes) pills.push(classes);
  if (identity.cr !== undefined && identity.cr !== null && String(identity.cr) !== '' && actor?.type !== 'pc') {
    pills.push(`CR ${identity.cr}`);
  }
  const sizeLabel = SIZE_OPTIONS.find(([k]) => k === (identity.size || 'medium'))?.[1] || identity.size || '中型';
  pills.push(sizeLabel);
  return pills;
}

function badges({ derived, ui, unit }, { signed, encodeEntityData, formatSpeedText }) {
  const acVal = derived?.defense?.ac ?? 10;
  const initVal = derived?.combat?.initiative ?? 0;
  const speedFeet = derived?.combat?.speedFeet ?? 30;
  const initRoll = { expression: initVal === 0 ? '1d20' : `1d20${signed(initVal)}`, label: '先攻检定', kind: 'initiative' };
  return `<div class="sheet-hero-triad">
    <div class="sheet-triad-badge" title="${escapeEntityHtml(buildAcTooltip(derived, ui, signed))}">
      <small>AC</small>
      <strong>${acVal}</strong>
    </div>
    <button type="button" class="sheet-triad-badge interactive" data-sheet-roll="${encodeEntityData(initRoll)}" title="点击掷先攻">
      <small>先攻</small>
      <strong>${signed(initVal)}</strong>
    </button>
    <div class="sheet-triad-badge" title="基础移动速度">
      <small>速度</small>
      <strong>${escapeEntityHtml(formatSpeedText(speedFeet, unit))}</strong>
    </div>
  </div>`;
}

function saves({ actor, derived, editable }, { signed, encodeEntityData }) {
  const saves = derived?.saves || { fort: 0, ref: 0, will: 0 };
  const saveDefs = [
    { key: 'fort', label: '强韧 Fort', val: saves.fort ?? 0, base: actor?.system?.saves?.fort ?? 0 },
    { key: 'ref', label: '反射 Ref', val: saves.ref ?? 0, base: actor?.system?.saves?.ref ?? 0 },
    { key: 'will', label: '意志 Will', val: saves.will ?? 0, base: actor?.system?.saves?.will ?? 0 },
  ];
  return `<section class="sheet-panel-card">
    <div class="sheet-card-head"><h3>豁免检定</h3><small>点击一键掷骰</small></div>
    <div class="sheet-saves-triad">${saveDefs.map(s => {
      const expr = s.val === 0 ? '1d20' : `1d20${signed(s.val)}`;
      return `<div class="sheet-save-box">
        <button type="button" class="sheet-save-roll" data-sheet-roll="${encodeEntityData({ expression: expr, label: `${s.label}豁免`, kind: 'save', save: s.key })}">
          <small>${escapeEntityHtml(s.label)}</small>
          <strong>${signed(s.val)}</strong>
        </button>
        ${editable ? `<label class="sheet-inline-mini">基础<input type="number" min="-20" max="50" value="${s.base}" data-sheet-edit-field="saves.${s.key}"></label>` : ''}
      </div>`;
    }).join('')}</div>
  </section>`;
}

function combat({ actor, derived, ui, unit, editable }, { signed, encodeEntityData, formatSpeedText, parseResistanceEntries }) {
  const def = derived?.defense || {};
  const cbt = derived?.combat || {};
  const sys = actor?.system || {};
  const identity = sys.identity || {};
  const rawDef = sys.defense || {};
  const rawCbt = sys.combat || {};
  const rawHealth = sys.health || {};
  const metrics = [
    ['BAB', signed(cbt.bab ?? 0)],
    ['近战攻击', signed(cbt.meleeAttack ?? 0), { expression: `1d20${signed(cbt.meleeAttack ?? 0)}`, label: '近战攻击', kind: 'attack' }],
    ['远程攻击', signed(cbt.rangedAttack ?? 0), { expression: `1d20${signed(cbt.rangedAttack ?? 0)}`, label: '远程攻击', kind: 'attack' }],
    ['CMB', signed(cbt.cmb ?? 0), { expression: `1d20${signed(cbt.cmb ?? 0)}`, label: '战技检定 (CMB)', kind: 'cmb' }],
    ['CMD', String(cbt.cmd ?? 10)],
    ['接触 AC', String(def.touchAc ?? 10)],
    ['措手不及 AC', String(def.flatFootedAc ?? 10)],
    ['触及', formatSpeedText(cbt.reachFeet ?? 5, unit)],
  ];
  const resistEntries = parseResistanceEntries(def.resistances ?? rawDef.resistances, ui.resistanceOptions);
  const extras = [
    def.dr ? `DR ${def.dr}` : '',
    def.sr ? `SR ${def.sr}` : '',
    ...resistEntries.map(r => `${r.label}抗力 ${r.value}`),
  ].filter(Boolean);
  const combatMetricsHtml = `<div class="sheet-metric-grid">${metrics.map(([lbl, val, roll]) => roll
    ? `<button type="button" class="sheet-metric-cell interactive" data-sheet-roll="${encodeEntityData(roll)}"><small>${escapeEntityHtml(lbl)}</small><strong>${escapeEntityHtml(val)}</strong></button>`
    : `<div class="sheet-metric-cell"><small>${escapeEntityHtml(lbl)}</small><strong>${escapeEntityHtml(val)}</strong></div>`).join('')}</div>
    ${extras.length ? `<div class="sheet-defense-extras">${extras.map(x => `<span class="sheet-meta-pill">${escapeEntityHtml(x)}</span>`).join('')}</div>` : ''}`;

  const rawResistEntries = parseResistanceEntries(rawDef.resistances, ui.resistanceOptions);
  const resistEditorHtml = ui.showResistances && ui.resistanceOptions.length ? `<div class="span-2" data-sheet-resist-editor style="grid-column: span 3;">
    <span style="display:block;font-size:11px;color:var(--ui-muted);margin-bottom:4px;">能量抗力</span>
    <div class="sheet-resist-pills">${rawResistEntries.length ? rawResistEntries.map(r => `<span class="sheet-resist-pill" data-resist-pill="${r.key}">${escapeEntityHtml(r.label)} ${r.value} <button type="button" data-sheet-resist-remove="${r.key}" aria-label="移除${escapeEntityHtml(r.label)}抗力">×</button></span>`).join('') : '<small class="sheet-muted">暂无能量抗力</small>'}</div>
    <div class="sheet-resist-editor-row">
      <select data-sheet-resist-type aria-label="抗力类型">${ui.resistanceOptions.map(([k, lbl]) => `<option value="${k}">${lbl}</option>`).join('')}</select>
      <input type="number" min="0" max="999" value="5" data-sheet-resist-value aria-label="抗力数值" placeholder="数值">
      <button type="button" class="small-button" data-sheet-resist-add>+ 添加</button>
    </div>
  </div>` : '';

  const editFullGridHtml = editable && ui.showFullEditGrid ? `<div class="sheet-full-edit-grid" data-sheet-edit-only>
    <h4>核心资料与战斗数值编辑</h4>
    <div class="sheet-form-grid">
      <label>种族<input type="text" value="${escapeEntityHtml(identity.race || '')}" data-sheet-edit-field="identity.race"></label>
      <label>生物类型<input type="text" value="${escapeEntityHtml(identity.creatureType || '')}" placeholder="如类人生物、不死生物" data-sheet-edit-field="identity.creatureType"></label>
      <label>能量亲和<select data-sheet-edit-field="identity.negativeAffinity"><option value="false">按类型和种族</option><option value="true"${identity.negativeAffinity === true ? ' selected' : ''}>负能量亲和</option></select></label>
      <label>亚种<input type="text" value="${escapeEntityHtml(identity.subtypes || '')}" placeholder="如邪恶、火系" data-sheet-edit-field="identity.subtypes"></label>
      <label>主职业显示<input type="text" value="${escapeEntityHtml(identity.className || '')}" data-sheet-edit-field="identity.className"></label>
      <label>等级<input type="number" min="1" max="40" value="${Number(identity.level) || 1}" data-sheet-edit-field="identity.level"></label>
      <label>挑战等级 CR<input type="text" value="${escapeEntityHtml(identity.cr ?? '')}" data-sheet-edit-field="identity.cr"></label>
      <label>体型<select data-sheet-edit-field="identity.size">${SIZE_OPTIONS.map(([v, l]) => `<option value="${v}" ${(identity.size || 'medium') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>阵营<input type="text" value="${escapeEntityHtml(identity.alignment || '')}" data-sheet-edit-field="identity.alignment"></label>
      <label>最大生命 HP<input type="number" min="1" max="9999" value="${Number(rawHealth.max) || 10}" data-sheet-edit-field="health.max"></label>
      <label>基础攻击 BAB<input type="number" min="0" max="50" value="${Number(rawCbt.bab) || 0}" data-sheet-edit-field="combat.bab"></label>
      <label>速度 (ft)<input type="number" min="0" max="500" step="5" value="${Number(rawCbt.speedFeet) || 30}" data-sheet-edit-field="combat.speedFeet"></label>
      <label>触及 (ft)<input type="number" min="0" max="100" step="5" value="${Number(rawCbt.reachFeet) || 5}" data-sheet-edit-field="combat.reachFeet"></label>
      <label>先攻杂项<input type="number" min="-30" max="50" value="${Number(rawCbt.miscInitiative) || 0}" data-sheet-edit-field="combat.miscInitiative"></label>
      <label>攻击杂项<input type="number" min="-30" max="50" value="${Number(rawCbt.miscAttack) || 0}" data-sheet-edit-field="combat.miscAttack"></label>
      <label>护甲 AC<input type="number" min="0" max="50" value="${Number(rawDef.armorBonus) || 0}" data-sheet-edit-field="defense.armorBonus"></label>
      <label>盾牌 AC<input type="number" min="0" max="50" value="${Number(rawDef.shieldBonus) || 0}" data-sheet-edit-field="defense.shieldBonus"></label>
      <label>天生 AC<input type="number" min="0" max="50" value="${Number(rawDef.naturalArmorBonus) || 0}" data-sheet-edit-field="defense.naturalArmorBonus"></label>
      <label>偏斜 AC<input type="number" min="0" max="50" value="${Number(rawDef.deflectionBonus) || 0}" data-sheet-edit-field="defense.deflectionBonus"></label>
      <label>闪避 AC<input type="number" min="0" max="50" value="${Number(rawDef.dodgeBonus) || 0}" data-sheet-edit-field="defense.dodgeBonus"></label>
      <label>其他 AC<input type="number" min="-30" max="50" value="${Number(rawDef.miscAcBonus) || 0}" data-sheet-edit-field="defense.miscAcBonus"></label>
      <label>伤害减免 DR<input type="text" value="${escapeEntityHtml(rawDef.dr || '')}" data-sheet-edit-field="defense.dr" placeholder="如 5/寒铁"></label>
      <label>法术抗力 SR<input type="number" min="0" max="99" value="${Number(rawDef.sr) || 0}" data-sheet-edit-field="defense.sr"></label>
      ${resistEditorHtml}
      <label class="span-2">背景与备注<textarea rows="2" data-sheet-edit-field="identity.background">${escapeEntityHtml(identity.background || identity.notes || '')}</textarea></label>
    </div>
  </div>` : '';
  return combatMetricsHtml + '\n' + editFullGridHtml;
}

function senses({ actor, det, editable, runtimeInteractive, unit }, { formatSpeedText }) {
  const rawSenses = actor?.system?.senses || det.senses || {};
  const normalFt = Math.max(0, Math.trunc(Number(rawSenses.normalVisionFeet ?? det.senses?.normalVisionFeet ?? 120) || 0));
  const lowLight = Boolean(rawSenses.lowLightVision ?? det.senses?.lowLightVision);
  const darkFt = Math.max(0, Math.trunc(Number(rawSenses.darkvisionFeet ?? det.senses?.darkvisionFeet ?? 0) || 0));
  const blindsenseFt = Math.max(0, Math.trunc(Number(rawSenses.blindsenseFeet ?? det.senses?.blindsenseFeet ?? 0) || 0));
  const blindsightFt = Math.max(0, Math.trunc(Number(rawSenses.blindsightFeet ?? det.senses?.blindsightFeet ?? 0) || 0));
  const tremorFt = Math.max(0, Math.trunc(Number(rawSenses.tremorsenseFeet ?? det.senses?.tremorsenseFeet ?? 0) || 0));
  const canEditSenses = editable || runtimeInteractive;
  const senseDefs = [
    { key: 'normalVisionFeet', label: '普通视觉', active: normalFt > 0, value: normalFt, defaultVal: 120, hasRange: true },
    { key: 'lowLightVision', label: '微光视觉', active: lowLight, value: lowLight, defaultVal: true, hasRange: false },
    { key: 'darkvisionFeet', label: '黑暗视觉', active: darkFt > 0, value: darkFt, defaultVal: 60, hasRange: true },
    { key: 'blindsenseFeet', label: '盲感', active: blindsenseFt > 0, value: blindsenseFt, defaultVal: 30, hasRange: true },
    { key: 'blindsightFeet', label: '盲视', active: blindsightFt > 0, value: blindsightFt, defaultVal: 30, hasRange: true },
    { key: 'tremorsenseFeet', label: '震颤感知', active: tremorFt > 0, value: tremorFt, defaultVal: 30, hasRange: true },
  ];
  return `<section class="sheet-panel-card" data-sheet-vision-row>
    <div class="sheet-card-head"><h3>视觉与感官</h3><small>${canEditSenses ? '勾选即切换特殊感官并同步地图视野' : '当前角色感官'}</small></div>
    <div class="sheet-vision-row">${senseDefs.map(s => canEditSenses
      ? `<label class="sheet-vision-chip${s.active ? ' active' : ''}" data-vision-field="${s.key}">
          <input type="checkbox" data-sheet-sense-toggle="${s.key}" data-default-val="${s.defaultVal}" ${s.active ? 'checked' : ''}>
          <span>${s.label}</span>
          ${s.hasRange && s.active ? `<input type="number" class="sheet-vision-range" min="0" max="1000" step="5" value="${s.value}" data-sheet-sense-range="${s.key}" aria-label="${s.label}视距"><span>ft</span>` : ''}
        </label>`
      : (s.active ? `<span class="sheet-meta-pill">${s.label}${s.hasRange ? ` ${formatSpeedText(s.value, unit)}` : ''}</span>` : '')).join('')}</div>
  </section>`;
}

function explainSkill(sk, signed) {
  const { classSkill } = sk;
  const ranks = Number(sk.ranks ?? 0), misc = Number(sk.misc ?? 0);
  const byFeature = sk.classSkillSources?.join('、');
  const rules = sk.calculation?.sources?.filter(s => s.applied && s.value)
    .map(s => s.label + ' ' + signed(s.value)).join(' · ');
  return `属性 ${signed(sk.abilityMod ?? 0)} · 等级 ${ranks}${classSkill && ranks > 0 ? ' · 本职 +3' : ''}${misc ? ` · 杂项 ${signed(misc)}` : ''}${byFeature ? ' · 本职来源 ' + byFeature : ''}${rules ? ' · ' + rules : ''}`;
}

function weaponChoices({ actor, ui, editingFeature }) {
  const weapons = new Map([...ui.ruleset.actions.presets, ...(actor.system.actions || [])]
    .filter(action => action.category === 'attack' && action.check?.kind === 'attack' && action.check.defenseStat !== 'cmd')
    .map(action => [action.id, action.name]));
  const unarmed = ui.ruleset.ui?.hud?.defaultUnarmedAction;
  if (unarmed) weapons.set(unarmed.id, unarmed.name);
  for (const item of actor.system.inventory || []) {
    if (item.category === 'weapon') weapons.set(item.actionId || 'weapon:' + item.id, item.name);
  }
  const previous = editingFeature.weaponActionId;
  if (previous && !weapons.has(previous)) weapons.set(previous, '原武器未携带 · ' + previous);
  return [...weapons];
}

function classFields(fd) {
  return {
    hitDie: String(fd.get('hitDie') || 'd8').trim() || 'd8',
    babBonus: Math.trunc(Number(fd.get('babBonus')) || 0),
    fortBonus: Math.trunc(Number(fd.get('fortBonus')) || 0),
    refBonus: Math.trunc(Number(fd.get('refBonus')) || 0),
    willBonus: Math.trunc(Number(fd.get('willBonus')) || 0),
  };
}

function classesSection({ actor, derived, ui, token, features, editable, editingClass }, {
  signed, renderModifierRowsEditor, renderModifierBadges,
}) {
  const classes = Array.isArray(derived?.classes) ? derived.classes : (Array.isArray(actor?.system?.classes) ? actor.system.classes : []);
  const growth = ui.ruleset.progression?.supported && ['pc','npc'].includes(actor?.type);
  const canLevel = growth && ui.ruleset?.presentation?.openLevelUpWizard && (actor.type !== 'npc' || !!token);
  const levelHistory = actor?.system?.progression?.levelHistory || [];
  const featureNames = new Map(features.map(f=>[f.id,f.name]));
  const classHistory = cls=>{
    const rows = levelHistory.filter(h=>h.classId===(cls.classPackId||cls.id)).slice().reverse();
    if (!rows.length) return '';
    return `<details class="sheet-class-history"><summary>成长记录 · ${rows.length} 次</summary>
      ${rows.map(h=>{
        const gained=(h.meta?.addedFeatureIds||[]).map(id=>featureNames.get(id)).filter(Boolean);
        const skills=Object.values(h.skillRanksDelta||{}).reduce((sum,n)=>sum+(Number(n)||0),0);
        return `<div><strong>第 ${Number(h.classLevel)} 级</strong> · 总等级 ${Number(h.totalLevel)} · HP +${Number(h.hpGain)}
          ${skills?' · 技能 +'+skills:''}${gained.length?'<br>'+escapeEntityHtml(gained.join('、')):''}</div>`;
      }).join('')}</details>`;
  };

  const classEditorHtml = editingClass && ui.showClasses ? `<form class="sheet-inline-editor" data-sheet-class-form data-class-id="${escapeEntityHtml(editingClass.id || '')}">
    <h4>${editingClass.id ? '编辑职业' : '添加职业 / 兼职'}</h4>
    <div class="sheet-form-grid">
      <label>职业名称<input type="text" name="name" required value="${escapeEntityHtml(editingClass.name || '')}" placeholder="如 战士 / 法师"></label>
      <label>职业等级<input type="number" name="level" min="1" max="40" value="${Number(editingClass.level ?? 1)}"></label>
      <label>生命骰<input type="text" name="hitDie" value="${escapeEntityHtml(editingClass.hitDie || 'd8')}" placeholder="d10"></label>
      <label>BAB 加值<input type="number" name="babBonus" value="${Number(editingClass.babBonus ?? 0)}"></label>
      <label>强韧加值<input type="number" name="fortBonus" value="${Number(editingClass.fortBonus ?? 0)}"></label>
      <label>反射加值<input type="number" name="refBonus" value="${Number(editingClass.refBonus ?? 0)}"></label>
      <label>意志加值<input type="number" name="willBonus" value="${Number(editingClass.willBonus ?? 0)}"></label>
      <label class="span-2">备注<textarea name="notes" rows="2">${escapeEntityHtml(editingClass.notes || '')}</textarea></label>
    </div>
    ${renderModifierRowsEditor(editingClass.modifiers, ui)}
    <div class="sheet-inline-editor-actions">
      <button type="button" class="small-button" data-sheet-class-cancel>取消</button>
      <button type="submit" class="small-button primary">保存职业</button>
    </div>
  </form>` : '';

  return `<section class="sheet-panel-card">
        <div class="sheet-card-head">
          <h3>职业与兼职</h3>
          ${editable ? `<span class="sheet-inline-btns">
            ${canLevel?'<button type="button" class="small-button primary" data-sheet-level-up>升级 / 兼职</button>':''}
            <button type="button" class="small-button" data-sheet-class-new title="仅记录职业数值，不发放升级奖励">手动添加职业</button></span>` : ''}
        </div>
        ${growth && classes.length ? `<div class="sheet-class-summary">
          <strong>总等级 ${Number(actor.system?.identity?.level)||classes.reduce((a,c)=>a+Number(c.level||0),0)}</strong>
          ${classes.map(c=>`<span>${escapeEntityHtml(c.name)} · ${Number(c.level)} 级</span>`).join('')}
          ${actor.system?.mythic?.rank?`<span>${escapeEntityHtml(actor.system.mythic.name)} · 神话 ${Number(actor.system.mythic.rank)} 阶</span>`:''}
        </div>` : ''}
        ${classEditorHtml}
        ${classes.length ? `<div class="sheet-class-grid">${classes.map(cls => `<article class="sheet-class-card" data-class-id="${escapeEntityHtml(cls.id)}">
          <div class="sheet-class-top">
            <strong>${escapeEntityHtml(cls.name || '未命名职业')} <small>Lv.${Number(cls.level) || 1} · ${escapeEntityHtml(cls.hitDie || 'd8')}</small></strong>
            ${editable ? `<span class="sheet-inline-btns">
              ${canLevel && cls.classPackId?`<button type="button" class="small-button" data-sheet-level-up="${escapeEntityHtml(cls.classPackId)}">升一级</button>`:''}
              <button type="button" class="small-button" data-sheet-class-edit="${escapeEntityHtml(cls.id)}">编辑</button>
              <button type="button" class="small-button danger" data-sheet-class-delete="${escapeEntityHtml(cls.id)}">删除</button>
            </span>` : ''}
          </div>
          <div class="sheet-item-meta"><span>BAB ${signed(cls.babBonus)}</span><span>强韧 ${signed(cls.fortBonus)}</span><span>反射 ${signed(cls.refBonus)}</span><span>意志 ${signed(cls.willBonus)}</span></div>
          ${cls.favoredClass?'<small>偏爱职业</small>':''}
          ${cls.archetypeName?`<small>变体 · ${escapeEntityHtml(cls.archetypeName)}</small>`:''}
          ${cls.classSkills?.length?`<details class="sheet-class-history"><summary>本职技能 · ${cls.classSkills.length} 项</summary><div>${escapeEntityHtml(cls.classSkills.join('、'))}</div></details>`:''}
          ${classHistory(cls)}
          ${cls.notes ? `<p class="sheet-item-desc">${escapeEntityHtml(cls.notes)}</p>` : ''}
          ${renderModifierBadges(cls.modifiers, ui)}
        </article>`).join('')}</div>` : '<div class="entity-empty">尚未记录独立职业。可通过升级向导获得职业能力，也可手动录入已有数值。</div>'}
      </section>`;
}

export const sheet = Object.freeze({
  identityPills, badges, saves, combat, senses, explainSkill, weaponChoices, classFields, classesSection,
});
