import { escapeHtml } from './html.js';
import { readRuntimeState } from '../engine/state-access.js';
import { readConnectionState } from '../multiplayer/connection-state.js';
import {
  AFFILIATION_TYPES,
  createAffiliationTokenDraft,
  normalizeBaseVision,
  normalizeLightSourceEffect,
  normalizeVisionShare,
} from '../vision/token-vision.js';
import { DEFAULT_LIGHT_COLOR } from '../vision/lighting-model.js';

const STYLE_ID = 'rpgmap-affiliations-panel-style';
const PANEL_ATTR = 'data-rpgmap-affiliations-panel';

function installStyles(doc) {
  if (!doc?.head || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .rpgmap-aff-panel {
      position:absolute; left:14px; bottom:56px; z-index:1655;
      width:340px; max-width:calc(100vw - 28px); max-height:70vh; overflow:auto;
      padding:12px; border-radius:12px;
      background:rgba(18,26,32,.96); color:#e8f1f0;
      border:1px solid rgba(255,207,122,.38);
      box-shadow:0 12px 32px rgba(0,0,0,.48); backdrop-filter:blur(8px);
      font:500 12px/1.35 "Microsoft YaHei",system-ui,sans-serif;
    }
    .rpgmap-aff-head { display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; }
    .rpgmap-aff-head strong { font-size:13px; color:#ffcf7a; }
    .rpgmap-aff-actions { display:flex; gap:6px; margin-bottom:10px; flex-wrap:wrap; }
    .rpgmap-aff-btn {
      border:1px solid rgba(255,255,255,.22); background:rgba(255,255,255,.08); color:#f1f5f9;
      border-radius:7px; padding:5px 9px; font:600 11px/1.2 "Microsoft YaHei",system-ui,sans-serif; cursor:pointer;
    }
    .rpgmap-aff-btn:hover { background:rgba(255,207,122,.22); }
    .rpgmap-aff-btn.primary { background:#d99a2b; color:#1f1300; border-color:#ffcf7a; }
    .rpgmap-aff-btn.danger { border-color:rgba(239,68,68,.55); color:#fecaca; }
    .rpgmap-aff-form {
      display:grid; gap:7px; padding:9px; margin-bottom:10px;
      border-radius:8px; background:rgba(255,255,255,.05); border:1px solid rgba(255,255,255,.12);
    }
    .rpgmap-aff-grid { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
    .rpgmap-aff-form label { display:grid; gap:2px; font-size:11px; color:#cbd5e1; }
    .rpgmap-aff-form label.inline { display:flex; align-items:center; gap:5px; cursor:pointer; }
    .rpgmap-aff-form input[type="text"],
    .rpgmap-aff-form input[type="number"],
    .rpgmap-aff-form select {
      width:100%; box-sizing:border-box; padding:4px 6px; border-radius:5px;
      border:1px solid rgba(255,255,255,.24); background:rgba(0,0,0,.35); color:#f8fafc; font-size:11px;
    }
    .rpgmap-aff-list { display:grid; gap:6px; }
    .rpgmap-aff-card {
      padding:8px; border-radius:8px;
      background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.12);
    }
    .rpgmap-aff-card-head { display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px; }
    .rpgmap-aff-tag { font-size:10px; padding:1px 5px; border-radius:999px; background:rgba(56,189,248,.2); color:#7dd3fc; }
    .rpgmap-aff-tag.light { background:rgba(255,207,122,.22); color:#ffcf7a; }
    .rpgmap-aff-card-actions { display:flex; flex-wrap:wrap; gap:4px; margin-top:6px; }
    .rpgmap-aff-empty { font-size:11px; color:#94a3b8; text-align:center; padding:10px 4px; }
  `;
  doc.head.append(style);
}

function viewerContext(api) {
  const conn = readConnectionState(api) || {};
  const role = String(conn.session?.role || conn.role || 'gm').toLowerCase();
  const isGm = (!conn.connected && !conn.retainsServerState) || role === 'gm' || role === 'offline';
  const userId = String(conn.session?.userId || conn.userId || (isGm ? 'gm' : ''));
  const defaultActorId = String(conn.session?.defaultActorId || '');
  return { isGm, userId, defaultActorId };
}

function activeSceneFromApi(api) {
  const state = readRuntimeState(api);
  const world = state?.preferences?.worldV2 || api.world?.get?.() || {};
  const scene = world.scenes?.find(s => String(s?.id) === String(world.activeSceneId)) || null;
  return { world, scene };
}

const TYPE_LABEL = {
  light_construct: '光球/火焰',
  companion: '宠物',
  summon: '召唤物',
  follower: '随从',
};

export function createAffiliationsPanelController(api) {
  const mapContainer = api.map.getContainer();
  const doc = mapContainer.ownerDocument || document;
  installStyles(doc);
  const host = mapContainer.parentElement || doc.body;

  let open = false;
  let activeForm = null; // null | 'light' | 'summon'

  const panel = doc.createElement('section');
  panel.className = 'rpgmap-aff-panel';
  panel.setAttribute(PANEL_ATTR, 'true');
  panel.dataset.keyboardTrap = 'true';
  panel.hidden = true;
  panel.addEventListener('keydown', (ev) => {
    if (ev.target?.matches?.('input,select,textarea')) ev.stopPropagation();
  });
  host.append(panel);

  function resolveOwnerTokenAndActor(world, scene) {
    const viewer = viewerContext(api);
    const tokens = Array.isArray(scene?.tokens) ? scene.tokens : [];
    const selectedId = api.selection?.getPrimaryTokenId?.();
    const selected = selectedId ? tokens.find(t => String(t.id) === String(selectedId)) : null;
    const eligible = t => t && t.placement === 'map' && !t.affiliationType
      && (viewer.isGm || api.multiplayer?.canControlToken?.(t.id) === true);
    const ownerToken = (eligible(selected) && selected)
      || tokens.find(t => eligible(t) && t.actorId === viewer.defaultActorId)
      || tokens.find(eligible) || null;
    return { viewer, ownerToken, ownerActorId: ownerToken?.actorId || '' };
  }

  function ownedAffiliations(scene, viewer) {
    const tokens = Array.isArray(scene?.tokens) ? scene.tokens : [];
    return tokens.filter(tok => {
      if (!tok || !AFFILIATION_TYPES.includes(tok.affiliationType)) return false;
      if (viewer.isGm) return true;
      return Boolean(viewer.userId && tok.controllerPlayerId === viewer.userId && api.multiplayer?.canControlToken?.(tok.id));
    });
  }

  async function spawnAffiliation(draft, { isConstruct = false } = {}) {
    const { world, scene } = activeSceneFromApi(api);
    const { ownerToken } = resolveOwnerTokenAndActor(world, scene);
    if (!ownerToken) { api.showToast?.('请先选择地图上的主人角色', 'error'); return; }
    const tokenId = 'tok-aff-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    const ops = [{ type: 'token.affiliation.spawn', payload: {
      sceneId: scene.id, tokenId, ownerTokenId: ownerToken.id, name: draft.name,
      affiliationType: draft.affiliationType, baseVision: draft.baseVision,
      followOnTransition: draft.followOnTransition, lightSource: draft.effects.find(e => e.lightSource)?.lightSource,
      mode: draft.effects.find(e => e.visionShare)?.visionShare.mode,
    } }];
    try {
      await api.world.performOperations(ops, { source: isConstruct ? 'affiliation:spawn-light' : 'affiliation:spawn-summon' });
      api.selection?.replace?.([tokenId], tokenId);
      activeForm = null;
      api.showToast?.(`已投放「${draft.name}」`, 'success');
      render();
    } catch (err) {
      api.showToast?.(`投放失败：${err?.message || err}`, 'error');
    }
  }

  function render() {
    if (!open) { panel.hidden = true; return; }
    panel.hidden = false;
    const { world, scene } = activeSceneFromApi(api);
    const { viewer, ownerToken, ownerActorId } = resolveOwnerTokenAndActor(world, scene);
    const list = ownedAffiliations(scene, viewer);

    let formHtml = '';
    if (activeForm === 'light') {
      formHtml = `<form class="rpgmap-aff-form" data-aff-form="light">
        <label>名称<input type="text" name="name" value="火焰光球" maxlength="40" required></label>
        <div class="rpgmap-aff-grid">
          <label>明亮格数<input type="number" name="brightCells" min="0" step="0.5" value="4"></label>
          <label>昏暗总格数<input type="number" name="dimCells" min="0.5" step="0.5" value="8"></label>
        </div>
        <label>光色<input type="color" name="color" value="${DEFAULT_LIGHT_COLOR}" style="height:26px;padding:0;border:0;background:transparent;"></label>
        <div class="rpgmap-aff-actions" style="margin:0">
          <button type="submit" class="rpgmap-aff-btn primary">投放</button>
          <button type="button" class="rpgmap-aff-btn" data-aff-cancel>取消</button>
        </div>
      </form>`;
    } else if (activeForm === 'summon') {
      formHtml = `<form class="rpgmap-aff-form" data-aff-form="summon">
        <div class="rpgmap-aff-grid">
          <label>名称<input type="text" name="name" value="猫头鹰" maxlength="40" required></label>
          <label>类型<select name="affiliationType"><option value="companion">宠物</option><option value="summon" selected>召唤物</option><option value="follower">随从</option></select></label>
        </div>
        <div class="rpgmap-aff-grid">
          <label>黑暗视觉格数<input type="number" name="darkvisionCells" min="0" step="1" value="12"></label>
          <label>真视格数<input type="number" name="truesightCells" min="0" step="1" value="0"></label>
        </div>
        <label class="inline"><input type="checkbox" name="lowLight"> 昏暗视觉</label>
        <label class="inline"><input type="checkbox" name="shareVision" checked> 共享视野给主人</label>
        <label>共享模式<select name="shareMode"><option value="add">同步叠加 (add)</option><option value="replace">附身借眼 (replace)</option></select></label>
        <label class="inline"><input type="checkbox" name="followOnTransition" checked> 随全队切图</label>
        <div class="rpgmap-aff-actions" style="margin:0">
          <button type="submit" class="rpgmap-aff-btn primary">创建并投放</button>
          <button type="button" class="rpgmap-aff-btn" data-aff-cancel>取消</button>
        </div>
      </form>`;
    }

    const cardsHtml = list.length ? list.map(tok => {
      const isConstruct = tok.affiliationType === 'light_construct';
      const shareEff = (tok.effects || []).find(e => e?.visionShare);
      const shareMode = shareEff?.visionShare?.mode || '';
      const shareText = shareMode === 'replace' ? '附身借眼' : (shareMode === 'add' ? '同步叠加' : '未共享');
      return `<div class="rpgmap-aff-card" data-aff-token-id="${escapeHtml(tok.id)}">
        <div class="rpgmap-aff-card-head">
          <strong>${escapeHtml(tok.name || TYPE_LABEL[tok.affiliationType] || '附属物')}</strong>
          <span class="rpgmap-aff-tag${isConstruct ? ' light' : ''}">${escapeHtml(TYPE_LABEL[tok.affiliationType] || tok.affiliationType)}</span>
        </div>
        <div style="font-size:10px;color:#94a3b8;">${isConstruct ? '可移动光源 · 不阻挡移动' : `视野共享：${shareText}`}</div>
        <div class="rpgmap-aff-card-actions">
          <button type="button" class="rpgmap-aff-btn" data-aff-select="${escapeHtml(tok.id)}">选中操控</button>
          <button type="button" class="rpgmap-aff-btn" data-aff-status="${escapeHtml(tok.id)}">编辑 Buff</button>
          ${!isConstruct ? `<button type="button" class="rpgmap-aff-btn" data-aff-cycle-share="${escapeHtml(tok.id)}">切换共享(${shareText})</button>` : ''}
          <button type="button" class="rpgmap-aff-btn danger" data-aff-delete="${escapeHtml(tok.id)}">消散删除</button>
        </div>
      </div>`;
    }).join('') : '<div class="rpgmap-aff-empty">当前没有已投放的光球或召唤物</div>';

    panel.innerHTML = `
      <div class="rpgmap-aff-head">
        <strong>附属物 / 召唤物</strong>
        <button type="button" class="rpgmap-aff-btn" data-aff-close>关闭</button>
      </div>
      <div class="rpgmap-aff-actions">
        <button type="button" class="rpgmap-aff-btn primary" data-aff-open="light">🔥 投放火焰/光球</button>
        <button type="button" class="rpgmap-aff-btn" data-aff-open="summon">🦉 创建召唤物/宝宝</button>
      </div>
      ${formHtml}
      <div class="rpgmap-aff-list">${cardsHtml}</div>
    `;

    panel.querySelector('[data-aff-close]')?.addEventListener('click', () => setOpen(false));
    panel.querySelectorAll('[data-aff-open]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeForm = activeForm === btn.dataset.affOpen ? null : btn.dataset.affOpen;
        render();
      });
    });
    panel.querySelector('[data-aff-cancel]')?.addEventListener('click', () => { activeForm = null; render(); });

    const lightForm = panel.querySelector('[data-aff-form="light"]');
    if (lightForm) {
      lightForm.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const fd = new FormData(lightForm);
        const name = String(fd.get('name') || '火焰光球').trim();
        const brightCells = Math.max(0, Number(fd.get('brightCells')) || 0);
        const dimCells = Math.max(Math.max(0.5, brightCells), Number(fd.get('dimCells')) || 8);
        const color = String(fd.get('color') || DEFAULT_LIGHT_COLOR);
        const ls = normalizeLightSourceEffect({ preset: 'custom', brightCells, dimCells, color, active: true });
        const draft = createAffiliationTokenDraft({
          name,
          ownerActorId,
          controllerPlayerId: viewer.userId,
          affiliationType: 'light_construct',
          lightSource: ls,
        });
        void spawnAffiliation(draft, { isConstruct: true });
      });
    }

    const summonForm = panel.querySelector('[data-aff-form="summon"]');
    if (summonForm) {
      summonForm.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const fd = new FormData(summonForm);
        const name = String(fd.get('name') || '召唤物').trim();
        const affiliationType = String(fd.get('affiliationType') || 'summon');
        const darkvisionCells = Math.max(0, Number(fd.get('darkvisionCells')) || 0);
        const truesightCells = Math.max(0, Number(fd.get('truesightCells')) || 0);
        const lowLight = fd.get('lowLight') === 'on';
        const baseVision = normalizeBaseVision({
          ...(darkvisionCells > 0 ? { darkvisionCells } : {}),
          ...(truesightCells > 0 ? { truesightCells } : {}),
          ...(lowLight ? { lowLight: true } : {}),
        });
        const shareVision = fd.get('shareVision') === 'on' && ownerActorId;
        const shareMode = fd.get('shareMode') === 'replace' ? 'replace' : 'add';
        const visionShare = shareVision ? normalizeVisionShare({ targetActorId: ownerActorId, mode: shareMode }) : null;
        const draft = createAffiliationTokenDraft({
          name,
          ownerActorId,
          controllerPlayerId: viewer.userId,
          affiliationType,
          baseVision,
          visionShare,
        });
        draft.followOnTransition = fd.get('followOnTransition') === 'on';
        void spawnAffiliation(draft, { isConstruct: false });
      });
    }

    panel.querySelectorAll('[data-aff-select]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.affSelect;
        api.selection?.replace?.([id], id);
        api.setActivePanel?.('current');
      });
    });
    panel.querySelectorAll('[data-aff-status]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rect = btn.getBoundingClientRect();
        void api.statusUi?.openQuickHud?.(btn.dataset.affStatus, { x: rect.left, y: rect.top });
      });
    });
    panel.querySelectorAll('[data-aff-cycle-share]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tokId = btn.dataset.affCycleShare;
        const tok = (scene?.tokens || []).find(t => String(t.id) === String(tokId));
        if (!tok) return;
        const currentEff = (tok.effects || []).find(e => e?.visionShare);
        const curMode = currentEff?.visionShare?.mode || 'off';
        const nextMode = curMode === 'off' ? 'add' : (curMode === 'add' ? 'replace' : 'off');
        try {
          await api.world.performOperations([{
            type: 'token.affiliation.share',
            payload: { sceneId: scene.id, tokenId: tok.id, mode: nextMode },
          }], { source: 'affiliation:toggle-share' });
          render();
        } catch (err) {
          api.showToast?.(`切换共享模式失败：${err?.message || err}`, 'error');
        }
      });
    });
    panel.querySelectorAll('[data-aff-delete]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const tokId = btn.dataset.affDelete;
        try {
          await api.world.performOperations([{
            type: 'token.affiliation.dismiss',
            payload: { sceneId: scene.id, tokenId: tokId },
          }], { source: 'affiliation:delete' });
          api.showToast?.('已消散附属物', 'success');
          render();
        } catch (err) {
          api.showToast?.(`删除失败：${err?.message || err}`, 'error');
        }
      });
    });
  }

  function setOpen(next) {
    open = Boolean(next);
    render();
    api.emit?.('affiliations-panel:toggle', { open });
    return open;
  }

  const off = [
    api.on?.('state:commit', render),
    api.on?.('state:patch', render),
    api.on?.('scene:activate', render),
    api.on?.('app:destroy', () => {
      off.forEach(fn => fn?.());
      panel.remove();
    }),
  ];

  return {
    isOpen: () => open,
    setOpen,
    toggle: () => setOpen(!open),
    destroy: () => { off.forEach(fn => fn?.()); panel.remove(); },
  };
}
