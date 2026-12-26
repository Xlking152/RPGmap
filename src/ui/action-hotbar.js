import { combatScope } from './combat-hud-resources.js';
import { escapeHtml } from './html.js';
import { inspectActionResourceCost } from '../actions/resolution.js';
import { cardLabels, detailSlot } from './cards/controls.js';
import { isSupportedSpell } from '../actions/spell-cast.js';
import { openCastDialog } from '../actions/ui/cast-dialog.js';
import { openActionEditorModal } from '../actions/ui/editor-modal.js';
import { installActionUiStyles } from '../actions/ui/sheet-panel.js';
import { deriveActorDocument } from '../actor/index.js';
import { describeHealth, healthOperationPresentation, healthTypeLabel } from '../health/model.js';
import { resolveActiveDistanceUnit } from '../measurement/units.js';

const STYLE_ID = 'rpgmap-action-hotbar-style';

export function installHotbarStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpg-hotbar { position:absolute; z-index:1650; left:50%; bottom:max(12px,env(safe-area-inset-bottom)); transform:translateX(-50%); display:flex; align-items:center; gap:6px; max-width:calc(100% - 260px); padding:5px 8px; border:1px solid rgba(38,60,62,.28); border-radius:10px; background:rgba(248,250,247,.96); box-shadow:0 10px 28px rgba(18,27,29,.22); color:#223134; font-size:12px; overflow-x:auto; scrollbar-width:thin; }
    .rpg-hotbar[hidden],
    body[data-combat-hud-active="true"] .rpg-hotbar { display:none !important; }
    .rpg-hotbar-hp { display:flex; align-items:center; gap:5px; padding-right:6px; border-right:1px solid rgba(38,60,62,.16); flex:0 0 auto; }
    .rpg-hotbar-hp-label { font-weight:700; white-space:nowrap; font-size:11px; color:#2b4744; max-width:96px; overflow:hidden; text-overflow:ellipsis; }
    .rpg-hotbar-hp-val { font-family:ui-monospace,Consolas,monospace; font-size:11px; font-weight:700; color:#1c6c4d; white-space:nowrap; }
    .rpg-hotbar-hp-input { width:68px; padding:3px 6px; border:1px solid #b8c6c4; border-radius:6px; font:inherit; font-size:11px; background:#fff; color:#223134; }
    .rpg-hotbar-slots { display:flex; align-items:center; gap:4px; flex:0 1 auto; min-width:0; }
    .rpg-hotbar-slot { position:relative; display:flex; flex-direction:column; justify-content:center; min-width:56px; max-width:96px; height:40px; padding:3px 6px 3px 16px; border:1px solid #cbd6d4; border-radius:7px; background:#fff; color:#223134; cursor:pointer; font:inherit; text-align:left; transition:border-color .12s,background .12s; }
    .rpg-hotbar-slot:hover:not(:disabled) { border-color:#087e85; background:#e7f4f5; }
    .rpg-hotbar-slot:disabled { opacity:.42; cursor:default; }
    .rpg-hotbar-key { position:absolute; left:4px; top:3px; font:700 9px/1 ui-monospace,monospace; color:#647477; }
    .rpg-hotbar-name { font-size:11px; font-weight:700; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .rpg-hotbar-cost { position:absolute; right:3px; bottom:2px; padding:0 3px; border-radius:4px; font:700 9px/1.25 ui-monospace,monospace; background:#eef0fb; color:#4252a6; }
    .rpg-hotbar-cost.is-empty { background:#fdecec; color:#b42318; }
    .rpg-hotbar-tools { display:flex; align-items:center; gap:4px; padding-left:6px; border-left:1px solid rgba(38,60,62,.16); flex:0 0 auto; }
    .rpg-hotbar-tools button { height:32px; padding:0 7px; border:1px solid #cbd6d4; border-radius:6px; background:#fff; color:#223134; cursor:pointer; font:inherit; font-size:11px; white-space:nowrap; }
    .rpg-hotbar-tools button:hover { border-color:#087e85; background:#e7f4f5; }
    @media(max-width:1180px) {
      .rpg-hotbar { left:12px; right:232px; transform:none; max-width:none; }
    }
    @media(max-width:780px) {
      .rpg-hotbar { left:8px; right:8px; transform:none; max-width:none; bottom:max(8px,env(safe-area-inset-bottom)); }
    }
  `;
  documentNode.head.append(style);
}

export function isEditableKeyboardTarget(target) {
  if (!target) return false;
  if (target.isContentEditable === true) return true;
  if (typeof target.closest === 'function') {
    return Boolean(target.closest('input,textarea,select,[contenteditable="true"],[contenteditable=""]'));
  }
  const tag = String(target.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select';
}

export function parseQuickHpDelta(rawInput) {
  const text = String(rawInput ?? '').replace(/\s+/g, '');
  if (!text) return null;
  const match = /^([+-])(\d+)$/.exec(text);
  if (!match) return null;
  const amount = Number(match[2]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return {
    kind: match[1] === '-' ? 'damage' : 'healing',
    amount: Math.min(100_000, Math.floor(amount)),
  };
}

export function resolveHotbarSlots(actor, { ruleset = null, limit = 9 } = {}) {
  const actions = Array.isArray(actor?.system?.actions) ? actor.system.actions : [];
  const slots = [];
  const count = Math.max(1, Math.min(9, Math.floor(Number(limit) || 9)));
  for (let i = 0; i < count; i += 1) {
    const action = actions[i] || null;
    if (!action) {
      slots.push({ index: i + 1, action: null, costBadge: null });
      continue;
    }
    const sources = actor.system?.spellcasting?.sources;
    const spell = action.category === 'spell' && isSupportedSpell(action, ruleset);
    const rank = spell && sources?.length === 1 ? ruleset?.presentation?.spellLevelFor?.(sources[0], action.id) : null;
    const costInfo = spell && sources?.length > 1 ? null :
      inspectActionResourceCost(rank != null ? { ...action, cost: { type: 'spellSlot', spellLevel: rank } } : action, actor, { ruleset });
    const costBadge = costInfo
      ? {
        text: costInfo.blocked ? '!' : costInfo.infinite ? '∞' : `${costInfo.current}/${costInfo.max}`,
        depleted: !costInfo.sufficient,
        label: costInfo.label,
        current: costInfo.current,
        max: costInfo.max,
        infinite: costInfo.infinite === true,
      }
      : null;
    slots.push({ index: i + 1, action, costBadge });
  }
  return slots;
}

export function handleHotbarKeydown(event, { getSlots, onTriggerSlot } = {}) {
  if (!event || event.defaultPrevented) return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (isEditableKeyboardTarget(event.target)) return false;
  const key = String(event.key || '');
  if (!/^[1-9]$/.test(key)) return false;
  const slotIndex = Number(key);
  const slots = typeof getSlots === 'function' ? getSlots() : [];
  const slot = slots.find(item => item.index === slotIndex && item.action);
  if (!slot) return false;
  event.preventDefault?.();
  onTriggerSlot?.(slot);
  return true;
}

export function createActionHotbarSystem() {
  return Object.freeze({
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const host = mapElement.parentElement || documentNode.body;
      installHotbarStyles(documentNode);
      installActionUiStyles(documentNode);
      if (host && windowNode.getComputedStyle?.(host).position === 'static') host.style.position = 'relative';

      const bar = documentNode.createElement('aside');
      bar.className = 'rpg-hotbar';
      bar.dataset.actionHotbar = 'true';
      bar.setAttribute('aria-label', '快捷动作栏');
      bar.hidden = true;
      host.append(bar);

      let aiming = false;
      let destroyed = false;

      const status = msg => api.setStatus?.(msg);
      const isGmRole = () => {
        const mp = api.multiplayer?.getStatus?.();
        return !mp?.connected || mp.session?.role === 'gm';
      };

      const resolveActiveCaster = () => {
        if (api.ruleset?.ui?.layout || !combatScope(api)) return null;
        const tokenId = api.selection?.getPrimaryTokenId?.() || null;
        if (!tokenId) return null;
        const token = api.tokens?.get?.(tokenId);
        if (!token || token.audienceRestricted) return null;
        const mp = api.multiplayer?.getStatus?.();
        if (mp?.connected && api.multiplayer?.canControlToken?.(token.id) !== true) return null;
        let actor = null;
        try { actor = api.tokens?.resolveActor?.(token.id)?.actor || api.tokens?.getActor?.(token.actorId) || null; }
        catch { actor = api.tokens?.getActor?.(token.actorId) || null; }
        if (!actor) return null;
        return { token, actor, scope: combatScope(api) };
      };

      const getCurrentSlots = () => {
        const ctx = resolveActiveCaster();
        return ctx ? resolveHotbarSlots(ctx.actor, { ruleset: api.ruleset }) : [];
      };

      const triggerCast = (ctx, action) => {
        if (!ctx || !action) return;
        if (api.actions?.quickSpell?.(action) || api.actions?.activeAbility?.(action, ctx.actor)) {
          api.actions.beginCast({ action, casterTokenId: ctx.token.id, casterActorId: ctx.actor.id });
          return;
        }
        const selectedIds = api.selection?.getSelectedTokenIds?.() || [];
        openCastDialog({
          api, documentNode,
          action,
          casterActor: ctx.actor,
          casterToken: ctx.token,
          selectedTargetIds: selectedIds,
          ruleset: api.ruleset,
          worldSettings: api.getState?.()?.preferences?.worldV2?.settings || null,
          isGm: isGmRole(),
          bypassIfPreferred: true,
          onAim: opts => {
            api.actions?.beginCast?.({
              action,
              casterTokenId: ctx.token.id,
              casterActorId: ctx.actor.id,
              ...opts,
            });
          },
          onCastNow: opts => {
            void api.actions?.castImmediate?.({
              action,
              casterTokenId: ctx.token.id,
              casterActorId: ctx.actor.id,
              ...opts,
            });
          },
        });
      };

      const applyQuickHp = async rawText => {
        const ctx = resolveActiveCaster();
        if (!ctx) return false;
        const parsed = parseQuickHpDelta(rawText);
        if (!parsed) {
          status('快速改血格式：输入 -12 扣血或 +8 治疗后回车');
          return false;
        }
        const opConfig = healthOperationPresentation(parsed.kind, { ruleset: api.ruleset });
        const type = opConfig.defaultType;
        try {
          const results = parsed.kind === 'damage'
            ? await api.health?.applyDamageToTokenIds?.([ctx.token.id], { amount: parsed.amount, type })
            : await api.health?.applyHealingToTokenIds?.([ctx.token.id], { amount: parsed.amount, type });
          if (!results?.length) {
            status('快速改血未生效：当前无法修改该棋子生命');
            return false;
          }
          const targets = results.map(result => ({
            actorId: result.actorId,
            actorName: result.actorName,
            before: describeHealth(result.before, { ruleset: api.ruleset }).summary,
            after: describeHealth(result.after, { ruleset: api.ruleset }).summary,
            status: describeHealth(result.after, { ruleset: api.ruleset }).status,
            applied: result.applied,
            overflow: result.overflow,
          }));
          const typeLabel = healthTypeLabel(parsed.kind, type, { ruleset: api.ruleset });
          const text = parsed.kind === 'damage'
            ? `${ctx.token.name || ctx.actor.name} 受到 ${parsed.amount} 点${typeLabel}`
            : `${ctx.token.name || ctx.actor.name} 恢复 ${results[0].applied || 0} 点${typeLabel}`;
          api.chat?.[parsed.kind]?.(text, {
            amount: parsed.amount,
            ...(parsed.kind === 'damage' ? { damageType: type } : { healingType: type }),
            targets,
          });
          status(text);
          return true;
        } catch (error) {
          status(`快速改血失败：${error?.message || error}`);
          return false;
        }
      };

      const render = () => {
        if (destroyed) return;
        const ctx = resolveActiveCaster();
        const combatHudActive = documentNode.body?.dataset?.combatHudActive === 'true';
        if (!ctx || aiming || api.actions?.isAiming?.() || combatHudActive) {
          bar.hidden = true;
          if (!ctx || combatHudActive) bar.innerHTML = '';
          return;
        }
        const hpInputFocused = documentNode.activeElement?.matches?.('[data-hotbar-hp-input]');
        const preservedDraft = hpInputFocused ? documentNode.activeElement.value : '';
        const health = api.health?.resolveToken?.(ctx.token.id);
        const hpText = health && Number.isFinite(Number(health.current)) && Number.isFinite(Number(health.max))
          ? `${health.current}/${health.max}`
          : '—';
        const slots = resolveHotbarSlots(ctx.actor, { ruleset: api.ruleset });
        const name = ctx.token.name || ctx.actor.name || '角色';

        const labels = api.ruleset?.actor?.cardLibrary && cardLabels(ctx.actor.system);
        const slotsHtml = slots.map(slot => {
          if (!slot.action) {
            return `<button type="button" class="rpg-hotbar-slot" disabled data-hotbar-slot="${slot.index}" title="空槽位 ${slot.index}"><span class="rpg-hotbar-key">${slot.index}</span><span class="rpg-hotbar-name">—</span></button>`;
          }
          const badge = slot.costBadge
            ? `<span class="rpg-hotbar-cost${slot.costBadge.depleted ? ' is-empty' : ''}" title="${escapeHtml(slot.costBadge.label)}">${escapeHtml(slot.costBadge.text)}</span>`
            : '';
          const label = labels?.get(slot.action.id)?.name || slot.action.name;
          const button = `<button type="button" class="rpg-hotbar-slot" data-hotbar-slot="${slot.index}" data-action-id="${escapeHtml(slot.action.id)}" title="[${slot.index}] ${escapeHtml(label)}"><span class="rpg-hotbar-key">${slot.index}</span><span class="rpg-hotbar-name">${escapeHtml(label)}</span>${badge}</button>`;
          return api.ruleset?.actor?.cardLibrary ? detailSlot(button, slot.action.id, label) : button;
        }).join('');

        bar.innerHTML = `<form class="rpg-hotbar-hp" data-hotbar-hp-form>
            <span class="rpg-hotbar-hp-label" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
            <span class="rpg-hotbar-hp-val">HP ${escapeHtml(hpText)}</span>
            <input type="text" class="rpg-hotbar-hp-input" data-hotbar-hp-input placeholder="-12 / +8" aria-label="快速改血（如 -12 或 +8，回车确认）" value="${escapeHtml(preservedDraft)}" autocomplete="off">
          </form>
          <div class="rpg-hotbar-slots" role="group" aria-label="技能快捷槽 1 到 9">${slotsHtml}</div>
          <div class="rpg-hotbar-tools">
            ${api.ruleset?.actor?.cardLibrary && ctx.actor.system?.cardLibrary?.length ? '<button type="button" data-rc-shortcut="">规则卡</button>' : ''}
            <button type="button" data-hotbar-tool="add" title="为当前角色添加技能">+ 技能</button>
            <button type="button" data-hotbar-tool="sheet" title="打开角色卡">角色卡</button>
          </div>`;
        bar.hidden = false;
        if (hpInputFocused) bar.querySelector('[data-hotbar-hp-input]')?.focus();
      };

      bar.addEventListener('click', event => {
        const info = event.target.closest?.('[data-rc-shortcut]');
        if (info && api.ruleset?.actor?.cardLibrary) {
          const ctx = resolveActiveCaster();
          if (ctx) void import('./cards/detail.js').then(m => {
            const current = !destroyed && resolveActiveCaster();
            if (current && current.scope === ctx.scope && current.token.id === ctx.token.id && current.actor.id === ctx.actor.id) m.inspectShortcut(documentNode, api, ctx, info.dataset.rcShortcut);
          });
          return;
        }
        const slotBtn = event.target.closest?.('[data-hotbar-slot]');
        if (slotBtn && !slotBtn.disabled) {
          const ctx = resolveActiveCaster();
          const idx = Number(slotBtn.dataset.hotbarSlot);
          const slot = ctx ? resolveHotbarSlots(ctx.actor, { ruleset: api.ruleset }).find(s => s.index === idx) : null;
          if (slot?.action) triggerCast(ctx, slot.action);
          return;
        }
        const tool = event.target.closest?.('[data-hotbar-tool]')?.dataset.hotbarTool;
        if (!tool) return;
        const ctx = resolveActiveCaster();
        if (!ctx) return;
        if (tool === 'sheet') {
          void api.entities?.openToken?.(ctx.token.id, 'actions');
        } else if (tool === 'add') {
          const worldState = api.getState?.()?.preferences?.worldV2 || {};
          const existing = Array.isArray(ctx.actor?.system?.actions) ? ctx.actor.system.actions : [];
          let actorResources = [];
          try { actorResources = deriveActorDocument(ctx.actor, { ruleset: api.ruleset, effects: ctx.actor.effects || [] })?.resources || []; } catch { actorResources = []; }
          const synthetic = ctx.token.actorLink === false;
          const payloadBase = synthetic
            ? { actorId: ctx.actor.id, tokenId: ctx.token.id, sceneId: worldState.activeSceneId }
            : { actorId: ctx.actor.id };
          openActionEditorModal({
            api, ruleset: api.ruleset, documentNode,
            action: null,
            statusDefinitions: worldState.statusDefinitions || [],
            rulesetPresets: Array.isArray(api.ruleset?.actions?.presets) ? api.ruleset.actions.presets : [],
            worldActions: Array.isArray(worldState.actions) ? worldState.actions : [],
            actorResources,
            unit: resolveActiveDistanceUnit(api),
            isGm: isGmRole(),
            isNew: true,
            existingIds: new Set(existing.map(item => String(item?.id))),
            onSave: async (nextAction, { saveToWorld = false } = {}) => {
              const ops = [{ type: 'actor.action.upsert', payload: { ...payloadBase, action: nextAction } }];
              if (saveToWorld && isGmRole()) ops.push({ type: 'world.action.upsert', payload: { action: nextAction } });
              await api.world.performOperations(ops, { source: 'hotbar:actor.action.upsert' });
              render();
            },
          });
        }
      });

      bar.addEventListener('submit', event => {
        if (!event.target?.matches?.('[data-hotbar-hp-form]')) return;
        event.preventDefault();
        const input = event.target.querySelector('[data-hotbar-hp-input]');
        const value = input?.value || '';
        void applyQuickHp(value).then(ok => {
          if (ok && input) input.value = '';
          render();
        });
      });

      const onKeydown = event => {
        if (bar.hidden || documentNode.body?.dataset?.combatHudActive === 'true' ||
          aiming || api.actions?.isAiming?.() || event.target?.closest?.('dialog')) return;
        handleHotbarKeydown(event, {
          getSlots: getCurrentSlots,
          onTriggerSlot: slot => {
            const ctx = resolveActiveCaster();
            if (ctx && slot.action) triggerCast(ctx, slot.action);
          },
        });
      };
      windowNode.addEventListener('keydown', onKeydown);

      const off = [
        api.selection?.subscribe?.(render),
        api.on?.('action:aim-change', event => {
          aiming = Boolean(event?.detail?.aiming);
          render();
        }),
        api.on?.('health:change', render),
        api.on?.('actor:change', render),
        api.on?.('state:import', render),
        api.on?.('world:change', render),
        api.on?.('state:commit', render),
        api.on?.('document:update', render),
        api.on?.('token:delete', render),
        api.on?.('multiplayer:capabilities', render),
        api.on?.('app:destroy', () => {
          destroyed = true;
          windowNode.removeEventListener('keydown', onKeydown);
          bar.remove();
          off.splice(0).forEach(dispose => dispose?.());
        }),
      ];

      render();
    },
  });
}
