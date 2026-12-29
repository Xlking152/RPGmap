import { escapeHtml } from './html.js';
import { readRuntimeState } from '../engine/state-access.js';
import { mayEditEnvironment } from '../scene/environment.js';
import { setTokenHidden } from '../token/properties.js';
import { installStatusUiStyles, renderStatusStrip, resolveStatusUiSnapshot } from '../status/ui.js';
import { installPlayWindows } from './play-windows.js';
import { describeActor } from '../actor/index.js';
import { restoreCurrentSceneEnvironment, clearCurrentScene } from './scene-reset.js';
import { renderUiIcon } from './icons.js';
import { renderIconBadge } from './icon-badge.js';
import { installWorkbenchChrome } from './workbench.js';
import { describeObjectInspector, inspectorLocation } from './object-inspector.js';
import { restrictedHealthSummary } from '../health/summary.js';
import { updateMoveAction } from './inspector-desk.js';
import { installVisionPanel } from './vision-panel.js';
import { worldToLatLng } from '../engine/geometry.js';
import { resolveActiveDistanceUnit } from '../measurement/units.js';


function button(documentNode, label, action, className = 'ui-primary-tool') {
  const node = documentNode.createElement('button');
  node.type = 'button';
  node.className = className;
  const icon = {
    '选择': 'mouse-pointer-2', '范围': 'circle-dashed', '检查': 'search', '视野': 'eye', '掷骰': 'dices', '附属物': 'users',
    '打开合集库': 'book-open', '我的角色卡': 'user', '导出': 'download', '导入': 'upload', '导入角色卡': 'upload', '回到底图': 'map',
    '找到我的棋子': 'locate-fixed', '记录': 'book-open', '移动棋子': 'move',
    '恢复地图环境': 'rotate-ccw', '清空当前场景': 'trash-2', '环境编辑': 'wrench',
    '移动': 'move', '高度': 'layers', '角色卡': 'user', '打开角色卡': 'user', '公开摘要': 'info',
    '状态': 'sparkles', '技能': 'swords', '棋子配置': 'sliders-horizontal', '设为视野来源': 'eye',
  }[label];
  node.innerHTML = `${icon ? renderUiIcon(icon) : ''}<span class="ui-command-label">${escapeHtml(label === '设为视野来源' ? '视野' : label)}</span>`;
  node.title = label;
  node.setAttribute('aria-label', label);
  if (action) node.addEventListener('click', action);
  return node;
}

function actorView(api, token) {
  try {
    const resolved = api.tokens.resolveActor(token.id);
    const actor = resolved.actor;
    if (actor?.audienceRestricted || token.audienceRestricted) {
      const publicActor = actor?.audienceRestricted ? actor : null;
      const vague = token.audienceVisibility === 'vague' || actor?.audienceVisibility === 'vague';
      return { actor: vague ? null : publicActor, color: '#176d76',
        name: vague ? '模糊轮廓' : String(token.name || publicActor?.name || '未知棋子'),
        avatar: vague ? null : publicActor?.img };
    }
    const presentation = describeActor(actor, { ruleset: api.ruleset }) || {};
    return {
      actor,
      synthetic: resolved.synthetic === true,
      name: String(token.name || presentation.name || actor?.name || '未命名棋子'),
      avatar: presentation.avatarDataUrl || null,
      color: presentation.color || '#176d76',
    };
  } catch {
    return { actor: null, synthetic: false, name: '未知棋子', avatar: null, color: '#176d76' };
  }
}

