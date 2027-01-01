import { bindMovementId, movementKind, movementRevision } from '../movement/operation-id.js';
import { multiplayerSocketUrl, normalizeRequestedRole, sanitizeMultiplayerName } from './protocol.js';
import { openConfirmDialog } from '../ui/input-dialog.js';
import { canControlActor, validateLocalPlayerChange } from './permissions.js';
import {
  deriveWorldOperations,
  WORLD_OPERATION_SCHEMA_VERSION,
} from '../world/operation-intents.js';
import { applyDocumentChanges } from '../documents/changes.js';
import { validHudLayoutOperation } from '../actor/hud-layout.js';
import { worldOperationsToDocumentWrites } from '../documents/protocol.js';
import { STATUS_SCHEMA_VERSION } from '../status/model.js';
import { ACCESS_SCHEMA_VERSION, canControlAffiliation, canPlaceActorTemplate } from '../permissions/model.js';
import { escapeMultiplayerHtml as escapeHtml } from './access-ui.js';
import { createMultiplayerSessionStorage, stageSceneReloadConnection, clearSceneReloadConnection } from './session.js';
import { createOperationId, parseTransportMessage, sendTransportMessage } from './transport.js';
import { hasWorldOperationRevisionGap, shouldApplyOwnServerSnapshot } from './revision.js';
import { readRuntimeState } from '../engine/state-access.js';
import { assertWorldRuleset } from '../ruleset/context.js';
import { sourceAudienceSnapshotChanges } from './audience-snapshot.js';
import { mcpEndpoint, mcpProfiles } from '../ui/mcp-endpoint.js';
import { renderUiIcon } from '../ui/icons.js';

const REVISION_CONFLICT_RETRY_LIMIT = 3;
const mapChangedError = () => Object.assign(new Error('地图已更换，请在新地图上核对操作结果并重新选择目标。'), { code: 'map_design_changed' });
// A portal arrival can publish exploration while the form is being submitted.
// Spawn/dismiss target a stable token ID. The server revalidates ownership
// and the target on retry. Never replay an absolute share-mode replacement.
const REVISION_RETRY_INTENTS = new Set(['chat.append', 'status.apply', 'status.remove',
  'token.affiliation.spawn', 'token.affiliation.dismiss']);

// A Fog commit may race a drag. HUD preferences have their own compare-and-set
// field (before). Retry only that edit, optionally with its atomic, create-only
// energy pool. Never replay rolls, costs, resource deltas or actor replacement.
function isHudLayoutEdit(writes) {
  if (writes.length > 2 || !writes.every(w => w?.intent === 'actor.runtime.perform')) return false;
  const { actorId, tokenId, sceneId, operation } = writes.at(-1).data || {};
  if (!actorId || !validHudLayoutOperation(operation)) return false;
  if (writes.length === 1) return true;
  const first = writes[0].data, add = first?.operation;
  return operation.type === 'hud.bars' && add?.type === 'resource.add-custom' && !!add.resourceId
    && first.actorId === actorId && first.tokenId === tokenId && first.sceneId === sceneId
    && operation.entries.some(entry => entry.id === 'resource:' + add.resourceId);
}

function canRetryDocumentIntent(operation) {
  return operation?.documentBatch === true && Array.isArray(operation.writes) && operation.writes.length > 0
    && operation.writes.every(write => !Object.keys(write?.precondition || {}).length)
    && (operation.writes.every(write => REVISION_RETRY_INTENTS.has(write?.intent)) || isHudLayoutEdit(operation.writes));
}


export function isWorldOperationChannelBusy(state = {}) {
  return Boolean(
    state.applyingRemote || state.remoteApplyPending || state.inFlight || state.pendingPush
    || state.activeAtomicWorldOperation || state.atomicWorldOperationQueueLength
    || state.activeStatusOperation || state.statusOperationQueueLength
    || state.activeOperation || state.operationQueueLength,
  );
}

export { hasWorldOperationRevisionGap, shouldApplyOwnServerSnapshot } from './revision.js';

