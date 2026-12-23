import { DICE_MODE_LABELS, formatRollSummary, parseDiceExpression, resolveDiceMode, rollWithRules } from '../dice/index.js';
import { escapeHtml } from './html.js';
import { renderUiIcon } from './icons.js';

export const STANDARD_DICE = Object.freeze([2, 4, 6, 8, 10, 12, 20, 100]);

/**
 * 纯函数：在现有公式上累加或递减标准骰数量（例如 2d10 → 3d10，或拼成 2d10+1d6）。
 */
export function mutateDiceFormula(rawFormula, sides, delta = 1) {
  const s = Number(sides);
  const d = Number(delta);
  if (!Number.isInteger(s) || s < 2 || !Number.isInteger(d) || d === 0) return String(rawFormula || '').trim();
  const compact = String(rawFormula || '').replace(/\s+/g, '');
  if (!compact) return d > 0 ? `${d}d${s}` : '';

  const parts = [];
  let cursor = 0;
  let updated = false;
  const matcher = /([+-]?)([^+-]+)/g;
  let match;
  while ((match = matcher.exec(compact)) !== null) {
    if (match.index !== cursor) return d > 0 ? `${compact}+${d}d${s}` : compact;
    cursor = matcher.lastIndex;
    const sign = match[1] || '';
    const body = match[2];
    const simpleDice = /^(\d*)d(\d+)$/i.exec(body);
    if (!updated && simpleDice && Number(simpleDice[2]) === s && sign !== '-') {
      const currentCount = simpleDice[1] ? Number(simpleDice[1]) : 1;
      const nextCount = Math.min(100, currentCount + d);
      updated = true;
      if (nextCount > 0) parts.push({ sign, body: `${nextCount}d${s}` });
      continue;
    }
    parts.push({ sign, body });
  }
  if (!updated && d > 0) {
    parts.push({ sign: parts.length ? '+' : '', body: `${d}d${s}` });
  }
  if (!parts.length) return '';
  return parts.map((part, index) => {
    if (index === 0 && part.sign === '+') return part.body;
    return `${part.sign}${part.body}`;
  }).join('');
}

export function countSimpleDiceInFormula(rawFormula) {
  const counts = new Map();
  const compact = String(rawFormula || '').replace(/\s+/g, '');
  const matcher = /([+-]?)(\d*)d(\d+)(?=$|[+-])/gi;
  let match;
  while ((match = matcher.exec(compact)) !== null) {
    if (match[1] === '-') continue;
    const sides = Number(match[3]);
    const count = match[2] ? Number(match[2]) : 1;
    if (STANDARD_DICE.includes(sides) && Number.isInteger(count) && count > 0) {
      counts.set(sides, (counts.get(sides) || 0) + count);
    }
  }
  return counts;
}

export function combineFormulaWithModifier(rawFormula, rawModifier) {
  const formula = String(rawFormula || '').trim();
  if (!formula) return '';
  const modifier = Number(rawModifier);
  if (!Number.isFinite(modifier) || modifier === 0) return formula;
  const intMod = Math.trunc(modifier);
  if (intMod === 0) return formula;
  const hasTopOperator = /[+\-*/]/.test(formula);
  const base = hasTopOperator && /[*/]/.test(formula) ? `(${formula})` : formula;
  return intMod > 0 ? `${base}+${intMod}` : `${base}${intMod}`;
}