export function createAppShellUiV2() {
  return Object.freeze({
    register(api) {
      if (!api?.tokens?.get || !api?.tokens?.resolveActor || !api?.selection) {
        throw new Error('AppShell V2 requires Token Runtime and Selection');
      }
      const mapElement = api.map.getContainer();
      const documentNode = mapElement.ownerDocument || document;
      const shell = mapElement.closest('.app-shell') || documentNode;
      installStatusUiStyles(documentNode);

      const toolbar = shell.querySelector('.toolbar');
      const toolbarRight = shell.querySelector('.toolbar-right');
      const tabbar = shell.querySelector('.sidebar .tabbar');
      const actorPanel = api.uiPanels?.actors;
      const currentPanel = api.uiPanels?.get?.('current');
      const importInput = documentNode.createElement('input');
      importInput.type = 'file';
      importInput.accept = 'application/json,.json,application/zip,.zip';
      importInput.hidden = true;
      shell.append(importInput);

      function playerShell() {
        const capabilities = api.multiplayer?.getCapabilities?.();
        return capabilities?.connected === true && capabilities.role !== 'gm';
      }
      function openMyActor() {
        const actorId = api.multiplayer?.getStatus?.()?.session?.defaultActorId;
        if (!actorId) {
          api.showToast?.('主持人尚未为你分配角色', 'info');
          return;
        }
        void api.entities?.openActor?.(actorId);
      }

      function activatePanel(name) {
        api.setActivePanel?.(name);
      }

      let library = null;
      if (tabbar) {
        tabbar.replaceChildren();
        library = button(documentNode, '角色', () => activatePanel('actors'), 'ui-sidebar-tab active');
        library.dataset.uiPanel = 'actors';
        const current = button(documentNode, '对象', () => activatePanel('current'), 'ui-sidebar-tab');
        current.dataset.uiPanel = 'current';
        tabbar.append(current, library);
      }

      function setMainTool(tool) {
        api.setTool?.(tool);
      }

      function locateMyToken() {
        const owned = api.tokens.list().filter(token => token.placement === 'map' && api.multiplayer?.canControlToken?.(token.id));
        const selected = api.selection.getPrimaryTokenId?.();
        const actorId = api.multiplayer?.getConnectionState?.().session?.defaultActorId;
        const target = owned.find(token => token.id === selected) || owned.find(token => token.actorId === actorId) || owned[0];
        if (!target) { api.showToast?.('当前场景没有你能控制的地图棋子，请联系主持人分配。', 'info'); return; }
        api.setTool?.('pan');
        api.selection.replace([target.id], target.id);
        api.setActivePanel?.('current');
        api.map.panTo?.(worldToLatLng(target, api.mapPackage.height), { animate: false });
        api.emit?.('ui:locate-token', { tokenId: target.id });
      }

      let myActorButton = null, locateButton = null, environmentButton = null;
      if (toolbar) {
        toolbar.replaceChildren();
        const select = button(documentNode, '选择', () => { setMainTool('pan'); activatePanel('current'); });
        select.dataset.mainTool = 'pan';
        select.classList.add('active');
        const move = button(documentNode, '移动棋子', () => {
          const id = api.selection.getPrimaryTokenId?.();
          if (!id || api.tokens.get(id)?.placement !== 'map' || (playerShell() && !api.multiplayer?.canControlToken?.(id))) {
            api.showToast?.('请先选择可以移动的地图棋子', 'info');
            return;
          }
          setMainTool('pan');
          api.movementUi?.begin?.(id);
        });
        move.dataset.mainTool = 'token-move';
        const range = button(documentNode, '范围', () => { setMainTool('aoe'); activatePanel('areas'); });
        range.dataset.mainTool = 'aoe';
        environmentButton = button(documentNode, '环境编辑', () => api.environmentEditor?.open());
        environmentButton.dataset.mainTool = 'environment';
        environmentButton.hidden = !mayEditEnvironment(api);
        myActorButton = button(documentNode, '我的角色卡', openMyActor);
        myActorButton.hidden = true;
        locateButton = button(documentNode, '找到我的棋子', locateMyToken);
        locateButton.dataset.locateOwnToken = ''; locateButton.hidden = true;
        const inspect = button(documentNode, '检查', () => { setMainTool('inspect'); activatePanel('inspect'); });
        inspect.dataset.mainTool = 'inspect';
        const vision = button(documentNode, '视野', () => { setMainTool('pan'); activatePanel('vision'); });
        vision.dataset.visionTool = 'true';
        let affiliationsPromise = null;
        let affiliationsCtrl = null;
        const affiliationsBtn = button(documentNode, '附属物', async () => {
          if (!affiliationsCtrl) {
            affiliationsPromise ||= import('./affiliations-panel.js').then(({ createAffiliationsPanelController }) => {
              affiliationsCtrl = createAffiliationsPanelController(api);
              return affiliationsCtrl;
            });
            await affiliationsPromise;
          }
          affiliationsCtrl.toggle();
        });
        api.on?.('affiliations-panel:toggle', ({ detail }) => {
          affiliationsBtn.classList.toggle('active', detail.open);
          affiliationsBtn.setAttribute('aria-expanded', String(detail.open));
        });
        affiliationsBtn.setAttribute('aria-expanded', 'false');
        affiliationsBtn.dataset.affiliationsTool = 'true';
        const dice = button(documentNode, '掷骰', () => { api.dice?.toggle?.(); });
        dice.dataset.diceTool = 'true';
        dice.setAttribute('aria-expanded', 'false');
        toolbar.append(select, locateButton, move, myActorButton, range, environmentButton, inspect, vision, affiliationsBtn, dice);
      }

      let exportButton = null;
      let importButton = null;
      let actorImport = null;
      let resetButton = null;
      let clearButton = null;
      let unitSelect = null;
      let combatModeSelect = null;
      let combatModeRow = null;
      let sheetEditModeSelect = null;
      let sheetEditModeRow = null;
      let infiniteAmmoCheckbox = null;
      let infiniteAmmoRow = null;
      if (toolbarRight) {
        toolbarRight.replaceChildren();
        exportButton = button(documentNode, '导出', async () => {
          try { await api.downloadState?.(); }
          catch (error) { api.showToast?.(`导出失败：${error.message}`, 'error'); }
        });
        importButton = button(documentNode, '导入', () => importInput.click());
        if (api.entities?.canImportXlsx) actorImport = button(documentNode, '导入角色卡', () => api.entities.requestImport());
        async function resetAction(action, label) {
          if (resetButton.disabled || clearButton.disabled) return;
          resetButton.disabled = true; clearButton.disabled = true;
          try {
            await action(api, message => documentNode.defaultView?.confirm?.(message) === true);
          } catch (error) {
            api.showToast?.(`${label}失败：${error?.message || error}`, 'error');
          } finally { resetButton.disabled = false; clearButton.disabled = false; }
        }
        resetButton = button(documentNode, '恢复地图环境', () => resetAction(restoreCurrentSceneEnvironment, '恢复地图环境'));
        clearButton = button(documentNode, '清空当前场景', () => resetAction(clearCurrentScene, '清空当前场景'));
        const menu = documentNode.createElement('details');
        menu.className = 'ui-command-menu';
        menu.dataset.worldCommands = 'true';
        menu.innerHTML = `<summary title="管理与设置" aria-label="管理与设置">${renderUiIcon('settings')}</summary><div class="ui-command-popover"></div>`;
        const menuBody = menu.querySelector('.ui-command-popover');

        const unitRow = documentNode.createElement('label');
        unitRow.className = 'field';
        unitRow.style.padding = '4px 6px';
        unitRow.innerHTML = '<span>距离单位</span>';
        unitSelect = documentNode.createElement('select');
        unitSelect.dataset.distanceUnitSelect = 'true';
        unitSelect.innerHTML = '<option value="m">米 (m)</option><option value="ft">英尺 (ft)</option>';
        unitSelect.value = resolveActiveDistanceUnit(api);
        unitSelect.addEventListener('change', () => {
          const unit = unitSelect.value === 'ft' ? 'ft' : 'm';
          api.measurement?.setUnit?.(unit);
          renderCurrent();
        });
        unitRow.append(unitSelect);

        combatModeRow = documentNode.createElement('label');
        combatModeRow.className = 'field';
        combatModeRow.style.padding = '4px 6px';
        combatModeRow.innerHTML = '<span>战斗结算模式</span>';
        combatModeSelect = documentNode.createElement('select');
        combatModeSelect.dataset.combatResolutionModeSelect = 'true';
        combatModeSelect.innerHTML = '<option value="auto">全自动结算</option><option value="gm-review">GM 审批修改</option>';
        combatModeSelect.addEventListener('change', async () => {
          const mode = combatModeSelect.value === 'gm-review' ? 'gm-review' : 'auto';
          try {
            await api.world?.performOperations?.([{
              type: 'world.settings.patch',
              payload: { patch: { combatResolutionMode: mode } },
            }], { source: 'world-settings:combat-mode', render: false });
            api.showToast?.(mode === 'gm-review' ? '已切换为 GM 审批修改模式' : '已切换为全自动结算模式', 'success');
          } catch (error) {
            api.showToast?.(`切换结算模式失败：${error?.message || error}`, 'error');
            syncWorldSettingsControls();
          }
        });
        combatModeRow.append(combatModeSelect);

        sheetEditModeRow = documentNode.createElement('label');
        sheetEditModeRow.className = 'field';
        sheetEditModeRow.style.padding = '4px 6px';
        sheetEditModeRow.innerHTML = '<span>改卡模式</span>';
        sheetEditModeSelect = documentNode.createElement('select');
        sheetEditModeSelect.dataset.playerSheetEditModeSelect = 'true';
        sheetEditModeSelect.innerHTML = '<option value="approval">开团审批</option><option value="direct">备团直改</option>';
        sheetEditModeSelect.addEventListener('change', async () => {
          const mode = sheetEditModeSelect.value === 'direct' ? 'direct' : 'approval';
          try {
            await api.world?.performOperations?.([{
              type: 'world.settings.patch',
              payload: { patch: { playerSheetEditMode: mode } },
            }], { source: 'world-settings:sheet-edit-mode', render: false });
            api.showToast?.(mode === 'direct' ? '已切换为备团直改模式' : '已切换为开团审批模式', 'success');
          } catch (error) {
            api.showToast?.(`切换改卡模式失败：${error?.message || error}`, 'error');
            syncWorldSettingsControls();
          }
        });
        sheetEditModeRow.append(sheetEditModeSelect);

        infiniteAmmoRow = documentNode.createElement('label');
        infiniteAmmoRow.className = 'field';
        infiniteAmmoRow.style.padding = '4px 6px';
        infiniteAmmoRow.innerHTML = '<span>无限弹药模式</span>';
        infiniteAmmoCheckbox = documentNode.createElement('input');
        infiniteAmmoCheckbox.type = 'checkbox';
        infiniteAmmoCheckbox.dataset.infiniteAmmoToggle = 'true';
        infiniteAmmoCheckbox.addEventListener('change', async () => {
          const enabled = infiniteAmmoCheckbox.checked === true;
          try {
            await api.world?.performOperations?.([{
              type: 'world.settings.patch',
              payload: { patch: { infiniteAmmo: enabled } },
            }], { source: 'world-settings:infinite-ammo', render: true });
            api.showToast?.(enabled ? '已开启全局无限弹药模式' : '已关闭全局无限弹药模式', 'success');
          } catch (error) {
            api.showToast?.(`切换无限弹药失败：${error?.message || error}`, 'error');
            syncWorldSettingsControls();
          }
        });
        infiniteAmmoRow.append(infiniteAmmoCheckbox);

        resetButton.classList.add('danger'); clearButton.classList.add('danger');
        menuBody.append(unitRow, combatModeRow, sheetEditModeRow, infiniteAmmoRow);
        if (actorImport) menuBody.append(actorImport);
        menuBody.append(exportButton, importButton, button(documentNode, '回到底图', () => api.resetView?.()), resetButton, clearButton);
        menuBody.addEventListener('click', event => { if (event.target.closest('button')) menu.open = false; });
        const compendiumBtn = button(documentNode, '打开合集库', () => {
          void import('./compendium-browser.js').then(({ openCompendiumBrowser }) => openCompendiumBrowser(api))
            .catch(error => api.showToast?.(`无法打开合集库：${error.message}`, 'error'));
        });
        compendiumBtn.dataset.compendiumBrowserTool = 'true';
        compendiumBtn.querySelector('span').textContent = '合集库';
        toolbarRight.append(compendiumBtn, menu);
      }

      function syncWorldSettingsControls() {
        const settings = readRuntimeState(api).preferences?.worldV2?.settings;
        if (unitSelect) unitSelect.value = resolveActiveDistanceUnit(api);
        if (combatModeSelect) {
          const mode = settings?.combatResolutionMode === 'gm-review'
            ? 'gm-review'
            : 'auto';
          combatModeSelect.value = mode;
        }
        if (combatModeRow) combatModeRow.hidden = playerShell();
        if (sheetEditModeSelect) {
          const editMode = settings?.playerSheetEditMode === 'direct'
            ? 'direct'
            : 'approval';
          sheetEditModeSelect.value = editMode;
        }
        if (sheetEditModeRow) sheetEditModeRow.hidden = playerShell();
        if (infiniteAmmoCheckbox) {
          infiniteAmmoCheckbox.checked = settings?.infiniteAmmo === true;
        }
        if (infiniteAmmoRow) infiniteAmmoRow.hidden = playerShell();
      }

      importInput.addEventListener('change', async () => {
        const file = importInput.files?.[0];
        importInput.value = '';
        if (!file) return;
        try {
          await api.importFile?.(file);
          api.showToast?.('World 存档导入成功', 'success');
        } catch (error) {
          api.showToast?.(`导入失败：${error?.message || error}`, 'error');
        }
      });

      function renderCurrent() {
        if (!currentPanel) return;
        const connection = api.multiplayer?.getConnectionState?.();
        const player = playerShell() || (connection?.retainsServerState && !connection.connected);
        const tokenId = api.selection.getPrimaryTokenId?.();
        const token = tokenId ? api.tokens.get(tokenId) : null;
        if (!token) {
          if (currentPanel.firstElementChild?.classList.contains('ui-current-empty')) return;
          const empty = documentNode.createElement('div');
          empty.className = 'ui-current-empty';
          empty.innerHTML = `${renderUiIcon('mouse-pointer-2', { size: 30 })}<span>未选择棋子</span>`;
          currentPanel.replaceChildren(empty);
          return;
        }
        const view = actorView(api, token);
        const overview = describeObjectInspector(api, token, view.actor);
        const location = overview.restricted ? null : inspectorLocation(api.mapPackage, token, player);
        const card = documentNode.createElement('div');
        card.className = 'ui-current-card';
        card.dataset.tokenId = token.id;
        const head = documentNode.createElement('div');
        head.className = 'ui-current-head';
        const avatar = documentNode.createElement('span');
        avatar.className = 'ui-token-avatar';
        avatar.style.background = view.color;
        if (view.avatar) avatar.innerHTML = `<img ${contentImageAttributes(view.avatar, escapeHtml)} alt="">`;
        else avatar.textContent = (Array.from(view.name.trim())[0] || '?').toUpperCase();
        const title = documentNode.createElement('div');
        const isHiddenFromPlayers = token.visibility?.mode === 'gm';
        const strong = documentNode.createElement('strong'); strong.textContent = strong.title = view.name;
        const small = documentNode.createElement('small');
        small.textContent = overview.restricted ? '公开摘要' :
          [view.synthetic ? '独立实例' : '共享角色', !player && isHiddenFromPlayers ? '已对玩家隐藏' : '', location.name].filter(Boolean).join(' · ');
        small.title = small.textContent;
        title.append(strong, small);
        head.append(avatar, title);
        card.append(head);

        if (overview.restricted) {
          const summary=restrictedHealthSummary(token);
          if (summary) card.insertAdjacentHTML('beforeend',summary);
        } else if (overview.health) {
          const section = documentNode.createElement('section');
          section.className = 'ui-object-health';
          const label = String(overview.health.label).replace(/(\d)\/(?=\d)/, '$1 / ');
          section.innerHTML = `<div class="ui-object-health-heading"><span>生命</span><strong>${escapeHtml(label)}</strong></div>`;
          const bar = documentNode.createElement('div');
          bar.className = 'ui-object-health-track';
          bar.setAttribute('role', 'img');
          bar.setAttribute('aria-label', `${overview.health.title} ${overview.health.label}`);
          for (const segment of overview.health.segments) {
            const part = documentNode.createElement('span');
            part.style.width = `${segment.percent}%`; part.style.background = segment.color; part.title = segment.label;
            bar.append(part);
          }
          section.append(bar); card.append(section);
        }
        if (!overview.restricted) {
          const statusSnapshot = resolveStatusUiSnapshot(api, { actorId: token.actorId, tokenId: token.id });
          const strip = renderStatusStrip(statusSnapshot.statuses, { limit: 6 });
          card.insertAdjacentHTML('beforeend', `<div class="ui-status-summary"><b>状态</b>${strip ||
            `<span class="desk-empty">${renderUiIcon('sparkles')}暂无状态</span>`}</div>`);
        }

        const meta = documentNode.createElement('div');
        meta.className = 'ui-token-meta';
        for (const [label, value] of overview.properties) {
          const row = documentNode.createElement('div');
          row.innerHTML = `<span>${escapeHtml(label === '移动' ? '行动' : label)}</span><strong>${escapeHtml(value)}</strong>`;
          meta.append(row);
        }
        if (location) {
          const row = documentNode.createElement('div');
          row.className = 'ui-object-location';
          row.innerHTML = `<span>当前位置</span><strong>${escapeHtml(location.name || location.coordinates)}</strong>`;
          if (location.coordinates) row.title = location.coordinates;
          meta.append(row);
        }
        const debug = documentNode.createElement('details');
        debug.className = 'ui-token-debug';
        debug.innerHTML = '<summary>对象标识</summary>';
        if (!player) for (const text of [`棋子 ID ${token.id}`, `角色 ID ${token.actorId}`]) {
          const item = documentNode.createElement('p'); item.textContent = text; debug.append(item);
        }

        const primary = documentNode.createElement('div');
        primary.className = 'ui-object-primary';
        if (view.actor?.id) primary.append(button(documentNode, overview.restricted ? '公开摘要' : '打开角色卡',
          () => api.entities?.openToken?.(token.id), 'small-button primary'));
        if (primary.childElementCount) card.append(primary);

        const actions = documentNode.createElement('div');
        actions.className = 'ui-actions';
        const canControl = !player || api.multiplayer?.canControlToken?.(token.id) === true;
        if (canControl && token.placement === 'map') {
          const moving = () => api.getTool?.() === 'token-move';
          const action = button(documentNode, '移动', () => moving()
            ? api.movementUi?.cancel?.() : api.movementUi?.begin?.(token.id), 'small-button');
          updateMoveAction(action, moving());
          actions.append(action);
        } else if (canControl && token.placement === 'feature') {
          actions.append(button(documentNode, '离开建筑', () => void api.movement?.exitFeature?.(token.id), 'small-button primary'));
        }
        if (canControl) {
          const stepElev = async (deltaMeters) => {
            // The keyed action row can outlive a floor change.
            const token = api.tokens.get(tokenId);
            if (!token) return;
            const cur = Number(token.elevationMeters) || 0;
            const next = Math.round((cur + deltaMeters) * 100) / 100;
            try {
              const scene = api.world?.getActiveScene?.();
              await api.world?.performOperations?.([{
                type: 'token.upsert',
                payload: { sceneId: scene?.id, token: { ...token, elevationMeters: next } },
              }], { source: 'elevation:quick-step' });
              api.emit?.('elevation:token-change', { tokenId: token.id, elevationMeters: next });
            } catch (err) {
              api.showToast?.(`高程调整失败：${err?.message || err}`, 'error');
            }
          };
          const elevDown = button(documentNode, '高程 -1格', () => void stepElev(-1.5), 'small-button');
          elevDown.dataset.tokenElevationStep = '-1.5';
          const elevUp = button(documentNode, '高程 +1格', () => void stepElev(1.5), 'small-button');
          elevUp.dataset.tokenElevationStep = '1.5';
          actions.append(
            elevDown,
            elevUp,
            button(documentNode, '高度', event => api.elevation?.openTokenElevationEditor?.(token.id, event), 'small-button'),
          );
        }
        if (canControl && !overview.restricted) {
          actions.append(button(documentNode, '技能', () => {
            void api.entities?.openToken?.(token.id, 'actions');
          }, 'small-button'));
          actions.append(button(documentNode, '状态', event => {
            const rect = event.currentTarget.getBoundingClientRect();
            void api.statusUi?.openQuickHud?.(token.id, { x: rect.left, y: rect.bottom });
          }, 'small-button'));
          if (player) actions.append(button(documentNode, '记录', () => activatePanel('chat'), 'small-button'));
          else {
            const visBtn = button(documentNode, isHiddenFromPlayers ? '对玩家显形' : '隐藏棋子', async () => {
              try {
                const nextHidden = token.visibility?.mode !== 'gm';
                const updated = await setTokenHidden(api, token.id, nextHidden);
                api.emit?.('token:visibility-change', { tokenId: updated.id, hidden: nextHidden });
                api.emit?.('token:property-change', { id: updated.id, tokenId: updated.id, actorId: updated.actorId, property: 'hidden', token: updated, source: 'object-inspector' });
                api.showToast?.(nextHidden ? `已对玩家隐藏「${view.name}」` : `已向玩家显形「${view.name}」`, 'success');
                renderCurrent();
              } catch (error) {
                api.showToast?.(`切换显隐失败：${error?.message || error}`, 'error');
              }
            }, isHiddenFromPlayers ? 'small-button primary' : 'small-button');
            visBtn.dataset.tokenVisibilityToggle = token.id;
            actions.append(visBtn);
            if (token.placement === 'map') actions.append(button(documentNode, '设为视野来源', async () => {
              try { await api.vision?.setSource?.(token.id); activatePanel('vision'); }
              catch (error) { api.showToast?.(error.message, 'error'); }
            }, 'small-button'));
          }
        }
        if (!overview.restricted && actions.childElementCount) card.append(actions);
        if (canControl && !overview.restricted) {
          const actorActions = Array.isArray(view.actor?.system?.actions) ? view.actor.system.actions : [];
          if (actorActions.length) {
            const quick = documentNode.createElement('section');
            quick.className = 'ui-quick-actions';
            const heading = documentNode.createElement('b');
            heading.style.fontSize = '12px';
            heading.textContent = '快捷技能';
            const row = documentNode.createElement('div');
            row.className = 'ui-quick-actions-row';
            for (const item of actorActions.slice(0, 4)) {
              const chip = documentNode.createElement('button');
              chip.type = 'button';
              chip.className = 'small-button';
              chip.style.display = 'inline-flex';
              chip.style.alignItems = 'center';
              chip.style.gap = '5px';
              chip.innerHTML = `${renderIconBadge(item, { size: 18 })}<span>${escapeHtml(String(item.name || item.id))}</span>`;
              chip.addEventListener('click', () => {
                api.actions?.beginCast?.({ action: item, casterTokenId: token.id, casterActorId: view.actor.id });
              });
              row.append(chip);
            }
            quick.append(heading, row);
            card.append(quick);
          }
        }
        if (overview.properties.length) card.append(meta);
        if (!player) card.append(debug);
        const existing = currentPanel.querySelector('.ui-current-card');
        if (!existing || existing.dataset.tokenId !== String(token.id)) currentPanel.replaceChildren(card);
        else {
          const classes = new Set([...card.children].map(node => node.className));
          for (const part of [...existing.children]) if (!classes.has(part.className)) part.remove();
          for (const [index, part] of [...card.children].entries()) {
            let current = [...existing.children].find(node => node.className === part.className);
            if (current && part === debug) debug.open = current.open;
            if (!current) current = part;
            else if (current.outerHTML !== part.outerHTML) { current.replaceWith(part); current = part; }
            if (existing.children[index] !== current) existing.insertBefore(current, existing.children[index] || null);
          }
        }
      }

      function applySessionShell() {
        const player = playerShell();
        if (library) library.hidden = player;
        if (myActorButton) myActorButton.hidden = !player;
        if (locateButton) locateButton.hidden = !player;
        if (exportButton) exportButton.hidden = player;
        if (importButton) importButton.hidden = player;
        if (actorImport) actorImport.hidden = player || api.multiplayer?.getCapabilities?.()?.canManageStructure === false;
        if (resetButton) resetButton.hidden = player;
        if (environmentButton) environmentButton.hidden = !mayEditEnvironment(api);
        if (clearButton) clearButton.hidden = player;
        if (player && actorPanel?.classList?.contains('active')) activatePanel('current');
        syncWorldSettingsControls();
        renderCurrent();
      }

      const off = [installPlayWindows(documentNode, api)];
      let summaryFrame = null;
      const windowNode = documentNode.defaultView || globalThis;
      function scheduleCurrent(event) {
        const detail = event?.detail || {};
        const tokenIds = [detail.tokenId, detail.id, ...(detail.tokenIds || [])].filter(Boolean).map(String);
        const actorIds = [detail.actorId, ...(detail.actorIds || [])].filter(Boolean).map(String);
        const primaryId = api.selection.getPrimaryTokenId?.();
        if (!primaryId && (tokenIds.length || actorIds.length)) return;
        if (primaryId && (tokenIds.length || actorIds.length)) {
          const token = api.tokens.get(primaryId);
          if (!tokenIds.includes(String(primaryId)) && !actorIds.includes(String(token?.actorId))) return;
        }
        if (summaryFrame !== null || (api.getActivePanel && api.getActivePanel() !== 'current')) return;
        summaryFrame = windowNode.requestAnimationFrame(() => { summaryFrame = null; renderCurrent(); });
      }
      const selectionOff = api.selection.subscribe?.(scheduleCurrent);
      if (selectionOff) off.push(selectionOff);
      for (const eventName of ['token:create', 'token:delete', 'token:move', 'token:property-change', 'elevation:token-change', 'actor:change', 'health:change', 'status:change', 'vision:source-change', 'multiplayer:vision', 'state:import', 'measurement:unit-change', 'state:patch']) {
        off.push(api.on?.(eventName, event => {
          if (eventName === 'measurement:unit-change' || eventName === 'state:patch' || eventName === 'state:import') {
            syncWorldSettingsControls();
          }
          scheduleCurrent(event);
        }));
      }
      off.push(api.on?.('ui:panel-change', event => {
        if (summaryFrame !== null) windowNode.cancelAnimationFrame(summaryFrame);
        summaryFrame = null;
        if (event.detail?.panel === 'current') renderCurrent();
      }));
      off.push(api.on?.('multiplayer:capabilities', applySessionShell));
      off.push(api.on?.('app:destroy', () => {
        if (summaryFrame !== null) windowNode.cancelAnimationFrame(summaryFrame);
        off.splice(0).forEach(dispose => dispose?.());
        importInput.remove();
      }));

      api.setActivePanel?.('current');
      applySessionShell();
      installWorkbenchChrome(api, { shell, documentNode });
      installVisionPanel(api, { container: api.uiPanels?.get?.('vision') });
      api.emit?.('ui:shell-ready', { tokenFirst: true });
    },
  });
}
import { contentImageAttributes } from '../content/references.js';
