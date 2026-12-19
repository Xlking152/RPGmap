import { escapeHtml } from '../ui/html.js';
import { contentImageAttributes } from '../content/references.js';
import { renderUiIcon } from '../ui/icons.js';
import L from 'leaflet';
import { latLngToWorld, worldToLatLng } from '../engine/geometry.js';
import { resolveStatusUiSnapshot } from '../status/ui.js';

const MARKER_PANE = 'lightweightMarkerPane';
const STYLE_ID = 'rpgmap-lightweight-marker-style';
const KINDS = Object.freeze({ trap: '陷阱', target: '目标点', area: '区域', note: '注释' });


function installStyles(documentNode) {
  if (documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .lightweight-marker-icon { background:transparent!important; border:0!important; }
    .lightweight-marker-core { width:24px; height:24px; display:grid; place-items:center; border:2px solid #fff; border-radius:50%; background:var(--marker-color,#b94b42); color:#fff; box-shadow:0 2px 8px rgba(0,0,0,.34); font:850 11px/1 sans-serif; }
    .lightweight-marker-core[data-kind="area"] { border-radius:5px; }
    .lightweight-marker-core[data-kind="trap"] { clip-path:polygon(50% 0,100% 100%,0 100%); border-radius:0; padding-top:5px; }
    .marker-panel,.marker-form,.marker-list-item { display:grid; gap:10px; overflow-wrap:anywhere; }
    .marker-panel { padding-top:12px; }
    .marker-list-item { border-bottom:1px solid var(--ui-line); padding-bottom:10px; }
    .marker-form label { display:grid; gap:5px; font-size:13px; color:var(--ui-muted); }
    .marker-form input,.marker-form select,[data-marker-search] { width:100%; min-width:0; padding:8px; border:1px solid var(--ui-line); border-radius:6px; background:#fff; }
    .marker-actions,.marker-instance-toolbar { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    .marker-template-row { display:grid; grid-template-columns:48px minmax(0,1fr); gap:4px 12px; align-items:center; padding:8px 0; }
    .marker-template-row strong { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; }
    .marker-template-row .marker-actions { flex-wrap:wrap; }
    .marker-template-row > div { grid-column:1/-1; }
    .marker-template-row > :first-child { grid-row:span 2; background:var(--ui-accent-soft); color:var(--ui-accent); display:grid; place-items:center; width:48px; height:48px; border-radius:6px; object-fit:cover; }
    .marker-panel [hidden] { display:none; }
    .marker-panel nav { display:flex; gap:6px; }
    .marker-panel nav button { flex:1; min-height:44px; }
    .marker-panel small { color:var(--ui-muted); }
    .marker-instance-row input[type="text"] { min-width:0; overflow:hidden; text-overflow:ellipsis; }
    .marker-form .marker-instance-row { display:grid; grid-template-columns:18px minmax(60px,1fr) 56px 56px; gap:6px; align-items:center; }
    .marker-instance-row input { width:100%; box-sizing:border-box; }
    .marker-instance-row small { grid-column:2/-1; color:#687477; }
  `;
  documentNode.head.append(style);
}

function markerCode(kind) {
  return ({ trap: '!', target: '+', area: 'A', note: 'i' })[kind] || 'i';
}

function markerId() {
  const value = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `marker-${value}`;
}

function activeScene(api) {
  const world = api.world.get();
  return world.scenes?.find(scene => String(scene.id) === String(world.activeSceneId)) || null;
}

export function createLightweightMarkerSystem() {
  return Object.freeze({
    register(api) {
      const documentNode = api.map.getContainer().ownerDocument || document;
      const shell = api.map.getContainer().closest('.app-shell') || documentNode;
      const panel = api.uiPanels?.get?.('markers');
      installStyles(documentNode);
      const pane = api.map.getPane?.(MARKER_PANE) || api.map.createPane(MARKER_PANE);
      pane.style.zIndex = '512';
      const layer = L.layerGroup([], { pane: MARKER_PANE }).addTo(api.map);
      let pending = null;
      let selectedTemplateId = null;
      let page = 'markers';
      let search = '';
      const selectedInstanceIds = new Set();

      function list() {
        return structuredClone(activeScene(api)?.markers || []);
      }

      async function perform(type, payload, source) {
        return api.world.performOperations([{ type, payload: { sceneId: api.world.get().activeSceneId, ...payload } }], {
          source, kind: 'marker', render: true,
        });
      }

      api.markers = {
        list,
        canControl,
        getPlacement: () => pending && { ...pending },
        cancelPlacement() { pending = null; },
        async commitPlacement(point) {
          const action = pending;
          pending = null;
          if (!action) return false;
          const { type, ...marker } = action;
          return type === 'move' ? api.markers.move(action.id, point) : api.markers.upsert({ ...marker, ...point });
        },
        upsert(marker) { return perform('marker.upsert', { marker }, 'marker.upsert'); },
        move(id, point) { return perform('marker.move', { markerId: id, x: point.x, y: point.y }, 'marker.move'); },
        remove(id) { return perform('marker.delete', { markerId: id }, 'marker.delete'); },
      };

      function canControl(marker) {
        const status = api.multiplayer?.getStatus?.();
        if (!status?.connected || status.session?.role === 'gm') return true;
        return (marker.controllerUserIds || []).map(String).includes(String(status.session?.userId || ''));
      }

      function canControlToken(token) {
        const status = api.multiplayer?.getStatus?.();
        return !status?.connected || status.session?.role === 'gm'
          || api.multiplayer?.canControlToken?.(token.id) === true;
      }

      function actorTokens(actorId) {
        return (activeScene(api)?.tokens || []).filter(token => String(token.actorId) === String(actorId));
      }

      function healthForToken(tokenId) {
        try { return api.health?.resolveToken?.(tokenId) || null; }
        catch { return null; }
      }

      function renderInstanceDrawer(actor) {
        if (!actor) return '';
        const tokens = actorTokens(actor.id);
        const definitions = api.status?.getDefinitions?.() || [];
        const statusOptions = definitions.map(definition => `<option value="${escapeHtml(definition.id)}">${escapeHtml(definition.label || definition.name || definition.id)}</option>`).join('');
        const rows = tokens.map(token => {
          const health = healthForToken(token.id);
          const controlled = canControlToken(token);
          const statuses = resolveStatusUiSnapshot(api, { tokenId: token.id, actorId: token.actorId }).statuses
            .map(status => status.label || status.name || status.definitionId).join('、') || '无状态';
          return `<div class="marker-instance-row" data-marker-instance-row="${escapeHtml(token.id)}"><input type="checkbox" aria-label="选择 ${escapeHtml(token.name || actor.name)}" data-marker-instance-check value="${escapeHtml(token.id)}" ${selectedInstanceIds.has(String(token.id)) ? 'checked' : ''}><input type="text" aria-label="实例名称" maxlength="80" value="${escapeHtml(token.name || actor.name)}" data-marker-instance-name="${escapeHtml(token.id)}" ${controlled ? '' : 'disabled'}><input type="number" min="0" value="${escapeHtml(health?.current ?? 0)}" title="当前生命" data-marker-instance-health="current" data-token-id="${escapeHtml(token.id)}" ${controlled ? '' : 'disabled'}><input type="number" min="0" value="${escapeHtml(health?.max ?? 0)}" title="生命上限" data-marker-instance-health="max" data-token-id="${escapeHtml(token.id)}" ${controlled ? '' : 'disabled'}><small>${escapeHtml(statuses)} · ${token.actorLink === false ? '独立实例' : '共享角色'}</small></div>`;
        }).join('');
        return `<section class="marker-form marker-instance-drawer" data-marker-instance-drawer><h2>${escapeHtml(actor.name)} · 本场实例</h2><div class="marker-instance-toolbar"><button type="button" class="small-button" data-marker-instance-select-all ${tokens.length ? '' : 'disabled'}>全选</button><select aria-label="批量状态" data-marker-batch-status ${statusOptions ? '' : 'disabled'}>${statusOptions || '<option>无可用状态</option>'}</select><button type="button" class="small-button" data-marker-batch-status-action="apply" ${statusOptions ? '' : 'disabled'}>批量添加</button><button type="button" class="small-button" data-marker-batch-status-action="remove" ${statusOptions ? '' : 'disabled'}>批量移除</button></div>${rows || '<div class="ui-current-empty">本场尚未放置此模板。</div>'}</section>`;
      }

      function renderMap() {
        layer.clearLayers();
        for (const marker of list()) {
          const color = /^#[0-9a-f]{6}$/i.test(String(marker.color || '')) ? marker.color : '#b94b42';
          const icon = L.divIcon({
            className: 'lightweight-marker-icon',
            html: `<span class="lightweight-marker-core" data-kind="${escapeHtml(marker.kind)}" style="--marker-color:${escapeHtml(color)}">${markerCode(marker.kind)}</span>`,
            iconSize: [24, 24], iconAnchor: [12, 12],
          });
          const view = L.marker(worldToLatLng(marker, api.mapPackage.height), {
            icon, pane: MARKER_PANE, keyboard: true, title: marker.name || KINDS[marker.kind] || 'Marker',
          }).addTo(layer);
          const label = documentNode.createElement('span');
          label.textContent = marker.name || KINDS[marker.kind] || '指示物';
          view.bindTooltip(label, { direction: 'top', className: 'marker-tooltip' });
          view.on('click', event => {
            L.DomEvent.stopPropagation(event);
            showPage('markers');
            api.setActivePanel?.('markers');
          });
        }
      }

      function showPage(next) {
        page = next;
        for (const button of panel.querySelectorAll?.('[data-marker-page]') || []) {
          const current = button.dataset.markerPage === page;
          button.classList.toggle('primary', current);
          button.setAttribute('aria-pressed', String(current));
        }
        for (const section of panel.querySelectorAll?.('[data-marker-view]') || []) section.hidden = section.dataset.markerView !== page;
        for (const row of panel.querySelectorAll?.('.marker-template-row') || []) {
          row.hidden = !row.textContent.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
        }
      }

      function renderPanel() {
        if (!panel) return;
        const capabilities = api.multiplayer?.getCapabilities?.() || { canPlaceMarker: () => true };
        const gm = !capabilities.connected || capabilities.role === 'gm';
        const allowedKinds = Object.entries(KINDS).filter(([kind]) => capabilities.canPlaceMarker?.(kind) !== false);
        const world = api.world.get();
        const actorTemplates = (world.actors || []).filter(actor => ['monster', 'npc', 'summon', 'other'].includes(String(actor.type)));
        const counts = new Map();
        for (const token of world.scenes?.find(scene => scene.id === world.activeSceneId)?.tokens || []) {
          counts.set(token.actorId, (counts.get(token.actorId) || 0) + 1);
        }
        const actorRows = actors => actors.map(actor => {
          const canPlace = capabilities.canPlaceActor?.(actor.id) !== false;
          const type = ({ monster: '怪物', npc: 'NPC', summon: '召唤物', other: '其他' })[actor.type] || '其他';
          const open = `<button type="button" class="small-button" data-marker-actor-open="${escapeHtml(actor.id)}">${actor.audienceRestricted === true ? '公开摘要' : '模板卡'}</button>`;
          const avatar = actor.img ? `<img ${contentImageAttributes(actor.img, escapeHtml)} alt="">` : `<b>${escapeHtml(Array.from(actor.name || '？')[0])}</b>`;
          const manage = actor.audienceRestricted ? '' : `<button type="button" class="small-button" data-marker-actor-manage="${escapeHtml(actor.id)}">实例 · ${counts.get(actor.id) || 0}</button>`;
          return `<article class="marker-template-row">${avatar}<strong>${escapeHtml(actor.name)}</strong><small>${actor.audienceRestricted ? '仅公开资料' : escapeHtml(type) + ' · 独立实例'}</small><div class="marker-actions">${open}${canPlace ? `<button type="button" class="small-button primary" data-marker-actor-place="${escapeHtml(actor.id)}">放置</button>` : ''}${manage}${gm ? `<button type="button" class="small-button danger" data-marker-actor-delete="${escapeHtml(actor.id)}">删除模板</button>` : ''}</div></article>`;
        }).join('') || '<small>暂无模板</small>';
        const monsterRows = actorRows(actorTemplates.filter(actor => actor.type === 'monster'));
        const npcRows = actorRows(actorTemplates.filter(actor => actor.type === 'npc'));
        const otherTemplateRows = actorRows(actorTemplates.filter(actor => ['summon', 'other'].includes(String(actor.type))));
        const hasPresets = gm && (api.ruleset?.actor?.templates?.presets?.length > 0);
        const presetButton = hasPresets ? '<button type="button" class="small-button" data-marker-open-presets>内置预设</button>' : '';
        const importButton = type => gm && api.entities?.canImportXlsx
          ? `<button type="button" class="small-button primary" data-marker-import-actor-type="${type}">导入 XLSX</button>`
          : '';
        const selectedTemplate = actorTemplates.find(actor => !actor.audienceRestricted && String(actor.id) === String(selectedTemplateId)) || null;
        const rows = list().map(marker => `<article class="marker-list-item"><strong>${escapeHtml(marker.name || KINDS[marker.kind])}</strong>${marker.note ? `<span>${escapeHtml(marker.note)}</span>` : ''}<small>${escapeHtml(KINDS[marker.kind] || marker.kind)} · ${({ gm: '仅主持人', party: '队伍', users: '指定用户' })[marker.visibility?.mode] || '公开'} · ${Math.round(marker.x)}, ${Math.round(marker.y)}</small>${canControl(marker) ? `<div class="marker-actions"><button type="button" class="small-button" data-marker-move="${escapeHtml(marker.id)}">移动</button><button type="button" class="small-button danger" data-marker-delete="${escapeHtml(marker.id)}">删除</button></div>` : '<small>只读</small>'}</article>`).join('');
        panel.innerHTML = `<div class="marker-panel">
          <nav aria-label="指示物类型"><button class="small-button" data-marker-page="markers">地图标记</button><button class="small-button" data-marker-page="templates">角色模板 · ${actorTemplates.length}</button></nav>
          <section data-marker-view="markers"><form class="marker-form" data-marker-create>
          <h2>新建标记</h2>
          <label>类别<select name="kind">${allowedKinds.map(([kind, label]) => `<option value="${kind}">${label}</option>`).join('')}</select></label>
          <label>名称<input name="name" maxlength="80" value="新指示物"></label>
          <label>可见性<select name="visibility"><option value="public">公开</option><option value="party">队伍</option>${gm ? '<option value="gm">仅 GM</option>' : ''}</select></label>
          <label>队伍<input name="partyId" maxlength="80" placeholder="队伍编号" ${gm ? '' : 'disabled'}></label>
          <div class="marker-actions"><button type="submit" class="small-button primary" ${allowedKinds.length ? '' : 'disabled'}>放置指示物</button></div>
        </form>${rows || '<div class="ui-current-empty">本场暂无标记</div>'}</section>
        <section data-marker-view="templates">
          <input type="search" aria-label="搜索模板" data-marker-search placeholder="搜索名称或类别" value="${escapeHtml(search)}">
          ${renderInstanceDrawer(selectedTemplate)}
          <section class="marker-form"><div class="marker-instance-toolbar"><h2>怪物</h2>${presetButton}${importButton('monster')}</div>${monsterRows}</section>
          <section class="marker-form"><div class="marker-instance-toolbar"><h2>NPC</h2>${importButton('npc')}</div>${npcRows}</section>
          <section class="marker-form"><h2>其他模板</h2>${otherTemplateRows}</section>
        </section><button type="button" class="small-button" data-marker-open-vision>视野与光照</button></div>`;
        showPage(page);
      }

      function beginPlacement(value) {
        api.setTool?.('pan');
        pending = value;
        api.emit?.('marker:placement', { type: value.type });
        api.showToast?.('点击地图确定指示物位置', 'info');
      }

      panel?.addEventListener('input', event => {
        if (event.target.matches('[data-marker-search]')) { search = event.target.value; showPage(page); }
      });
      panel?.addEventListener('submit', event => {
        const form = event.target.closest('[data-marker-create]');
        if (!form) return;
        event.preventDefault();
        const data = new FormData(form);
        beginPlacement({
          type: 'create', id: markerId(), kind: String(data.get('kind') || 'note'),
          name: String(data.get('name') || '新指示物').trim().slice(0, 80),
          partyId: String(data.get('partyId') || '').trim().slice(0, 80) || null,
          visibility: { mode: String(data.get('visibility') || 'public'), userIds: [] },
          controllerUserIds: [], color: '#b94b42',
        });
      });
      panel?.addEventListener('click', async event => {
        const tab = event.target.closest('[data-marker-page]');
        if (tab) { showPage(tab.dataset.markerPage); return; }
        if (event.target.closest('[data-marker-open-presets]')) { api.library?.open?.('presets'); return; }
        const actorImport = event.target.closest('[data-marker-import-actor-type]');
        if (actorImport) {
          api.entities?.requestImport?.({ actorId: null, actorType: actorImport.dataset.markerImportActorType });
          return;
        }
        const actorOpen = event.target.closest('[data-marker-actor-open]');
        if (actorOpen) { api.entities?.openActor?.(actorOpen.dataset.markerActorOpen); return; }
        const actorPlace = event.target.closest('[data-marker-actor-place]');
        if (actorPlace) { api.entities?.placeActor?.(actorPlace.dataset.markerActorPlace, { actorLink: false }); return; }
        const actorDelete = event.target.closest('[data-marker-actor-delete]');
        if (actorDelete) {
          try { await api.entities?.removeActor?.(actorDelete.dataset.markerActorDelete); }
          catch (error) { api.showToast?.(`删除模板失败：${error?.message || error}`, 'error'); }
          return;
        }
        const actorManage = event.target.closest('[data-marker-actor-manage]');
        if (actorManage) {
          selectedTemplateId = selectedTemplateId === actorManage.dataset.markerActorManage ? null : actorManage.dataset.markerActorManage;
          selectedInstanceIds.clear();
          renderPanel();
          panel.querySelector('[data-marker-instance-drawer]')?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (event.target.closest('[data-marker-instance-select-all]')) {
          const actor = api.world.get().actors.find(item => String(item.id) === String(selectedTemplateId));
          const ids = actor ? actorTokens(actor.id).map(token => String(token.id)) : [];
          const allSelected = ids.length && ids.every(id => selectedInstanceIds.has(id));
          selectedInstanceIds.clear();
          if (!allSelected) ids.forEach(id => selectedInstanceIds.add(id));
          renderPanel();
          return;
        }
        const batchAction = event.target.closest('[data-marker-batch-status-action]');
        if (batchAction) {
          const definitionId = panel.querySelector('[data-marker-batch-status]')?.value;
          const tokens = actorTokens(selectedTemplateId).filter(token => selectedInstanceIds.has(String(token.id)) && canControlToken(token));
          if (!tokens.length || !definitionId) {
            api.showToast?.('请先选择至少一个可控制实例和状态', 'error');
            return;
          }
          const type = batchAction.dataset.markerBatchStatusAction === 'remove' ? 'status.remove' : 'status.apply';
          try {
            await api.status.applyBatch(tokens.map(token => ({
              type,
              scope: token.actorLink === false ? 'syntheticActor' : 'token',
              targetId: token.id,
              definitionId,
              ...(type === 'status.apply' ? { stacks: 1 } : {}),
            })));
            api.showToast?.(`已批量${type === 'status.apply' ? '添加' : '移除'}状态`, 'success');
          } catch (error) {
            api.showToast?.(error.message, 'error');
          }
          return;
        }
        if (event.target.closest('[data-marker-open-vision]')) {
          pending = null;
          api.setActivePanel?.('vision');
          return;
        }
        const move = event.target.closest('[data-marker-move]');
        if (move) beginPlacement({ type: 'move', id: move.dataset.markerMove });
        const remove = event.target.closest('[data-marker-delete]');
        if (remove) api.markers.remove(remove.dataset.markerDelete).catch(error => api.showToast?.(error.message, 'error'));
      });
      panel?.addEventListener('change', async event => {
        const checkbox = event.target.closest('[data-marker-instance-check]');
        if (checkbox) {
          if (checkbox.checked) selectedInstanceIds.add(String(checkbox.value));
          else selectedInstanceIds.delete(String(checkbox.value));
          return;
        }
        const nameInput = event.target.closest('[data-marker-instance-name]');
        if (nameInput) {
          try {
            await api.tokens.update(nameInput.dataset.markerInstanceName, {
              name: String(nameInput.value || '').trim().slice(0, 80) || '未命名实例',
            });
          } catch (error) { api.showToast?.(error.message, 'error'); }
          return;
        }
        const healthInput = event.target.closest('[data-marker-instance-health]');
        if (healthInput) {
          const operationType = healthInput.dataset.markerInstanceHealth === 'max' ? 'set-max' : 'set-current';
          try {
            await api.world.performOperations([{ type: 'actor.runtime.perform', payload: {
              sceneId: api.world.get().activeSceneId,
              tokenId: healthInput.dataset.tokenId,
              operation: { type: 'health.runtime', operation: { type: operationType, value: Number(healthInput.value) || 0 } },
            } }], { source: 'markers:instance.health' });
          } catch (error) { api.showToast?.(error.message, 'error'); }
          return;
        }
      });
      const handleMapClick = event => {
        if (!pending || event.target.closest?.('.leaflet-control,.rpg-token-v2,.lightweight-marker-icon')) return;
        const latlng = api.map.mouseEventToLatLng?.(event);
        if (!latlng) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const point = latLngToWorld(latlng, api.mapPackage.height);
        api.markers.commitPlacement(point).catch(error => api.showToast?.(error.message, 'error'));
      };
      api.map.getContainer().addEventListener('click', handleMapClick, true);

      const tabbar = shell.querySelector?.('.sidebar .tabbar');
      if (tabbar && !tabbar.querySelector('[data-ui-panel="markers"]')) {
        const tab = documentNode.createElement('button');
        tab.type = 'button';
        tab.dataset.uiPanel = 'markers';
        tab.title = '放置指示物';
        tab.setAttribute('aria-label', tab.title);
        tab.innerHTML = `${renderUiIcon('map-pin')}<span>指示物</span>`;
        tab.addEventListener('click', () => {
          api.setTool?.('pan');
          showPage('markers');
          api.setActivePanel?.('markers');
        });
        const rail = shell.querySelector('.tool-rail .toolbar');
        if (rail) rail.insertBefore(tab, rail.querySelector('[data-main-tool="inspect"]'));
        else tabbar.append(tab);
      }
      const renderAll = () => { renderMap(); renderPanel(); };
      const off = ['state:commit', 'state:import', 'scene:activate', 'multiplayer:capabilities'].map(name => api.on?.(name, renderAll));
      for (const event of ['scene:switch-starting', 'scene:reset-starting', 'tool:change']) off.push(api.on?.(event, () => { pending = null; }));
      off.push(api.on?.('ui:marker-templates', () => showPage('templates')));
      off.push(api.on?.('actor:change', renderPanel));
      off.push(api.on?.('token:delete', renderPanel));
      off.push(api.on?.('scene:content-change', event => {
        if (event.detail?.types?.includes('Marker')) renderAll();
      }));
      renderAll();
      api.on?.('app:destroy', () => {
        off.forEach(dispose => dispose?.());
        api.map.getContainer().removeEventListener('click', handleMapClick, true);
        layer.clearLayers();
        api.map.removeLayer?.(layer);
      });
    },
  });
}