export function createDiceTraySystem() {
  return Object.freeze({
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const shell = mapElement.closest('.app-shell') || documentNode.body || documentNode;
      if (!shell) return;

      const tray = documentNode.createElement('section');
      tray.className = 'rpgmap-dice-tray';
      tray.dataset.diceTray = 'true';
      tray.setAttribute('aria-label', '掷骰模拟器');
      tray.hidden = true;

      const rulesetDefaultMode = api.ruleset?.dice?.defaultMode || 'raw';
      const rulesetDefaultThreshold = api.ruleset?.dice?.defaultThreshold ?? 7;
      const defaultModeLabel = `规则默认（${DICE_MODE_LABELS[rulesetDefaultMode] || '纯掷骰'}）`;

      tray.innerHTML = `
        <header class="dice-tray-head">
          <span class="dice-tray-title">${renderUiIcon('dices', { size: 17 })}<strong>掷骰模拟器</strong></span>
          <div class="dice-tray-head-actions">
            <button type="button" class="dice-tray-ghost" data-dice-clear title="清空公式与修正值">清空</button>
            <button type="button" class="dice-tray-ghost" data-dice-close aria-label="收起掷骰面板" title="收起（Esc）">${renderUiIcon('x', { size: 16 })}</button>
          </div>
        </header>
        <form class="dice-tray-body" data-dice-form>
          <div class="dice-tray-grid" role="group" aria-label="快捷骰子（左键累加，右键递减）">
            ${STANDARD_DICE.map(sides => `<button type="button" class="dice-chip" data-dice-sides="${sides}" title="左键 +1d${sides}，右键或长按 -1d${sides}"><span>d${sides}</span><small data-dice-count="${sides}" hidden></small></button>`).join('')}
          </div>
          <p class="dice-tray-hint">左键连点累加 · 右键/长按减少 · 可直接编辑进阶公式</p>
          <div class="dice-tray-row">
            <select class="dice-field-grow" data-dice-favorites aria-label="常用骰式"></select>
            <button type="button" class="small-button" data-dice-save>收藏</button>
            <button type="button" class="small-button" data-dice-remove>移除</button>
          </div>
          <div class="dice-tray-row dice-tray-formula-row">
            <label class="dice-field dice-field-grow"><span>公式</span><input type="text" maxlength="200" autocomplete="off" spellcheck="false" data-dice-formula placeholder="5d5、2d20kh1+7、8d10cs>=7"></label>
            <label class="dice-field dice-field-mod"><span>修正</span><input type="number" step="1" value="0" data-dice-modifier></label>
          </div>
          <div class="dice-tray-row">
            <label class="dice-field dice-field-grow"><span>判定模式</span>
              <select data-dice-mode>
                <option value="auto">${escapeHtml(defaultModeLabel)}</option>
                <option value="raw">纯掷骰</option>
                <option value="high-roll">高者胜（DC / AC）</option>
                <option value="low-roll">低者胜（技能值）</option>
                <option value="infinite-horror">无限成功数（d10）</option>
              </select>
            </label>
            <label class="dice-field dice-field-target"><span>目标值</span><input type="number" step="1" data-dice-target placeholder="可选"></label>
          </div>
          <div class="dice-tray-ih-options" data-dice-ih-options>
            <label class="dice-inline-field"><span>成功阈值</span><input type="number" min="2" max="10" step="1" value="${escapeHtml(String(rulesetDefaultThreshold))}" data-dice-threshold></label>
            <label class="dice-check"><input type="checkbox" data-dice-explode><span>10 重骰</span></label>
            <label class="dice-check"><input type="checkbox" data-dice-extra-ten><span>10 双成功</span></label>
          </div>
          <div class="dice-tray-row">
            <label class="dice-field dice-field-grow"><span>用途备注</span><input type="text" maxlength="80" autocomplete="off" data-dice-label placeholder="可选，例如：先攻检定"></label>
            <label class="dice-check dice-blind-check"><input type="checkbox" data-dice-blind><span>暗骰</span></label>
          </div>
          <div class="dice-tray-3d-row" data-dice3d-controls>
            <label class="dice-check" title="开启或关闭本机 3D 物理骰子动画"><input type="checkbox" data-dice3d-enabled checked><span>3D 骰子</span></label>
            <label class="dice-check" title="开启后，聊天卡片等待 3D 骰子落地后再揭晓最终点数"><input type="checkbox" data-dice3d-reveal checked><span>落地揭晓</span></label>
            <label class="dice-check" title="开启或关闭 3D 骰子碰撞音效"><input type="checkbox" data-dice3d-sound checked><span>骰子音效</span></label>
            <button type="button" class="dice-appearance-btn" data-dice3d-appearance title="自定义 3D 骰子皮肤、材质与逐面符号">外观设置</button>
          </div>
          <div class="dice-tray-footer">
            <span class="dice-tray-status" role="status" aria-live="polite" data-dice-status>点击快捷骰或输入公式后掷骰</span>
            <button type="submit" class="dice-roll-submit" data-dice-submit>掷骰</button>
          </div>
        </form>
      `;
      shell.append(tray);

      const form = tray.querySelector('[data-dice-form]');
      const formulaInput = tray.querySelector('[data-dice-formula]');
      const modifierInput = tray.querySelector('[data-dice-modifier]');
      const modeSelect = tray.querySelector('[data-dice-mode]');
      const targetInput = tray.querySelector('[data-dice-target]');
      const ihOptions = tray.querySelector('[data-dice-ih-options]');
      const thresholdInput = tray.querySelector('[data-dice-threshold]');
      const explodeInput = tray.querySelector('[data-dice-explode]');
      const extraTenInput = tray.querySelector('[data-dice-extra-ten]');
      const labelInput = tray.querySelector('[data-dice-label]');
      const blindInput = tray.querySelector('[data-dice-blind]');
      const dice3dEnabledInput = tray.querySelector('[data-dice3d-enabled]');
      const dice3dRevealInput = tray.querySelector('[data-dice3d-reveal]');
      const dice3dSoundInput = tray.querySelector('[data-dice3d-sound]');
      const dice3dAppearanceBtn = tray.querySelector('[data-dice3d-appearance]');
      const statusNode = tray.querySelector('[data-dice-status]');
      const submitButton = tray.querySelector('[data-dice-submit]');

      let busy = false;
      let longPressTimer = null;
      let longPressTriggered = false;

      function setStatus(text, isError = false) {
        statusNode.textContent = text;
        statusNode.dataset.error = String(isError);
      }

      function syncDiceCounts() {
        const counts = countSimpleDiceInFormula(formulaInput.value);
        for (const sides of STANDARD_DICE) {
          const badge = tray.querySelector(`[data-dice-count="${sides}"]`);
          const count = counts.get(sides) || 0;
          if (!badge) continue;
          badge.hidden = count <= 0;
          badge.textContent = count > 0 ? String(count) : '';
        }
      }

      function syncModeOptions() {
        const effective = resolveDiceMode(modeSelect.value, api.ruleset);
        ihOptions.hidden = effective !== 'infinite-horror';
      }

      function syncTriggerButtons() {
        const open = !tray.hidden;
        for (const btn of shell.querySelectorAll?.('[data-dice-tool],[data-chat-action="dice"]') || []) {
          btn.classList.toggle('active', open);
          btn.setAttribute('aria-expanded', String(open));
        }
      }

      function open() {
        tray.hidden = false;
        syncModeOptions();
        syncDiceCounts();
        syncTriggerButtons();
        formulaInput.focus?.();
      }

      function close() {
        tray.hidden = true;
        syncTriggerButtons();
      }

      function toggle() {
        if (tray.hidden) open();
        else close();
      }

      function adjustDie(sides, delta) {
        formulaInput.value = mutateDiceFormula(formulaInput.value, sides, delta);
        syncDiceCounts();
      }

      async function performRoll(overrides = {}) {
        if (busy) return false;
        const baseFormula = overrides.expression ?? formulaInput.value.trim();
        const modValue = overrides.expression !== undefined ? 0 : (Number(modifierInput.value) || 0);
        const expression = combineFormulaWithModifier(baseFormula, modValue);
        if (!expression) {
          setStatus('请先点击快捷骰或输入公式', true);
          formulaInput.focus?.();
          return false;
        }
        const mode = overrides.mode ?? modeSelect.value ?? 'auto';
        const rawTarget = overrides.target !== undefined ? overrides.target : targetInput.value.trim();
        const target = rawTarget === '' || rawTarget === null ? null : Number(rawTarget);
        const threshold = Number(overrides.threshold ?? thresholdInput.value) || rulesetDefaultThreshold;
        const explodeOnTen = Boolean(overrides.explodeOnTen ?? explodeInput.checked);
        const extraSuccessOnTen = Boolean(overrides.extraSuccessOnTen ?? extraTenInput.checked);
        const label = String(overrides.label ?? labelInput.value ?? '').trim();
        const blind = Boolean(overrides.blind ?? blindInput.checked);
        const tokenId = overrides.tokenId != null && overrides.tokenId !== '' ? String(overrides.tokenId).trim() : '';
        const actorId = overrides.actorId != null && overrides.actorId !== '' ? String(overrides.actorId).trim() : '';
        const rollKind = overrides.rollKind != null && overrides.rollKind !== '' ? String(overrides.rollKind).trim() : '';

        busy = true;
        submitButton.disabled = true;
        setStatus('正在掷骰…');
        try {
          const multiplayer = api.multiplayer?.getStatus?.();
          if (multiplayer?.connected && typeof api.multiplayer.rollDice === 'function') {
            const ack = await api.multiplayer.rollDice({
              expression,
              mode,
              target,
              threshold,
              explodeOnTen,
              extraSuccessOnTen,
              label,
              blind,
              ...(tokenId ? { tokenId } : {}),
              ...(actorId ? { actorId } : {}),
              ...(rollKind ? { rollKind } : {}),
            });
            if (ack?.redacted) {
              setStatus('暗骰已送达主持人');
            } else if (ack?.result) {
              setStatus(formatRollSummary(ack.result, { label, blind }));
            } else {
              setStatus('掷骰已记录');
            }
            return ack;
          }

          const rollResult = rollWithRules(expression, {
            ruleset: api.ruleset,
            mode,
            target,
            threshold,
            explodeOnTen,
            extraSuccessOnTen,
          });
          const summary = formatRollSummary(rollResult, { label, blind });
          await Promise.resolve(api.chat?.roll?.(summary, {
            kind: 'dice-roll',
            visibility: blind ? 'gm' : 'public',
            ...(label ? { label } : {}),
            ...(tokenId ? { tokenId } : {}),
            ...(actorId ? { actorId } : {}),
            ...(rollKind ? { rollKind } : {}),
            roll: rollResult,
            evaluation: rollResult.evaluation,
          }));
          setStatus(summary);
          return rollResult;
        } catch (error) {
          setStatus(error?.message || '掷骰失败', true);
          return false;
        } finally {
          busy = false;
          submitButton.disabled = false;
        }
      }

      tray.addEventListener('click', event => {
        if (event.target.closest?.('[data-dice-close]')) {
          close();
          return;
        }
        if (event.target.closest?.('[data-dice-clear]')) {
          formulaInput.value = '';
          modifierInput.value = '0';
          labelInput.value = '';
          targetInput.value = '';
          syncDiceCounts();
          setStatus('已清空');
          formulaInput.focus?.();
          return;
        }
        const dieBtn = event.target.closest?.('[data-dice-sides]');
        if (dieBtn) {
          if (longPressTriggered) {
            longPressTriggered = false;
            return;
          }
          adjustDie(Number(dieBtn.dataset.diceSides), 1);
        }
      });

      tray.addEventListener('contextmenu', event => {
        const dieBtn = event.target.closest?.('[data-dice-sides]');
        if (!dieBtn) return;
        event.preventDefault();
        adjustDie(Number(dieBtn.dataset.diceSides), -1);
      });

      tray.addEventListener('pointerdown', event => {
        const dieBtn = event.target.closest?.('[data-dice-sides]');
        if (!dieBtn || event.button !== 0) return;
        longPressTriggered = false;
        clearTimeout(longPressTimer);
        const sides = Number(dieBtn.dataset.diceSides);
        longPressTimer = setTimeout(() => {
          longPressTriggered = true;
          adjustDie(sides, -1);
        }, 450);
      });

      const cancelLongPress = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      };
      tray.addEventListener('pointerup', cancelLongPress);
      tray.addEventListener('pointerleave', cancelLongPress);
      tray.addEventListener('pointercancel', cancelLongPress);

      function syncDice3dSwitches(settings = api.dice3d?.getSettings?.()) {
        const enabled = settings ? Boolean(settings.enabled) : true;
        const reveal = settings ? Boolean(settings.revealOnLand) : true;
        const sound = settings ? Boolean(settings.soundEnabled) : true;
        if (dice3dEnabledInput) dice3dEnabledInput.checked = enabled;
        if (dice3dRevealInput) {
          dice3dRevealInput.checked = reveal;
          dice3dRevealInput.disabled = !enabled;
        }
        if (dice3dSoundInput) {
          dice3dSoundInput.checked = sound;
          dice3dSoundInput.disabled = !enabled;
        }
      }

      dice3dEnabledInput?.addEventListener('change', () => {
        api.dice3d?.setEnabled?.(dice3dEnabledInput.checked);
        syncDice3dSwitches();
      });
      dice3dRevealInput?.addEventListener('change', () => {
        api.dice3d?.setRevealOnLand?.(dice3dRevealInput.checked);
        syncDice3dSwitches();
      });
      dice3dSoundInput?.addEventListener('change', () => {
        api.dice3d?.setSoundEnabled?.(dice3dSoundInput.checked);
        syncDice3dSwitches();
      });
      dice3dAppearanceBtn?.addEventListener('click', () => {
        void api.dice3d?.openAppearanceEditor?.();
      });
      const offDice3d = api.dice3d?.subscribe?.(syncDice3dSwitches);

      formulaInput.addEventListener('input', syncDiceCounts);
      const saved = tray.querySelector('[data-dice-favorites]');
      const storageKey = 'rpgmap.dice.favorites.' + (api.ruleset?.id || 'base');
      let favorites = [];
      try {
        const loaded = JSON.parse(localStorage.getItem(storageKey));
        if (Array.isArray(loaded)) favorites = loaded.filter(v => typeof v === 'string' && v.length <= 200).slice(0, 24);
      } catch { /* Storage may be disabled. */ }
      function listFavorites(selected = '') {
        saved.replaceChildren(new Option('常用骰式', ''), ...favorites.map(v => new Option(v, v)));
        saved.value = selected;
        tray.querySelector('[data-dice-remove]').disabled = !selected;
      }
      function updateFavorites(value, add) {
        favorites = favorites.filter(item => item !== value);
        if (add) favorites = [value, ...favorites].slice(0, 24);
        listFavorites(add ? value : '');
        try { localStorage.setItem(storageKey, JSON.stringify(favorites)); }
        catch { setStatus('当前只能临时保存骰式', true); }
      }
      saved.onchange = () => {
        if (saved.value) { formulaInput.value = saved.value; modifierInput.value = '0'; syncDiceCounts(); }
        tray.querySelector('[data-dice-remove]').disabled = !saved.value;
      };
      tray.querySelector('[data-dice-save]').onclick = () => {
        try {
          const value = combineFormulaWithModifier(formulaInput.value, modifierInput.value);
          if (!value || value.length > 200) throw new Error('请输入 1 至 200 字符的骰式');
          parseDiceExpression(value);
          updateFavorites(value, true);
        } catch (error) { setStatus(error.message, true); }
      };
      tray.querySelector('[data-dice-remove]').onclick = () => updateFavorites(saved.value, false);
      listFavorites();
      modeSelect.addEventListener('change', syncModeOptions);
      form.addEventListener('submit', event => {
        event.preventDefault();
        void performRoll();
      });

      const trayHead = tray.querySelector('.dice-tray-head');
      const windowNode = documentNode.defaultView || globalThis;
      let dragState = null;

      function clampTrayPosition(left, top) {
        const vw = windowNode.innerWidth || 1280;
        const vh = windowNode.innerHeight || 720;
        const rect = tray.getBoundingClientRect();
        const width = rect.width || 372;
        const height = rect.height || 320;
        const margin = 8;
        const maxLeft = Math.max(margin, vw - width - margin);
        const maxTop = Math.max(margin, vh - height - margin);
        return {
          left: Math.min(maxLeft, Math.max(margin, left)),
          top: Math.min(maxTop, Math.max(margin, top)),
        };
      }

      function applyDraggedPosition(left, top) {
        const clamped = clampTrayPosition(left, top);
        tray.dataset.dragged = 'true';
        tray.style.left = `${Math.round(clamped.left)}px`;
        tray.style.top = `${Math.round(clamped.top)}px`;
        tray.style.right = 'auto';
        tray.style.bottom = 'auto';
      }

      const onHeadPointerDown = event => {
        if (event.button !== 0) return;
        if (event.target?.closest?.('button,input,select,a')) return;
        const rect = tray.getBoundingClientRect();
        dragState = {
          pointerId: event.pointerId,
          offsetX: event.clientX - rect.left,
          offsetY: event.clientY - rect.top,
        };
        trayHead?.setPointerCapture?.(event.pointerId);
        event.preventDefault();
      };

      const onHeadPointerMove = event => {
        if (!dragState || event.pointerId !== dragState.pointerId) return;
        applyDraggedPosition(event.clientX - dragState.offsetX, event.clientY - dragState.offsetY);
      };

      const onHeadPointerEnd = event => {
        if (!dragState || event.pointerId !== dragState.pointerId) return;
        trayHead?.releasePointerCapture?.(event.pointerId);
        dragState = null;
      };

      const onWindowResize = () => {
        if (tray.hidden || tray.dataset.dragged !== 'true') return;
        const rect = tray.getBoundingClientRect();
        applyDraggedPosition(rect.left, rect.top);
      };

      trayHead?.addEventListener('pointerdown', onHeadPointerDown);
      trayHead?.addEventListener('pointermove', onHeadPointerMove);
      trayHead?.addEventListener('pointerup', onHeadPointerEnd);
      trayHead?.addEventListener('pointercancel', onHeadPointerEnd);
      windowNode.addEventListener?.('resize', onWindowResize);

      const onKeyDown = event => {
        if (event.key === 'Escape' && !tray.hidden) {
          event.preventDefault();
          close();
        }
      };
      documentNode.addEventListener('keydown', onKeyDown);

      api.dice = Object.freeze({
        open,
        close,
        toggle,
        roll: performRoll,
        isOpen: () => !tray.hidden,
      });

      const offDestroy = api.on?.('app:destroy', () => {
        cancelLongPress();
        offDice3d?.();
        trayHead?.removeEventListener('pointerdown', onHeadPointerDown);
        trayHead?.removeEventListener('pointermove', onHeadPointerMove);
        trayHead?.removeEventListener('pointerup', onHeadPointerEnd);
        trayHead?.removeEventListener('pointercancel', onHeadPointerEnd);
        windowNode.removeEventListener?.('resize', onWindowResize);
        documentNode.removeEventListener('keydown', onKeyDown);
        tray.remove();
      });

      syncModeOptions();
      syncDiceCounts();
      syncDice3dSwitches();
      syncTriggerButtons();
      return () => offDestroy?.();
    },
  });
}
