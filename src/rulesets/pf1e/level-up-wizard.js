import { careerIndex, indexPage } from './career-index.js';
import { bindCareerIndex } from './career-navigation.js';
import { careerReview } from './career-review.js';
import { careerStyle } from './career-style.js';
import { selectableSkills, skillClasses, standardSkillId } from './careers.js';
import { bindAbilityDraft, bindSettledInput, renderAbilityDraft, renderDraftReview } from '../../ui/ability-draft.js';
import { escapeHtml } from '../../ui/html.js';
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
  style.textContent += careerStyle;
  doc.head.appendChild(style);
}

const traditionNames = {arcane:'奥术',divine:'神术',psychic:'异能',alchemy:'炼金',any:'任意'};
function selectionDetails(preview,selected) {
  const req = preview.prerequisites;
  const list = [
    req?.bab ? '基础攻击 +'+req.bab : '',
    ...(req?.skills||[]).map(s=>s.name+' '+s.ranks+' 级'),
    req?.minimumSpellLevel ? req.minimumSpellLevel+' 环'+(traditionNames[req.spellTradition]||'')+'法术' : '',
    ...(req?.feats || []), ...(req?.manual||[]),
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
  requiresApproval = false,
  initialClassId = '',
  initialArchetypeId = '',
  documentNode = globalThis.document,
  signal,
}, {
  rollDice, renderUiIcon, renderIconBadge, art, portrait, fetchCareers, careerContext,
  getActorProgressionSummary, previewActorLevelUp, applyActorLevelUp,
}) {
  if (!actor || !ruleset || !documentNode?.body) return null;
  const builder = creation ? ruleset.progression?.characterBuilder : null;
  if (creation && !builder) return null;
  const seed=actor;
  const settings=builder?.defaults(actor.name||'新角色');
  installWizardStyles(documentNode);

  const summary = getActorProgressionSummary(actor, ruleset);
  let loaded = {}, loadError='';
  if (![classes,archetypes,feats].every(Array.isArray)) {
    try { loaded=await fetchCareers(); }
    catch { loadError='无法读取职业合集，请检查房间连接与本地数据。'; }
  }
  if (signal?.aborted) return null;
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
  const selected = new Set(bound(defaultClassId));
  if (initialArchetypeId && loadedArchetypes.some(entry=>entry.id===initialArchetypeId &&
    entry.baseClassId===defaultClassId && entry.support!=='reference')) selected.add(initialArchetypeId);

  const state = {
    step: creation?-1:0,
    classId: defaultClassId,
    archetypeIds: [...selected],
    group:loadedClasses.find(c=>c.id===defaultClassId)?.kind||'core',
    query:'',scope:'all',inspect:initialArchetypeId || defaultClassId,
    variants:!!initialArchetypeId || selected.size>0,conditions:false,page:0,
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

  const initialList=state.variants ? loadedArchetypes.filter(a=>a.baseClassId===defaultClassId)
    : loadedClasses.filter(c=>(c.kind||'core')===state.group);
  if (state.variants && !initialArchetypeId) state.inspect=state.archetypeIds[0];
  state.page=Math.max(0,Math.floor(initialList.findIndex(r=>r.id===state.inspect)/8));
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
    if (event.key==='/' && state.step===0 && !event.target.matches?.('input,textarea,select')) {
      event.preventDefault();event.stopPropagation();backdrop.querySelector('[data-lu-query]')?.focus();return;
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

  const abort = () => close();
  signal?.addEventListener('abort', abort, { once: true });
  function close(result = null) {
    signal?.removeEventListener('abort', abort);
    documentNode.removeEventListener?.('keydown',onDialogKey,true);
    backdrop.remove();
    if (!result && !signal?.aborted && returnFocus?.isConnected) returnFocus.focus?.({preventScroll:true});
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
    const strictPreview = state.step===3 ? previewActorLevelUp(actor, currentPlan(true), ruleset, selectedContext) : preview;

    const stepLabels = creation
      ? ['1. 种族与购点','2. 职业与变体','3. 生命与奖励','4. 技能与选项','5. 确认建卡']
      : ['1. 职业与变体', '2. 生命与属性', '3. 技能与选项', '4. 数值确认'];
    const favored=preview.favoredBonus;

    let bodyHtml = '';
    if (state.step===-1 && builder) {
      bodyHtml=renderAbilityDraft(builder,settings,draft,art);
    } else if (state.step===0) {
      // Render the index with its own selection and validation messages below.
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
      const prospective = {classes:[...(actor.system.classes || []),{classSkills:preview.classSkills}]};
      const skills=selectableSkills(actor.system).map(sk=>({...sk,ranks:sk.ranks || 0,isClass:sk.classSkill || skillClasses(prospective,sk).length>0}))
        .sort((a,b)=>Number(b.isClass)-Number(a.isClass));
      const availRanks = Math.max(0, (preview.skillRanksPerLevel ?? 0) - (preview.allocatedSkillRanks ?? 0));
      const featFilter = state.featQuery.trim().toLocaleLowerCase();
      const filteredFeats = loadedFeats
        .filter(f => !featFilter || String(f.name || '').toLocaleLowerCase().includes(featFilter));

      bodyHtml = `
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">${preview.mythic?'神话升阶不分配职业技能点':'技能点分配'}（剩余 ${availRanks} / ${preview.skillRanksPerLevel ?? 0}）</div>
          ${skills.length && !preview.mythic ? `<div class="rpg-lu-grid rpg-lu-options">${skills.map(sk => {
            const add = Number(state.skillAllocations[sk.id] || 0);
            return `<div class="rpg-lu-row ci-rank">
              <span class="ci-skill">${art({...sk,id:standardSkillId(sk) || sk.id},"skills",28)}
                <span><strong>${escapeHtml(sk.name)}</strong><small>${sk.isClass?'本职 · ':''}${sk.ranks}${add?' → '+(sk.ranks+add):''} 级</small></span>
              </span>
              <span>
                <button type="button" class="rpg-lu-btn" aria-label="减少${escapeHtml(sk.name)}等级" data-lu-skill-dec="${escapeHtml(sk.id)}" ${add <= 0 ? 'disabled' : ''}>−</button>
                <button type="button" class="rpg-lu-btn" aria-label="提升${escapeHtml(sk.name)}等级" data-lu-skill-inc="${escapeHtml(sk.id)}" ${availRanks <= 0 || sk.ranks+add>=preview.after?.totalLevel ? 'disabled' : ''}>+</button>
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
                ${art(opt,'features',28)}
                <span class="rpg-lu-card-text"><strong>${escapeHtml(opt.name)}</strong><small>${escapeHtml(opt.description || '')}</small></span>
              </button>`;
            }).join('')}</div>
          </div>`;
        }).join('')}
        ${preview.generalFeatSlots > 0 ? `
          <div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">${preview.mythic?'神话专长':'常规专长'}选择（${preview.mythic?'阶层 '+preview.after?.rank:'Lv.'+preview.after?.totalLevel} 可选 ${preview.generalFeatSlots} 项，已选 ${state.chosenFeats.length}）</div>
            <input type="search" class="rpg-lu-search" data-lu-feat-search placeholder="检索合集专长…" value="${escapeHtml(state.featQuery)}">
            <div class="rpg-lu-grid rpg-lu-options" style="margin-top:8px">${filteredFeats.map(ft => {
              const fid = ft.id || ft.name;
              const checked = state.chosenFeats.includes(fid);
              return `<button type="button" class="rpg-lu-card${checked ? ' is-selected' : ''}" data-lu-feat-opt="${escapeHtml(fid)}" data-lu-feat-max="${preview.generalFeatSlots}">
                ${art(ft,'features',28)}
                <span class="rpg-lu-card-text"><strong>${escapeHtml(ft.name)}</strong><small>${escapeHtml(ft.summary || ft.description || '')}</small></span>
              </button>`;
            }).join('')}</div>
          </div>
        ` : ''}
      `;
    } else {
      bodyHtml = `
        ${creation?renderDraftReview(builder,draft,art):''}
        ${requiresApproval?'<div class="ci-note">本次升级将暂存到角色卡。提交给 GM 并获批准后生效。</div>':''}
        ${careerReview(actor.system,strictPreview,loadedFeats,ABILITY_LABELS,art)}
      `;
      if (creation) bodyHtml+='<small>'+draft.warnings.map(escapeHtml).join(' ')+'</small>';
      bodyHtml += [...(preview.warnings||[]),loadError].filter(Boolean).map(s=>'<small>'+escapeHtml(s)+'</small>').join('');
    }
    const errorsHtml= (state.step===0?preview:strictPreview).errors?.length && [0,3].includes(state.step)
      ? `<div class="rpg-lu-errors" role="alert">${(state.step===0?preview:strictPreview).errors.map(escapeHtml).join('<br>')}</div>` : '';
    const first=state.step===(creation?-1:0);
    const selectedClass=loadedClasses.find(c=>c.id===state.classId);
    const data=state.step===0 && indexPage(state,actor,context.classes,context.archetypes);
    // Browsing another branch must not advance a previously selected class.
    const otherClass=data && !data.viewing && !data.detail?.chosen;
    const blocked=state.step===-1?!draft.ok:state.step===0 && (otherClass || !selectedClass || !preview.ok || selectedClass.support==='reference');
    if (state.step===0) {
      bodyHtml=careerIndex({state,data,context,creation,preview,icon:(name,size=16)=>renderUiIcon(name,{size}),
        art,requirements:selectionDetails(preview,state),errors:errorsHtml});
    }
    const from=preview.mythic?preview.before?.rank:summary.currentLevel;
    const suffix=preview.mythic?' 阶':' 级';
    const ordinal=(from || 0)+suffix+' → '+((from || 0)+1)+suffix;
    const description=state.step===0 ?
      `<button type="button" class="ci-show" data-lu-conditions title="查看条件与选择结果" aria-pressed="${!!state.conditions}">
        ${renderUiIcon('check-check',{size:16})} ${state.conditions?'返回条目':`${escapeHtml(selectedClass?.name || '条件')} · 已选 ${state.archetypeIds.length} 项变体`}</button>`:'';
    backdrop.innerHTML = `
      <div class="rpg-lu-modal">
        <div class="rpg-lu-head">
          ${renderUiIcon('up-level',{size:20})}<h3>${creation?'新建一级角色':'角色升级'}</h3>
          <small>${escapeHtml(ruleset.catalogue?.compendium?.title || ruleset.title)}</small>
          <span class="ci-gap"></span>${portrait(actor)}<b>${escapeHtml(actor.name || '角色')}</b>
          <span class="ci-level">${escapeHtml(ordinal)}</span>
          <button type="button" aria-label="关闭升级窗口" class="ci-close" data-lu-close ${state.submitting?'disabled':''}>${renderUiIcon('x')}</button>
        </div>
        <div class="rpg-lu-steps">
          ${stepLabels.map((lbl,idx)=>{
            const active=state.step+(creation?1:0);
            return `<span class="rpg-lu-step${active===idx?' is-active':active>idx?' done':''}"><b>${active>idx?renderUiIcon('check',{size:16}):idx+1}</b><span>${escapeHtml(lbl.slice(3))}</span></span>`;
          }).join('')}
        </div>
        <div class="rpg-lu-body${state.step===0?' ci-index':''}">
          ${state.step===0?'':errorsHtml}
          ${state.step===0 && loadError?`<div class="rpg-lu-errors">${escapeHtml(loadError)}</div>`:''}
          ${bodyHtml}
        </div>
        <div class="rpg-lu-foot">
          <button type="button" class="rpg-lu-btn" data-lu-cancel ${state.submitting?'disabled':''}>取消</button>
          <span class="ci-gap"></span>${description}
          ${first?'':`<button type="button" class="rpg-lu-btn" data-lu-prev ${state.submitting?'disabled':''}>上一步</button>`}
          ${state.step < 3
            ? `<button type="button" class="rpg-lu-btn primary" data-lu-next ${blocked?'disabled':''}>${otherClass?'请选择职业':'下一步'} ${renderUiIcon('chevron-right',{size:17})}</button>`
            : `<button type="button" class="rpg-lu-btn primary" data-lu-submit ${!strictPreview.ok || state.submitting ? 'disabled' : ''}>${state.submitting?'提交中…':creation?'确认创建':requiresApproval?'暂存升级':'确认升级'}</button>`}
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
    backdrop.querySelector('[data-lu-cancel]')?.addEventListener('click', () => close(null));
    if (state.step===0) bindCareerIndex(backdrop,state,context,bound,creation,render);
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
      if (signal?.aborted || state.submitting || !strictPreview.ok || (creation&&!draft.ok)) return;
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
