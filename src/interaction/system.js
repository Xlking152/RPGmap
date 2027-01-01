import {validateDoorInteraction,isDoorOpenable} from './door-authority.js';
import {sceneVisionContext} from '../vision/context.js';
import {resolveSceneAmbientMode} from '../vision/lighting-model.js';
import {isPointVisibleInFvttLighting} from '../vision/lighting-composer.js';
import { latLngToWorld } from '../engine/geometry.js';
import { inspectableFeaturesAtPoint } from '../engine/feature-selection.js';
import { readRuntimeState } from '../engine/state-access.js';
import { createFeatureOperations } from './operations.js';
import { declaredFeatureAction, featureById, getFeatureRuntimeState } from './model.js';
import {
  featureCategoryLabel,
  featureDetailRows,
  featureEntranceText,
  featureSubtypeLabel,
  tokensInsideFeature,
} from './ui-model.js';
import { describeActor } from '../actor/index.js';
import { renderUiIcon } from '../ui/icons.js';
import { createOcclusionEditor } from './occlusion-editor.js';
import { syncOpeningArt } from './opening-art.js';

const CORE_BUTTON_CLASS = 'core-interaction-action';
const STYLE_ID = 'rpgmap-core-interaction-style';

function canOpen({capabilities}) {
  return Boolean(capabilities?.openable || capabilities?.actions?.open || capabilities?.actions?.close);
}

