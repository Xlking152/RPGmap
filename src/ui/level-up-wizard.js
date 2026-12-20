import { escapeHtml } from './html.js';
import { renderIconBadge } from './icon-badge.js';
import { renderUiIcon } from './icons.js';
import {
  getActorProgressionSummary,
  previewActorLevelUp,
  applyActorLevelUp,
} from '../progression/level-up-engine.js';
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
      z-index: 2400;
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

async function fetchCompendiumCategory(rulesetId, category) {
  try {
    const params = new URLSearchParams({ rulesetId: String(rulesetId || ''), category, limit: '100' });
    const resp = await fetch(`/api/compendium/search?${params.toString()}`);
    if (!resp.ok) return [];
    const data = await resp.json();
    const items = [];
    for (const summary of Array.isArray(data?.items) ? data.items : []) {
      if (summary.item) {
        items.push(summary.item);
        continue;
      }
      const detailResp = await fetch(
        `/api/compendium/item?rulesetId=${encodeURIComponent(rulesetId || '')}&packId=${encodeURIComponent(summary.packId || '')}&itemId=${encodeURIComponent(summary.id || '')}`,
      );
      if (detailResp.ok) {
        const detail = await detailResp.json();
        if (detail?.item) items.push(detail.item);
      }
    }
    return items;
  } catch {
    return [];
  }
}

