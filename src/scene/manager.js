import { readRuntimeState } from '../engine/state-access.js';
import { renderUiIcon } from '../ui/icons.js';
import { openInputDialog, openConfirmDialog } from '../ui/input-dialog.js';
import { createViewpointNavigation } from './viewpoints.js';

const clone = structuredClone;

function currentMapId(api) {
  return String(api.mapPackage?.id ?? api.mapPackage?.mapId ?? '');
}

function sceneMapId(scene) {
  return String(scene?.mapPackage?.id ?? scene?.mapPackage?.mapId ?? '');
}

function mapVersion(mapPackage) {
  return String(mapPackage?.version ?? mapPackage?.mapVersion ?? '1');
}

function canManageScenes(api) {
  const status = api.multiplayer?.getConnectionState?.() ?? api.multiplayer?.getStatus?.();
  const role = status?.session?.role ?? status?.role ?? api.multiplayer?.getCapabilities?.()?.role;
  return role !== 'player' && (!status?.connected || role === 'gm');
}

function requireSceneManager(api) {
  if (!canManageScenes(api)) {
    throw Object.assign(new Error('只有 GM 可以创建、切换或删除场景'), { code: 'scene_manager_gm_only' });
  }
}

function installSceneSelector(api, sceneApi) {
  const mapElement = api.map?.getContainer?.();
  const documentNode = mapElement?.ownerDocument || globalThis.document;
  const shell = mapElement?.closest?.('.app-shell');
  const toolbar = shell?.querySelector?.('.toolbar-right');
  if (!documentNode || !toolbar || toolbar.querySelector('[data-scene-manager]')) return;

  const wrap = documentNode.createElement('div');
  wrap.dataset.sceneManager = 'true';
  wrap.innerHTML = `<span>/</span><select aria-label="当前场景" data-scene-manager-select></select><details class="ui-command-menu" data-scene-create-menu><summary aria-label="创建场景" title="创建场景">${renderUiIcon('plus')}</summary><div class="ui-command-popover ui-scene-create"><label>起始地图<select aria-label="新场景的地图" data-scene-manager-map></select></label><label hidden>开场环境<select aria-label="开场环境" data-environment-select></select></label><button type="button" data-scene-manager-create>创建场景</button><button type="button" data-scene-design hidden>同步地图修正</button><button type="button" class="danger" data-scene-manager-delete>删除当前场景</button></div></details>`;
  toolbar.prepend(wrap);
  const select = wrap.querySelector('select');
  const mapSelect = wrap.querySelector('[data-scene-manager-map]');
  const presets = wrap.querySelector('[data-environment-select]');
  function renderPresets(){
    if(!presets)return;
    const map=maps[Number(mapSelect.value)],prior=presets.value;
    const list=(readRuntimeState(api)?.preferences?.worldV2?.environmentPresets||[]).filter(p=>
      p.data.map.id===map?.id&&p.data.map.version===map.version);
    presets.replaceChildren(option('','原始地图'),...list.map(p=>option(p.id,p.name+' · v'+p.revision,p.id===prior)));
    presets.parentNode.hidden=!list.length;
    presets.disabled=pending;
  }
  mapSelect.addEventListener('change',renderPresets);
  const createButton = wrap.querySelector('[data-scene-manager-create]');
  const deleteButton = wrap.querySelector('[data-scene-manager-delete]');
  const menu = wrap.querySelector('[data-scene-create-menu]');
  const summary = menu.querySelector('summary');
  const designButton = wrap.querySelector('[data-scene-design]');
  designButton?.addEventListener('click',()=>{
    if (!pending && canManageScenes(api)) {
      menu.open=false;
      api.environmentEditor?.syncDesign();
    }
  });
  // A hosted preset-only patch does not replace the active Scene.
  menu.addEventListener('toggle',()=>{if(menu.open)renderPresets()});
  const views = createViewpointNavigation(api);
  let locations = null;
  let maps = [];
  let pending = false;

  function option(value, label, selected = false) {
    const node = documentNode.createElement('option');
    node.value = value; node.textContent = label; node.selected = selected;
    return node;
  }

  function renderLocations() {
    const items = views.list();
    if (!items.length && !locations) return;
    if (!items.length) {
      locations.remove();
      locations = null;
      menu.open = false;
      summary.title = '创建场景';
      summary.setAttribute('aria-label', summary.title);
      summary.innerHTML = renderUiIcon('plus');
      return;
    }
    if (!locations) {
      summary.title = '场景与地点';
      summary.setAttribute('aria-label', summary.title);
      summary.innerHTML = renderUiIcon('map-pin');
      locations = documentNode.createElement('div');
      locations.innerHTML = `<label>地点跳转<select data-scene-viewpoint></select></label><button type="button" data-scene-return>${renderUiIcon('undo-2')}返回上一视角</button>`;
      const selector = locations.querySelector('select');
      const back = locations.querySelector('button');
      selector.replaceChildren(option('', '选择地点'), ...items.map(item => option(item.id, item.name)));
      function close() {
        selector.value = '';
        back.disabled = !views.canReturn;
        menu.open = false;
        summary.focus();
      }
      selector.addEventListener('change', () => {
        if (!pending && views.jump(selector.value)) close();
      });
      back.addEventListener('click', () => {
        if (!pending && views.back()) close();
      });
      menu.querySelector('.ui-scene-create').prepend(locations);
    }
    locations.querySelector('select').disabled = pending;
    locations.querySelector('button').disabled = pending || !views.canReturn;
  }

  function render() {
    const allScenes = sceneApi.list();
    const active = sceneApi.active();
    const activeId = String(active?.id || '');
    const visibleScenes = allScenes.filter(scene => {
      if (scene?.role === 'template') return false;
      if (scene?.role === 'template-instance') {
        const isActive = String(scene.id) === activeId;
        const isPinned = scene.pinnedByGm === true;
        const isDirty = scene.dirty === true || scene.npcModified === true
          || (Array.isArray(scene.sceneEvents) && scene.sceneEvents.length > 0)
          || (scene.featureStates && Object.keys(scene.featureStates).length > 0);
        return isActive || isPinned || isDirty;
      }
      return true;
    });
    const formatSceneLabel = (scene) => {
      const base = String(scene.name || scene.id);
      if (scene?.role === 'template-instance') {
        const tags = [];
        if (scene.pinnedByGm === true) tags.push('已钉选');
        else if (scene.dirty === true || scene.npcModified === true || (Array.isArray(scene.sceneEvents) && scene.sceneEvents.length > 0)) tags.push('已修改');
        if (scene.parentSceneKey) tags.push(`源自:${scene.parentSceneKey}`);
        return tags.length ? `${base} · ${tags.join('/')}` : base;
      }
      return base;
    };
    const grouped = new Map();
    const ungrouped = [];
    for (const scene of visibleScenes) {
      const gid = scene?.bundleGroupId ? String(scene.bundleGroupId) : '';
      if (gid) {
        if (!grouped.has(gid)) grouped.set(gid, { label: String(scene.bundleName || gid), items: [] });
        grouped.get(gid).items.push(scene);
      } else {
        ungrouped.push(scene);
      }
    }
    const children = [];
    for (const scene of ungrouped) {
      children.push(option(String(scene.id), formatSceneLabel(scene), String(scene.id) === activeId));
    }
    for (const [gid, group] of grouped) {
      const optgroup = documentNode.createElement('optgroup');
      optgroup.label = group.label;
      optgroup.dataset.bundleGroupId = gid;
      for (const scene of group.items) {
        optgroup.append(option(String(scene.id), formatSceneLabel(scene), String(scene.id) === activeId));
      }
      children.push(optgroup);
    }
    select.title = active?.name || '当前场景';
    select.replaceChildren(...children);
    const previousMap = maps[Number(mapSelect.value)];
    maps = sceneApi.availableMapPackages();
    mapSelect.replaceChildren(...maps.map((map, index) => option(String(index), map.version?.startsWith('design-') ? map.title || map.id : `${map.title || map.id} · ${map.version || '1'}`,
      previousMap ? map.id === previousMap.id && map.version === previousMap.version : index === 0)));
    const manager = canManageScenes(api);
    select.disabled = pending || !manager;
    mapSelect.hidden = !manager;
    createButton.hidden = !manager;
    if (designButton) {
      designButton.hidden=!manager || !api.mapPackage?.id?.startsWith('editor-') ||
        !api.multiplayer?.getStatus?.()?.connected || api.multiplayer?.getCapabilities?.()?.canManageStructure===false;
      designButton.disabled=pending;
    }
    deleteButton.hidden = !manager;
    menu.hidden = !manager;
    renderLocations();
    if(manager)renderPresets();
    mapSelect.disabled = pending || !maps.length;
    createButton.disabled = pending || !maps.length;
    deleteButton.disabled = pending || allScenes.length <= 1 || !active;
    deleteButton.title = allScenes.length <= 1 ? '世界至少需要保留一个场景' : `删除当前场景「${active?.name || active?.id || ''}」`;
  }
  render();
  const off = ['world:ready', 'state:commit', 'multiplayer:capabilities', 'multiplayer:status', 'packages:changed'].map(event => api.on?.(event, render));
  for (const event of ['state:import', 'scene:activate', 'scene:switch-starting', 'scene:switch-complete', 'scene:switch-failed']) {
    off.push(api.on?.(event, () => { views.reset(); render(); }));
  }
  off.push(api.on?.('app:destroy', () => { off.splice(0).forEach(dispose => dispose?.()); wrap.remove(); }));
  select.addEventListener('change', async () => {
    if (pending) return;
    const sceneId = select.value;
    pending = true; render();
    try { await sceneApi.activate(sceneId); }
    catch (error) {
      console.error('[RPGmap Scene Manager] activation failed', error);
      api.setStatus?.(`Scene 切换失败：${error?.message || error}`);
      render();
    } finally { pending = false; render(); }
  });
  createButton.addEventListener('click', async () => {
    if (pending || !canManageScenes(api)) return;
    const map = maps[Number(mapSelect.value)];
    if (!map) return;
    const preset=presets?.value&&readRuntimeState(api)?.preferences?.worldV2?.environmentPresets?.find(p=>p.id===presets.value);
    const name = await openInputDialog(documentNode, {
      title: '新建场景',
      label: '新场景名称',
      defaultValue: map.title || map.id,
      confirmText: '创建',
    });
    if (name == null) return;
    pending = true; render();
    try {
      let scene;
      if(preset) {
        const id='scene-'+crypto.randomUUID();
        await api.world.performOperations([{type:'scene.environment.preset',payload:{kind:'create',
          sceneId:sceneApi.active().id,presetId:preset.id,revision:preset.revision,newSceneId:id,name:String(name).trim()||preset.name}}]);
        scene={id,name:String(name).trim()||preset.name};
      }else scene = await sceneApi.create({ name: String(name).trim(), mapPackage: { id: map.id, version: map.version } });
      api.showToast?.(`场景「${scene.name || scene.id}」已创建，可在场景列表中切换`, 'success');
    } catch (error) {
      api.showToast?.(`创建场景失败：${error?.message || error}`, 'error');
    } finally { pending = false; render(); }
  });
  deleteButton.addEventListener('click', async () => {
    if (pending || !canManageScenes(api)) return;
    const active = sceneApi.active();
    const scenes = sceneApi.list();
    if (!active || scenes.length <= 1) return;
    const confirmed = await openConfirmDialog(documentNode, {
      title: '删除场景',
      message: `删除场景「${active.name || active.id}」？此操作不可撤销。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!confirmed) return;
    pending = true; render();
    try {
      await sceneApi.delete(active.id);
      menu.open = false;
      api.showToast?.(`场景「${active.name || active.id}」已删除`, 'success');
    } catch (error) {
      api.showToast?.(`删除场景失败：${error?.message || error}`, 'error');
    } finally { pending = false; render(); }
  });
}

export function createSceneManagerSystem({
  mapPackages,
  worldCatalogManager = null,
  worldId = null,
  reload = () => globalThis.location?.reload?.(),
} = {}) {
  return Object.freeze({
    register(api) {
      if (!api?.world?.get || api.scenes) return;
      if (!mapPackages?.load) throw new Error('Scene Manager requires MapPackage Registry');
      let switching = false;

      const sceneApi = {
        list() { return clone(api.world.listScenes()); },
        active() { return clone(api.world.getActiveScene()); },
        availableMapPackages() { return clone(mapPackages.list()); },
        async spawnPoints(reference) {
          requireSceneManager(api);
          const map = await mapPackages.load(reference);
          return clone(map.spawnPoints || []);
        },
        async create({ name = '', mapPackage } = {}) {
          requireSceneManager(api);
          const target = await mapPackages.load(mapPackage || { id: currentMapId(api), version: mapVersion(api.mapPackage) });
          return api.world.createScene({ name, mapPackage: target });
        },
        async delete(sceneId) {
          requireSceneManager(api);
          if (switching || api.world.isSceneTransitionPending?.()) {
            throw Object.assign(new Error('场景正在切换或重置，请等待完成'), { code: 'scene_transition_pending' });
          }
          const world = api.world.get();
          const scenes = world?.scenes || [];
          if (scenes.length <= 1) {
            throw Object.assign(new Error('世界至少需要保留一个场景'), { code: 'last_scene_cannot_delete' });
          }
          const target = scenes.find(scene => String(scene.id) === String(sceneId));
          if (!target) throw new Error(`Unknown Scene: ${sceneId}`);
          switching = true;
          let reloading = false;
          try {
            if (typeof api.world.performOperations === 'function') {
              const ops = [];
              const deletingActive = String(target.id) === String(world.activeSceneId);
              const fallback = deletingActive ? scenes.find(scene => String(scene.id) !== String(target.id)) : null;
              const needsReload = Boolean(
                deletingActive
                && fallback
                && (sceneMapId(fallback) !== currentMapId(api) || mapVersion(fallback.mapPackage) !== mapVersion(api.mapPackage)),
              );
              if (deletingActive && fallback) {
                await mapPackages.load(fallback.mapPackage);
                ops.push({ type: 'scene.activate', payload: { sceneId: String(fallback.id) } });
              }
              ops.push({ type: 'scene.delete', payload: { sceneId: String(target.id) } });
              await api.world.performOperations(ops, {
                source: 'scene:delete',
                render: !needsReload,
                kind: 'world',
              });
              if (needsReload) {
                api.emit?.('scene:reload-required', {
                  sceneId: fallback.id,
                  mapPackage: clone(fallback.mapPackage),
                });
                reloading = true;
                reload();
              } else if (deletingActive && fallback) {
                api.emit?.('scene:activate', {
                  sceneId: fallback.id,
                  mapPackage: clone(fallback.mapPackage),
                });
              }
            } else if (typeof api.world.deleteScene === 'function') {
              await api.world.deleteScene(target.id);
            } else {
              throw new Error('当前运行环境不支持删除场景');
            }
            return clone(target);
          } finally {
            if (!reloading) switching = false;
          }
        },
        async activate(sceneId) {
          requireSceneManager(api);
          if (switching || api.world.isSceneTransitionPending?.()) {
            throw Object.assign(new Error('场景正在切换或重置，请等待完成'), { code: 'scene_transition_pending' });
          }
          const world = api.world.get();
          const target = world.scenes.find(scene => String(scene.id) === String(sceneId));
          if (!target) throw new Error(`Unknown Scene: ${sceneId}`);
          if (String(target.id) === String(world.activeSceneId)) return clone(target);
          // Resolve the exact installed package before mutating the active Scene.
          // Missing assets or an unavailable version must leave the current game intact.
          switching = true;
          let started = false, reloading = false;
          try {
            await mapPackages.load(target.mapPackage);
            started = true;
            api.emit?.('scene:switch-starting', { sceneId: target.id, mapPackage: clone(target.mapPackage) });
            if (sceneMapId(target) === currentMapId(api)
              && mapVersion(target.mapPackage) === mapVersion(api.mapPackage)) {
              const active = await api.world.setActiveScene(target.id);
              api.emit?.('scene:switch-complete', { sceneId: target.id, mapPackage: clone(target.mapPackage) });
              return active;
            }

            const multiplayer = api.multiplayer?.getStatus?.();
            if (multiplayer?.connected) {
              await api.world.performOperations([{
                type: 'scene.activate',
                payload: { sceneId: String(target.id) },
              }], {
                source: 'scene:activate-map-package',
                render: false,
                kind: 'world',
              });
            } else {
              if (await api.persistNow?.() === false) throw new Error('当前场景未能可靠保存，无法切换');
              if (!worldCatalogManager || !worldId) {
                const error = new Error('Cross-Map Scene activation requires local World Manager persistence');
                error.code = 'world_manager_required';
                throw error;
              }
              await worldCatalogManager.activateStoredScene(worldId, target.id);
            }
            api.emit?.('scene:reload-required', {
              sceneId: target.id,
              mapPackage: clone(target.mapPackage),
            });
            reloading = true;
            reload();
            return clone(target);
          } catch (error) {
            if (started) api.emit?.('scene:switch-failed', { sceneId: target.id });
            throw error;
          } finally {
            if (!reloading) switching = false;
          }
        },
      };

      api.scenes = sceneApi;
      installSceneSelector(api, sceneApi);
      api.emit?.('scenes:ready', {
        activeSceneId: sceneApi.active()?.id || null,
        count: sceneApi.list().length,
      });
    },
  });
}