function installStyles(documentNode) {
  if (!documentNode || documentNode.getElementById(STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .interaction-hover { filter:drop-shadow(0 0 2px #e8c67e); }
    [data-feature-id].interaction-open:not([data-opening-state]) { opacity:.68; }
    [data-feature-id].interaction-closed { opacity:1; }
    [data-opening-skin] > :not([data-opening-art],[data-damage-mark]) { opacity:0; }
    [data-opening-state="open"]:has([data-joinery="gate"]) > [data-damage-mark] { visibility:hidden; }
    @media (prefers-reduced-motion:no-preference) {
      [data-opening-art] [data-joinery="gate"] { transition:.62s cubic-bezier(.44,.04,.36,1); transition-property:x,y; }
    }
    .${CORE_BUTTON_CLASS}[data-interaction-action="damage"] { border-color:rgba(170,60,50,.45); color:#9d352f; }
    .feature-generic-details, .feature-generic-occupants { margin-top:12px; }
    .feature-detail-row { display:grid; grid-template-columns:64px minmax(0,1fr); gap:12px; padding:9px 0; border-top:1px solid var(--ui-line); overflow-wrap:anywhere; line-height:1.6; }
    [data-panel="areas"] :is(input:not([type=checkbox]),select,button),[data-damaged-objects] :is(select,button) { min-height:40px; }
    [data-damaged-objects] { display:grid; gap:10px; }
    [data-damaged-objects] select { max-width:100%; }
    .area-targets { max-height:160px; overflow:auto; }
    [data-panel="areas"] .button-row button { flex:auto; }
    [data-panel="areas"] .selected { color:var(--ui-accent); background:var(--ui-accent-soft); }
    [data-panel="areas"] h2,.feature-name { overflow-wrap:anywhere; }
    .feature-detail-row strong { font-weight:650; }
    .feature-token-copy { display:flex; flex-direction:column; min-width:0; }
    .feature-token-copy small { color:#6e7b7d; }
  `;
  documentNode.head?.append(style);
}

function setFeedback(shell, message) {
  const node = shell?.querySelector?.('[data-role="map-status"]');
  if (node && message) node.textContent = message;
}

function createElement(documentNode, tag, className = '', text = null) {
  const node = documentNode.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function tokenDisplay(api, token) {
  try {
    const resolved = api.tokens.resolveActor(token.id);
    const actor = resolved.actor;
    const presentation = describeActor(actor, { ruleset: api.ruleset }) || {};
    return {
      name: String(token.name || presentation.name || actor?.name || '未命名棋子'),
      avatarDataUrl: presentation.avatarDataUrl || null,
      color: presentation.color || '#3d9b63',
      synthetic: resolved.synthetic === true,
    };
  } catch {
    return { name: '未知棋子', avatarDataUrl: null, color: '#3d9b63', synthetic: false };
  }
}

function portrait(documentNode, view) {
  const node = createElement(documentNode, 'span', 'token-portrait small');
  node.style.setProperty('--token-color', view.color || '#3d9b63');
  if (view.avatarDataUrl) {
    const image = documentNode.createElement('img');
    if (contentReference(view.avatarDataUrl)?.kind === 'asset') image.dataset.contentRef = view.avatarDataUrl;
    else image.src = view.avatarDataUrl;
    image.alt = '';
    node.append(image);
  } else {
    node.textContent = (Array.from(String(view.name || '?').trim())[0] || '?').toUpperCase();
  }
  return node;
}

export function createFeatureInteractionSystem() {
  return Object.freeze({
    register(api) {
      if (!api?.tokens?.list || !api?.tokens?.resolveActor || !api?.movement?.canonicalSceneTokens) {
        throw new Error('Feature Interaction V2 requires canonical Token and Movement runtimes');
      }
      const mapElement = api.map?.getContainer?.();
      const documentNode = mapElement?.ownerDocument || globalThis.document || null;
      const shell = mapElement?.closest?.('.app-shell') || documentNode;
      const panel = api.uiPanels?.get?.('inspect') || shell?.querySelector?.('[data-panel="inspect"]');
      installStyles(documentNode);

      let selectedFeatureId = null;
      let inspectionPoint = null;
      const inspectingAsPlayer = () => ['player','spectator'].includes(api.multiplayer?.getCapabilities?.()?.role)
        || Boolean(api.vision?.getSource?.());
      function inspectionTargets(point) {
        inspectionPoint=point;
        return inspectableFeaturesAtPoint(point,api.mapPackage.features||[]).filter(discovered);
      }
      let destroyed = false;
      let visualRevision = null;
      let inspectionContext = null;
      const off = [];

      const selectedTokenId = () => api.selection?.getPrimaryTokenId?.() || null;
      const committedRevision = () => {
        const revision = api.getStateRevision?.();
        return Number.isSafeInteger(revision) ? revision : null;
      };

      // Canonical and permission/status events always force their own refresh.
      // Only the following local post-ACK notifications may reuse that work.
      function refreshCommitted() {
        if (destroyed) return;
        const revision = committedRevision();
        if (revision === null || visualRevision !== revision) syncFeatureVisualState();
        if (revision === null || inspectionContext?.revision !== revision
          || inspectionContext.featureId !== selectedFeatureId || inspectionContext.tokenId !== selectedTokenId()) renderInspection();
      }

      const replaceRuntimeState = async (next, context = {}) => {
        const featureId = selectedFeatureId;
        const committed = typeof api.commitAuthoritativeState === 'function'
          ? await api.commitAuthoritativeState(next, {
            source: context.source || 'feature:operation',
            reason: context.source || 'feature:operation',
            render: true,
          })
          : await api.importState(next);
        if (featureId) api.selectFeature?.(featureId, { switchTab: true });
        return committed;
      };

      const operations = createFeatureOperations({
        mapPackage: api.mapPackage,
        getState: () => api.getState(),
        readState: () => readRuntimeState(api),
        getStateRevision: () => api.getStateRevision?.(),
        replaceState: replaceRuntimeState,
        performOperations: (worldOperations, options = {}) => api.world.performOperations(worldOperations, options),
        selectFeature: (featureId, options = {}) => api.selectFeature?.(featureId, {
          switchTab: true,
          focus: options.focus === true,
        }) !== false,
        resolveStatus: context => api.status?.resolve?.(context) || { statuses: [], capabilities: { canInteract: true } },
        getStatusDefinitions: () => api.status?.getDefinitions?.() || [],
        applyStatusMutations: (draft, mutations, context) => api.status?.applyOperationsToState?.(draft, mutations, context),
        planFeatureEntry: async ({ feature, tokenId, entrance, statusMutations }) => {
          const route = await api.movement.planTokenMove(
            tokenId,
            { x: Number(entrance[0]), y: Number(entrance[1]) },
            {
              type: 'feature',
              featureId: feature.id,
              statusMutations,
              featureAction: 'enter',
              statusRule: feature.capabilities?.statusRules?.enter || null,
            },
          );
          // Feature entry is an explicit button action, not a drag preview. The
          // destination has already been checked by Movement Runtime, so commit
          // the prepared plan immediately through the same authoritative path.
          return route ? api.movement.commitTokenMove() : false;
        },
        exitFeature: ({ tokenId, feature, statusMutations }) => api.movement.exitFeature(tokenId, {
          statusMutations,
          authoritative: true,
          source: { type: 'feature', featureId: feature.id, action: 'exit' },
        }),
        restoreFeatures: (featureIds, options) => api.restoreFeatures?.(featureIds, options) === true,
        emit: (name, detail) => api.emit?.(name, detail),
      });

      function actionPermission(action, tokenId) {
        const capabilities = api.multiplayer?.getCapabilities?.();
        if (!capabilities || capabilities.connected === false) return { ok: true, reason: '' };
        if (['damage', 'restore'].includes(action)) {
          return capabilities.canManageStructure === true
            ? { ok: true, reason: '' }
            : { ok: false, reason: '只有 GM 可以修改 Feature 与场景结构' };
        }
        if (['open', 'close'].includes(action)) {
          if (capabilities.role === 'gm' || capabilities.role === 'offline') return { ok: true, reason: '' };
          if (!tokenId) return { ok: false, reason: '请先选择一个受控 Token' };
          const token = api.tokens.get?.(tokenId);
          const allowed = token && (api.permissions?.can
            ? api.permissions.can('token.control', { token, tokenId: token.id })
            : api.multiplayer?.canControlToken?.(token.id) !== false);
          return allowed
            ? { ok: true, reason: '' }
            : { ok: false, reason: '当前 Token 没有开门权限' };
        }
        if (['enter', 'exit'].includes(action)) {
          if (!tokenId) return { ok: false, reason: '请先选择 Token' };
          const token = api.tokens.get?.(tokenId);
          if (!token) return { ok: false, reason: 'Token 不存在' };
          const allowed = api.permissions?.can
            ? api.permissions.can('token.move', { token, tokenId: token.id })
            : api.multiplayer?.canControlToken?.(token.id) !== false;
          return allowed
            ? { ok: true, reason: '' }
            : { ok: false, reason: '当前 Token 没有移动权限，或受到锁定、状态、战斗回合限制' };
        }
        return { ok: true, reason: '' };
      }

      function syncFeatureVisualState(snapshot = false) {
        if (!shell?.querySelectorAll) return;
        const prepared = operations.readContext();
        const revision = committedRevision();
        const nodesById = Object.create(null);
        for (const node of shell.querySelectorAll('[data-feature-id]')) {
          const id = node.dataset?.featureId;
          if (id != null && id !== '') (nodesById[id] ??= []).push(node);
        }
        for (const feature of api.mapPackage?.features || []) {
          // Already holding the feature, skip a second linear search. Record
          // its effects even if the active floor has no node for it.
          const featureState = getFeatureRuntimeState(prepared.state, feature, prepared.derivedScene);
          const openable = canOpen(feature);
          for (const node of nodesById[feature.id] || []) {
            if (featureState.shuttered !== undefined || feature.interaction?.kind === 'door'
                || (openable && ['door', 'gate'].includes(feature.category))) {
              syncOpeningArt(node, feature, featureState, api.mapPackage.artAssets, snapshot);
            }
            node.classList.toggle('interaction-open', openable && featureState.open);
            node.classList.toggle('interaction-closed', openable && !featureState.open);
            node.setAttribute('data-feature-state', featureState.status);
            node.setAttribute('data-feature-damaged', featureState.damaged ? 'true' : 'false');
            if (openable) node.setAttribute('data-interaction-open', featureState.open ? 'true' : 'false');
            else node.removeAttribute('data-interaction-open');
          }
        }
        visualRevision = revision;
      }

      function actionsForFeature(featureId, context = {}) {
        const tokenId = context.tokenId ?? selectedTokenId();
        return operations.actionsForFeature(featureId, { tokenId, readContext: context.readContext }).map(descriptor => {
          let permission = actionPermission(descriptor.id, tokenId);
          if(descriptor.enabled && permission.ok && inspectingAsPlayer() && ['open','close'].includes(descriptor.id)){
            const world=readRuntimeState(api).preferences?.worldV2;
            const scene=world?.scenes?.find(s=>s.id===world.activeSceneId);
            const feature=featureById(api.mapPackage,featureId);
            if(scene && isDoorOpenable(feature)){
              const answer=validateDoorInteraction({scene,feature,mapPackage:api.mapPackage,
                token:scene.tokens.find(t=>t.id===tokenId),source:{role:'player'},action:descriptor.id});
              if(!answer.valid)permission={ok:false,reason:answer.code==='door_locked'?'门已上锁':'当前角色无法接触这扇门'};
            }
          }
          return descriptor.enabled && !permission.ok
            ? Object.freeze({ ...descriptor, enabled: false, reason: permission.reason })
            : descriptor;
        });
      }

      function snapshot(featureId, context = {}) {
        return operations.snapshot(featureId, { tokenId: context.tokenId ?? selectedTokenId() });
      }

      async function execute(action, options = {}) {
        try {
          const featureId = options.featureId ?? selectedFeatureId;
          const tokenId = options.tokenId ?? selectedTokenId();
          const permission = actionPermission(action, tokenId);
          if (!permission.ok) {
            const denied = Object.freeze({ action, featureId, tokenId, ok: false, reason: permission.reason });
            setFeedback(shell, permission.reason);
            renderInspection();
            api.emit?.('interaction:executed', denied);
            return denied;
          }
          const execution = await operations.execute(action, { ...options, featureId, tokenId });
          if (execution.ok && execution.message) setFeedback(shell, execution.message);
          else if (!execution.ok && execution.reason) setFeedback(shell, execution.reason);
          if (execution.ok) refreshCommitted();
          else { syncFeatureVisualState(); renderInspection(); }
          api.emit?.('interaction:executed', execution);
          return execution;
        } catch (error) {
          // A failed button has no new revision to invalidate the successful
          // render stamp, but its temporary disabled state still needs repair.
          renderInspection();
          throw error;
        }
      }

      function createActionButton(descriptor, featureId) {
        const button = createElement(documentNode, 'button', `small-button ${CORE_BUTTON_CLASS}`, descriptor.label);
        button.type = 'button';
        button.dataset.interactionAction = descriptor.id;
        button.disabled = !descriptor.enabled;
        if (descriptor.reason) button.title = descriptor.reason;
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          if (descriptor.id==='restore' && api.environmentEditor?.previewRepair?.(featureId)) return;
          button.disabled = true;
          void execute(descriptor.id, { featureId }).catch(error => api.showToast?.(error.message || String(error), 'error'));
        });
        return button;
      }

      function renderInspection() {
        if (!panel || destroyed) return;
        const prepared = operations.readContext();
        const renderedContext = { revision: committedRevision(), featureId: selectedFeatureId, tokenId: selectedTokenId() };
        const keepAdvanced = inspectionContext?.featureId === selectedFeatureId && panel.querySelector?.('[data-feature-technical]')?.open;
        panel.replaceChildren();
        const section = createElement(documentNode, 'div', 'section');
        const advanced = createElement(documentNode, 'details', 'ui-token-debug');
        advanced.dataset.featureTechnical = '';
        advanced.open = Boolean(keepAdvanced);
        advanced.append(createElement(documentNode, 'summary', '', '详情与地物参数'));
        if (api.occlusionEditor?.canEdit()) {
          const editOcclusion = createElement(documentNode, 'button', 'small-button', '编辑遮挡标签与轮廓');
          editOcclusion.type = 'button';
          editOcclusion.dataset.occlusionOpen = '';
          editOcclusion.addEventListener('click', () => api.occlusionEditor.open().catch(error => api.showToast?.(error.message, 'error')));
          advanced.append(editOcclusion);
        }
        const damagedSection = renderDamagedObjects(prepared);
        if (!selectedFeatureId) {
          section.append(createElement(documentNode, 'h2', '', '地物检查'));
          const enable = createElement(documentNode, 'button', 'small-button primary', '启用检查工具');
          enable.type = 'button';
          enable.addEventListener('click', () => api.setTool?.('inspect'));
          section.append(enable);
          if (api.occlusionEditor?.canEdit()) section.append(advanced);
          panel.append(section);
          if (damagedSection) panel.append(damagedSection);
          inspectionContext = renderedContext;
          return;
        }

        const feature = featureById(api.mapPackage, selectedFeatureId);
        if(inspectingAsPlayer() && (api.vision || feature?.hidden || feature?.visibility?.mode) && !discovered(feature)){
          selectedFeatureId=null;
          inspectionContext=null;
          return;
        }
        if (!feature || prepared.missing.has(feature.id)) { inspectionContext = renderedContext; return; }
        const featureState = getFeatureRuntimeState(prepared.state, feature, prepared.derivedScene);
        const heading = createElement(documentNode, 'div', 'feature-heading');
        const openable = canOpen(feature);
        const condition = featureState?.destroyed ? '已摧毁' : featureState?.damaged ? '局部破坏' : '完整';
        const label = featureState?.shuttered !== undefined && !featureState.destroyed
          ? (featureState.shuttered ? '窗板已关' : '窗板已开')
          : openable && !featureState?.destroyed ? (featureState?.open ? '已打开' : '已关闭') : condition;
        heading.append(
          createElement(documentNode, 'div', 'feature-name', feature.name || featureCategoryLabel(api.mapPackage, feature)),
          createElement(documentNode, 'span', `feature-status ${featureState?.status || 'intact'}`, label),
        );
        const actions = createElement(documentNode, 'div', 'button-row');
        if(inspectionPoint && !featureState.destroyed){
          const choices=inspectionTargets(inspectionPoint);
          if(choices.length>1 && choices.some(f=>f.id===feature.id)){
            const select=createElement(documentNode,'select','wide');
            select.setAttribute('aria-label','选择重叠物件');
            for(const f of choices){
              const opt=createElement(documentNode,'option','',f.name||f.id);
              opt.value=f.id; opt.selected=f.id===feature.id; select.append(opt);
            }
            select.addEventListener('change',()=>{
              if(inspectionTargets(inspectionPoint).some(f=>f.id===select.value))api.selectFeature(select.value);
            });
            section.append(select);
          }
        }
        section.append(heading, actions);
        const material=feature.material||feature.destructible?.material;
        if(material)section.append(createElement(documentNode,'p','','材质 · '+material));

        const details = createElement(documentNode, 'dl', 'feature-details');
        const center = Array.isArray(feature.center) ? feature.center : [0, 0];
        const rows = [
          ['类别', featureCategoryLabel(api.mapPackage, feature)],
          ['地物类型', featureSubtypeLabel(api.mapPackage, feature)],
          ['楼层', api.mapPackage.floors?.find(f=>f.id===feature.floorId)?.label||feature.floorId||'地面'],
          ...(!inspectingAsPlayer() && feature.interaction?.hostFeatureId ? [['宿主墙',feature.interaction.hostFeatureId]] : []),
          ['对象 ID', feature.id],
          ['中心坐标', `x ${Number(center[0]).toFixed(1)} · y ${Number(center[1]).toFixed(1)}`],
        ];
        for (const [term, value] of rows) {
          details.append(createElement(documentNode, 'dt', '', term), createElement(documentNode, 'dd', '', value));
        }
        if (openable && featureState?.damaged && !featureState?.destroyed) heading.append(createElement(documentNode, 'span', 'feature-status damaged', condition));
        advanced.append(details);

        const loadDetails = () => {
          if(inspectingAsPlayer() && (openable || feature.category==='window' || feature.kind==='window'))return;
          const extraRows = [...featureDetailRows(api.mapPackage, feature)];
          const entranceText = featureEntranceText(feature);
          if (entranceText) extraRows.push({ label: '入口', value: entranceText });
          if (extraRows.length) {
            const extra = createElement(documentNode, 'div', 'feature-generic-details');
            extra.append(createElement(documentNode, 'h3', '', '地物详情'));
            for (const row of extraRows) {
              const item = createElement(documentNode, 'div', 'feature-detail-row');
              item.append(createElement(documentNode, 'strong', '', row.label), createElement(documentNode, 'span', '', row.value));
              extra.append(item);
            }
            advanced.append(extra);
          }

          const occupants = tokensInsideFeature(api.tokens.list(), feature.id);
          if (feature.capabilities?.enterable || occupants.length) {
            const occupantSection = createElement(documentNode, 'div', 'feature-generic-occupants');
            occupantSection.dataset.occupantSource = 'api.tokens.list+resolveActor';
            occupantSection.append(createElement(documentNode, 'h3', '', `内部角色 · ${occupants.length}`));
            if (!occupants.length) occupantSection.append(createElement(documentNode, 'div', 'empty-state compact', '当前无人'));
            for (const token of occupants) {
              const view = tokenDisplay(api, token);
              const button = createElement(documentNode, 'button', 'occupant-button');
              button.type = 'button';
              button.dataset.tokenId = token.id;
              button.title = view.synthetic ? '独立角色实例' : '共享角色棋子';
              const copy = createElement(documentNode, 'span', 'feature-token-copy');
              copy.append(createElement(documentNode, 'span', '', view.name));
              if (view.synthetic) copy.append(createElement(documentNode, 'small', '', '独立实例'));
              button.append(portrait(documentNode, view), copy);
              button.addEventListener('click', () => api.selection?.replace?.([token.id], token.id));
              occupantSection.append(button);
            }
            advanced.append(occupantSection);
          }
        };
        if(advanced.open)loadDetails();
        else advanced.addEventListener('toggle',()=>{if(advanced.open)loadDetails();},{once:true});
        const tokenId=selectedTokenId();
        if(tokenId && actionPermission('open',tokenId).ok && !featureState.destroyed){
          const form=createElement(documentNode,'details','feature-request');
          const description=createElement(documentNode,'input','wide');
          description.placeholder='例如，把门板拆下来堵楼梯';
          description.maxLength=400;
          const choice=createElement(documentNode,'select','wide');
          for(const [value,label] of [['feature','当前物件'],['point','指定地点'],['area','矩形选区']]){
            const opt=createElement(documentNode,'option','',label);
            opt.value=value;
            choice.append(opt);
          }
          const coordinates=createElement(documentNode,'div','feature-coordinates');
          const fields=['起点 X','起点 Y','终点 X','终点 Y'].map((label,i)=>{
            const field=createElement(documentNode,'input','wide');
            field.type='number';
            field.step='any';
            field.min='0';
            field.max=String(i%2?api.mapPackage.height:api.mapPackage.width);
            field.value=String(center[i%2]+(i>=2?1:0));
            field.setAttribute('aria-label',label);
            const row=createElement(documentNode,'label','',label);
            row.append(field);
            coordinates.append(row);
            return {field,row};
          });
          const updateFields=()=>fields.forEach(({row},i)=>{
            row.hidden=choice.value==='feature'||(choice.value==='point'&&i>=2);
          });
          choice.addEventListener('change',updateFields);
          const send=createElement(documentNode,'button','small-button','提交给 GM（不扣费）');
          send.type='button';
          const world=prepared.state.preferences.worldV2;
          const requestId=globalThis.crypto.randomUUID?.()||
            Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4))).join('-');
          send.addEventListener('click',async()=>{
            if(send.disabled || !description.value.trim())return;
            send.disabled=true;
            try{
              const [x,y,x2,y2]=fields.map(({field})=>field.valueAsNumber);
              if(choice.value==='area'&&(x===x2||y===y2))throw Error('请指定矩形的两个对角点');
              const target=choice.value==='feature'?{featureId:feature.id}:choice.value==='point'?
                {x,y}:{points:[{x,y},{x:x2,y},{x:x2,y:y2},{x,y:y2}]};
              const result=await api.world.performOperations([{type:'scene.freeAction',payload:{
                worldId:world.id,sceneId:world.activeSceneId,tokenId,requestId,action:'request',text:description.value,target}}]);
              if(result?.ok===false)throw Error(result.message||'申请未提交');
              send.textContent='已提交';
            }catch(e){send.disabled=false;api.showToast?.(e.message,'error');}
          });
          form.append(createElement(documentNode,'summary','','自由行动'),choice,coordinates,description,send);
          updateFields();
          section.append(form);
        }

        const focus = createElement(documentNode, 'button', 'small-button');
        focus.innerHTML = renderUiIcon('map-pin');
        focus.title = '定位对象';
        focus.setAttribute('aria-label', focus.title);
        focus.type = 'button';
        focus.addEventListener('click', () => api.focusFeature?.(feature.id));
        heading.append(focus);
        for (const descriptor of actionsForFeature(feature.id, { readContext: prepared }).filter(entry => entry.id !== 'inspect')) {
          const button = createActionButton(descriptor, feature.id);
          if (descriptor.id === 'open' || descriptor.id === 'close') {
            if (featureState.destroyed || descriptor.id !== (featureState.open ? 'close' : 'open')) continue;
            button.className += ' primary';
            button.textContent = featureState.open ? '关门' : '开门';
            if (!descriptor.enabled && descriptor.reason) section.append(createElement(documentNode, 'p', '', descriptor.reason));
          }
          if (descriptor.id === 'damage' || descriptor.id === 'restore') {
            button.hidden = !actionPermission(descriptor.id).ok
              || (descriptor.id === 'damage' ? featureState.destroyed : !featureState.damaged);
            if (descriptor.id === 'damage' && openable) {
              advanced.append(button);
              continue;
            }
          }
          actions.append(button);
        }
        section.append(advanced);
        panel.append(section);
        if (damagedSection) panel.append(damagedSection);
        inspectionContext = renderedContext;
      }

      function renderDamagedObjects(prepared) {
        if (!actionPermission('restore').ok) return null;
        const damaged = prepared.derivedScene;
        if (!damaged.damagedFeatureIds.length) return null;
        const ids = new Set(damaged.damagedFeatureIds.map(String));
        const features = (api.mapPackage.features || []).filter(feature => ids.has(String(feature.id))
          && declaredFeatureAction(feature, 'restore'));
        if (!features.length) return null;
        const section = createElement(documentNode, 'div', 'section');
        section.dataset.damagedObjects = '';
        section.append(createElement(documentNode, 'h3', '', `受损对象 · ${features.length}`));
        const select = createElement(documentNode, 'select');
        select.dataset.damagedFeatureSelect = '';
        select.setAttribute('aria-label', '选择需要恢复的受损对象');
        for (const feature of features) {
          const option = createElement(documentNode, 'option', '', `${feature.name || feature.id} · ${damaged.destroyedObjectIds.includes(feature.id) ? '已摧毁' : '局部破坏'}`);
          option.value = String(feature.id);
          option.selected = String(feature.id) === String(selectedFeatureId);
          select.append(option);
        }
        const inspect = createElement(documentNode, 'button', 'small-button', '检查／恢复此对象');
        inspect.type = 'button';
        inspect.dataset.damagedFeatureInspect = '';
        inspect.addEventListener('click', () => {
          api.selectFeature?.(select.value, { switchTab: true });
          api.focusFeature?.(select.value);
        });
        section.append(select, inspect);
        return section;
      }

      async function ejectDestroyedFeatureOccupants() {
        for (const token of api.tokens.list()) {
          if (token.placement !== 'feature' || !token.featureId) continue;
          const feature = featureById(api.mapPackage, token.featureId);
          if (!feature?.capabilities?.enterable) continue;
          if (!operations.stateForFeature(feature.id)?.destroyed) continue;
          await api.movement.exitFeature(token.id);
          api.emit?.('token:eject', { tokenId: token.id, id: token.id, featureId: feature.id });
        }
      }

      const interaction = Object.freeze({
        tokenFirst: true, inspectionTargets, discovered,
        actionsForFeature,
        damagedObjectsPanel: () => renderDamagedObjects(operations.readContext()),
        execute,
        inspect(featureId, options = {}) { return execute('inspect', { ...options, featureId }); },
        enter(featureId, tokenId = selectedTokenId()) { return execute('enter', { featureId, tokenId }); },
        exit(featureId, tokenId = selectedTokenId()) { return execute('exit', { featureId, tokenId }); },
        damage(featureId) { return execute('damage', { featureId }); },
        restore(featureId) { return execute('restore', { featureId }); },
        open(featureId) { return execute('open', { featureId }); },
        close(featureId) { return execute('close', { featureId }); },
        snapshot,
        stateForFeature(featureId) { return operations.stateForFeature(featureId); },
        async patchState(featureId, patch) {
          const state = await operations.patchState(featureId, patch);
          syncFeatureVisualState();
          renderInspection();
          return state;
        },
        syncVisualState: syncFeatureVisualState,
        get selectedFeatureId() { return selectedFeatureId; },
        get selectedTokenId() { return selectedTokenId(); },
      });
      api.interaction = interaction;
      createOcclusionEditor(api);

      function discovered(feature){
        if(!feature || operations.readContext().missing.has(feature.id))return false;
        if(inspectingAsPlayer() && (feature.hidden || (feature.visibility?.mode??'public')!=='public'))return false;
        const floor=api.floors?.getActiveFloorId?.();
        if(floor && feature.floorId && floor!==feature.floorId)return false;
        const world=readRuntimeState(api).preferences?.worldV2;
        const scene=world?.scenes?.find(s=>s.id===world.activeSceneId);
        if(!scene)return !inspectingAsPlayer();
        const source=api.vision?.getSource?.();
        if(!source)return !inspectingAsPlayer();
        const t=scene.tokens.find(t=>t.id===source),eye=api.vision.getVisibleRegion?.();
        if(!t||!feature.center||!eye)return false;
        const [x,y]=feature.center,scale=api.mapPackage.metersPerUnit||1;
        return Math.hypot(x-t.x,y-t.y)*scale<=(eye.preciseRangeMeters??eye.rangeMeters??0) &&
          isPointVisibleInFvttLighting({...sceneVisionContext(api.mapPackage,scene,null,{floorId:floor,world}),
            observer:t,target:{x,y,floorId:t.floorId,elevationMeters:t.elevationMeters},
            ambientMode:resolveSceneAmbientMode(scene),metersPerUnit:scale});
      }
      let hover;
      const clearHover=()=>{hover?.classList.remove('interaction-hover');hover=null;};
      const highlight=e=>{
        clearHover();
        if(!['pan','inspect'].includes(api.getTool?.()))return;
        const node=e.target.closest?.('[data-feature-id]');
        if(node && discovered(featureById(api.mapPackage,node.dataset.featureId))){
          hover=node;node.classList.add('interaction-hover');
        }
      };
      mapElement?.addEventListener?.('pointerover',highlight);
      mapElement?.addEventListener?.('pointerout',clearHover);
      off.push(api.on?.('tool:change',()=>{
        clearHover();
        if(!panel)return;
        const aiming=['aoe','action-aim'].includes(api.getTool?.());
        if(panel.hidden&&!aiming){
          const f=featureById(api.mapPackage,selectedFeatureId);
          if(!discovered(f)||operations.stateForFeature(f.id)?.destroyed)selectedFeatureId=null;
          renderInspection();
        }
        panel.hidden=aiming;
      }));
      const genericPanInspect = event => {
        if (api.featureMapInspector || api.occlusionEditor?.active) return;
        const activeTool = shell?.querySelector?.('[data-tool].active')?.dataset?.tool;
        if (activeTool !== 'pan') return;
        const point = latLngToWorld(event.latlng, api.mapPackage.height);
        const feature = inspectionTargets(point)[0];
        if (!feature || String(feature.id) === String(selectedFeatureId)) return;
        api.selectFeature?.(feature.id);
      };
      api.map?.on?.('click', genericPanInspect);

      off.push(api.on?.('feature:select', event => {
        selectedFeatureId = event.detail?.id || null;
        if(selectedFeatureId && inspectingAsPlayer() && !discovered(featureById(api.mapPackage,selectedFeatureId)))selectedFeatureId=null;
        if (selectedFeatureId) api.emit?.('interaction:inspect', snapshot(selectedFeatureId));
        renderInspection();
      }));
      off.push(api.selection?.subscribe?.(() => renderInspection()));
      for (const eventName of [
        'state:import', 'state:commit', 'feature:state-change', 'scene:activate',
      ]) off.push(api.on?.(eventName, () => {
        // Joining a world replaces the temporary map defaults with saved states.
        syncFeatureVisualState(eventName === 'state:import' || eventName === 'scene:activate');
        renderInspection();
      }));
      off.push(api.on?.('scene:restore', refreshCommitted));
      off.push(api.on?.('scene:content-change', event => {
        if (!event.detail?.types?.includes('SceneEvent')) return;
        const activeSceneId = readRuntimeState(api)?.preferences?.worldV2?.activeSceneId;
        if (event.detail.sceneId != null && activeSceneId != null
          && String(event.detail.sceneId) !== String(activeSceneId)) return;
        syncFeatureVisualState();
        renderInspection();
      }));
      let inspectionDirty = false;
      const renderInspectionIfSelected = () => {
        if (api.getActivePanel && api.getActivePanel() !== 'inspect') {
          inspectionDirty = Boolean(selectedFeatureId);
          return;
        }
        if (selectedFeatureId) renderInspection();
      };
      off.push(api.on?.('ui:panel-change', event => {
        if (inspectionDirty && event.detail?.panel === 'inspect') {
          inspectionDirty = false;
          renderInspection();
        }
      }));
      for (const eventName of [
        'token:create', 'token:delete', 'token:move', 'token:property-change',
        'status:change',
      ]) off.push(api.on?.(eventName, renderInspectionIfSelected));
      for(const eventName of ['multiplayer:capabilities','vision:source-change','floor:change'])
        off.push(api.on?.(eventName,()=>{clearHover();renderInspection();}));
      off.push(api.on?.('scene:damage', () => {
        void ejectDestroyedFeatureOccupants().finally(refreshCommitted);
      }));
      off.push(api.on?.('app:destroy', () => {
        destroyed = true;
        mapElement?.removeEventListener?.('pointerover',highlight);
        mapElement?.removeEventListener?.('pointerout',clearHover);
        operations.dispose();
        api.map?.off?.('click', genericPanInspect);
        off.splice(0).forEach(dispose => dispose?.());
      }));

      syncFeatureVisualState();
      renderInspection();
      void ejectDestroyedFeatureOccupants();
      api.emit?.('interaction:token-first-ready', { canonicalSceneTokens: true });
    },
  });
}
import { contentReference } from '../content/references.js';
