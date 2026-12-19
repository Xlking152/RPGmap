import { escapeHtml } from '../ui/html.js';
import { ChatStore } from './store.js';
import { activateSidebarPanel } from '../ui/sidebar-navigation.js';
import { describeHealth, healthOperationPresentation, healthTypeLabel } from '../health/model.js';

const STYLE_ID = 'rpgmap-chat-system-style';


function installStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-chat-panel { height:100%; display:grid; grid-template-rows:auto minmax(64px,1fr) auto; }
    .chat-panel-head,.chat-entry-head { display:flex; align-items:center; gap:7px; }
    .chat-panel-head { border-bottom:1px solid; }
    .chat-panel-head strong { flex:1; }
    .chat-panel-head button { border:0; background:transparent; cursor:pointer; }
    .chat-log { overflow:auto; display:grid; align-content:start; overscroll-behavior:contain; }
    .chat-empty { padding:18px 0; text-align:center; color:var(--ui-muted); font-size:13px; }
    .chat-entry { display:grid; min-width:0; }
    .chat-entry-text { white-space:pre-wrap; }
    .chat-damage-target { line-height:1.5; overflow-wrap:anywhere; }
    .chat-damage-target strong { display:block; }
    .chat-composer { border-top:1px solid; display:grid; }
    .chat-composer-tabs { display:flex; }
    .chat-composer-tabs button { flex:1; border:0; cursor:pointer; }
    .chat-composer-form:empty,.chat-unread-badge[hidden] { display:none; }
    .chat-unread-badge { display:inline-grid; place-items:center; height:17px; margin-left:4px; padding:0 5px; border-radius:9px; background:var(--ui-danger); color:#fff; font-size:10px; }
    .chat-composer form { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; }
    .chat-composer :is(input,select) { min-width:0; padding:7px 8px; border:1px solid; font:inherit; }
    .chat-composer button.primary { border:1px solid; padding:7px 12px; color:#fff; cursor:pointer; }
    .chat-composer button:disabled { opacity:.48; cursor:not-allowed; }
    .chat-composer .wide,.chat-selection-hint { grid-column:1/-1; font-size:12px; }
  `;
  documentNode.head.append(style);
}

function timeLabel(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function entryLabel(type) {
  if (type === 'combat') return '战斗';
  if (type === 'damage') return '伤害';
  if (type === 'healing') return '恢复';
  if (type === 'roll') return '检定';
  if (type === 'chat') return '消息';
  return '系统';
}

export function messagesForChannel(messages, channel) {
  if (channel === 'combat') return messages.filter(message => ['combat', 'damage', 'healing', 'roll'].includes(message.type));
  if (channel === 'chat' || channel === 'system') return messages.filter(message => message.type === channel);
  return messages;
}

function healthTargetsHtml(data) {
  const targets = Array.isArray(data?.targets) ? data.targets : [];
  return targets.map(target => `<div class="chat-damage-target"><strong>${escapeHtml(target.actorName || '角色')}</strong><span>${escapeHtml(target.before || '—')} → ${escapeHtml(target.after || '—')}</span>${target.status ? `<br><span>${escapeHtml(target.status)}</span>` : ''}${Number(target.overflow) > 0 ? `<br><span>${escapeHtml(target.overflowText || `${target.overflow} 点未生效`)}</span>` : ''}</div>`).join('');
}

function operationFormHtml(operation, selectedCount, ruleset) {
  const config = healthOperationPresentation(operation, { ruleset });
  const types = config.types || [];
  const options = types.map(option => `<option value="${escapeHtml(option.id)}" ${String(option.id) === String(config.defaultType) ? 'selected' : ''}>${escapeHtml(option.label || option.id)}</option>`).join('');
  const prefix = operation === 'damage' ? 'damage' : 'healing';
  const label = prefix === 'damage' ? '伤害' : '恢复';
  return `<form class="chat-${prefix}-form" data-chat-${prefix}-form><input type="number" required min="1" step="1" aria-label="${label}数值" placeholder="${escapeHtml(config.inputPlaceholder || '数值')}" data-${prefix}-amount><select aria-label="${label}类型" data-${prefix}-type>${options}</select><button class="primary wide" type="submit" ${selectedCount ? '' : 'disabled'} title="${escapeHtml(config.help || '')}"></button><div class="chat-selection-hint" role="status">请先选择至少一个可控制的 Token。</div></form>`;
}

export async function sendChatDraft(input, append) {
  const draft = input.value;
  if (input.form.hasAttribute('aria-busy') || !draft.trim()) return false;
  const submit = input.form.querySelector('button');
  input.form.setAttribute('aria-busy', 'true');
  submit.disabled = true;
  try {
    const sent = append('chat', draft.trim());
    if (await Promise.resolve(sent) === false) return false;
    if (input.value === draft) input.value = '';
    return true;
  } finally {
    input.form.removeAttribute('aria-busy');
    submit.disabled = false;
  }
}

function dieClasses(die) {
  const classes = ['chat-die'];
  if (die?.dropped) classes.push('is-dropped');
  if (die?.exploded) classes.push('is-exploded');
  if (die?.isExplodedRoll) classes.push('is-exploded-roll');
  if (die?.success) classes.push('is-success');
  if (die?.critSuccess) classes.push('is-crit-success');
  if (die?.critFail) classes.push('is-crit-fail');
  return classes.join(' ');
}

function renderSingleRollCard(roll, evaluation, { label = '', blind = false } = {}) {
  const formula = roll?.normalized || roll?.expression || '';
  const isSuccessPool = evaluation?.successCount !== null && evaluation?.successCount !== undefined;
  const displayTotal = isSuccessPool ? evaluation.successCount : roll?.total;
  const totalUnit = isSuccessPool ? '<small>成功</small>' : '';
  const badge = evaluation?.badge;
  const badgeText = evaluation?.label && !(evaluation.mode === 'infinite-horror' && !evaluation.target && evaluation.outcome === 'success_pool')
    ? evaluation.label
    : '';
  const metaParts = [];
  if (evaluation?.modeLabel) metaParts.push(evaluation.modeLabel);
  if (evaluation?.detail) metaParts.push(evaluation.detail);
  const terms = Array.isArray(roll?.terms) ? roll.terms : [];
  const termsHtml = terms.map(term => {
    if (term?.kind === 'dice') {
      const prefix = term.sign < 0 ? '-' : '';
      const expr = `${prefix}${term.expression || `${term.count}d${term.sides}`}`;
      const diceList = Array.isArray(term.dice) && term.dice.length
        ? term.dice.map(die => `<span class="${dieClasses(die)}" title="${escapeHtml([
          die.dropped ? '已丢弃' : '已保留',
          die.exploded ? '触发爆骰' : '',
          die.isExplodedRoll ? '爆骰重掷' : '',
          die.success ? '成功' : '',
          die.critSuccess ? '最大点数' : '',
          die.critFail ? '最小点数' : '',
        ].filter(Boolean).join(' · '))}">${escapeHtml(String(die.value))}${die.exploded ? '!' : ''}</span>`).join('')
        : (Array.isArray(term.rolls) ? term.rolls : []).map(val => `<span class="chat-die">${escapeHtml(String(val))}</span>`).join('');
      return `<div class="chat-roll-term"><span class="chat-roll-term-expr">${escapeHtml(expr)}</span>${diceList}</div>`;
    }
    if (term?.kind === 'modifier') {
      const signed = `${term.sign < 0 ? '-' : '+'}${Math.abs(Number(term.value ?? term.subtotal) || 0)}`;
      return `<div class="chat-roll-term"><span class="chat-roll-term-expr">修正 ${escapeHtml(signed)}</span></div>`;
    }
    return '';
  }).join('');

  return `<details class="chat-roll-card">
    <summary class="chat-roll-summary">
      ${blind ? '<span class="chat-roll-badge is-blind">暗骰</span>' : ''}
      ${label ? `<span class="chat-roll-label">${escapeHtml(label)}</span>` : ''}
      <code class="chat-roll-formula">${escapeHtml(formula)}</code>
      ${badgeText ? `<span class="chat-roll-badge ${badge ? `is-${escapeHtml(badge)}` : ''}">${escapeHtml(badgeText)}</span>` : ''}
      <strong class="chat-roll-total">${escapeHtml(String(displayTotal ?? ''))}${totalUnit}</strong>
    </summary>
    <div class="chat-roll-details">
      ${termsHtml || (Array.isArray(roll?.rolls) && roll.rolls.length ? `<div class="chat-roll-term">${roll.rolls.map(val => `<span class="chat-die">${escapeHtml(String(val))}</span>`).join('')}</div>` : '')}
      ${metaParts.length ? `<div class="chat-roll-meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
    </div>
  </details>`;
}

export function rollCardsHtml(data) {
  if (!data || typeof data !== 'object') return '';
  const blind = data.visibility === 'gm';
  if (data.roll && typeof data.roll === 'object') {
    return renderSingleRollCard(data.roll, data.evaluation || data.roll.evaluation || null, {
      label: data.label || data.roll.label || '',
      blind,
    });
  }
  if (Array.isArray(data.results) && data.results.length) {
    const cards = data.results.map(item => renderSingleRollCard(item, item.evaluation || null, {
      label: item.label || data.label || '',
      blind,
    })).join('');
    return `<div class="chat-roll-list">${cards}</div>`;
  }
  return '';
}

function messageHtml(message) {
  const rollHtml = message.type === 'roll' ? rollCardsHtml(message.data) : '';
  const detail = message.type === 'damage'
    ? healthTargetsHtml(message.data)
    : message.type === 'healing'
      ? healthTargetsHtml(message.data)
      : rollHtml;
  const showText = message.text && !rollHtml;
  return `<article class="chat-entry ${escapeHtml(message.type)}" data-chat-message-id="${escapeHtml(message.id)}">
    <div class="chat-entry-head"><strong>${escapeHtml(entryLabel(message.type))}</strong><span>${escapeHtml(message.sender?.name || '')}</span><span>${escapeHtml(timeLabel(message.createdAt))}</span></div>
    ${showText ? `<div class="chat-entry-text">${escapeHtml(message.text)}</div>` : ''}${detail}
  </article>`;
}

function createMessageNode(documentNode, message) {
  const template = documentNode.createElement('template');
  template.innerHTML = messageHtml(message).trim();
  return template.content.firstElementChild;
}

export function createChatController({ selection } = {}) {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const shell = mapElement.closest('.app-shell') || documentNode;
      const tabbar = shell.querySelector?.('.sidebar .tabbar');
      const panelStack = shell.querySelector?.('.sidebar .panel-stack');
      if (!tabbar || !panelStack) return;
      installStyles(documentNode);

      const store = new ChatStore(api);
      store.load();
      let composerMode = null;
      let unreadCount = 0;

      const chatTab = documentNode.createElement('button');
      chatTab.type = 'button';
      chatTab.className = 'ui-sidebar-tab';
      chatTab.dataset.uiSidebar = 'chat';
      chatTab.append(documentNode.createTextNode('记录'));
      const unreadBadge = documentNode.createElement('span');
      unreadBadge.className = 'chat-unread-badge';
      unreadBadge.hidden = true;
      chatTab.append(unreadBadge);
      tabbar.prepend(chatTab);

      const panel = documentNode.createElement('section');
      panel.className = 'panel';
      panel.dataset.panel = 'chat';
      panel.innerHTML = `<div class="rpgmap-chat-panel">
        <header class="chat-panel-head"><strong>跑团记录</strong><button type="button" data-chat-action="dice" title="打开/收起掷骰模拟器" aria-expanded="false">掷骰</button><select data-chat-channel aria-label="筛选跑团记录"><option value="all">全部记录</option><option value="chat">玩家消息</option><option value="combat">战斗与检定</option><option value="system">系统记录</option></select><button type="button" data-chat-action="clear" title="清空共享聊天记录（仅 GM）">清空</button></header>
        <div class="chat-log" data-chat-log role="log" aria-label="跑团记录" tabindex="0"></div>
        <div class="chat-composer">
          <div class="chat-composer-tabs"><button type="button" data-chat-mode="message">消息</button><button type="button" data-chat-mode="damage">伤害</button><button type="button" data-chat-mode="healing">恢复</button></div>
          <div class="chat-composer-form" data-chat-composer-form></div>
        </div>
      </div>`;
      panelStack.prepend(panel);

      const log = panel.querySelector('[data-chat-log]');
      const channel = panel.querySelector('[data-chat-channel]');
      channel.addEventListener('change', () => { renderLog(); log.scrollTop = log.scrollHeight; });
      const composerHost = panel.querySelector('[data-chat-composer-form]');
      const modeButtons = [...panel.querySelectorAll('[data-chat-mode]')];

      const selectedIds = () => selection?.getSelectedTokenIds?.() || api.selection?.getSelectedTokenIds?.() || [];
      const status = message => {
        const node = shell.querySelector?.('[data-role="map-status"]');
        if (node) node.textContent = message;
      };

      function activateChat() {
        if (api.setActivePanel?.('chat') === true) return;
        activateSidebarPanel(shell, 'chat');
        showChatLog();
      }

      function showChatLog() {
        unreadCount = 0;
        updateUnreadBadge();
        renderLog();
      }

      function updateUnreadBadge() {
        unreadBadge.hidden = unreadCount <= 0;
        unreadBadge.textContent = unreadCount > 99 ? '99+' : String(unreadCount || '');
      }

      function renderLog() {
        const messages = messagesForChannel(store.state.messages || [], channel.value);
        const shouldStickToBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 36;
        const expectedIds = new Set(messages.map(message => String(message.id)));
        for (const node of log.querySelectorAll('[data-chat-message-id]')) {
          if (!expectedIds.has(String(node.dataset.chatMessageId))) node.remove();
        }
        log.querySelector('.chat-empty')?.remove();
        if (!messages.length) {
          const empty = documentNode.createElement('div');
          empty.className = 'chat-empty';
          empty.textContent = channel.value === 'all' ? '暂无跑团记录' : '暂无此类记录';
          log.append(empty);
        } else {
          const existing = new Map([...log.querySelectorAll('[data-chat-message-id]')]
            .map(node => [String(node.dataset.chatMessageId), node]));
          for (const [index, message] of messages.entries()) {
            const id = String(message.id);
            const node = existing.get(id) || createMessageNode(documentNode, message);
            if (node && node !== log.children[index]) log.insertBefore(node, log.children[index] || null);
          }
        }
        if (shouldStickToBottom) log.scrollTop = log.scrollHeight;
      }

      // Detached forms keep their own unsubmitted draft, including a pending send.
      const forms = new Map();
      function renderComposer() {
        for (const button of modeButtons) {
          const active = button.dataset.chatMode === composerMode;
          button.classList.toggle('active', active);
          button.setAttribute('aria-pressed', String(active));
        }
        if (!composerMode) {
          composerHost.replaceChildren();
          return;
        }
        let form = forms.get(composerMode);
        const count = selectedIds().length;
        const switching = !form || form !== composerHost.firstElementChild;
        if (!form) {
          composerHost.innerHTML = composerMode === 'message'
            ? '<form class="chat-message-form" data-chat-message-form><input type="text" maxlength="1000" autocomplete="off" aria-label="消息内容" placeholder="输入消息…" data-chat-message-input><button class="primary" type="submit">发送</button></form>'
            : operationFormHtml(composerMode, count, api.ruleset);
          form = composerHost.firstElementChild;
          forms.set(composerMode, form);
        } else if (switching) composerHost.replaceChildren(form);
        if (composerMode !== 'message') {
          const config = healthOperationPresentation(composerMode, { ruleset: api.ruleset });
          const submit = form.querySelector('button');
          submit.disabled = !count || form.hasAttribute('aria-busy');
          submit.textContent = (config.submitLabel || '应用到所选角色') + (count ? ' · ' + count : '');
          form.querySelector('.chat-selection-hint').hidden = Boolean(count);
        }
        if (switching) form.querySelector('input')?.focus();
      }

      function append(type, text, data = null) {
        const multiplayer = api.multiplayer?.getStatus?.();
        if (multiplayer?.connected) {
          // The server reserves system/combat/damage/healing event types for
          // the GM.  Players may still perform an allowed own-turn health
          // change; record that result as ordinary attributed chat instead of
          // sending a forbidden event that looks like a failed recovery.
          const requested = ['chat', 'system', 'combat', 'damage', 'healing', 'roll'].includes(type) ? type : 'chat';
          const event = multiplayer.session?.role === 'gm' || requested === 'chat' ? requested : 'chat';
          const appendAfterWorld = ['combat', 'damage', 'healing'].includes(requested)
            ? api.multiplayer?.appendChatAfterWorld
            : api.multiplayer?.appendChat;
          const result = appendAfterWorld?.({ text, event, data });
          if (result === false || result == null) status('聊天未发送：服务器连接不可用');
          return result ?? false;
        }
        try {
          const item = store.append({ type, text, data });
          if (item && typeof item.then === 'function') return item.then(value => { renderLog(); return value; })
            .catch(error => { renderLog(); status(`聊天未发送：${error.message}`); return false; });
          renderLog();
          return item;
        } catch (error) { status(`聊天未发送：${error.message}`); return false; }
      }

      api.chat = {
        message: (text, data = null) => append('chat', text, data),
        system: (text, data = null) => append('system', text, data),
        combat: (text, data = null) => append('combat', text, data),
        damage: (text, data = null) => append('damage', text, data),
        healing: (text, data = null) => append('healing', text, data),
        roll: (text, data = null) => append('roll', text, data),
        activate: activateChat,
      };

      chatTab.addEventListener('click', activateChat);

      panel.addEventListener('click', event => {
        const mode = event.target.closest?.('[data-chat-mode]')?.dataset.chatMode;
        if (mode) {
          composerMode = composerMode === mode ? null : mode;
          renderComposer();
          return;
        }
        if (event.target.closest?.('[data-chat-action="dice"]')) {
          api.dice?.toggle?.();
          return;
        }
        if (event.target.closest?.('[data-chat-action="clear"]')) {
          if (!window.confirm('清空共享聊天 / 战斗记录？此操作仅限 GM，且会影响所有玩家。')) return;
          const multiplayer = api.multiplayer?.getStatus?.();
          if (multiplayer?.connected) {
            if (!api.multiplayer?.getCapabilities?.().canClearChat) { status('只有 GM 可以清空共享聊天记录'); return; }
            api.multiplayer.clearChat();
          } else {
            try {
              const result = store.clear();
              if (result && typeof result.then === 'function') result.then(() => { renderLog(); status('聊天记录已清空'); }).catch(error => status(`聊天操作失败：${error.message}`));
              else { renderLog(); status('聊天记录已清空'); }
            } catch (error) { renderLog(); status(`聊天操作失败：${error.message}`); }
          }
        }
      });

      panel.addEventListener('submit', async event => {
        if (event.target.matches('[data-chat-message-form]')) {
          event.preventDefault();
          const input = event.target.querySelector('[data-chat-message-input]');
          try {
            const sent = await sendChatDraft(input, append);
            if (sent === false) return;
            if (input.isConnected && event.target.contains(documentNode.activeElement)) input.focus();
            if (api.multiplayer?.getStatus?.()?.connected) status('消息已发送');
          } catch (error) {
            console.error('[RPGmap Chat] message send failed', error);
            status(`消息发送失败：${error?.message || error}`);
          }
          return;
        }
        if (event.target.matches('[data-chat-damage-form]')) {
          event.preventDefault();
          const operation = healthOperationPresentation('damage', { ruleset: api.ruleset });
          const amount = Number(event.target.querySelector('[data-damage-amount]')?.value);
          const type = event.target.querySelector('[data-damage-type]')?.value || operation.defaultType;
          if (!Number.isFinite(amount) || amount <= 0) { status('应用伤害：请输入大于 0 的伤害点数'); return; }
          const ids = selectedIds();
          if (!ids.length) { status('应用伤害：请先选择一个或多个 Token'); return; }
          let results;
          try {
            results = api.damage?.applyToSelected
              ? await api.damage.applyToSelected({ amount, type })
              : api.health?.applyDamageToTokenIds
                ? await api.health.applyDamageToTokenIds(ids, { amount, type })
                : [];
          } catch (error) {
            console.error('[RPGmap Chat] damage operation failed', error);
            status(`应用伤害失败：${error?.message || error}`);
            return;
          }
          if (!results.length) { status('应用伤害：当前选择中没有可用 Actor'); return; }
          const targets = results.map(result => ({
            actorId: result.actorId,
            actorName: result.actorName,
            before: describeHealth(result.before, { ruleset: api.ruleset }).summary,
            after: describeHealth(result.after, { ruleset: api.ruleset }).summary,
            status: describeHealth(result.after, { ruleset: api.ruleset }).status,
            applied: result.applied,
            overflow: result.overflow,
            overflowText: Number(result.overflow) > 0 ? `${result.overflow} 点${operation.overflowLabel || '未生效'}` : '',
          }));
          const typeLabel = healthTypeLabel('damage', type, { ruleset: api.ruleset });
          append('damage', `${results.length} 个角色受到 ${Math.floor(amount)} 点${typeLabel}${operation.unitLabel || '伤害'}`, { amount: Math.floor(amount), damageType: type, targets });
          status(`已应用 ${Math.floor(amount)} 点${typeLabel}${operation.unitLabel || '伤害'} · ${results.length} 个角色`);
          return;
        }
        if (event.target.matches('[data-chat-healing-form]')) {
          event.preventDefault();
          const operation = healthOperationPresentation('healing', { ruleset: api.ruleset });
          const amount = Number(event.target.querySelector('[data-healing-amount]')?.value);
          const type = event.target.querySelector('[data-healing-type]')?.value || operation.defaultType;
          if (!Number.isFinite(amount) || amount <= 0) { status('恢复生命：请输入大于 0 的恢复数值'); return; }
          const ids = selectedIds();
          if (!ids.length) { status('恢复生命：请先选择一个或多个 Token'); return; }
          let results;
          try {
            results = api.healing?.applyToSelected
              ? await api.healing.applyToSelected({ amount, type })
              : api.health?.applyHealingToTokenIds
                ? await api.health.applyHealingToTokenIds(ids, { amount, type })
                : [];
          } catch (error) {
            console.error('[RPGmap Chat] healing operation failed', error);
            status(`恢复生命失败：${error?.message || error}`);
            return;
          }
          if (!results.length) { status('恢复生命：没有可操作的角色；Player 只能恢复自己的当前回合角色'); return; }
          const applied = results.reduce((total, result) => total + Number(result.applied || 0), 0);
          if (!applied) {
            const blocked = results.find(result => result.blocked)?.blocked;
            status(operation.blockedMessages?.[blocked] || operation.noEffectMessage || '恢复生命：没有可恢复的数值');
            return;
          }
          const targets = results.map(result => ({
            actorId: result.actorId,
            actorName: result.actorName,
            before: describeHealth(result.before, { ruleset: api.ruleset }).summary,
            after: describeHealth(result.after, { ruleset: api.ruleset }).summary,
            status: operation.blockedMessages?.[result.blocked] || describeHealth(result.after, { ruleset: api.ruleset }).status,
            applied: result.applied,
            overflow: result.overflow,
            overflowText: Number(result.overflow) > 0 ? `${result.overflow} 点${operation.overflowLabel || '未生效'}` : '',
          }));
          const typeLabel = healthTypeLabel('healing', type, { ruleset: api.ruleset });
          append('healing', `${results.length} 个角色恢复 ${applied} 点${typeLabel}${operation.unitLabel || ''}`, { amount: Math.floor(amount), healingType: type, targets });
          status(`已恢复 ${applied} 点${typeLabel}${operation.unitLabel || ''} · ${results.length} 个角色`);
        }
      });

      const off = [];
      const selectionOff = selection?.subscribe?.(() => {
        if (composerMode === 'damage' || composerMode === 'healing') renderComposer();
      });
      if (typeof selectionOff === 'function') off.push(selectionOff);
      off.push(api.on('ui:panel-change', event => {
        if ((event?.detail || event)?.panel === 'chat') showChatLog();
      }));
      off.push(api.on('state:import', () => {
        if (store.saving) return;
        store.load();
        if (panel.classList.contains('active')) renderLog();
      }));
      off.push(api.on('chat:change', event => {
        const detail = event?.detail || event;
        store.load();
        if (panel.classList.contains('active')) {
          unreadCount = 0;
          updateUnreadBadge();
          renderLog();
        } else if (detail?.appendedIds?.length) {
          unreadCount += detail.appendedIds.length;
          updateUnreadBadge();
        }
      }));

      const handleEscape = event => {
        if (event.key !== 'Escape' || !panel.classList.contains('active') || !composerMode) return;
        event.preventDefault();
        const origin = modeButtons.find(button => button.dataset.chatMode === composerMode);
        composerMode = null;
        renderComposer();
        origin?.focus();
      };
      documentNode.addEventListener('keydown', handleEscape);
      off.push(api.on?.('app:destroy', () => {
        documentNode.removeEventListener('keydown', handleEscape);
        for (const unsubscribe of off.splice(0)) unsubscribe?.();
      }));

      updateUnreadBadge();
      renderLog();
      renderComposer();
    },
  };
}
