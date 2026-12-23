import { bindAbilityDraft, bindSettledInput, renderAbilityDraft, renderDraftReview } from './ability-draft.js';
import { escapeHtml } from './html.js';
import { renderIconBadge } from './icon-badge.js';
import { renderUiIcon } from './icons.js';
import {
  getActorProgressionSummary,
  previewActorLevelUp,
  applyActorLevelUp,
} from '../progression/level-up-engine.js';
import { careerContext, loadCareerCatalog } from '../progression/career-catalog.js';
import { rollDice } from '../dice/index.js';

const STYLE_ID = 'rpgmap-level-up-wizard-style';

const ABILITY_LABELS = Object.freeze({
  str: '力量 (STR)',
  dex: '敏捷 (DEX)',
  con: '体质 (CON)',
  int: '智力 (INT)',
  wis: '感知 (WIS)',
  cha: '魅力 (CHA)',
});

function installWizardStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-lu-backdrop {
      position: fixed;
      inset: 0;
      z-index: 4400;
      background: rgba(12, 18, 26, 0.62);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .rpg-lu-modal {
      width: min(760px, 100%);
      max-height: min(88vh, 720px);
      display: flex;
      flex-direction: column;
      background: var(--ui-surface, #ffffff);
      color: var(--ui-ink, #1e293b);
      border: 1px solid var(--ui-line-strong, #cbd5e1);
      border-radius: 12px;
      box-shadow: 0 22px 54px rgba(8, 16, 28, 0.34);
      overflow: hidden;
      font-family: var(--ui-font, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif);
    }
    .rpg-lu-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 16px;
      background: var(--ui-surface-alt, #f1f5f9);
      border-bottom: 1px solid var(--ui-line, #e2e8f0);
    }
    .rpg-lu-head h3 {
      margin: 0;
      font-size: 16px;
      font-weight: 700;
    }
    .rpg-lu-steps {
      display: flex;
      flex-wrap: wrap;
      flex-shrink: 0;
      gap: 6px;
      padding: 10px 16px;
      border-bottom: 1px solid var(--ui-line, #e2e8f0);
      background: var(--ui-surface, #fff);
      overflow-x: auto;
    }
    .rpg-lu-step {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      color: #64748b;
      background: #f1f5f9;
      white-space: nowrap;
    }
    .rpg-lu-step.is-active {
      color: #fff;
      background: var(--ui-accent, #0f766e);
    }
    .rpg-lu-body {
      flex: 1 1 auto;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .rpg-lu-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(195px, 1fr));
      gap: 10px;
    }
    .rpg-lu-card {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 10px;
      border: 1.5px solid #cbd5e1;
      border-radius: 8px;
      background: #fff;
      cursor: pointer;
      text-align: left;
      transition: border-color 140ms ease, background 140ms ease;
    }
    .rpg-lu-card:hover { border-color: var(--ui-accent, #0f766e); background: #f8fafc; }
    .rpg-lu-card.is-selected {
      border-color: var(--ui-accent, #0f766e);
      background: #ecfdf5;
    }
    .rpg-lu-card-text { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .rpg-lu-card-text strong { font-size: 13px; color: #0f172a; }
    .rpg-lu-card-text small { font-size: 11px; color: #64748b; }
    .rpg-lu-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .rpg-lu-diff-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .rpg-lu-diff-table th, .rpg-lu-diff-table td {
      padding: 7px 10px;
      border-bottom: 1px solid #e2e8f0;
      text-align: left;
    }
    .rpg-lu-diff-pos { color: #047857; font-weight: 700; }
    .rpg-lu-errors {
      padding: 8px 12px;
      border-radius: 8px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #991b1b;
      font-size: 12px;
    }
    .rpg-lu-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 12px 16px;
      background: var(--ui-surface-alt, #f1f5f9);
      border-top: 1px solid var(--ui-line, #e2e8f0);
    }
    .rpg-lu-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      border-radius: 6px;
      border: 1px solid #cbd5e1;
      background: #fff;
      color: #0f172a;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .rpg-lu-btn.primary {
      background: var(--ui-accent, #0f766e);
      border-color: var(--ui-accent, #0f766e);
      color: #fff;
    }
    .rpg-lu-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .rpg-lu-section-title { font-size: 13px; font-weight: 700; color: #334155; margin: 0 0 6px; }
    .rpg-lu-choice-box {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 10px 12px;
      background: #f8fafc;
    }
    .rpg-builder-fields, .rpg-builder-stats {
      display:grid;
      gap:10px;
      grid-template-columns: repeat(auto-fit,minmax(min(100%,205px),1fr));
    }
    .rpg-builder-fields label { display:grid; gap:4px; min-width:0; font-size:13px; }
    .rpg-builder-budget { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:4px; }
    .rpg-builder-value { color:var(--ui-accent,#0f766e); font-size:17px; font-weight:700; }
    .rpg-builder-stats .rpg-lu-choice-box { display:grid; gap:8px; }
    .rpg-lu-modal small { overflow-wrap:anywhere; }
    .rpg-lu-modal input,.rpg-lu-modal select { box-sizing:border-box; min-width:0; }
    .rpg-lu-steps .rpg-lu-step { white-space:nowrap; }
    .rpg-lu-body > * { flex-shrink:0; }
    .rpg-lu-modal [hidden] { display:none !important; }
    .rpg-lu-modal h3 { overflow-wrap:anywhere; min-width:0; }
    .rpg-lu-modal .rpg-lu-btn { flex-shrink:0; }
    .rpg-lu-modal .rpg-lu-btn:disabled { cursor:not-allowed; opacity:.55; }
    @media(max-width:540px) {
      .rpg-lu-backdrop { padding:8px; }
      .rpg-lu-modal { max-height:calc(100dvh - 16px); min-width:0; }
      .rpg-builder-stats { grid-template-columns:minmax(0,1fr); }
      .rpg-lu-head,.rpg-lu-foot,.rpg-lu-body { padding:10px; }
      .rpg-lu-diff-table th,.rpg-lu-diff-table td { padding:5px; overflow-wrap:anywhere; }
      .rpg-lu-steps { padding:8px 10px; gap:4px; justify-content:center; }
      .rpg-lu-step { padding:4px 6px; }
    }
    .rpg-lu-options { max-height:245px; overflow-y:auto; }
    .rpg-lu-search {
      width: 100%;
      padding: 6px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      font-size: 13px;
    }
  `;
  doc.head.appendChild(style);
}

async function fetchCareers(rulesetId) {
  const key = encodeURIComponent(rulesetId);
  async function fetchJson(url) {
    const response = await fetch(url,{cache:'no-store'});
    if (!response.ok) throw new Error('无法读取职业合集');
    return response.json();
  }
  const {packs} = await fetchJson('/api/compendiums?rulesetId='+key);
  return loadCareerCatalog(packs,id=>fetchJson('/api/compendiums/pack/'+key+'/'+encodeURIComponent(id)));
}

const groupNames = {core:'核心',base:'基础',hybrid:'混合',unchained:'解放',occult:'异能',
  other:'其他',npc:'NPC',prestige:'进阶',mythic:'神话道途'};
const traditionNames = {arcane:'奥术',divine:'神术',psychic:'异能',alchemy:'炼金',any:'任意'};
function selectionDetails(preview,selected) {
  const req = preview.prerequisites;
  const list = [
    req?.bab ? '基础攻击 +'+req.bab : '',
    ...(req?.skills||[]).map(s=>s.name+' '+s.ranks+' 级'),
    req?.minimumSpellLevel ? req.minimumSpellLevel+' 环'+(traditionNames[req.spellTradition]||'')+'法术' : '',
    ...(req?.manual||[]),
  ].filter(Boolean);
  return `
    ${req ? `<div class="rpg-lu-choice-box"><strong>入职要求</strong>
      <div>${escapeHtml(list.join('、'))}</div>
      <label><input type="checkbox" data-lu-confirm ${selected.prerequisitesConfirmed?'checked':''}> 主持人已核实入职条件</label></div>` : ''}
    ${(preview.castingChoices||[]).map((c,i)=>`<label>受益职业 · ${escapeHtml(traditionNames[c.tradition]||'')}
      <select class="rpg-lu-search" data-lu-source="${i}">
        <option value="">选择已有施法职业</option>
        ${c.options.map(o=>`<option value="${escapeHtml(o.id)}" ${selected.castingSourceIds[i]===o.id?'selected':''}>${escapeHtml(o.name)}</option>`).join('')}
      </select></label>`).join('')}
    ${preview.classSkills?.length ? `<small>本职技能 · ${escapeHtml(preview.classSkills.join('、'))}</small>` : ''}
    ${preview.mythic ? `<strong>独立阶层 ${preview.before.rank} → ${preview.after.rank} · 神话之力 ${preview.power||0} · 神力涌动 d${preview.surgeDie||0}</strong>` : ''}
  `;
}

export async function openLevelUpWizard({
  actor,
  ruleset,
  classes = null,
  archetypes = null,
  feats = null,
  onCommit = null,
  creation = false,
  initialClassId = '',
  documentNode = globalThis.document,
} = {}) {
  if (!actor || !ruleset || !documentNode?.body) return null;
  const builder = creation ? ruleset.progression?.characterBuilder : null;
  if (creation && !builder) return null;
  const seed=actor;
  const settings=builder?.defaults(actor.name||'新角色');
  installWizardStyles(documentNode);

  const summary = getActorProgressionSummary(actor, ruleset);
  const rulesetId = ruleset.id;
  let loaded = {}, loadError='';
  if (![classes,archetypes,feats].every(Array.isArray)) {
    try { loaded=await fetchCareers(rulesetId); }
    catch { loadError='无法读取职业合集，请检查房间连接与本地数据。'; }
  }
  const allClasses = classes||loaded.classes||[];
  const loadedClasses = builder?allClasses.filter(builder.isStartingClass):allClasses;
  const loadedArchetypes = archetypes||loaded.archetypes||[];
  const loadedFeats = feats||loaded.feats||[];
  const existingClasses = Array.isArray(actor?.system?.classes) ? actor.system.classes : [];
  const defaultClassId = loadedClasses.find(c=>c.id===initialClassId)?.id ||
    existingClasses[0]?.classPackId || existingClasses[0]?.id ||
    loadedClasses.find(c=>c.name===actor.system?.identity?.className)?.id ||
    loadedClasses.find(c=>c.kind==='core')?.id || loadedClasses[0]?.id || '';
  const bound = id=>{
    const cls=existingClasses.find(c=>(c.classPackId||c.id)===id);
    return cls?.archetypeIds||[cls?.archetypeId].filter(Boolean);
  };

  const state = {
    step: creation?-1:0,
    classId: defaultClassId,
    archetypeIds: [...bound(defaultClassId)],
    group:loadedClasses.find(c=>c.id===defaultClassId)?.kind||'core',
    query:'',
    castingSourceIds:[],
    prerequisitesConfirmed:false,
    hpMode: (summary.currentLevel || 0) === 0 ? 'max' : 'average',
    hpRoll: null,
    abilityBump: '',
    favoredBonus: '',
    skillAllocations: {},
    chosenFeats: [],
    chosenFeatures: [],
    featQuery: '',
    submitting: false,
  };

  const context = { classes: loadedClasses, archetypes: loadedArchetypes, feats: loadedFeats };
  const backdrop = documentNode.createElement('div');
  const returnFocus = documentNode.activeElement;
  backdrop.className = 'rpg-lu-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', creation ? '新建一级角色' : '升级与兼职');
  documentNode.body.appendChild(backdrop);

  const onDialogKey = event=>{
    if (event.isComposing) {
      if (event.key==='Escape') event.stopPropagation();
      return;
    }
    if (event.key==='Tab') {
      const fields=[...backdrop.querySelectorAll('button:enabled,input:enabled,select:enabled')].filter(el=>el.getClientRects().length);
      const first=fields[0],last=fields.at(-1),current=documentNode.activeElement;
      if (!backdrop.contains(current) || current===(event.shiftKey?first:last)) {
        event.preventDefault();
        (event.shiftKey?last:first)?.focus();
      }
    }
    if (event.key==='Escape' && !state.submitting) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  documentNode.addEventListener?.('keydown',onDialogKey,true);

  function close(result = null) {
    documentNode.removeEventListener?.('keydown',onDialogKey,true);
    backdrop.remove();
    if (!result && returnFocus?.isConnected) returnFocus.focus?.({preventScroll:true});
    return result;
  }

  function currentPlan(enforceChoices = false) {
    return {
      classId: state.classId,
      archetypeIds: [...state.archetypeIds],
      castingSourceIds: [...state.castingSourceIds],
      prerequisitesConfirmed: state.prerequisitesConfirmed,
      hpMode: creation?'max':state.hpMode,
      // Unselected options must be absent in a document write, not undefined.
      ...(state.hpRoll != null ? { hpRoll: state.hpRoll } : {}),
      ...(state.abilityBump ? { abilityBump: state.abilityBump } : {}),
      ...(state.favoredBonus ? { favoredBonus: state.favoredBonus } : {}),
      skillAllocations: state.skillAllocations,
      chosenFeats: state.chosenFeats,
      chosenFeatures: state.chosenFeatures,
      enforceChoices,
    };
  }

  let previousStep=null;
  function render() {
    const scroll=state.step===previousStep?(backdrop.querySelector('.rpg-lu-body')?.scrollTop||0):0;
    const offsets=state.step===previousStep?[...backdrop.querySelectorAll('.rpg-lu-options,.rpg-lu-grid,.rpg-lu-choice-box')].map(el=>el.scrollTop):[];
    previousStep=state.step;
    const draft=builder?.prepare(seed,settings);
    actor=draft?.actor||seed;
    const selectedContext=careerContext(actor,currentPlan(false),context);
    const preview = previewActorLevelUp(actor, currentPlan(false), ruleset, selectedContext);
    const strictPreview = previewActorLevelUp(actor, currentPlan(true), ruleset, selectedContext);
    const compatibleArchetypes = loadedArchetypes.filter(a => String(a?.baseClassId) === String(state.classId));
    const stepLabels = creation
      ? ['1. 种族与购点','2. 职业与变体','3. 生命与奖励','4. 技能与选项','5. 确认建卡']
      : ['1. 职业与变体', '2. 生命与属性', '3. 技能与选项', '4. 数值确认'];
    const groups=[...new Set(loadedClasses.map(c=>c.kind||'core'))];
    const query=state.query.trim().toLowerCase();
    const filtered=loadedClasses.filter(c=>query?(c.name+' '+c.id).toLowerCase().includes(query):(c.kind||'core')===state.group);
    const favored=preview.favoredBonus;
    const choiceLabel=id=>preview.choices?.flatMap(g=>g.options).find(o=>o.id===id)?.name||id;
    const actual = existingClasses.find(c=>(c.classPackId||c.id)===state.classId);

    let bodyHtml = '';
    if (state.step===-1 && builder) {
      bodyHtml=renderAbilityDraft(builder,settings,draft);
    } else if (state.step === 0) {
      const existingBtns = existingClasses.length
        ? `<div class="rpg-lu-section-title">已有职业快捷升级</div>
           <div class="rpg-lu-grid">${existingClasses.map(cls => {
             const cid = cls.classPackId || cls.id;
             const selected = state.classId === cid;
             return `<button type="button" class="rpg-lu-card${selected ? ' is-selected' : ''}" data-lu-class="${escapeHtml(cid)}">
               ${renderIconBadge({ icon: cls.icon || 'sem:class.martial', name: cls.name }, { size: 32 })}
               <span class="rpg-lu-card-text"><strong>${escapeHtml(cls.name)}</strong><small>当前 Lv.${cls.level} → Lv.${cls.level + 1}</small></span>
             </button>`;
           }).join('')}</div>`
        : '';

      bodyHtml = `
        ${existingBtns}
        ${creation?'<small>只列出能从第一级开始的职业。可在角色卡中继续兼职或进阶。</small>':''}
        <div class="rpg-lu-row"><select class="rpg-lu-search" data-lu-group aria-label="职业类别">
          ${groups.map(k=>`<option value="${escapeHtml(k)}" ${k===state.group?'selected':''}>${escapeHtml(groupNames[k]||k)}</option>`).join('')}</select>
          <input class="rpg-lu-search" type="search" data-lu-query aria-label="检索职业" placeholder="跨类别搜索名称或 ID" value="${escapeHtml(state.query)}"></div>
        <div class="rpg-lu-grid" style="max-height:240px;overflow-y:auto;flex-shrink:0">${filtered.map(cls => {
          const selected = state.classId === cls.id;
          return `<button type="button" class="rpg-lu-card${selected ? ' is-selected' : ''}" data-lu-class="${escapeHtml(cls.id)}" ${cls.support==='reference'?'disabled':''}>
            ${renderIconBadge({ icon: cls.icon || 'sem:class.martial', name: cls.name }, { size: 32 })}
            <span class="rpg-lu-card-text"><strong>${escapeHtml(cls.name)}</strong><small>${cls.support==='reference'?escapeHtml('仅查阅 · '+(cls.missing||[]).join('、')):cls.kind==='mythic'?'每阶 +'+Number(cls.hpPerRank)+' HP':escapeHtml((cls.hitDie||'d8')+' · 技能 '+(cls.skillRanksPerLevel??2)+' + INT · 最高 '+(cls.maxLevel||20)+' 级')}</small></span>
          </button>`;
        }).join('') || '<small>暂无可用职业合集包</small>'}</div>
        ${compatibleArchetypes.length ? `
          <div class="rpg-lu-section-title">职业变体 · 可选择多项，已有绑定不可取消</div>
          <div class="rpg-lu-choice-box" style="max-height:165px;overflow-y:auto;flex-shrink:0">
            ${compatibleArchetypes.map(arch=>`<label style="display:block"><input type="checkbox" data-lu-archetype value="${escapeHtml(arch.id)}"
              ${state.archetypeIds.includes(arch.id)?'checked':''} ${bound(state.classId).includes(arch.id)||arch.support==='reference'?'disabled':''}>
              ${escapeHtml(arch.name)} <small>${escapeHtml(arch.support==='reference'?'仅查阅 · '+(arch.missing||[]).join('、'):arch.summary||'')}</small></label>`).join('')}
          </div>
        ` : ''}
      `;
      bodyHtml += `<strong>当前选择 · ${escapeHtml(preview.className||'未选择')} ${preview.nextClassLevel||''}${preview.mythic?' 阶':' 级'} ${escapeHtml(preview.archetypeName||'')}</strong>`;
      bodyHtml += selectionDetails(preview,state);
      if (actual?.level && preview.nextClassLevel>actual.level) bodyHtml+='<small>已有职业将沿用已选变体和职业选项。</small>';
    } else if (state.step === 1) {
      const hitDie = preview.hitDie || 'd8';
      const abilityEntries = Object.entries(ABILITY_LABELS);
      bodyHtml = `
        ${preview.mythic ? `<strong>道途额外生命值 +${preview.hpGain} HP，普通等级保持不变。</strong>` : `
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">生命骰 (${escapeHtml(hitDie)}) · 本级预计 +${preview.hpGain ?? 0} HP（含体质修正 ${preview.conMod >= 0 ? `+${preview.conMod}` : preview.conMod}）</div>
          <div class="rpg-lu-row">
            <label ${creation?'hidden':''}><input type="radio" name="lu-hp-mode" value="average" ${state.hpMode === 'average' ? 'checked' : ''}> 规则平均值</label>
            <label><input type="radio" name="lu-hp-mode" value="max" ${state.hpMode === 'max' ? 'checked' : ''}> ${creation?'一级取生命骰上限':'满血'}</label>
            <label ${creation?'hidden':''}><input type="radio" name="lu-hp-mode" value="roll" ${state.hpMode === 'roll' ? 'checked' : ''}> 手掷${state.hpRoll ? `（当前：${state.hpRoll}）` : ''}</label>
            <button type="button" class="rpg-lu-btn" data-lu-roll-hd ${creation?'hidden':''}>${renderUiIcon('dices')} 掷 1${escapeHtml(hitDie)}</button>
          </div>
        </div>
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">偏爱职业奖励</div>
          <div class="rpg-lu-row">
            <label><input type="radio" name="lu-favored" value="hp" ${preview.canFavor?'':'disabled'} ${favored === 'hp' ? 'checked' : ''}> +1 生命值</label>
            <label><input type="radio" name="lu-favored" value="skill" ${preview.canFavor?'':'disabled'} ${favored === 'skill' ? 'checked' : ''}> +1 技能点</label>
            <label><input type="radio" name="lu-favored" value="none" ${favored === 'none' ? 'checked' : ''}> 无</label>
          </div>
        </div>
        `}
        ${preview.abilityBumpAllowed ? `
          <div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">${preview.mythic?'神话属性 +2':'每 4 级属性 +1'}</div>
            <div class="rpg-lu-row">
              ${abilityEntries.map(([k, lbl]) => `<label><input type="radio" name="lu-ability-bump" value="${k}" ${state.abilityBump === k ? 'checked' : ''}> ${escapeHtml(lbl)}</label>`).join('')}
            </div>
          </div>
        ` : '<small>提示：总等级达到 4 / 8 / 12 / 16 / 20 级时可选择 +1 属性点。</small>'}
      `;
    } else if (state.step === 2) {
      const skills = [...(actor?.system?.skills||[])];
      for (const label of preview.classSkills||[]) {
        if (!skills.some(s=>s.name===label || s.id===label)) skills.push({id:label,name:label,ranks:0});
      }
      const availRanks = Math.max(0, (preview.skillRanksPerLevel ?? 0) - (preview.allocatedSkillRanks ?? 0));
      const featFilter = state.featQuery.trim().toLocaleLowerCase();
      const filteredFeats = loadedFeats
        .filter(f => !featFilter || String(f.name || '').toLocaleLowerCase().includes(featFilter))
        .slice(0, 24);

      bodyHtml = `
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">${preview.mythic?'神话升阶不分配职业技能点':'技能点分配'}（剩余 ${availRanks} / ${preview.skillRanksPerLevel ?? 0}）</div>
          ${skills.length && !preview.mythic ? `<div class="rpg-lu-grid rpg-lu-options">${skills.map(sk => {
            const add = Number(state.skillAllocations[sk.id] || 0);
            return `<div class="rpg-lu-row" style="justify-content:space-between;background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0">
              <span><strong>${escapeHtml(sk.name)}</strong> <small>${preview.classSkills?.includes(sk.name)?'本职 ':''}(${sk.ranks}+${add})</small></span>
              <span>
                <button type="button" class="rpg-lu-btn" data-lu-skill-dec="${escapeHtml(sk.id)}" ${add <= 0 ? 'disabled' : ''}>−</button>
                <button type="button" class="rpg-lu-btn" data-lu-skill-inc="${escapeHtml(sk.id)}" ${availRanks <= 0 || sk.ranks+add>=preview.after?.totalLevel ? 'disabled' : ''}>+</button>
              </span>
            </div>`;
          }).join('')}</div>` : '<small>角色卡暂无技能条目，跳过或稍后在技能页补充。</small>'}
        </div>
        ${(preview.choices || []).map(ch => {
          return `<div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">${escapeHtml(ch.name)}（${ch.optional?'可选':'必选'} ${ch.chooseCount} 项，已选 ${ch.selected?.length||0}）</div>
            <div class="rpg-lu-grid rpg-lu-options">${(ch.options || []).map(opt => {
              const oid = opt.id || opt.name;
              const checked = state.chosenFeatures.includes(oid);
              return `<button type="button" class="rpg-lu-card${checked ? ' is-selected' : ''}" data-lu-feature-opt="${escapeHtml(oid)}" data-lu-max="${ch.chooseCount}" data-lu-group-id="${escapeHtml(ch.id)}">
                ${renderIconBadge({ icon: opt.icon || 'sem:class.feature', name: opt.name }, { size: 28 })}
                <span class="rpg-lu-card-text"><strong>${escapeHtml(opt.name)}</strong><small>${escapeHtml(opt.description || '')}</small></span>
              </button>`;
            }).join('')}</div>
          </div>`;
        }).join('')}
        ${preview.generalFeatSlots > 0 ? `
          <div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">${preview.mythic?'神话专长':'常规专长'}选择（${preview.mythic?'阶层 '+preview.after?.rank:'Lv.'+preview.after?.totalLevel} 可选 ${preview.generalFeatSlots} 项，已选 ${state.chosenFeats.length}）</div>
            <input type="search" class="rpg-lu-search" data-lu-feat-search placeholder="检索合集专长…" value="${escapeHtml(state.featQuery)}">
            <div class="rpg-lu-grid" style="margin-top:8px">${filteredFeats.map(ft => {
              const fid = ft.id || ft.name;
              const checked = state.chosenFeats.includes(fid);
              return `<button type="button" class="rpg-lu-card${checked ? ' is-selected' : ''}" data-lu-feat-opt="${escapeHtml(fid)}" data-lu-feat-max="${preview.generalFeatSlots}">
                ${renderIconBadge({ icon: ft.icon || 'sem:combat.feat', name: ft.name }, { size: 28 })}
                <span class="rpg-lu-card-text"><strong>${escapeHtml(ft.name)}</strong><small>${escapeHtml(ft.summary || ft.description || '')}</small></span>
              </button>`;
            }).join('')}</div>
          </div>
        ` : ''}
      `;
    } else {
      const b = strictPreview.before || {};
      const a = strictPreview.after || {};
      const signedValue = n => n < 0 ? String(n) : `+${n || 0}`;
      const change = key => signedValue((a[key] || 0) - (b[key] || 0));
      const slotChanges = Object.entries(strictPreview.spellSlotsDelta || {})
        .map(([lvl, d]) => `${lvl} 环 ${d > 0 ? `+${d}` : d}`)
        .join('、');
      bodyHtml = `
        ${creation?renderDraftReview(builder,draft):''}
        <table class="rpg-lu-diff-table">
          <thead><tr><th>数值项</th><th>升级前</th><th>升级后</th><th>变化</th></tr></thead>
          <tbody>
            <tr><td>总等级</td><td>Lv.${b.totalLevel ?? 0}</td><td>Lv.${a.totalLevel ?? 0}</td><td class="rpg-lu-diff-pos">${preview.mythic?'不变':'+1'}</td></tr>
            <tr><td>职业</td><td colspan="3"><strong>${escapeHtml(strictPreview.className || '')} ${preview.mythic?'第':'Lv.'}${strictPreview.nextClassLevel ?? 1}${preview.mythic?'阶':''}</strong>${strictPreview.archetypeName ? `（${escapeHtml(strictPreview.archetypeName)}）` : ''}</td></tr>
            <tr><td>最大 HP</td><td>${b.hpMax ?? 0}</td><td>${a.hpMax ?? 0}</td><td class="rpg-lu-diff-pos">${change('hpMax')}</td></tr>
            ${preview.mythic?`<tr><td>神话之力</td><td colspan="3">${preview.power} 次 · d${preview.surgeDie}</td></tr>`:`
            <tr><td>BAB</td><td>${signedValue(b.bab)}</td><td>${signedValue(a.bab)}</td><td class="rpg-lu-diff-pos">${change('bab')}</td></tr>
            <tr><td>强韧 / 反射 / 意志</td><td>${signedValue(b.fort)} / ${signedValue(b.ref)} / ${signedValue(b.will)}</td><td>${signedValue(a.fort)} / ${signedValue(a.ref)} / ${signedValue(a.will)}</td><td class="rpg-lu-diff-pos">${change('fort')} / ${change('ref')} / ${change('will')}</td></tr>
            `}
            ${preview.pool?`<tr><td>职业资源</td><td colspan="3">${escapeHtml(preview.pool.name)} · 上限 ${preview.pool.max}</td></tr>`:''}
            ${slotChanges ? `<tr><td>法术位变化</td><td colspan="3" class="rpg-lu-diff-pos">${escapeHtml(slotChanges)}</td></tr>` : ''}
            ${strictPreview.abilityBump ? `<tr><td>属性加点</td><td colspan="3" class="rpg-lu-diff-pos">${escapeHtml(ABILITY_LABELS[strictPreview.abilityBump] || strictPreview.abilityBump)} +${preview.mythic?2:1}</td></tr>` : ''}
          </tbody>
        </table>
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">本级新增特性与专长</div>
          <small>${escapeHtml([
            ...(strictPreview.autoFeatures || []).map(f => f.name),
            ...state.chosenFeatures.map(choiceLabel),
            ...state.chosenFeats.map(id=>loadedFeats.find(f=>f.id===id)?.name||id),
          ].filter(Boolean).join('、') || '无')}</small>
        </div>
      `;
    }

    if (state.step===3) {
      const skills=Object.entries(state.skillAllocations).filter(([,n])=>n>0)
        .map(([id,n])=>(actor.system?.skills?.find(s=>s.id===id)?.name||id)+' +'+n);
      if (skills.length) bodyHtml+='<small>技能分配 · '+escapeHtml(skills.join('、'))+'</small>';
      if (preview.allocatedSkillRanks<preview.skillRanksPerLevel) bodyHtml+='<small>未分配技能点 '+(preview.skillRanksPerLevel-preview.allocatedSkillRanks)+'</small>';
      if (creation) bodyHtml+='<small>'+draft.warnings.map(escapeHtml).join(' ')+'</small>';
    }
    if (state.step===3 || state.step===0) {
      bodyHtml += [...(preview.warnings||[]),loadError].filter(Boolean).map(s=>'<small>'+escapeHtml(s)+'</small>').join('');
    }
    const errorsHtml = !strictPreview.ok && (state.step===3 || state.step===0 && preview.errors?.length)
      ? `<div class="rpg-lu-errors">${strictPreview.errors.map(e => escapeHtml(e)).join('<br>')}</div>`
      : '';

    backdrop.innerHTML = `
      <div class="rpg-lu-modal">
        <div class="rpg-lu-head">
          <h3>${creation?'新建一级角色':'升级 / 兼职'} · ${escapeHtml(actor.name || '角色')}</h3>
          <button type="button" class="rpg-lu-btn" data-lu-close ${state.submitting?'disabled':''}>${creation?'取消':'关闭'}</button>
        </div>
        <div class="rpg-lu-steps">
          ${stepLabels.map((lbl, idx) => `<span class="rpg-lu-step${state.step+(creation?1:0) === idx ? ' is-active' : ''}">${escapeHtml(lbl)}</span>`).join('')}
        </div>
        <div class="rpg-lu-body">
          ${errorsHtml}
          ${bodyHtml}
        </div>
        <div class="rpg-lu-foot">
          <button type="button" class="rpg-lu-btn" data-lu-prev ${state.step === (creation?-1:0) || state.submitting ? 'disabled' : ''}>上一步</button>
          <div class="rpg-lu-row">
            ${state.step < 3
              ? `<button type="button" class="rpg-lu-btn primary" data-lu-next ${(state.step===-1&&!draft.ok)||(state.step===0&&!state.classId)?'disabled':''}>下一步</button>`
              : `<button type="button" class="rpg-lu-btn primary" data-lu-submit ${!strictPreview.ok || state.submitting ? 'disabled' : ''}>${state.submitting?'提交中…':creation?'确认创建':'确认升级'}</button>`}
          </div>
        </div>
      </div>
    `;

    const body = backdrop.querySelector('.rpg-lu-body');
    if (body) body.scrollTop=scroll;
    const activeStep=backdrop.querySelector('.rpg-lu-step.is-active');
    activeStep?.setAttribute('aria-current','step');
    activeStep?.scrollIntoView?.({block:'nearest',inline:'center'});
    backdrop.querySelectorAll('.rpg-lu-options,.rpg-lu-grid,.rpg-lu-choice-box').forEach((el,i)=>{if(offsets[i])el.scrollTop=offsets[i];});
    if (state.step===-1 && builder) bindAbilityDraft(backdrop,builder,settings,render);
    backdrop.querySelector('[data-lu-close]')?.addEventListener('click', () => close(null));
    backdrop.querySelector('[data-lu-prev]')?.addEventListener('click', () => { state.step = Math.max(creation?-1:0, state.step - 1); render(); });
    backdrop.querySelector('[data-lu-next]')?.addEventListener('click', () => { state.step = Math.min(3, state.step + 1); render(); });
    backdrop.querySelectorAll('[data-lu-class]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.classId = btn.dataset.luClass;
        state.archetypeIds = [...bound(state.classId)];
        state.favoredBonus='';
        state.castingSourceIds=[];
        state.prerequisitesConfirmed=false;
        state.skillAllocations={};
        state.abilityBump='';
        state.chosenFeats=[];
        if (creation) state.hpMode='max';
        state.chosenFeatures = [];
        render();
      });
    });
    backdrop.querySelector('[data-lu-group]')?.addEventListener('change',e=>{ state.group=e.target.value;state.query='';render(); });
    bindSettledInput(backdrop.querySelector('[data-lu-query]'),e=>{
      state.query=e.target.value;
      render();
      const input=backdrop.querySelector('[data-lu-query]');
      input?.focus();
      input?.setSelectionRange(state.query.length,state.query.length);
    });
    backdrop.querySelector('[data-lu-confirm]')?.addEventListener('change',e=>{ state.prerequisitesConfirmed=e.target.checked;render(); });
    backdrop.querySelectorAll('[data-lu-source]').forEach(el=>el.addEventListener('change',()=>{
      state.castingSourceIds[Number(el.dataset.luSource)]=el.value;
      render();
    }));
    backdrop.querySelectorAll('[data-lu-archetype]').forEach(el=>el.addEventListener('change',()=>{
      state.archetypeIds=el.checked?[...state.archetypeIds,el.value]:state.archetypeIds.filter(id=>id!==el.value);
      state.chosenFeatures=[];
      render();
    }));
    backdrop.querySelectorAll('input[name="lu-hp-mode"]').forEach(el => {
      el.addEventListener('change', () => { state.hpMode = el.value; render(); });
    });
    backdrop.querySelector('[data-lu-roll-hd]')?.addEventListener('click', () => {
      const rolled = rollDice(`1${preview.hitDie || 'd8'}`);
      state.hpMode = 'roll';
      state.hpRoll = rolled.total;
      render();
    });
    backdrop.querySelectorAll('input[name="lu-favored"]').forEach(el => {
      el.addEventListener('change', () => { state.favoredBonus = el.value; render(); });
    });
    backdrop.querySelectorAll('input[name="lu-ability-bump"]').forEach(el => {
      el.addEventListener('change', () => { state.abilityBump = el.value; render(); });
    });
    backdrop.querySelectorAll('[data-lu-skill-inc]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.luSkillInc;
        state.skillAllocations[sid] = Number(state.skillAllocations[sid] || 0) + 1;
        render();
      });
    });
    backdrop.querySelectorAll('[data-lu-skill-dec]').forEach(btn => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.luSkillDec;
        state.skillAllocations[sid] = Math.max(0, Number(state.skillAllocations[sid] || 0) - 1);
        render();
      });
    });
    backdrop.querySelectorAll('[data-lu-feature-opt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const oid = btn.dataset.luFeatureOpt;
        const max = Number(btn.dataset.luMax || 1);
        const idx = state.chosenFeatures.indexOf(oid);
        if (idx >= 0) state.chosenFeatures.splice(idx, 1);
        else {
          const group=preview.choices?.find(g=>g.id===btn.dataset.luGroupId);
          if ((group?.selected?.length||0)<max) state.chosenFeatures.push(oid);
        }
        render();
      });
    });
    bindSettledInput(backdrop.querySelector('[data-lu-feat-search]'), event => {
      state.featQuery = event.target.value;
      render();
      const field=backdrop.querySelector('[data-lu-feat-search]');
      field?.focus();
      field?.setSelectionRange(state.featQuery.length,state.featQuery.length);
    });
    backdrop.querySelectorAll('[data-lu-feat-opt]').forEach(btn => {
      btn.addEventListener('click', () => {
        const fid = btn.dataset.luFeatOpt;
        const max = Number(btn.dataset.luFeatMax || 1);
        const idx = state.chosenFeats.indexOf(fid);
        if (idx >= 0) state.chosenFeats.splice(idx, 1);
        else if (state.chosenFeats.length < max) state.chosenFeats.push(fid);
        render();
      });
    });
    backdrop.querySelector('[data-lu-submit]')?.addEventListener('click', async () => {
      if (state.submitting || !strictPreview.ok || (creation&&!draft.ok)) return;
      state.submitting = true;
      render();
      const plan = currentPlan(true);
      const result = applyActorLevelUp(actor, plan, ruleset, selectedContext);
      if (!result.ok) {state.submitting=false;loadError=result.errors?.join('，')||'提交失败';render();return;}
      if (typeof onCommit === 'function') {
        try { await onCommit({ plan, context:selectedContext, result }); }
        catch (err) { state.submitting=false;loadError=err?.message||'提交失败';render();return; }
      }
      close(result);
    });
  }

  render();
  backdrop.querySelector(creation?'[data-build="name"]':'[data-lu-query]')?.focus?.({preventScroll:true});
  return { close };
}