export function createMultiplayerController() {
  return {
    register(api) {
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const windowNode = documentNode.defaultView || globalThis;
      const shell = mapElement.closest('.app-shell') || documentNode;
      const toolbar = shell.querySelector?.('.toolbar-right');
      if (!toolbar) return;
      const sessionStorage = createMultiplayerSessionStorage(documentNode.defaultView?.localStorage);

      let socket = null;
      let connected = false;
      let versionedMoves = false;
      let joining = false;
      let applyingRemote = false;
      let mapReloadPending = false;
      let revision = 0;
      let audienceRevision = 0;
      let pendingVisionSource = null;
      let activeVisionSourceTokenId = null;
      let session = null;
      let contentToken = null;
      let permissions = { worldWrite: false, worldReset: false, manageAccess: false, combatManage: false, actorOwnerIds: [], actorObserverIds: [], actorLimitedIds: [], defaultActorId: null, placementGrants: { actorTypes: [], actorIds: [], markerKinds: [] } };
      let clients = [];
      let access = { revision: 0, users: [], pending: [], actors: [], canManage: false, selfUserId: null };
      let pendingActorOwnership = null;
      let portalPrompt = null;
      const pendingDiceRolls = new Map();
      const pendingActionRequests = new Map();
      let inFlight = false;
      let pendingPush = false;
      let intentionalClose = false;
      let lastServerState = null;
      let submittedPlayerKey = '';
      let latestPlayerKey = '';
      let latestNotice = '';
      let invitation = null;
      let localCommitSerial = 0;
      let lastSavedCommitSerial = 0;
      let deferredChat = [];
      let activeWorldOperationId = null;
      let activeAtomicWorldOperation = null;
      let atomicWorldOperationQueue = [];
      let activeOperation = null;
      let operationQueue = [];
      let lastObservedLocalState = null;
      let remoteApplyChain = Promise.resolve();
      let remoteApplyPending = 0;
      let remoteEpoch = 0;
      let audienceFingerprint = '';
      let rttMs = null;
      let lastPongAt = 0;
      let heartbeatTimer = null;
      let helloTimer = null;
      let joinError = '';
      let reconnectTimer = null;
      let reconnectAttempt = 0;
      let reconnectCountdown = 0;
      let lastConnectionOptions = null;
      let resuming = false;

      // Compare incoming patches with the scene being displayed, not the last
      // server snapshot. Reading its id must not materialize a full scene.
      function currentSceneId() {
        const world = readRuntimeState(api)?.preferences?.worldV2;
        if (world && api.ruleset) assertWorldRuleset(world, api.ruleset);
        return world?.activeSceneId ?? api.world?.getActiveScene?.()?.id;
      }

      function selectedScene(world) {
        const scenes = Array.isArray(world?.scenes) ? world.scenes : [];
        return scenes.find(scene => String(scene?.id || '') === String(world?.activeSceneId || '')) || scenes[0];
      }

      function needsMapReload(requestedScene) {
        const current = api.mapPackage;
        const loadedMapId = String(current?.id || current?.mapId || '');
        const requestedMapId = String(requestedScene?.mapPackage?.id || '');
        return loadedMapId && requestedMapId && (requestedMapId !== loadedMapId
          || String(current.version || current.mapVersion || '') !== String(requestedScene.mapPackage.version || ''));
      }

      function prepareSceneReload(mapPackage, worldId = readRuntimeState(api)?.preferences?.worldV2?.id) {
        if (!connected || session?.identityStatus !== 'active' || !lastConnectionOptions) return false;
        return stageSceneReloadConnection(windowNode.sessionStorage,
          worldId, lastConnectionOptions, Date.now(), mapPackage);
      }
      api.on?.('scene:reload-required', event => prepareSceneReload(event?.detail?.mapPackage));

      const operationId = createOperationId;

      const button = documentNode.createElement('button');
      button.type = 'button';
      button.className = 'tool-button multiplayer-toolbar';
      button.dataset.state = 'offline';
      button.innerHTML = `${renderUiIcon('users')}<span data-mp-label>联机</span>`;
      button.title = '房间与玩家权限';
      toolbar.prepend(button);

      const overlay = documentNode.createElement('div');
      overlay.className = 'multiplayer-backdrop';
      overlay.hidden = true;
      overlay.style.display = 'none';
      documentNode.body.append(overlay);

      function saved(key, fallback = '') {
        return sessionStorage.get(key, fallback);
      }
      function save(key, value) {
        sessionStorage.set(key, value);
      }
      function removeSaved(key) {
        sessionStorage.remove(key);
      }
      function clearSavedIdentity() {
        sessionStorage.clearIdentity();
      }
      function actorName(actorId) {
        if (!actorId) return '未分配';
        return access.actors.find(actor => String(actor.id) === String(actorId))?.name || String(actorId);
      }
      function statusText() {
        if (!connected || !session) return joining ? '连接中…' : reconnectCountdown ? '重连中' : '联机';
        if (session.identityStatus === 'pending') return '等待批准';
        const online = clients.filter(item => item.identityStatus !== 'pending').length || 1;
        return `${session.role === 'gm' ? '主持人' : '玩家'} · ${online}人`;
      }
      function renderButton() {
        const pending = connected && session?.identityStatus === 'pending';
        button.dataset.state = pending ? 'pending' : connected ? 'online' : joining ? 'connecting' : 'offline';
        const label = button.querySelector('[data-mp-label]');
        if (label) label.textContent = statusText();
        button.setAttribute?.('aria-label', `联机房间与玩家权限 · ${statusText()}`);
        button.title = connected
          ? `Local/LAN · RTT ${Number.isFinite(rttMs) ? `${Math.round(rttMs)} ms` : '测量中'} · 待确认 ${operationQueue.length + (activeOperation ? 1 : 0)}`
          : reconnectCountdown > 0 ? `正在重连 · ${reconnectCountdown}s` : '多人联机与角色授权';
      }

      function stopHeartbeat() {
        if (heartbeatTimer !== null) windowNode.clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }

      function startHeartbeat() {
        stopHeartbeat();
        lastPongAt = Date.now();
        const pulse = () => {
          if (!connected || !socket) return;
          if (Date.now() - lastPongAt >= 45_000) {
            try { socket.close(4000, 'heartbeat timeout'); } catch {}
            return;
          }
          send({ type: 'ping', sentAt: Date.now() });
        };
        pulse();
        heartbeatTimer = windowNode.setInterval(pulse, 15_000);
      }

      function clearReconnectTimer() {
        if (reconnectTimer !== null) windowNode.clearTimeout(reconnectTimer);
        reconnectTimer = null;
        reconnectCountdown = 0;
      }
      function clearHelloTimer() {
        if (helloTimer !== null) windowNode.clearTimeout(helloTimer);
        helloTimer = null;
      }

      function stopJoining(message) {
        intentionalClose = true;
        joining = false;
        clearHelloTimer();
        clearReconnectTimer();
        joinError = message;
        setMapStatus(message);
        renderLogin(message);
        renderButton();
        publishCapabilities();
        try { socket?.close(); } catch {}
      }

      function scheduleReconnect() {
        if (intentionalClose || !lastConnectionOptions || reconnectTimer !== null) return;
        const delays = [0.25, 0.5, 1, 2, 4];
        const base = delays[Math.min(reconnectAttempt, delays.length - 1)];
        reconnectAttempt += 1;
        const delayMs = Math.round(base * 1000 * (0.85 + Math.random() * 0.3));
        reconnectCountdown = Math.max(1, Math.ceil(delayMs / 1000));
        renderButton();
        setMapStatus(`连接中断 · ${reconnectCountdown} 秒后自动重连`);
        reconnectTimer = windowNode.setTimeout(() => {
          reconnectTimer = null;
          reconnectCountdown = 0;
          connect(lastConnectionOptions, { resume: true });
        }, delayMs);
      }
      function setMapStatus(message, detail = '') {
        const node = shell.querySelector?.('[data-role="map-status"]');
        if (node) { node.textContent = message; node.title = detail; }
      }
      function showDialog() {
        overlay.hidden = false;
        overlay.style.removeProperty('display');
      }
      function hideDialog() {
        invitation = null;
        overlay.hidden = true;
        overlay.style.display = 'none';
      }

      function presenceHtml() {
        if (!clients.length) return '<span class="multiplayer-muted">暂时没有人在线</span>';
        return clients.map(item => {
          const gm = item.role === 'gm';
          const pending = item.identityStatus === 'pending';
          const actor = !gm && item.defaultActorId ? ` · ${escapeHtml(actorName(item.defaultActorId))}` : '';
          return `<span class="multiplayer-chip ${gm ? 'gm' : ''}">${gm ? '主持人' : pending ? '待批准' : '玩家'} · ${escapeHtml(item.name || '玩家')}${actor}</span>`;
        }).join('');
      }

      let mcpProfile = 'all';
      function currentMcpUrl() {
        const origin = String(documentNode.defaultView?.location?.origin || '').trim();
        const base = /^https?:\/\//i.test(origin) ? origin.replace(/\/+$/, '') : 'http://127.0.0.1:30000';
        return mcpEndpoint(base + '/mcp', mcpProfile);
      }

      function renderMcpEndpointCard() {
        const options = Object.entries(mcpProfiles).map(([key, text]) =>
          `<option value="${key}"${key === mcpProfile ? ' selected' : ''}>${text}</option>`).join('');
        return `<div class="multiplayer-status-card" data-mp-mcp-card>
          <div><b>MCP 地址</b> <code data-mp-mcp-url>${escapeHtml(currentMcpUrl())}</code></div>
          <label>工具组 <select data-mp-mcp-profile title="仅精简工具列表，访问权限不变">${options}</select></label>
          <button type="button" class="multiplayer-mini-button" data-mp-copy-mcp>复制 MCP 地址</button>
        </div>`;
      }

      function renderLogin(message = '') {
        const role = saved('role', 'player');
        const name = saved('name', role === 'gm' ? '主持人' : '');
        const joinCode = saved('joinCode', '');
        const savedUserId = saved('userId', '');
        const savedAuth = saved('authToken', '');
        const hasSavedIdentity = Boolean(savedUserId && savedAuth);
        overlay.innerHTML = `<form class="multiplayer-dialog login" data-mp-login-form role="dialog" aria-labelledby="room-title">
          <header><h2 id="room-title">${renderUiIcon('layers')} 加入游戏</h2>
            ${api.mapPackage?.previewUrl?.startsWith('/api/packages/maps/') ? `<img alt="" src="${escapeHtml(api.mapPackage.previewUrl)}">` : ''}
            <p>${escapeHtml(api.mapPackage?.title || api.mapPackage?.name || 'RPGmap')}</p></header>
          ${message || joinError ? `<div role="status" data-mp-join-status class="multiplayer-status-card ${joinError ? 'warn' : ''}">${escapeHtml(joinError || message)}</div>` : ''}
          ${renderMcpEndpointCard()}
          ${hasSavedIdentity ? `<div class="multiplayer-status-card">此浏览器已记住你的玩家身份。<button type="button" class="multiplayer-mini-button" data-mp-clear-identity>更换身份</button></div>` : ''}
          <div class="multiplayer-fields">
            <label class="multiplayer-field">显示名称<input name="name" maxlength="40" value="${escapeHtml(name)}" autocomplete="nickname" required></label>
            <label class="multiplayer-field">身份<select name="role"><option value="player" ${role !== 'gm' ? 'selected' : ''}>玩家</option><option value="gm" ${role === 'gm' ? 'selected' : ''}>主持人</option></select></label>
            <label class="multiplayer-field" data-mp-for="player">房间码<input name="joinCode" maxlength="80" value="${escapeHtml(joinCode)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="由主持人提供"></label>
            <details data-mp-for="player"><summary>使用已有玩家密钥</summary><label class="multiplayer-field">玩家密钥<input type="password" name="playerKey" maxlength="120" autocomplete="off"></label></details>
            <label class="multiplayer-field" data-mp-for="gm">主持人密钥<input type="password" name="gmSecret" maxlength="120" autocomplete="off"></label>
          </div>
          <div class="multiplayer-actions"><button type="button" data-mp-close>取消</button><button type="submit" class="primary" ${joining ? 'disabled' : ''}>${joining ? '连接中…' : '加入游戏'}</button></div>
        </form>`;
        showDialog();
      }

      function ownershipRows(user) {
        if (!access.actors.length) return '<div class="multiplayer-muted">当前世界还没有角色。</div>';
        return `<div class="multiplayer-ownership">${access.actors.map(actor => {
          const level = user.ownership?.[actor.id] || 'none';
          return `<span>${escapeHtml(actor.name)}</span><select aria-label="${escapeHtml(actor.name)}的角色权限" data-mp-actor-permission="${escapeHtml(actor.id)}"><option value="none" ${level === 'none' ? 'selected' : ''}>无权限</option><option value="limited" ${level === 'limited' ? 'selected' : ''}>仅摘要</option><option value="observer" ${level === 'observer' ? 'selected' : ''}>只读</option><option value="owner" ${level === 'owner' ? 'selected' : ''}>可操作</option></select>`;
        }).join('')}</div>`;
      }

      function placementGrantRows(user) {
        const grants = user.placementGrants || {};
        const actorTypeOptions = [
          ['pc', 'PC'], ['monster', '怪物'], ['npc', 'NPC'], ['summon', '召唤物'], ['other', '其他角色'],
        ];
        const markerOptions = [
          ['trap', '陷阱'], ['target', '目标点'], ['area', '区域'], ['note', '注释'],
        ];
        const checks = (values, key, options) => options.map(([value, label]) =>
          `<label><input type="checkbox" data-mp-placement-grant="${key}" value="${escapeHtml(value)}" ${(values || []).includes(value) ? 'checked' : ''}>${escapeHtml(label)}</label>`).join('');
        const actorIds = access.actors.map(actor =>
          `<label><input type="checkbox" data-mp-placement-grant="actorIds" value="${escapeHtml(actor.id)}" ${(grants.actorIds || []).includes(actor.id) ? 'checked' : ''}>${escapeHtml(actor.name)}</label>`).join('');
        return `<div class="multiplayer-section">
          <div class="multiplayer-muted">角色类型</div><div class="multiplayer-presence">${checks(grants.actorTypes, 'actorTypes', actorTypeOptions)}</div>
          <div class="multiplayer-muted">指定模板</div><div class="multiplayer-presence">${actorIds || '暂无角色模板'}</div>
          <div class="multiplayer-muted">其他指示物</div><div class="multiplayer-presence">${checks(grants.markerKinds, 'markerKinds', markerOptions)}</div>
        </div>`;
      }

      function defaultActorOptions(selected, ownerOnly = false, ownership = {}) {
        const actors = ownerOnly ? access.actors.filter(actor => ownership?.[actor.id] === 'owner') : access.actors;
        return `<option value="">未分配</option>${actors.map(actor => `<option value="${escapeHtml(actor.id)}" ${String(selected || '') === String(actor.id) ? 'selected' : ''}>${escapeHtml(actor.name)}</option>`).join('')}`;
      }

      function renderDashboard(message = '') {
        const isGm = session?.role === 'gm';
        const selfUser = access.users.find(user => user.id === access.selfUserId) || null;
        const pending = session?.identityStatus === 'pending';
        if (pending) {
          overlay.innerHTML = `<div class="multiplayer-dialog login" data-mp-dashboard data-mp-waiting><h2>等待主持人批准</h2><div class="multiplayer-status-card warn" role="status">申请已送达。主持人分配角色后，会自动进入地图。</div><div class="multiplayer-actions"><button type="button" data-mp-disconnect>撤回并断开</button></div></div>`;
          showDialog();
          return;
        }
        const userCards = access.users.map(user => {
          const online = user.online;
          if (!isGm) {
            return `<article class="multiplayer-user-card"><div class="multiplayer-user-head"><span class="multiplayer-online ${online ? 'on' : ''}"></span><strong>${escapeHtml(user.name)}</strong><span class="multiplayer-muted">${online ? '在线' : '离线'} · ${escapeHtml(actorName(user.defaultActorId))}</span></div></article>`;
          }
          return `<form class="multiplayer-user-card" data-mp-user-form data-user-id="${escapeHtml(user.id)}">
            <div class="multiplayer-user-head"><span class="multiplayer-online ${online ? 'on' : ''}"></span><strong>${escapeHtml(user.name)}</strong><span class="multiplayer-muted">${online ? '在线' : '离线'}${user.disabled ? ' · 已禁用' : ''}</span></div>
            <div class="multiplayer-grid-2">
              <label class="multiplayer-field">玩家名称<input name="userName" maxlength="40" value="${escapeHtml(user.name)}"></label>
              <label class="multiplayer-field">默认角色<select name="defaultActorId">${defaultActorOptions(user.defaultActorId)}</select></label>
            </div>
            <label class="multiplayer-user-head">
              <input type="checkbox" name="canSeeMonsterHealth" data-mp-monster-health ${user.canSeeMonsterHealth === true ? 'checked' : ''}>
              <strong>查看怪物血量</strong>
              <span class="multiplayer-muted">仅清晰可见的敌人，关闭后只显示伤势</span>
            </label>
            ${ownershipRows(user)}
            <details><summary>放置授权</summary>${placementGrantRows(user)}</details>
            <div class="multiplayer-actions"><button type="button" class="multiplayer-mini-button" data-mp-reset-key="${escapeHtml(user.id)}">重置玩家密钥</button><button type="button" class="multiplayer-mini-button danger" data-mp-delete-user="${escapeHtml(user.id)}">删除玩家</button><button type="submit" class="multiplayer-mini-button primary">保存权限</button></div>
          </form>`;
        }).join('');

        overlay.innerHTML = `<div class="multiplayer-dialog" data-mp-dashboard role="dialog" aria-label="房间连接">
          <div class="multiplayer-user-head"><h2>${isGm ? '房间与玩家' : '我的连接'}</h2><span class="multiplayer-muted">已连接 · ${clients.length || 1} 人在线</span></div>
          ${renderMcpEndpointCard()}
          ${isGm ? invitation === null ? '<button type="button" class="multiplayer-mini-button" data-mp-invite>查看玩家邀请</button>' :
            `<div class="multiplayer-status-card" data-mp-invitation><b>玩家邀请</b>${invitation.urls.map(url => `<div>地址：${escapeHtml(url)}</div>`).join('')}<div>房间码：${escapeHtml(invitation.code || '无需填写')}</div></div>` : ''}
          ${message ? `<div class="multiplayer-status-card">${escapeHtml(message)}</div>` : ''}
          ${latestNotice ? `<div class="multiplayer-status-card">${escapeHtml(latestNotice)}</div>` : ''}
          ${latestPlayerKey ? `<div class="multiplayer-status-card key"><b>玩家密钥</b> · 仅向对应玩家发送，用于恢复身份。<span class="multiplayer-key-value">${escapeHtml(latestPlayerKey)}</span><button type="button" class="multiplayer-mini-button" data-mp-dismiss-key>我已保存</button></div>` : ''}
          <section class="multiplayer-section"><h3>当前在线</h3><div class="multiplayer-presence">${presenceHtml()}</div></section>
          ${!isGm && selfUser ? `<section class="multiplayer-section"><h3>我的身份</h3><div><b>${escapeHtml(selfUser.name)}</b> · 默认角色 ${escapeHtml(actorName(selfUser.defaultActorId))}</div><div class="multiplayer-muted">可操作：${Object.entries(selfUser.ownership || {}).filter(([,v]) => v === 'owner').map(([id]) => escapeHtml(actorName(id))).join('、') || '无'}<br>只读：${Object.entries(selfUser.ownership || {}).filter(([,v]) => v === 'observer').map(([id]) => escapeHtml(actorName(id))).join('、') || '无'}</div><form data-mp-self-default><label class="multiplayer-field">默认角色<select name="defaultActorId">${defaultActorOptions(selfUser.defaultActorId, true, selfUser.ownership)}</select></label><div class="multiplayer-actions"><button type="submit" class="multiplayer-mini-button primary">保存默认角色</button></div></form></section>` : ''}
          ${isGm ? `<section class="multiplayer-section"><h3>待批准 Player</h3>${access.pending.length ? access.pending.map(item => `<form class="multiplayer-user-card" data-mp-pending-form data-session-id="${escapeHtml(item.id)}"><div class="multiplayer-user-head"><span class="multiplayer-online on"></span><strong>${escapeHtml(item.name)}</strong><span class="multiplayer-muted">首次申请</span></div><div class="multiplayer-grid-2"><label class="multiplayer-field">正式 玩家名称<input name="userName" maxlength="40" value="${escapeHtml(item.name)}"></label><label class="multiplayer-field">默认角色<select name="defaultActorId">${defaultActorOptions(null)}</select></label></div><div class="multiplayer-actions"><button type="submit" class="multiplayer-mini-button primary">批准并绑定</button></div></form>`).join('') : '<div class="multiplayer-muted">当前没有待批准玩家。</div>'}</section>
          <section class="multiplayer-section"><h3>提前邀请玩家</h3><p>生成的玩家密钥只显示一次。</p><form data-mp-create-user><div class="multiplayer-grid-2"><label class="multiplayer-field">玩家名称<input name="userName" maxlength="40" placeholder="玩家名称" required></label><label class="multiplayer-field">默认角色<select name="defaultActorId">${defaultActorOptions(null)}</select></label></div><div class="multiplayer-actions"><button type="submit" class="multiplayer-mini-button primary">创建玩家并生成密钥</button></div></form></section>
          <section class="multiplayer-section"><h3>玩家与角色权限</h3>${userCards || '<div class="multiplayer-muted">暂无已批准的玩家。</div>'}</section>` : `<section class="multiplayer-section"><h3>房间成员</h3>${userCards || '<div class="multiplayer-muted">暂无其他玩家。</div>'}</section>`}
          <div class="multiplayer-actions"><button type="button" data-mp-disconnect>断开连接</button><button type="button" class="primary" data-mp-close>关闭</button></div>
        </div>`;
        if (isGm) for (const form of overlay.querySelectorAll?.('[data-mp-pending-form]') || []) {
          const decline = documentNode.createElement('button');
          decline.type = 'button'; decline.className = 'multiplayer-mini-button'; decline.textContent = '拒绝申请';
          decline.dataset.mpDecline = form.dataset.sessionId;
          form.querySelector('.multiplayer-actions').prepend(decline);
        }
        showDialog();
      }

      function renderDialog(message = '') {
        if (connected && session) renderDashboard(message);
        else renderLogin(message);
      }

      function socketUrl() { return multiplayerSocketUrl(documentNode.defaultView?.location); }

      // A reconnect can be holding an unconfirmed move from the old map.
      // Never assign it the incoming revision while the browser is reloading.
      // An accepted switch (or an earlier, durable ACK) still owns its receipt.
      function suspendMapWrites(nextRevision, committedOperationId) {
        mapReloadPending = true;
        pendingPush = false;
        deferredChat = [];
        const error = mapChangedError();
        if (!activeOperation && operationQueue[0]?.acknowledged) activeOperation = operationQueue.shift();
        if (activeOperation?.acknowledged && activeOperation.revision <= nextRevision) {
          activeOperation.patchApplied = true;
          maybeFinishOperation();
        } else if (activeOperation && activeOperation.operationId !== committedOperationId && !activeOperation.patchApplied) {
          api.diagnostics?.end('network.confirm', activeOperation.operationId);
          finishOperation(error);
        }
        rejectQueuedOperations(error);
        if (!activeAtomicWorldOperation || activeAtomicWorldOperation.operationId !== committedOperationId) {
          rejectAtomicWorldOperations(error.message);
        }
      }

      function applyRemoteState(state, nextRevision, reason = 'remote', {
        serverState = state, sourceAudienceSnapshot = false, committedOperationId = null,
      } = {}) {
        if (!state || typeof state !== 'object') return Promise.resolve(false);
        const epoch = remoteEpoch;
        const requestedState = structuredClone(state);
        const requestedRevision = Number(nextRevision) || revision;
        remoteApplyPending += 1;
        applyingRemote = true;
        const task = remoteApplyChain.catch(() => {}).then(async () => {
          if (epoch !== remoteEpoch) return false;
          try {
            const requestedWorld = requestedState?.preferences?.worldV2;
            const requestedScene = selectedScene(requestedWorld);
            if (needsMapReload(requestedScene)) {
              suspendMapWrites(requestedRevision, committedOperationId);
              api.emit?.('scene:switch-starting', { sceneId: requestedScene.id, mapPackage: requestedScene.mapPackage });
              revision = requestedRevision;
              lastServerState = structuredClone(serverState);
              lastObservedLocalState = structuredClone(requestedState);
              setMapStatus(`Scene 已切换到 ${requestedScene.mapPackage.id}，正在重新载入地图…`);
              if (!prepareSceneReload(requestedScene.mapPackage, requestedWorld.id)) {
                throw new Error('当前标签页无法保存换图信息，请启用会话存储并重新加入。');
              }
              queueMicrotask(() => documentNode.defaultView?.location?.reload?.());
              return true;
            }
            if (requestedScene?.id !== currentSceneId()) api.emit?.('scene:switch-starting', { sceneId: requestedScene?.id, mapPackage: requestedScene?.mapPackage });
            const sourceChanges = sourceAudienceSnapshot && typeof api.applyAuthoritativePatchState === 'function'
              ? sourceAudienceSnapshotChanges(readRuntimeState(api), requestedState, {
                reason, loadedMap: api.mapPackage, loadedRuleset: api.ruleset, currentRevision: revision,
                nextRevision: requestedRevision, sceneTransitionPending: api.world?.isSceneTransitionPending?.() === true,
              }) : null;
            if (sourceChanges) {
              api.applyAuthoritativePatchState(requestedState, {
                source: 'audience.snapshot', revision: requestedRevision, changeSet: sourceChanges.changeSet,
                documentChanges: sourceChanges.changes,
              });
            } else await api.importState(requestedState, false);
            if (epoch !== remoteEpoch) return false;
            if (api.world?.isSceneTransitionPending?.()) api.emit?.('scene:switch-complete', { sceneId: requestedScene?.id, mapPackage: requestedScene?.mapPackage });
            revision = requestedRevision;
            lastServerState = structuredClone(serverState);
            lastObservedLocalState = structuredClone(requestedState);
            setMapStatus('联机已同步', `revision ${revision}${reason ? ` · ${reason}` : ''}`);
            return true;
          } catch (error) {
            if (api.world?.isSceneTransitionPending?.()) api.emit?.('scene:switch-failed', { error });
            console.error('[RPGmap Multiplayer] remote state import failed', error);
            setMapStatus('联机同步失败：' + error.message);
            return false;
          }
        });
        remoteApplyChain = task.finally(() => {
          remoteApplyPending = Math.max(0, remoteApplyPending - 1);
          applyingRemote = remoteApplyPending > 0;
        });
        return task;
      }

      function applyAuthoritativeOperationState(state, nextRevision, changeSet, serverState) {
        if (!state || typeof state !== 'object') return Promise.resolve(false);
        try {
          api.applyAuthoritativePatchState(state, {
            source: 'world.operation',
            revision: nextRevision,
            changeSet: changeSet || {},
          });
          revision = Number(nextRevision) || revision;
          lastServerState = structuredClone(serverState);
          lastObservedLocalState = structuredClone(state);
          return Promise.resolve(true);
        } catch (error) {
          console.error('[RPGmap Multiplayer] authoritative patch apply failed', error);
          return Promise.resolve(false);
        }
      }

      function send(message) {
        return sendTransportMessage(socket, message);
      }

      function flushDeferredChat() {
        if (!connected || applyingRemote || inFlight || activeAtomicWorldOperation || atomicWorldOperationQueue.length
          || pendingPush
          || activeOperation || operationQueue.length || !deferredChat.length) return;
        const message = deferredChat.shift();
        performOperations([{ type: 'chat.append', payload: message }], { kind: 'chat' })
          .catch(error => setMapStatus(`聊天发送失败：${error.message}`));
      }

      function chatPayload({ text, event = 'chat', data = null, channel, groupId, sceneId }) {
        // Even data:null is a protected field on player messages.
        if (event !== 'chat' || data !== null) return { text, event, data };
        if (!channel) return { text };
        return { text, channel, ...(channel === 'party' ? { groupId } : {}), ...(channel === 'scene' ? { sceneId } : {}) };
      }

      function appendChat(message = {}) {
        if (!connected) return false;
        return performOperations([{
          type: 'chat.append', payload: chatPayload(message),
        }], { kind: 'chat' }).catch(error => {
          setMapStatus(`聊天发送失败：${error.message}`);
          throw error;
        });
      }

      function appendChatAfterWorld(message = {}) {
        if (!connected || mapReloadPending) return false;
        deferredChat.push(chatPayload(message));
        flushDeferredChat();
        return true;
      }

      function controlsCurrentToken(tokenId) {
        if (session?.role === 'gm') return true;
        const token = api.tokens?.get?.(tokenId);
        if (!token) return false;
        if (token.affiliationType) return canControlAffiliation(token, session?.userId,
          api.multiplayer.getActorAccessLevel(token.ownerActorId));
        if ((token.controllerUserIds || []).map(String).includes(String(session?.userId || ''))) return true;
        // These predicates only read state. Public World/getState snapshots
        // remain detached, but copying them for every Token during a render
        // makes permission checks quadratic in the size of the World.
        const state = readRuntimeState(api);
        const actors = state.preferences?.worldV2?.actors || api.world?.get?.()?.actors || [];
        const actor = actors.find(item => String(item?.id) === String(token.actorId));
        return actor?.type === 'pc' && canControlActor({ actorId: actor.id, state, permissions });
      }

      function getCapabilities() {
        if (!connected) return {
          connected: false, role: 'offline', canManageWorld: true, canManageStructure: true,
          canImportActors: true, canClearChat: true, canEditActor: () => true,
          canPlaceActor: () => true, canPlaceMarker: () => true, canManageStatuses: true,
          canManageStatusDefinitions: true, canControlToken: () => true,
        };
        const gm = session?.role === 'gm';
        const activePlayer = !gm && session?.identityStatus === 'active';
        return {
          connected: true,
          role: gm ? 'gm' : activePlayer ? 'player' : 'observer',
          canManageWorld: gm,
          canManageStructure: gm,
          canImportActors: gm,
          canClearChat: gm,
          canManageStatuses: gm || activePlayer,
          canManageStatusDefinitions: gm,
          canEditActor: actorId => gm || canControlActor({ actorId, state: readRuntimeState(api), permissions }),
          canControlToken: controlsCurrentToken,
          canPlaceActor: actorId => {
            if (gm) return true;
            const grants = permissions.placementGrants || {};
            const actors = readRuntimeState(api).preferences?.worldV2?.actors || api.world?.get?.()?.actors || [];
            const actor = actors.find(item => String(item?.id) === String(actorId));
            return canPlaceActorTemplate(actor, grants);
          },
          canPlaceMarker: kind => gm || permissions.placementGrants?.markerKinds?.includes(String(kind)),
        };
      }
      function connectionState() {
        return {
          connected, joining, retainsServerState: Boolean(lastConnectionOptions),
          resuming, applyingRemote, revision, audienceRevision, audienceFingerprint,
          rttMs, reconnectAttempt,
          pendingOperationCount: operationQueue.length + (activeOperation ? 1 : 0),
          visionSourceTokenId: activeVisionSourceTokenId,
          session: session ? { ...session } : null,
        };
      }
      function publishCapabilities() { api.emit?.('multiplayer:capabilities', getCapabilities()); }

      function rejectAtomicWorldOperations(message = '联机连接已中断') {
        const error = new Error(message);
        if (activeAtomicWorldOperation) activeAtomicWorldOperation.reject(error);
        for (const operation of atomicWorldOperationQueue) operation.reject(error);
        activeAtomicWorldOperation = null;
        atomicWorldOperationQueue = [];
      }

      function finishAtomicWorldOperation(error = null, detail = null) {
        const operation = activeAtomicWorldOperation;
        if (!operation) return;
        activeAtomicWorldOperation = null;
        if (error) operation.reject(error);
        else operation.resolve(detail || { operationId: operation.operationId, revision });
        queueMicrotask(() => {
          flushOperations();
          flushAtomicWorldOperations();
          flushPush();
          flushDeferredChat();
        });
      }

      function flushAtomicWorldOperations() {
        if (!connected || applyingRemote || inFlight || pendingPush || activeAtomicWorldOperation
          || activeOperation || operationQueue.length || !atomicWorldOperationQueue.length) return;
        const operation = atomicWorldOperationQueue.shift();
        activeAtomicWorldOperation = operation;
        if (!send({
          type: 'world.push',
          operationId: operation.operationId,
          baseRevision: revision,
          state: operation.state,
          reason: operation.reason,
        })) {
          activeAtomicWorldOperation = null;
          atomicWorldOperationQueue.unshift(operation);
        }
      }

      function performWorldOperation(state, { reason = 'atomic-world' } = {}) {
        if (mapReloadPending) return Promise.reject(mapChangedError());
        if (!connected) return Promise.reject(new Error('当前未连接局域网服务器'));
        if (!permissions.worldWrite) return Promise.reject(new Error('当前身份没有 World 写入权限'));
        if (lastServerState && !/^(?:file-import:|backup-restore:|recovery:)/.test(String(reason || ''))) {
          const error = new Error('完整 World 只允许用于显式导入或恢复');
          error.code = 'world_replace_explicit_only';
          return Promise.reject(error);
        }
        if (isWorldOperationChannelBusy({
          applyingRemote,
          remoteApplyPending,
          inFlight,
          pendingPush,
          activeAtomicWorldOperation,
          atomicWorldOperationQueueLength: atomicWorldOperationQueue.length,
          activeOperation,
          operationQueueLength: operationQueue.length,
        })) {
          const error = new Error('另一项服务器写入尚未完成，请在同步完成后重试');
          error.code = 'world_operation_busy';
          return Promise.reject(error);
        }
        const id = operationId('world');
        return new Promise((resolve, reject) => {
          atomicWorldOperationQueue.push({
            operationId: id,
            state: structuredClone(state),
            reason: String(reason || 'atomic-world').slice(0, 80),
            resolve,
            reject,
          });
          flushAtomicWorldOperations();
        });
      }

      function rejectOperations(message = '联机连接已中断') {
        const error = new Error(message);
        error.code = 'operation_cancelled';
        if (activeOperation) activeOperation.reject(error);
        for (const operation of operationQueue) operation.reject(error);
        activeOperation = null;
        operationQueue = [];
        api.emit?.('world:operation-pending-clear', { reason: message });
      }

      function rejectActorOwnership(message = 'Actor 权限更新因联机中断而取消') {
        if (!pendingActorOwnership) return;
        const pending = pendingActorOwnership;
        pendingActorOwnership = null;
        pending.reject(new Error(message));
      }

      function rejectPendingDiceRolls(message = '掷骰请求因联机中断而取消') {
        if (!pendingDiceRolls.size) return;
        const error = new Error(message);
        for (const pending of pendingDiceRolls.values()) {
          clearTimeout(pending.timer);
          pending.reject(error);
        }
        pendingDiceRolls.clear();
      }

      function rejectPendingActionRequests(message = '技能请求因联机中断而取消') {
        if (!pendingActionRequests.size) return;
        const error = new Error(message);
        for (const pending of pendingActionRequests.values()) {
          clearTimeout(pending.timer);
          pending.reject(error);
        }
        pendingActionRequests.clear();
      }

      function rejectQueuedOperations(error) {
        const queued = operationQueue;
        operationQueue = [];
        for (const operation of queued) operation.reject(error);
        if (queued.length) api.emit?.('world:operation-pending-clear', { reason: error.message });
      }

      function finishOperation(error = null, detail = null) {
        const operation = activeOperation;
        if (!operation) return;
        activeOperation = null;
        if (error) operation.reject(error);
        else operation.resolve(detail || {
          operationId: operation.operationId,
          revision,
          results: operation.results || [],
        });
        api.emit?.('world:operation-result', {
          operationId: operation.operationId,
          kind: operation.kind,
          ok: !error,
          error: error?.message || '',
          revision,
        });
        if (operation.kind === 'status') {
          api.emit?.('status:operation-result', {
            operationId: operation.operationId,
            ok: !error,
            error: error?.message || '',
            revision,
          });
        }
        queueMicrotask(flushPendingNetworkWork);
      }

      function maybeFinishOperation() {
        if (!activeOperation || !activeOperation.acknowledged || !activeOperation.patchApplied) return;
        finishOperation(null, {
          operationId: activeOperation.operationId,
          revision: activeOperation.revision || revision,
          results: activeOperation.results || [],
        });
      }

      function resumeRevisionConflictOperation(operation, applied = true) {
        if (activeOperation !== operation) return;
        let error = null;
        const world = lastServerState?.preferences?.worldV2;
        if (!applied || !world || String(world.id) !== operation.retryWorldId) {
          error = Object.assign(new Error('无法在当前 World 中重试操作，请重新提交'), { code: 'operation_rebase_failed' });
        } else if (isHudLayoutEdit(operation.writes) && String(world.activeSceneId || '') !== operation.retrySceneId) {
          error = Object.assign(new Error('场景已切换，请重新打开快捷栏'), { code: 'hud_rebase_failed' });
        } else if (operation.writes.some(write => write.intent.startsWith('status.'))
          && (!getCapabilities().canManageStatuses || String(world.activeSceneId || '') !== operation.retrySceneId)) {
          error = Object.assign(new Error('状态权限或当前 Scene 已变化，请重新提交'), { code: 'status_rebase_failed' });
        } else if (!connected || session?.role !== 'gm' && session?.identityStatus !== 'active') {
          error = Object.assign(new Error('当前身份不能重试联机操作'), { code: 'identity_required' });
        }
        if (error) {
          api.diagnostics?.end('network.confirm', operation.operationId);
          finishOperation(error);
          rejectQueuedOperations(error);
          return;
        }
        operation.awaitingRetrySnapshot = false;
        operation.acknowledged = false;
        operation.patchApplied = false;
        operation.revision = null;
        operation.results = [];
        // Keep the original ID and writes. Authoritative authorization, target
        // existence and Status definition rules run again at the new revision.
        activeOperation = null;
        operationQueue.unshift(operation);
        flushPendingNetworkWork();
      }

      function retryRevisionConflict(operation, message) {
        const nextRevision = Number(message.revision);
        if (message.code !== 'revision_conflict' || operation.acknowledged || operation.patchApplied
          || operation.awaitingRetrySnapshot || !canRetryDocumentIntent(operation)
          || (operation.revisionRetries || 0) >= REVISION_CONFLICT_RETRY_LIMIT
          || !Number.isSafeInteger(nextRevision) || nextRevision <= operation.sentBaseRevision) return false;
        operation.revisionRetries = (operation.revisionRetries || 0) + 1;
        operation.retryAtRevision = nextRevision;
        if (lastServerState && revision >= nextRevision && !applyingRemote) {
          // The same socket may already have delivered the intervening Fog
          // commit. Its confirmed state is sufficient; no full reload is needed.
          resumeRevisionConflictOperation(operation);
        } else if (message.state && typeof message.state === 'object') {
          applyRemoteState(message.state, nextRevision, '操作并发更新').then(applied => resumeRevisionConflictOperation(operation, applied));
        } else {
          operation.awaitingRetrySnapshot = true;
          send({ type: 'world.snapshot.request' });
        }
        return true;
      }

      function flushOperations() {
        if (!connected || applyingRemote || resuming || mapReloadPending || inFlight || pendingPush || activeAtomicWorldOperation
          || activeOperation || !operationQueue.length) return;
        // Selecting a different token can itself advance the World revision.
        // Its commit precedes vision.source.ack on the same socket. Wait for it
        // before sending the first actor write instead of retrying a spend.
        if (pendingVisionSource && operationQueue[0].writes?.some(write =>
          write.intent === 'actor.runtime.perform' || write.intent === 'actor.action.upsert')) return;
        const operation = operationQueue.shift();
        activeOperation = operation;
        // Retain any earlier ACK until we know this is a same-map retry.
        operation.acknowledged = false;
        operation.patchApplied = false;
        // A segment can be queued behind a combat/permission/door commit.
        // Never send it on the new state even if the original preview passed.
        if (operation.planRevision != null && operation.planRevision !== revision) {
          finishOperation(Object.assign(new Error('行程期间世界已变化，请重新预览。'), {code:'journey_conflict'}));
          return;
        }
        if (operation.movementBase != null && !versionedMoves) {
          finishOperation(Object.assign(new Error('请升级主持人版本后重新预览移动。'), {code:'movement_revision_required'}));
          return;
        }
        operation.sentBaseRevision = operation.movementBase ?? revision;
        const message = operation.documentBatch
          ? {
              type: 'document.batch',
              operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
              operationId: operation.operationId,
              baseRevision: operation.sentBaseRevision,
              writes: operation.writes,
            }
          : {
              type: 'world.operation',
              operationId: operation.operationId,
              baseRevision: operation.sentBaseRevision,
              operations: operation.operations,
            };
        if (!send(message)) {
          activeOperation = null;
          operationQueue.unshift(operation);
        } else {
          if (!operation.requestSent) {
            operation.requestSent = true;
            if (api.diagnostics?.enabled) api.diagnostics.begin('network.confirm', operation.operationId);
          }
          if (api.diagnostics?.enabled) {
            api.diagnostics.record('network.requestBytes', new TextEncoder().encode(JSON.stringify(message)).byteLength);
          }
        }
      }

      function identifyRequest(values, requested, prefix, documents = false) {
        const id = String(requested || operationId(prefix));
        if (movementKind(values, documents) !== 'ordinary') return { id };
        const wireId = requested ? id : bindMovementId(revision, id);
        const movementBase = movementRevision(wireId);
        if (movementBase === null || !versionedMoves) throw Object.assign(
          new Error('移动协议已更新，请升级后重新预览并提交。'), { code:'movement_revision_required' });
        return { id:wireId, movementBase };
      }

      function performOperations(operations, { kind = 'world', requestedOperationId = null } = {}) {
        if (mapReloadPending) return Promise.reject(mapChangedError());
        if (!connected) return Promise.reject(new Error('当前未连接局域网服务器'));
        const values = Array.isArray(operations) ? structuredClone(operations) : [];
        if (!values.length) return Promise.resolve({ unchanged: true, revision, results: [] });
        let id, movementBase;
        try { ({id, movementBase} = identifyRequest(values, requestedOperationId, kind === 'status' ? 'status' : 'operation')); }
        catch (error) { return Promise.reject(error); }
        const world = (lastServerState || readRuntimeState(api))?.preferences?.worldV2;
        let writes;
        try { writes = worldOperationsToDocumentWrites(values, { worldId: world?.id, sceneId: world?.activeSceneId, operationId: id }); }
        catch (error) { return Promise.reject(error); }
        return new Promise((resolve, reject) => {
          operationQueue.push({
            operationId: id, movementBase,
            operations: values,
            planRevision: movementKind(values) === 'journey' ? revision : null,
            writes,
            documentBatch: true,
            kind,
            resolve,
            reject,
            acknowledged: false,
            patchApplied: false,
            awaitingCanonicalSnapshot: false,
            retryWorldId: String(world?.id || ''),
            retrySceneId: String(world?.activeSceneId || ''),
            revision: null,
            results: [],
          });
          api.emit?.('world:operation-pending', { operationId: id, kind, operations: values });
          if (kind === 'status') api.emit?.('status:pending', { operationId: id, type: values[0]?.type || 'status.batch' });
          flushOperations();
        });
      }

      function performDocumentBatch(writes, { requestedOperationId = null } = {}) {
        if (mapReloadPending) return Promise.reject(mapChangedError());
        if (!connected) return Promise.reject(new Error('当前未连接局域网服务器'));
        const values = Array.isArray(writes) ? structuredClone(writes) : [];
        if (!values.length) return Promise.resolve({ unchanged: true, revision, results: [] });
        let id, movementBase;
        try { ({id, movementBase} = identifyRequest(values, requestedOperationId, 'document', true)); }
        catch (error) { return Promise.reject(error); }
        const world = (lastServerState || readRuntimeState(api))?.preferences?.worldV2;
        return new Promise((resolve, reject) => {
          operationQueue.push({
            operationId: id, movementBase,
            writes: values,
            planRevision: movementKind(values, true) === 'journey' ? revision : null,
            operations: [],
            documentBatch: true,
            kind: 'document',
            resolve,
            reject,
            acknowledged: false,
            patchApplied: false,
            awaitingCanonicalSnapshot: false,
            retryWorldId: String(world?.id || ''),
            retrySceneId: String(world?.activeSceneId || ''),
            revision: null,
            results: [],
          });
          api.emit?.('world:operation-pending', { operationId: id, kind: 'document', writes: values });
          flushOperations();
        });
      }

      function setVisionSource(tokenId = null) {
        if (mapReloadPending) return Promise.reject(mapChangedError());
        if (!connected) return Promise.reject(new Error('Not connected to the Local/LAN server'));
        if (pendingVisionSource) {
          const error = new Error('Another vision source request is pending');
          error.code = 'vision_source_busy';
          return Promise.reject(error);
        }
        const value = tokenId == null ? null : String(tokenId);
        return new Promise((resolve, reject) => {
          pendingVisionSource = { tokenId: value, resolve, reject };
          if (!send({ type: 'vision.source.set', tokenId: value })) {
            pendingVisionSource = null;
            reject(new Error('Unable to send vision source request'));
          }
        });
      }

      function setActiveVisionSource(tokenId = null) {
        const next = tokenId == null || String(tokenId).trim() === '' ? null : String(tokenId);
        if (activeVisionSourceTokenId === next) return;
        activeVisionSourceTokenId = next;
        api.emit?.('vision:source-change', { tokenId: next });
      }

      function rejectVisionSource(message = 'Vision source request was interrupted') {
        if (!pendingVisionSource) return;
        const error = new Error(message);
        error.code = 'vision_source_interrupted';
        pendingVisionSource.reject(error);
        pendingVisionSource = null;
      }

      function performStateOperation(state, { reason = 'state-operation' } = {}) {
        if (!connected) return Promise.reject(new Error('当前未连接局域网服务器'));
        const before = api.exportState();
        const derived = deriveWorldOperations(before, state);
        if (derived.unsupported.length) {
          api.emit?.('world:operation-unsynced', {
            source: reason,
            unsupported: [...derived.unsupported],
          });
        }
        if (derived.unsupported.includes('world_identity') || derived.unsupported.includes('operation_limit')) {
          const error = new Error(`当前变更不能通过原子 World 操作提交：${derived.unsupported.join(', ')}`);
          error.code = 'world_operation_unsupported';
          return Promise.reject(error);
        }
        if (!derived.operations.length) {
          return Promise.resolve({ unchanged: true, localOnly: true, revision, results: [] });
        }
        return performOperations(derived.operations, { kind: 'world' });
      }

      function queueCommittedOperations(nextState, source = 'state:commit') {
        if (!connected || mapReloadPending) return false;
        const after = structuredClone(nextState);
        const before = lastObservedLocalState || lastServerState;
        lastObservedLocalState = structuredClone(after);
        if (!connected || applyingRemote || !permissions.worldWrite || !before) return false;
        const derived = deriveWorldOperations(before, after);
        if (derived.unsupported.length) {
          api.emit?.('world:operation-unsynced', {
            source,
            unsupported: [...derived.unsupported],
          });
        }
        if (!derived.operations.length) return true;
        if (derived.unsupported.includes('world_identity') || derived.unsupported.includes('operation_limit')) {
          setMapStatus(`联机操作未提交：${derived.unsupported.join(', ')}`);
          return true;
        }
        performOperations(derived.operations, { kind: 'world' }).catch(error => {
          console.error('[RPGmap Multiplayer] World operation failed', error);
          setMapStatus(`联机操作失败：${error.message}`);
        });
        return true;
      }

      function performStatusOperation(type, payload = {}) {
        if (!connected) return Promise.reject(new Error('当前未连接局域网服务器'));
        if (!getCapabilities().canManageStatuses) return Promise.reject(new Error('只有 GM 可以管理机械状态'));
        const id = String(payload.operationId || operationId('status'));
        const operationPayload = { ...payload };
        delete operationPayload.operationId;
        return performOperations([{
          type: String(type || ''),
          payload: operationPayload,
        }], { kind: 'status', requestedOperationId: id });
      }

      function flushPush() {
        if (!connected || applyingRemote || inFlight || activeAtomicWorldOperation
          || activeOperation || !permissions.worldWrite || !pendingPush) return;
        const nextState = api.exportState();
        if (session?.role !== 'gm' && lastServerState) {
          const authorization = validateLocalPlayerChange({ before: lastServerState, next: nextState, permissions });
          if (!authorization.ok) {
            pendingPush = false;
            inFlight = false;
            const message = authorization.message || '当前操作没有权限';
            setMapStatus('权限：' + message);
            applyRemoteState(lastServerState, revision, '权限回滚');
            return;
          }
        }
        pendingPush = false;
        inFlight = true;
        activeWorldOperationId = operationId('world');
        if (!send({ type: 'world.push', operationId: activeWorldOperationId, baseRevision: revision, state: nextState, reason: 'bootstrap-init' })) {
          inFlight = false;
          pendingPush = true;
          activeWorldOperationId = null;
        }
      }

      function flushPendingNetworkWork() {
        queueMicrotask(() => {
          flushOperations();
          flushAtomicWorldOperations();
          flushPush();
          flushDeferredChat();
        });
      }

      function handleMessage(event) {
        const message = parseTransportMessage(event);
        if (!message) return;

        if (message.type === 'pong') {
          lastPongAt = Date.now();
          if (Number.isFinite(Number(message.sentAt))) {
            const sample = Math.max(0, Date.now() - Number(message.sentAt));
            rttMs = rttMs === null ? sample : rttMs * 0.7 + sample * 0.3;
          }
          renderButton();
          return;
        }

        if (message.type === 'resume.complete') {
          revision = Math.max(revision, Number(message.revision) || 0);
          audienceRevision = Math.max(audienceRevision, Number(message.audienceRevision) || 0);
          audienceFingerprint = String(message.audienceFingerprint || audienceFingerprint);
          resuming = false;
          reconnectAttempt = 0;
          setMapStatus('连接已恢复', `revision ${revision} · RTT ${Number.isFinite(rttMs) ? `${Math.round(rttMs)} ms` : '测量中'}`);
          flushPendingNetworkWork();
          return;
        }

        if (message.type === 'identity.bound') {
          const wasPending = session?.identityStatus === 'pending';
          save('userId', message.userId || '');
          save('authToken', message.authToken || '');
          if (submittedPlayerKey) save('playerKey', submittedPlayerKey);
          else if (wasPending && message.authToken) {
            save('playerKey', message.authToken);
            latestPlayerKey = message.authToken;
          }
          return;
        }

        if (message.type === 'welcome') {
          clearHelloTimer();
          if (Number(message.capabilities?.occlusion) !== 1) {
            stopJoining('遮挡规则版本不同，请向主持人索取匹配的版本。');
            return;
          }
          if (message.capabilities?.sizeProfileVersion !== 2) {
            stopJoining('主持人未支持新版体径，请使用匹配版本或转换前副本。');
            return;
          }
          if (Number(message.operationSchema) !== WORLD_OPERATION_SCHEMA_VERSION) {
            stopJoining('操作协议版本不同，请向主持人索取匹配的版本。');
            return;
          }
          if (Number(message.statusSchema) !== STATUS_SCHEMA_VERSION) {
            stopJoining('状态协议版本不同，请向主持人索取匹配的版本。');
            return;
          }
          if (Number(message.accessSchema) !== ACCESS_SCHEMA_VERSION) {
            stopJoining('权限协议版本不同，请向主持人索取匹配的版本。');
            return;
          }
          versionedMoves = message.capabilities?.movementRevision === 1;
          connected = true;
          joinError = '';
          joining = false;
          clearReconnectTimer();
          if (message.resumeAccepted !== true) reconnectAttempt = 0;
          session = message.session || null;
          contentToken = typeof message.contentToken === 'string' ? message.contentToken : null;
          permissions = message.permissions || permissions;
          resuming = message.resumeAccepted === true;
          if (!resuming) {
            revision = Number(message.world?.revision) || 0;
            // Capability and vision listeners may synchronously enqueue writes
            // before application of the welcome snapshot starts.
            if (needsMapReload(selectedScene(message.world?.state?.preferences?.worldV2))) mapReloadPending = true;
          }
          publishCapabilities();
          audienceFingerprint = String(message.audienceFingerprint || '');
          audienceRevision = Math.max(0, Number(message.audienceRevision) || 0);
          // An accepted resume omits the snapshot. Its audience fingerprint
          // confirms the previous source; clearing it here would lose vision
          // when there are no missed patches to apply.
          if (message.resumeAccepted !== true) {
            setActiveVisionSource(message.world?.state?.preferences?.audienceVision?.source?.tokenId || null);
          }
          renderButton();
          startHeartbeat();
          save('role', session?.role || 'player');
          if (session?.identityStatus === 'pending') {
            lastServerState = null;
            setMapStatus('申请已发送 · 等待主持人分配角色');
            renderDashboard('已连接服务器，正在等待主持人批准。');
            return;
          }
          hideDialog();
          if (message.resumeAccepted === true) {
            setMapStatus('连接已恢复 · 正在同步', `revision ${revision + 1}-${Number(message.world?.revision) || revision}`);
          } else if (message.world?.state) {
            applyRemoteState(message.world.state, revision, 'initial').then(() => {
              inFlight = false;
              flushPendingNetworkWork();
            });
          } else if (session?.role === 'gm' && permissions.worldWrite) {
            lastServerState = null;
            pendingPush = true;
            flushPush();
          } else {
            setMapStatus('已连接多人服务器 · 等待主持人启动世界');
          }
          return;
        }

        if (['audio:sync', 'map:ping', 'handout:push'].includes(message.type)) {
          const payload = message.payload;
          if (!payload?.sceneId || payload.sceneId !== readRuntimeState(api)?.preferences?.worldV2?.activeSceneId) return;
          if (message.type === 'map:ping') {
            if (payload.pullCamera) api.map?.panTo?.([api.mapPackage.height - payload.y, payload.x]);
            api.showToast?.(`地图标记 (${payload.x}, ${payload.y})`);
          }
          api.emit?.(message.type, payload);
          return;
        }

        if (message.type === 'portal.closed' && message.requestId === portalPrompt?.id) {
          portalPrompt?.abort();
          return;
        }
        if (message.type === 'portal.review' && session?.role === 'gm') {
          const currentSocket = socket;
          portalPrompt?.abort();
          const prompt = portalPrompt = Object.assign(new AbortController(), { id: message.requestId });
          void openConfirmDialog(documentNode, { title: '场景切换申请',
            message: message.message, confirmLabel: '允许切换', cancelLabel: '拒绝',
            signal: prompt.signal }).then(approved => {
            if (portalPrompt === prompt) portalPrompt = null;
            if (!prompt.signal.aborted && socket === currentSocket && connected) send({ type: 'portal.review', requestId: message.requestId, approved });
          });
          return;
        }

        if (message.type === 'portal.result') {
          api.showToast?.(message.message, message.code ? 'error' : 'success');
          return;
        }

        if (message.type === 'presence') {
          clients = Array.isArray(message.clients) ? message.clients : [];
          renderButton();
          if (!overlay.hidden && connected) renderDashboard();
          return;
        }

        if (message.type === 'access.snapshot') {
          access = {
            revision: Math.max(0, Number(message.revision) || 0),
            users: Array.isArray(message.users) ? message.users : [],
            pending: Array.isArray(message.pending) ? message.pending : [],
            actors: Array.isArray(message.actors) ? message.actors : [],
            canManage: message.canManage === true,
            selfUserId: message.selfUserId || null,
          };
          api.emit?.('multiplayer:access');
          if (!overlay.hidden && connected) renderDashboard();
          return;
        }

        if (message.type === 'access.actor-ownership.ack') {
          if (pendingActorOwnership && message.operationId === pendingActorOwnership.operationId) {
            const pending = pendingActorOwnership;
            pendingActorOwnership = null;
            pending.resolve({ actorId: message.actorId, revision: Number(message.revision) || access.revision, results: message.results || [] });
          }
          return;
        }

        if (message.type === 'access.actor-ownership.denied') {
          if (pendingActorOwnership && message.operationId === pendingActorOwnership.operationId) {
            const pending = pendingActorOwnership;
            pendingActorOwnership = null;
            const error = new Error(message.message || 'Actor 权限更新被拒绝');
            error.code = message.code || 'actor_ownership_denied';
            error.revision = Number(message.revision) || access.revision;
            pending.reject(error);
          }
          return;
        }

        if (message.type === 'dice.roll.ack') {
          const pending = pendingDiceRolls.get(message.operationId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingDiceRolls.delete(message.operationId);
            pending.resolve(message);
          }
          return;
        }

        if (message.type === 'dice.roll.denied') {
          const pending = pendingDiceRolls.get(message.operationId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingDiceRolls.delete(message.operationId);
            const error = new Error(message.message || '掷骰被服务器拒绝');
            error.code = message.code || 'dice_roll_denied';
            pending.reject(error);
          }
          return;
        }

        if (message.type === 'action.receipt') {
          api.emit?.('action:receipt', { resolutionId: message.resolutionId, status: message.status });
          return;
        }

        if (message.type === 'dice.ghost' && message.ghostDiceHint) {
          api.emit?.('dice:ghost', message.ghostDiceHint);
          return;
        }

        if ([
          'action.ground.preview.ack','action.cast.ack', 'action.resolve.ack', 'action.undo.ack',
          'actor.edit.request.ack', 'actor.edit.review.ack',
        ].includes(message.type)) {
          const pending = pendingActionRequests.get(message.operationId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingActionRequests.delete(message.operationId);
            pending.resolve(message);
          }
          return;
        }

        if ([
          'action.ground.preview.denied','action.cast.denied', 'action.resolve.denied', 'action.undo.denied',
          'actor.edit.request.denied', 'actor.edit.review.denied',
        ].includes(message.type)) {
          const pending = pendingActionRequests.get(message.operationId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingActionRequests.delete(message.operationId);
            const error = new Error(message.message || '操作被服务器拒绝');
            error.code = message.code || 'action_denied';
            pending.reject(error);
          }
          return;
        }

        if (message.type === 'vision.source.ack') {
          audienceRevision = Math.max(audienceRevision, Number(message.audienceRevision) || 0);
          const source = message.tokenId == null ? '' : String(message.tokenId);
          save('visionSourceTokenId', source);
          setActiveVisionSource(source || null);
          if (pendingVisionSource) pendingVisionSource.resolve({ tokenId: source || null, revision: Number(message.revision) || revision });
          pendingVisionSource = null;
          flushPendingNetworkWork();
          return;
        }

        if (message.type === 'vision.source.denied') {
          const error = new Error(message.message || 'Vision source rejected');
          error.code = message.code || 'vision_source_denied';
          if (pendingVisionSource) pendingVisionSource.reject(error);
          pendingVisionSource = null;
          setActiveVisionSource(null);
          save('visionSourceTokenId', '');
          flushPendingNetworkWork();
          return;
        }

        if (message.type === 'audience.snapshot') {
          const incomingAudienceRevision = Number(message.audienceRevision);
          if (!Number.isSafeInteger(incomingAudienceRevision) || incomingAudienceRevision <= audienceRevision) return;
          audienceRevision = incomingAudienceRevision;
          audienceFingerprint = String(message.audienceFingerprint || audienceFingerprint);
          applyRemoteState(message.state, Number(message.revision) || revision, message.reason || 'audience.snapshot', {
            sourceAudienceSnapshot: message.reason === 'vision.source.set',
          })
            .then(flushPendingNetworkWork);
          return;
        }

        if (message.type === 'permissions.update') {
          permissions = message.permissions || permissions;
          publishCapabilities();
          if (!getCapabilities().canManageStatuses) {
            const error = new Error('状态管理权限已被移除');
            error.code = 'status_permission_removed';
            if (activeOperation?.kind === 'status') finishOperation(error);
            const retained = [];
            for (const operation of operationQueue) {
              if (operation.kind === 'status') operation.reject(error);
              else retained.push(operation);
            }
            operationQueue = retained;
          }
          if (session && message.user) {
            session.name = message.user.name || session.name;
            session.defaultActorId = message.user.defaultActorId || null;
          }
          renderButton();
          if (!overlay.hidden) renderDashboard('主持人已更新权限。');
          return;
        }

        if (message.type === 'access.notice') {
          latestNotice = message.message || '';
          if (!overlay.hidden) renderDashboard();
          return;
        }
        if (message.type === 'access.invite' && connected && session?.role === 'gm' && !overlay.hidden) {
          const urls = [...new Set([documentNode.defaultView.location.origin, ...(Array.isArray(message.urls) ? message.urls : [])])];
          invitation = { code: String(message.joinCode || ''), urls };
          renderDashboard();
          return;
        }

        if (message.type === 'access.claim') {
          latestPlayerKey = message.claimCode || message.playerKey || '';
          latestNotice = message.message || '请保存玩家密钥。';
          renderDashboard();
          return;
        }

        if (message.type === 'world.operation.committed' || message.type === 'document.batch.committed') {
          if (api.diagnostics?.enabled) api.diagnostics.record('network.responseBytes', new TextEncoder().encode(JSON.stringify(message)).byteLength);
          const documentBatch = message.type === 'document.batch.committed';
          const incomingRevision = Number(message.revision);
          if (hasWorldOperationRevisionGap(message, revision)) {
            const error = new Error('联机操作 revision 出现缺口，正在重新载入服务器状态');
            error.code = 'revision_gap';
            rejectOperations(error.message);
            send({ type: 'world.snapshot.request' });
            return;
          }
          let canonicalState;
          try {
            for (const motion of documentBatch && Array.isArray(message.motion) ? message.motion : []) {
              api.renderer?.prepareTokenVisualRoute?.(motion.tokenId, motion.waypoints || []);
            }
            canonicalState = applyDocumentChanges(lastServerState || api.exportState(), message.changes, { updatedAt: message.updatedAt });
          } catch (cause) {
            const error = new Error(`无法应用服务器操作补丁：${cause.message}`);
            error.code = cause.code || 'world_operation_patch_invalid';
            rejectOperations(error.message);
            send({ type: 'world.snapshot.request' });
            return;
          }
          const matchesActive = activeOperation
            && String(message.operationId || '') === String(activeOperation.operationId);
          const expectedOperationId = matchesActive ? activeOperation.operationId : null;
          const applyPromise = Promise.resolve().then(() => {
                const nextWorld = canonicalState.preferences.worldV2;
                const nextScene = selectedScene(nextWorld);
                if (needsMapReload(nextScene)) {
                  return applyRemoteState(canonicalState, incomingRevision, 'scene.map-package', { committedOperationId: expectedOperationId });
                }
                if (nextScene?.id !== currentSceneId()) api.emit?.('scene:switch-starting', { sceneId: nextScene?.id, mapPackage: nextScene?.mapPackage });
                const started = api.diagnostics?.enabled ? windowNode.performance.now() : null;
                api.applyAuthoritativeDocumentChanges(message.changes, {
                  source: 'document.batch', revision: incomingRevision, updatedAt: message.updatedAt, operationId: message.operationId,
                });
                if (api.world?.isSceneTransitionPending?.()) api.emit?.('scene:switch-complete', { sceneId: nextScene?.id, mapPackage: nextScene?.mapPackage });
                if (started !== null) api.diagnostics.record('documents.apply', windowNode.performance.now() - started);
                revision = incomingRevision;
                lastServerState = canonicalState;
                lastObservedLocalState = null;
                return true;
              }).catch(error => {
                if (api.world?.isSceneTransitionPending?.()) api.emit?.('scene:switch-failed', { error });
                console.error('[RPGmap Multiplayer] authoritative Document patch apply failed', error);
                return false;
              });
          applyPromise.then(applied => {
            if (!applied) {
              const error = new Error('服务器已经保存操作，但客户端无法载入操作补丁');
              error.code = 'world_operation_patch_import_failed';
              rejectOperations(error.message);
              send({ type: 'world.snapshot.request' });
              return;
            }
            if (expectedOperationId && activeOperation
              && String(activeOperation.operationId) === String(expectedOperationId)) {
              activeOperation.patchApplied = true;
              activeOperation.revision = incomingRevision;
              if (Array.isArray(message.results)) activeOperation.results = structuredClone(message.results);
              maybeFinishOperation();
            } else {
              flushPendingNetworkWork();
            }
          });
          return;
        }

        if (message.type === 'world.operation.ack' || message.type === 'document.batch.ack') {
          api.diagnostics?.end('network.confirm', message.operationId);
          if (!activeOperation || String(message.operationId || '') !== String(activeOperation.operationId)) return;
          activeOperation.acknowledged = true;
          activeOperation.revision = Number(message.revision) || revision;
          activeOperation.results = Array.isArray(message.results) ? structuredClone(message.results) : activeOperation.results;
          if (message.duplicate === true && !activeOperation.patchApplied) {
            activeOperation.awaitingCanonicalSnapshot = true;
            send({ type: 'world.snapshot.request' });
          }
          maybeFinishOperation();
          return;
        }

        if (message.type === 'world.operation.denied' || message.type === 'document.batch.denied') {
          if (!activeOperation || String(message.operationId || '') !== String(activeOperation.operationId)) return;
          if (retryRevisionConflict(activeOperation, message)) return;
          api.diagnostics?.end('network.confirm', message.operationId);
          const error = new Error(message.message || '服务器拒绝了 World 操作');
          error.code = message.code || 'world_operation_denied';
          if (Array.isArray(message.conflictIds)) error.conflictIds = message.conflictIds.map(String);
          const finish = () => {
            finishOperation(error);
            rejectQueuedOperations(error);
          };
          if (message.state && typeof message.state === 'object') {
            applyRemoteState(message.state, message.revision, '操作回滚').then(finish);
          } else {
            send({ type: 'world.snapshot.request' });
            finish();
          }
          return;
        }

        if (message.type === 'world.snapshot') {
          const own = session?.id && message.originSessionId === session.id;
          const incomingRevision = Number(message.revision) || revision;
          if (activeOperation?.awaitingRetrySnapshot && !message.operationId) {
            const operation = activeOperation;
            if (!Number.isSafeInteger(Number(message.revision)) || incomingRevision < operation.retryAtRevision) {
              resumeRevisionConflictOperation(operation, false);
            } else if (lastServerState && revision >= incomingRevision && !applyingRemote) {
              resumeRevisionConflictOperation(operation);
            } else {
              applyRemoteState(message.state, incomingRevision, '操作并发更新').then(applied => resumeRevisionConflictOperation(operation, applied));
            }
            return;
          }
          const atomicWorldOperation = activeAtomicWorldOperation
            && message.operationId
            && String(message.operationId) === String(activeAtomicWorldOperation.operationId);
          const genericOperation = activeOperation
            && message.operationId
            && String(message.operationId) === String(activeOperation.operationId);
          const canonicalOperationReload = activeOperation
            && activeOperation.awaitingCanonicalSnapshot === true
            && !message.operationId;
          if (genericOperation || canonicalOperationReload) {
            const expectedOperationId = activeOperation.operationId;
            activeOperation.revision = incomingRevision;
            applyRemoteState(message.state, incomingRevision, message.reason || 'operation-reload', { committedOperationId: expectedOperationId }).then(applied => {
              if (!activeOperation || String(activeOperation.operationId) !== String(expectedOperationId)) return;
              if (!applied) {
                finishOperation(new Error('服务器已经保存操作，但客户端无法载入最新快照'));
                return;
              }
              activeOperation.awaitingCanonicalSnapshot = false;
              activeOperation.patchApplied = true;
              maybeFinishOperation();
            });
          } else if (atomicWorldOperation) {
            const expectedOperationId = activeAtomicWorldOperation.operationId;
            applyRemoteState(message.state, incomingRevision, message.reason || 'atomic-world', { committedOperationId: expectedOperationId }).then(applied => {
              if (!activeAtomicWorldOperation
                || String(activeAtomicWorldOperation.operationId) !== String(expectedOperationId)) return;
              if (!applied) {
                finishAtomicWorldOperation(new Error('服务器已经保存操作，但客户端无法载入最新快照'));
                return;
              }
              finishAtomicWorldOperation(null, { operationId: expectedOperationId, revision: incomingRevision });
            });
          } else if (own && shouldApplyOwnServerSnapshot(message)) {
            // Chat is server-only: unlike ordinary optimistic World mutations,
            // the sender has not applied this change locally before the server
            // broadcasts it. Re-import exactly these authoritative snapshots.
            inFlight = false;
            pendingPush = false;
            activeWorldOperationId = null;
            applyRemoteState(message.state, incomingRevision, message.reason || 'server-only').then(flushPendingNetworkWork);
          } else if (own) {
            revision = incomingRevision;
            if (message.state && typeof message.state === 'object') lastServerState = structuredClone(message.state);
            inFlight = false;
            activeWorldOperationId = null;
            flushPendingNetworkWork();
          } else {
            inFlight = false;
            pendingPush = false;
            applyRemoteState(message.state, incomingRevision, message.reason || 'remote').then(flushPendingNetworkWork);
          }
          return;
        }

        if (message.type === 'world.conflict' || message.type === 'world.denied') {
          const atomicWorldOperation = activeAtomicWorldOperation
            && message.operationId
            && String(message.operationId) === String(activeAtomicWorldOperation.operationId);
          inFlight = false;
          activeWorldOperationId = null;
          pendingPush = false;
          deferredChat = [];
          const text = message.type === 'world.denied' ? (message.message || '服务器拒绝了当前操作') : '检测到并发更新，已重新载入服务器状态';
          setMapStatus('联机：' + text);
          const reload = applyRemoteState(message.state, message.revision, message.type === 'world.denied' ? '权限回滚' : 'conflict-reload');
          if (atomicWorldOperation) {
            const error = new Error(text);
            error.code = message.code || (message.type === 'world.denied' ? 'world_denied' : 'revision_conflict');
            reload.then(() => finishAtomicWorldOperation(error));
          }
          return;
        }

        if (message.type === 'error') {
          if (message.operationId && activeOperation
            && String(message.operationId) === String(activeOperation.operationId)) {
            const error = new Error(message.message || message.code || 'World 操作失败');
            error.code = message.code || 'world_operation_error';
            finishOperation(error);
            rejectQueuedOperations(error);
            return;
          }
          if (message.operationId && activeAtomicWorldOperation
            && String(message.operationId) === String(activeAtomicWorldOperation.operationId)) {
            const error = new Error(message.message || message.code || 'World 操作失败');
            error.code = message.code || 'world_error';
            finishAtomicWorldOperation(error);
            return;
          }
          inFlight = false;
          joining = false;
          renderButton();
          const text = message.message || message.code || '联机错误';
          setMapStatus('联机：' + text);
          if (['identity_invalid','identity_disabled','identity_reissued'].includes(message.code)) clearSavedIdentity();
          if (!connected || (message.code === 'join_declined' && session?.identityStatus === 'pending')) {
            stopJoining(({ invalid_join_code: '房间码不正确。请核对主持人发来的邀请，再试一次。',
              gm_secret_required: '主持人密钥不正确。玩家请切换身份使用房间码。',
              identity_invalid: '之前的玩家身份已失效。请重新申请或填写玩家密钥。' })[message.code] || text);
            return;
          }
          renderDialog(text);
        }
      }

      function connect({ name, requestedRole, joinCode = '', gmSecret = '', playerKey = '' }, { resume = false } = {}) {
        intentionalClose = false;
        joinError = '';
        clearHelloTimer();
        clearReconnectTimer();
        lastConnectionOptions = { name, requestedRole, joinCode, gmSecret, playerKey };
        remoteEpoch += 1;
        if (socket) {
          const prior = socket;
          socket = null;
          try { prior.close(); } catch {}
        }
        connected = false;
        joining = true;
        stopHeartbeat();
        if (!resume) setActiveVisionSource(null);
        if (!resume) rejectVisionSource('Reconnecting to the Local/LAN server');
        if (!resume) rejectActorOwnership('正在重新连接局域网服务器，未确认的 Actor 权限更新已取消');
        if (!resume) rejectPendingDiceRolls('正在重新连接局域网服务器，未确认的掷骰请求已取消');
        if (!resume) rejectPendingActionRequests('正在重新连接局域网服务器，未确认的技能请求已取消');
        session = null;
        inFlight = false;
        pendingPush = false;
        activeWorldOperationId = null;
        if (!resume) {
          mapReloadPending = false;
          deferredChat = [];
          rejectAtomicWorldOperations('正在重新连接局域网服务器');
          rejectOperations('正在重新连接局域网服务器');
          lastServerState = null;
          lastObservedLocalState = null;
        }
        submittedPlayerKey = String(playerKey || '').trim().toUpperCase();
        renderButton();
        save('name', name);
        save('role', requestedRole);
        save('joinCode', joinCode);
        const ws = new WebSocket(socketUrl());
        socket = ws;
        helloTimer = windowNode.setTimeout(() => {
          if (socket !== ws || connected) return;
          if (resume) { try { ws.close(); } catch {} }
          else stopJoining('连接超时。请确认房间已开启并核对邀请地址，再试一次。');
        }, 10000);
        ws.addEventListener('open', () => {
          if (socket !== ws) return;
          const isPlayer = normalizeRequestedRole(requestedRole) === 'player';
          send({
            type: 'hello',
            capabilities: { occlusion: 1, sizeProfileVersion: 2, movementRevision: 1 },
            operationSchema: WORLD_OPERATION_SCHEMA_VERSION,
            statusSchema: STATUS_SCHEMA_VERSION,
            accessSchema: ACCESS_SCHEMA_VERSION,
            name: sanitizeMultiplayerName(name),
            requestedRole: normalizeRequestedRole(requestedRole),
            joinCode,
            gmSecret,
            userId: isPlayer ? saved('userId', '') : '',
            authToken: isPlayer ? saved('authToken', '') : '',
            claimCode: isPlayer ? submittedPlayerKey : '',
            visionSourceTokenId: saved('visionSourceTokenId', ''),
            resumeRevision: resume ? revision : null,
            audienceFingerprint: resume ? audienceFingerprint : '',
          });
        });
        ws.addEventListener('message', event => { if (socket === ws) handleMessage(event); });
        ws.addEventListener('error', () => {
          if (socket !== ws) return;
          setMapStatus('联机连接失败，请确认主机 Server 与网络地址');
        });
        ws.addEventListener('close', () => {
          if (socket !== ws) return;
          const joined = connected;
          clearHelloTimer();
          socket = null;
          remoteEpoch += 1;
          connected = false;
          portalPrompt?.abort();
          joining = false;
          stopHeartbeat();
          session = null;
          inFlight = false;
          pendingPush = false;
          rejectVisionSource('Local/LAN connection closed');
          rejectActorOwnership('局域网连接已断开，未确认的 Actor 权限更新已取消');
          rejectPendingDiceRolls('局域网连接已断开，未确认的掷骰请求已取消');
          rejectPendingActionRequests('局域网连接已断开，未确认的技能请求已取消');
          activeWorldOperationId = null;
          rejectAtomicWorldOperations('局域网连接已断开，未确认的 World 操作已取消');
          if (mapReloadPending) rejectOperations(mapChangedError().message);
          else if (activeOperation) {
            operationQueue.unshift(activeOperation);
            activeOperation = null;
          }
          renderButton();
          publishCapabilities();
          if (mapReloadPending) return;
          if (!intentionalClose && (joined || resume)) scheduleReconnect();
          else if (!intentionalClose) stopJoining('无法连接房间。请确认房间已开启，并使用主持人发来的游戏地址重试。');
        });
      }

      function disconnect() {
        portalPrompt?.abort();
        intentionalClose = true;
        joinError = '';
        clearHelloTimer();
        clearSceneReloadConnection(windowNode.sessionStorage);
        clearReconnectTimer();
        stopHeartbeat();
        remoteEpoch += 1;
        if (socket) { try { socket.close(); } catch {} }
        socket = null;
        connected = false;
        joining = false;
        setActiveVisionSource(null);
        session = null;
        rejectVisionSource('Local/LAN connection closed');
        rejectActorOwnership('已主动断开局域网连接，未确认的 Actor 权限更新已取消');
        rejectPendingDiceRolls('已主动断开局域网连接，未确认的掷骰请求已取消');
        rejectPendingActionRequests('已主动断开局域网连接，未确认的技能请求已取消');
        inFlight = false;
        pendingPush = false;
        deferredChat = [];
        activeWorldOperationId = null;
        rejectAtomicWorldOperations('已主动断开局域网连接，未确认的 World 操作已取消');
        rejectOperations('已主动断开局域网连接，未确认的操作已取消');
        lastServerState = null;
        lastObservedLocalState = null;
        lastConnectionOptions = null;
        audienceFingerprint = '';
        rttMs = null;
        renderButton();
        hideDialog();
        publishCapabilities();
      }

      function collectOwnership(form) {
        const result = {};
        for (const select of form.querySelectorAll('[data-mp-actor-permission]')) {
          if (select.value !== 'none') result[select.dataset.mpActorPermission] = select.value;
        }
        const defaultActorId = String(new FormData(form).get('defaultActorId') || '');
        if (defaultActorId) result[defaultActorId] = 'owner';
        return result;
      }

      function collectPlacementGrants(form) {
        const grants = { actorTypes: [], actorIds: [], markerKinds: [] };
        for (const input of form.querySelectorAll('[data-mp-placement-grant]:checked')) {
          const key = input.dataset.mpPlacementGrant;
          if (Object.hasOwn(grants, key)) grants[key].push(String(input.value));
        }
        return grants;
      }

      button.addEventListener('click', () => renderDialog(connected ? `当前已连接 · revision ${revision}` : ''));
      overlay.addEventListener('change', event => {
        if (!event.target.matches?.('[data-mp-mcp-profile]') || !Object.hasOwn(mcpProfiles, event.target.value)) return;
        mcpProfile = event.target.value;
        const card = event.target.closest('[data-mp-mcp-card]');
        card.querySelector('[data-mp-mcp-url]').textContent = currentMcpUrl();
        card.querySelector('[data-mp-copy-mcp]').textContent = '复制 MCP 地址';
      });
      overlay.addEventListener('click', event => {
        if (event.target === overlay || event.target.closest?.('[data-mp-close]')) {
          if (joining && !connected) disconnect();
          else hideDialog();
          return;
        }
        const copyMcpBtn = event.target.closest?.('[data-mp-copy-mcp]');
        if (copyMcpBtn) {
          const mcpUrl = currentMcpUrl();
          const finishCopy = () => {
            copyMcpBtn.textContent = '已复制 MCP 地址';
            windowNode.setTimeout?.(() => {
              if (copyMcpBtn.isConnected) copyMcpBtn.textContent = '复制 MCP 地址';
            }, 1800);
          };
          if (windowNode.navigator?.clipboard?.writeText) {
            void windowNode.navigator.clipboard.writeText(mcpUrl).then(finishCopy).catch(() => {});
          } else {
            const tmp = documentNode.createElement('textarea');
            tmp.value = mcpUrl;
            tmp.setAttribute('readonly', '');
            tmp.style.position = 'fixed';
            tmp.style.opacity = '0';
            documentNode.body.append(tmp);
            tmp.select();
            try { documentNode.execCommand?.('copy'); finishCopy(); } catch {}
            tmp.remove();
          }
          return;
        }
        if (event.target.closest?.('[data-mp-invite]') && session?.role === 'gm') { send({ type: 'access.invite.request' }); return; }
        const declined = event.target.closest?.('[data-mp-decline]');
        if (declined && session?.role === 'gm') { send({ type: 'access.user.decline', sessionId: declined.dataset.mpDecline }); return; }
        if (event.target.closest?.('[data-mp-disconnect]')) { disconnect(); return; }
        if (event.target.closest?.('[data-mp-clear-identity]')) {
          clearSavedIdentity();
          latestPlayerKey = '';
          renderLogin('已清除此房间保存的玩家身份。');
          return;
        }
        if (event.target.closest?.('[data-mp-dismiss-key]')) {
          latestPlayerKey = '';
          renderDashboard();
          return;
        }
        const reset = event.target.closest?.('[data-mp-reset-key]');
        if (reset) {
          latestPlayerKey = '';
          send({ type: 'access.user.reset-claim', userId: reset.dataset.mpResetKey });
          return;
        }
        const del = event.target.closest?.('[data-mp-delete-user]');
        if (del && confirm('删除这名玩家？该玩家现有身份会立即失效。')) {
          send({ type: 'access.user.delete', userId: del.dataset.mpDeleteUser });
        }
      });

      overlay.addEventListener('submit', event => {
        event.preventDefault();
        const target = event.target;
        const form = new FormData(target);

        if (target.matches('[data-mp-login-form]')) {
          const name = sanitizeMultiplayerName(form.get('name'), 'Player');
          const requestedRole = normalizeRequestedRole(form.get('role'));
          connect({
            name,
            requestedRole,
            joinCode: requestedRole === 'player' ? String(form.get('joinCode') || '').trim() : '',
            gmSecret: requestedRole === 'gm' ? String(form.get('gmSecret') || '') : '',
            playerKey: requestedRole === 'player' ? String(form.get('playerKey') || '') : '',
          });
          renderLogin('正在联系房间…');
          return;
        }

        if (target.matches('[data-mp-pending-form]')) {
          const defaultActorId = String(form.get('defaultActorId') || '');
          send({ type: 'access.user.approve', sessionId: target.dataset.sessionId, name: String(form.get('userName') || ''), defaultActorId, ownership: defaultActorId ? { [defaultActorId]: 'owner' } : {} });
          return;
        }

        if (target.matches('[data-mp-create-user]')) {
          latestPlayerKey = '';
          const defaultActorId = String(form.get('defaultActorId') || '');
          send({ type: 'access.user.create', name: String(form.get('userName') || ''), defaultActorId, ownership: defaultActorId ? { [defaultActorId]: 'owner' } : {} });
          return;
        }

        if (target.matches('[data-mp-user-form]')) {
          send({
            type: 'access.user.update',
            userId: target.dataset.userId,
            name: String(form.get('userName') || ''),
            defaultActorId: String(form.get('defaultActorId') || ''),
            ownership: collectOwnership(target),
            placementGrants: collectPlacementGrants(target),
            canSeeMonsterHealth: form.get('canSeeMonsterHealth') === 'on',
          });
          return;
        }

        if (target.matches('[data-mp-self-default]')) {
          send({ type: 'access.self.default', actorId: String(form.get('defaultActorId') || '') });
        }
      });

      api.on('state:commit', detail => {
        if (!connected) return;
        localCommitSerial += 1;
        queueCommittedOperations(detail?.state || api.exportState(), detail?.source || 'state:commit');
      });
      api.on('state:saved', () => {
        if (!connected) return;
        if (lastSavedCommitSerial < localCommitSerial) {
          lastSavedCommitSerial = localCommitSerial;
          return;
        }
        queueCommittedOperations(api.exportState(), 'state:saved');
      });
      api.on('state:import', detail => {
        if (!connected || session?.role !== 'gm' || detail?.persist === false) return;
        performWorldOperation(detail?.state || api.exportState(), {
          reason: `file-import:${String(detail?.source || 'import').slice(0, 40)}`,
        }).catch(error => setMapStatus(`Import sync failed: ${error.message}`));
      });

      async function fetchCompendium(path, options = {}) {
        if (!connected || !contentToken || session?.identityStatus !== 'active') throw new Error('需要先连接游戏');
        if (!/^\/api\/compendiums(?:[/?]|$)/.test(path)) throw new Error('invalid_compendium_path');
        if ((options.method || 'GET') !== 'GET' && session.role !== 'gm') throw new Error('只有 GM 可以修改合集');
        const identity = contentToken;
        const headers = new Headers(options.headers);
        headers.set('Authorization', `Bearer ${identity}`);
        const response = await windowNode.fetch(path,{...options,headers,cache:'no-store',credentials:'omit',redirect:'error'});
        if (!connected || identity !== contentToken || session?.identityStatus !== 'active') throw new Error('游戏连接已变化，请重新打开合集');
        return response;
      }

      // Ground previews are read-only. Reuse the action channel's correlated
      // replies and disconnect handling, without putting drafts in the WAL.
      function actionRequest(type, prefix, payload, timeout, failed) {
        if (mapReloadPending) return Promise.reject(mapChangedError());
        if (!connected) return Promise.reject(new Error('当前未连接到服务器'));
        const operationId = createOperationId(prefix);
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            if (pendingActionRequests.delete(operationId)) reject(new Error(timeout));
          }, 15_000);
          pendingActionRequests.set(operationId, {resolve, reject, timer});
          if (!send({ ...payload, type, operationId })) {
            clearTimeout(timer);
            pendingActionRequests.delete(operationId);
            reject(new Error(failed));
          }
        });
      }
      const previewGround = payload => actionRequest('action.ground.preview','aim',{payload},'落点核对超时','无法核对落点');

      api.multiplayer = {
        fetchCompendium,
        async fetchManagement(path, options = {}) {
          if (!['/api/manage/worlds/scene-backup','/api/manage/worlds/environment-preview','/api/manage/worlds/design','/api/manage/worlds/design-files'].includes(path)) throw new Error('invalid_management_path');
          if (!connected || !contentToken || session?.role !== 'gm' || session?.identityStatus !== 'active') throw new Error('gm_required');
          const headers = new Headers(options.headers);
          headers.set('Authorization', `Bearer ${contentToken}`);
          const response = await windowNode.fetch(path, { ...options, headers, cache: 'no-store', credentials: 'same-origin', redirect: 'error' });
          if (!response.ok) {
            const value = await response.json().catch(() => ({}));
            throw Object.assign(new Error(value.message || value.error || 'management_request_failed'), { code: value.error, status: response.status });
          }
          return response;
        },
        async fetchRuleCards(input, query, signal) {
          const identity = contentToken;
          const init = input === undefined ? { signal } : {
            method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),signal,
          };
          const suffix = input === undefined && query ? '?' + new URLSearchParams(query) : '';
          const res = await fetchCompendium('/api/compendiums/cards'+suffix,init);
          const data = await res.json();
          if (!connected || identity !== contentToken || session?.identityStatus !== 'active') throw new Error('游戏连接已变化，请重新打开合集');
          if (!res.ok || !data.ok) throw new Error(data.message || '规则卡请求失败');
          return data;
        },
        async fetchContent(path = '', options = {}) {
          if (!connected || !contentToken || session?.identityStatus !== 'active') throw new Error('identity_required');
          if (!/^\/?(?:[a-f0-9]{64}(?:\/references)?)?$/.test(path)) throw new Error('invalid_content_path');
          const headers = new Headers(options.headers);
          headers.set('Authorization', `Bearer ${contentToken}`);
          const response = await windowNode.fetch(`/api/content${path.startsWith('/') || !path ? path : `/${path}`}`, {
            ...options, headers, cache: 'no-store', credentials: 'omit', redirect: 'error',
          });
          if (!response.ok) {
            const value = await response.json().catch(() => ({}));
            throw Object.assign(new Error(value.error || 'content_request_failed'), { code: value.error, status: response.status });
          }
          return response;
        },
        connect,
        disconnect,
        requestWorld: () => send({ type: 'world.snapshot.request' }),
        requestAccess: () => send({ type: 'access.request' }),
        requestPortal: (sceneId, portalId, tokenIds) => send({ type: 'portal.request', sceneId, portalId, tokenIds }),
        updateActorOwnership({ actorId, changes } = {}) {
          if (!connected || session?.role !== 'gm' || access.canManage !== true) {
            return Promise.reject(new Error('只有已连接的 GM 可以修改 Actor 权限'));
          }
          if (pendingActorOwnership) return Promise.reject(new Error('已有 Actor 权限更新正在等待服务器确认'));
          const values = Array.isArray(changes) ? changes.map(change => ({
            userId: String(change?.userId || ''), level: String(change?.level || 'none').toLowerCase(),
          })) : [];
          const operationId = createOperationId('access-ownership');
          return new Promise((resolve, reject) => {
            pendingActorOwnership = { operationId, resolve, reject };
            if (!send({
              type: 'access.actor-ownership.update', operationId,
              baseRevision: access.revision, actorId: String(actorId || ''), changes: values,
            })) {
              pendingActorOwnership = null;
              reject(new Error('Actor 权限更新发送失败'));
            }
          });
        },
        appendChat,
        appendChatAfterWorld,
        rollDice(payload = {}) {
          if (!connected) return Promise.reject(new Error('当前未连接到服务器'));
          const operationId = createOperationId('dice');
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              if (!pendingDiceRolls.delete(operationId)) return;
              reject(new Error('掷骰确认超时'));
            }, 15_000);
            pendingDiceRolls.set(operationId, { resolve, reject, timer });
            if (!send({ type: 'dice.roll', operationId, ...payload })) {
              clearTimeout(timer);
              pendingDiceRolls.delete(operationId);
              reject(new Error('掷骰请求发送失败'));
            }
          });
        },
        get previewGround() { return connected ? previewGround : undefined; },
        castAction(payload = {}) {
          return actionRequest('action.cast','action',{sceneId:currentSceneId(),...payload},'技能施放确认超时','技能施放请求发送失败');
        },
        resolveAction(payload = {}) {
          return actionRequest('action.resolve','resolve',{sceneId:currentSceneId(),...payload},'技能审批确认超时','技能审批请求发送失败');
        },
        undoAction(payload = {}) {
          return actionRequest('action.undo','undo',{sceneId:currentSceneId(),...payload},'技能撤回确认超时','技能撤回请求发送失败');
        },
        requestActorEdit(payload = {}) {
          return actionRequest('actor.edit.request','actor-edit',payload,'角色卡修改请求确认超时','角色卡修改请求发送失败');
        },
        reviewActorEdit(payload = {}) {
          return actionRequest('actor.edit.review','actor-review',payload,'角色卡审批确认超时','角色卡审批请求发送失败');
        },
        performStatusOperation,
        performOperations,
        performDocumentBatch,
        performStateOperation,
        performWorldOperation,
        setVisionSource,
        getVisionSource: () => activeVisionSourceTokenId,
        clearChat: () => {
          if (!connected) return false;
          performOperations([{ type: 'chat.clear', payload: {} }], { kind: 'chat' })
            .catch(error => setMapStatus(`清空聊天失败：${error.message}`));
          return true;
        },
        getCapabilities,
        canControlActor: actorId => canControlActor({ actorId, state: readRuntimeState(api), permissions }),
        canControlToken: controlsCurrentToken,
        canObserveActor: actorId => session?.role === 'gm' || (permissions.actorObserverIds || []).map(String).includes(String(actorId)),
        canViewLimitedActor: actorId => session?.role === 'gm' || (permissions.actorLimitedIds || []).map(String).includes(String(actorId)),
        getActorAccessLevel: actorId => {
          if (session?.role === 'gm') return 'owner';
          const id = String(actorId ?? '');
          if ((permissions.actorOwnerIds || []).map(String).includes(id)) return 'owner';
          if ((permissions.actorObserverIds || []).map(String).includes(id)) return 'observer';
          if ((permissions.actorLimitedIds || []).map(String).includes(id)) return 'limited';
          return 'none';
        },
        getConnectionState: connectionState,
        getStatus: () => ({
          ...connectionState(),
          permissions: structuredClone(permissions),
          clients: clients.map(item => ({ ...item })),
          access: structuredClone(access),
        }),
      };

      api.on?.('app:destroy', () => {
        portalPrompt?.abort();
        intentionalClose = true;
        clearHelloTimer();
        clearReconnectTimer();
        stopHeartbeat();
        try { socket?.close(); } catch {}
        socket = null;
        button.remove();
        overlay.remove();
      });

      renderButton();
      renderLogin();
    },
  };
}