export async function openLevelUpWizard({
  actor,
  ruleset,
  classes = null,
  archetypes = null,
  feats = null,
  onCommit = null,
  documentNode = globalThis.document,
} = {}) {
  if (!actor || !ruleset || !documentNode?.body) return null;
  installWizardStyles(documentNode);

  const summary = getActorProgressionSummary(actor, ruleset);
  const rulesetId = ruleset.id;
  const loadedClasses = Array.isArray(classes) ? classes : await fetchCompendiumCategory(rulesetId, 'classes');
  const loadedArchetypes = Array.isArray(archetypes) ? archetypes : await fetchCompendiumCategory(rulesetId, 'archetypes');
  const loadedFeats = Array.isArray(feats) ? feats : await fetchCompendiumCategory(rulesetId, 'features');

  const existingClasses = Array.isArray(actor?.system?.classes) ? actor.system.classes : [];
  const defaultClassId = existingClasses[0]?.classPackId || existingClasses[0]?.id || loadedClasses[0]?.id || '';

  const state = {
    step: 0,
    classId: defaultClassId,
    archetypeId: '',
    hpMode: (summary.currentLevel || 0) === 0 ? 'max' : 'average',
    hpRoll: null,
    abilityBump: '',
    favoredBonus: 'hp',
    skillAllocations: {},
    chosenFeats: [],
    chosenFeatures: [],
    featQuery: '',
    submitting: false,
  };

  const context = { classes: loadedClasses, archetypes: loadedArchetypes, feats: loadedFeats };
  const backdrop = documentNode.createElement('div');
  backdrop.className = 'rpg-lu-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  documentNode.body.appendChild(backdrop);

  function close(result = null) {
    backdrop.remove();
    return result;
  }

  function currentPlan(enforceChoices = false) {
    return {
      classId: state.classId,
      archetypeId: state.archetypeId || undefined,
      hpMode: state.hpMode,
      hpRoll: state.hpRoll ?? undefined,
      abilityBump: state.abilityBump || undefined,
      favoredBonus: state.favoredBonus,
      skillAllocations: state.skillAllocations,
      chosenFeats: state.chosenFeats,
      chosenFeatures: state.chosenFeatures,
      enforceChoices,
    };
  }

  function render() {
    const preview = previewActorLevelUp(actor, currentPlan(false), ruleset, context);
    const strictPreview = previewActorLevelUp(actor, currentPlan(true), ruleset, context);
    const compatibleArchetypes = loadedArchetypes.filter(a => String(a?.baseClassId) === String(state.classId));
    const stepLabels = ['1. 职业与变体', '2. 生命与属性', '3. 技能与 N 选 K', '4. 数值确认'];

    let bodyHtml = '';
    if (state.step === 0) {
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
        <div class="rpg-lu-section-title">从合集库选择职业 / 兼职</div>
        <div class="rpg-lu-grid">${loadedClasses.map(cls => {
          const selected = state.classId === cls.id;
          return `<button type="button" class="rpg-lu-card${selected ? ' is-selected' : ''}" data-lu-class="${escapeHtml(cls.id)}">
            ${renderIconBadge({ icon: cls.icon || 'sem:class.martial', name: cls.name }, { size: 32 })}
            <span class="rpg-lu-card-text"><strong>${escapeHtml(cls.name)}</strong><small>HD ${escapeHtml(cls.hitDie || 'd8')} · 技能 ${cls.skillRanksPerLevel ?? 2}+INT</small></span>
          </button>`;
        }).join('') || '<small>暂无可用职业合集包</small>'}</div>
        ${compatibleArchetypes.length ? `
          <div class="rpg-lu-section-title">可选变体（Archetype）</div>
          <select class="rpg-lu-search" data-lu-archetype>
            <option value="">不使用变体</option>
            ${compatibleArchetypes.map(arch => `<option value="${escapeHtml(arch.id)}" ${state.archetypeId === arch.id ? 'selected' : ''}>${escapeHtml(arch.name)} — ${escapeHtml(arch.summary || '')}</option>`).join('')}
          </select>
        ` : ''}
      `;
    } else if (state.step === 1) {
      const hitDie = preview.hitDie || 'd8';
      const abilityEntries = Object.entries(ABILITY_LABELS);
      bodyHtml = `
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">生命骰 (${escapeHtml(hitDie)}) · 本级预计 +${preview.hpGain ?? 0} HP（含体质修正 ${preview.conMod >= 0 ? `+${preview.conMod}` : preview.conMod}）</div>
          <div class="rpg-lu-row">
            <label><input type="radio" name="lu-hp-mode" value="average" ${state.hpMode === 'average' ? 'checked' : ''}> 规则平均值</label>
            <label><input type="radio" name="lu-hp-mode" value="max" ${state.hpMode === 'max' ? 'checked' : ''}> 满血</label>
            <label><input type="radio" name="lu-hp-mode" value="roll" ${state.hpMode === 'roll' ? 'checked' : ''}> 手掷${state.hpRoll ? `（当前：${state.hpRoll}）` : ''}</label>
            <button type="button" class="rpg-lu-btn" data-lu-roll-hd>${renderUiIcon('dices')} 掷 1${escapeHtml(hitDie)}</button>
          </div>
        </div>
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">偏爱职业奖励</div>
          <div class="rpg-lu-row">
            <label><input type="radio" name="lu-favored" value="hp" ${state.favoredBonus === 'hp' ? 'checked' : ''}> +1 生命值</label>
            <label><input type="radio" name="lu-favored" value="skill" ${state.favoredBonus === 'skill' ? 'checked' : ''}> +1 技能点</label>
            <label><input type="radio" name="lu-favored" value="none" ${state.favoredBonus === 'none' ? 'checked' : ''}> 无</label>
          </div>
        </div>
        ${preview.abilityBumpAllowed ? `
          <div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">每 4 级属性 +1（Lv.${preview.after?.totalLevel} 解锁）</div>
            <div class="rpg-lu-row">
              ${abilityEntries.map(([k, lbl]) => `<label><input type="radio" name="lu-ability-bump" value="${k}" ${state.abilityBump === k ? 'checked' : ''}> ${escapeHtml(lbl)}</label>`).join('')}
            </div>
          </div>
        ` : '<small>提示：总等级达到 4 / 8 / 12 / 16 / 20 级时可选择 +1 属性点。</small>'}
      `;
    } else if (state.step === 2) {
      const skills = Array.isArray(actor?.system?.skills) ? actor.system.skills : [];
      const availRanks = Math.max(0, (preview.skillRanksPerLevel ?? 0) - (preview.allocatedSkillRanks ?? 0));
      const featFilter = state.featQuery.trim().toLocaleLowerCase();
      const filteredFeats = loadedFeats
        .filter(f => !featFilter || String(f.name || '').toLocaleLowerCase().includes(featFilter))
        .slice(0, 24);

      bodyHtml = `
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">技能点分配（剩余 ${availRanks} / ${preview.skillRanksPerLevel ?? 0}）</div>
          ${skills.length ? `<div class="rpg-lu-grid">${skills.map(sk => {
            const add = Number(state.skillAllocations[sk.id] || 0);
            return `<div class="rpg-lu-row" style="justify-content:space-between;background:#fff;padding:6px 8px;border-radius:6px;border:1px solid #e2e8f0">
              <span><strong>${escapeHtml(sk.name)}</strong> <small>(${sk.ranks}+${add})</small></span>
              <span>
                <button type="button" class="rpg-lu-btn" data-lu-skill-dec="${escapeHtml(sk.id)}" ${add <= 0 ? 'disabled' : ''}>−</button>
                <button type="button" class="rpg-lu-btn" data-lu-skill-inc="${escapeHtml(sk.id)}" ${availRanks <= 0 ? 'disabled' : ''}>+</button>
              </span>
            </div>`;
          }).join('')}</div>` : '<small>角色卡暂无技能条目，跳过或稍后在技能页补充。</small>'}
        </div>
        ${(preview.choices || []).map(ch => {
          return `<div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">${escapeHtml(ch.name)}（必选 ${ch.chooseCount} 项，已选 ${state.chosenFeatures.length}/${preview.requiredFeatureChoices}）</div>
            <div class="rpg-lu-grid">${(ch.options || []).map(opt => {
              const oid = opt.id || opt.name;
              const checked = state.chosenFeatures.includes(oid);
              return `<button type="button" class="rpg-lu-card${checked ? ' is-selected' : ''}" data-lu-feature-opt="${escapeHtml(oid)}" data-lu-max="${preview.requiredFeatureChoices}">
                ${renderIconBadge({ icon: opt.icon || 'sem:class.feature', name: opt.name }, { size: 28 })}
                <span class="rpg-lu-card-text"><strong>${escapeHtml(opt.name)}</strong><small>${escapeHtml(opt.description || '')}</small></span>
              </button>`;
            }).join('')}</div>
          </div>`;
        }).join('')}
        ${preview.generalFeatSlots > 0 ? `
          <div class="rpg-lu-choice-box">
            <div class="rpg-lu-section-title">常规专长选择（Lv.${preview.after?.totalLevel} 可选 ${preview.generalFeatSlots} 项，已选 ${state.chosenFeats.length}）</div>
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
      const slotChanges = Object.entries(strictPreview.spellSlotsDelta || {})
        .map(([lvl, d]) => `${lvl} 环 ${d > 0 ? `+${d}` : d}`)
        .join('、');
      bodyHtml = `
        <table class="rpg-lu-diff-table">
          <thead><tr><th>数值项</th><th>升级前</th><th>升级后</th><th>变化</th></tr></thead>
          <tbody>
            <tr><td>总等级</td><td>Lv.${b.totalLevel ?? 0}</td><td>Lv.${a.totalLevel ?? 0}</td><td class="rpg-lu-diff-pos">+1</td></tr>
            <tr><td>职业</td><td colspan="3"><strong>${escapeHtml(strictPreview.className || '')} Lv.${strictPreview.nextClassLevel ?? 1}</strong>${strictPreview.archetypeName ? `（${escapeHtml(strictPreview.archetypeName)}）` : ''}</td></tr>
            <tr><td>最大 HP</td><td>${b.hpMax ?? 0}</td><td>${a.hpMax ?? 0}</td><td class="rpg-lu-diff-pos">+${strictPreview.hpGain ?? 0}</td></tr>
            <tr><td>BAB</td><td>+${b.bab ?? 0}</td><td>+${a.bab ?? 0}</td><td class="rpg-lu-diff-pos">+${strictPreview.delta?.bab ?? 0}</td></tr>
            <tr><td>强韧 / 反射 / 意志</td><td>+${b.fort ?? 0} / +${b.ref ?? 0} / +${b.will ?? 0}</td><td>+${a.fort ?? 0} / +${a.ref ?? 0} / +${a.will ?? 0}</td><td class="rpg-lu-diff-pos">+${strictPreview.delta?.fort ?? 0} / +${strictPreview.delta?.ref ?? 0} / +${strictPreview.delta?.will ?? 0}</td></tr>
            ${slotChanges ? `<tr><td>法术位变化</td><td colspan="3" class="rpg-lu-diff-pos">${escapeHtml(slotChanges)}</td></tr>` : ''}
            ${strictPreview.abilityBump ? `<tr><td>属性加点</td><td colspan="3" class="rpg-lu-diff-pos">${escapeHtml(ABILITY_LABELS[strictPreview.abilityBump] || strictPreview.abilityBump)} +1</td></tr>` : ''}
          </tbody>
        </table>
        <div class="rpg-lu-choice-box">
          <div class="rpg-lu-section-title">本级新增特性与专长</div>
          <small>${[
            ...(strictPreview.autoFeatures || []).map(f => f.name),
            ...state.chosenFeatures,
            ...state.chosenFeats,
          ].filter(Boolean).join('、') || '无'}</small>
        </div>
      `;
    }

    const errorsHtml = !strictPreview.ok && state.step === 3
      ? `<div class="rpg-lu-errors">${strictPreview.errors.map(e => escapeHtml(e)).join('<br>')}</div>`
      : '';

    backdrop.innerHTML = `
      <div class="rpg-lu-modal">
        <div class="rpg-lu-head">
          <h3>✨ 升级 / 兼职 — ${escapeHtml(actor.name || '角色')}</h3>
          <button type="button" class="rpg-lu-btn" data-lu-close>关闭</button>
        </div>
        <div class="rpg-lu-steps">
          ${stepLabels.map((lbl, idx) => `<span class="rpg-lu-step${state.step === idx ? ' is-active' : ''}">${escapeHtml(lbl)}</span>`).join('')}
        </div>
        <div class="rpg-lu-body">
          ${errorsHtml}
          ${bodyHtml}
        </div>
        <div class="rpg-lu-foot">
          <button type="button" class="rpg-lu-btn" data-lu-prev ${state.step === 0 ? 'disabled' : ''}>上一步</button>
          <div class="rpg-lu-row">
            ${state.step < 3
              ? `<button type="button" class="rpg-lu-btn primary" data-lu-next ${state.step === 0 && !state.classId ? 'disabled' : ''}>下一步</button>`
              : `<button type="button" class="rpg-lu-btn primary" data-lu-submit ${!strictPreview.ok || state.submitting ? 'disabled' : ''}>${state.submitting ? '提交中…' : '确认升级'}</button>`}
          </div>
        </div>
      </div>
    `;

    backdrop.querySelector('[data-lu-close]')?.addEventListener('click', () => close(null));
    backdrop.querySelector('[data-lu-prev]')?.addEventListener('click', () => { state.step = Math.max(0, state.step - 1); render(); });
    backdrop.querySelector('[data-lu-next]')?.addEventListener('click', () => { state.step = Math.min(3, state.step + 1); render(); });
    backdrop.querySelectorAll('[data-lu-class]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.classId = btn.dataset.luClass;
        state.archetypeId = '';
        state.chosenFeatures = [];
        render();
      });
    });
    backdrop.querySelector('[data-lu-archetype]')?.addEventListener('change', event => {
      state.archetypeId = event.target.value;
      state.chosenFeatures = [];
      render();
    });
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
        else if (state.chosenFeatures.length < max) state.chosenFeatures.push(oid);
        render();
      });
    });
    backdrop.querySelector('[data-lu-feat-search]')?.addEventListener('input', event => {
      state.featQuery = event.target.value;
      render();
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
      if (state.submitting) return;
      state.submitting = true;
      render();
      const plan = currentPlan(true);
      const result = applyActorLevelUp(actor, plan, ruleset, context);
      if (result.ok && typeof onCommit === 'function') {
        await onCommit({ plan, context, result });
      }
      close(result);
    });
  }

  render();
  return { close };
}
