import {
  AmbientLight,
  DirectionalLight,
  Mesh,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from 'three';
import {
  DEFAULT_DICE_FONT,
  DICE_MATERIAL_TYPES,
  SYSTEM_DEFAULT_DICE_APPEARANCE,
  getBuiltinDicePreset,
  listBuiltinDicePresets,
} from '../../contracts/dice3d.js';
import { exportDicePresetJson, parseDicePresetJson } from '../../content/exchange-format.js';
import { createDieGeometry } from './geometry.js';
import { DiceTextureAtlas } from './texture-atlas.js';

const FONT_OPTIONS = Object.freeze([
  { label: '系统无衬线', value: DEFAULT_DICE_FONT },
  { label: '古典衬线 (Georgia)', value: 'Georgia, "Times New Roman", serif' },
  { label: '等宽机械 (Consolas)', value: 'Consolas, "Courier New", monospace' },
]);

const PREVIEW_DICE = Object.freeze(['d20', 'd10', 'd6', 'd12', 'd8', 'd4']);

function clonePreset(preset) {
  const source = preset || SYSTEM_DEFAULT_DICE_APPEARANCE;
  const fallback = source.proceduralFallback && typeof source.proceduralFallback === 'object' ? source.proceduralFallback : null;
  const matSrc = source.material || fallback?.material || {};
  const mat = {
    type: matSrc.type || 'stone',
    bodyColor: matSrc.bodyColor || '#1e293b',
    labelColor: matSrc.labelColor || '#f8fafc',
    edgeColor: matSrc.edgeColor || '#475569',
    roughness: Number.isFinite(Number(matSrc.roughness)) ? Number(matSrc.roughness) : 0.42,
    metalness: Number.isFinite(Number(matSrc.metalness)) ? Number(matSrc.metalness) : 0.14,
  };
  const rawFaces = source.faces || fallback?.faces;
  const faces = rawFaces && typeof rawFaces === 'object' ? structuredClone(rawFaces) : {};
  const isGlb = source.tier === 'glb' && source.models && typeof source.models === 'object';
  return {
    id: source.id || 'custom-local',
    name: source.name || '自定义骰子',
    tier: isGlb ? 'glb' : 'procedural',
    ...(isGlb ? { packId: source.packId || '', models: structuredClone(source.models) } : {}),
    material: mat,
    font: source.font || fallback?.font || DEFAULT_DICE_FONT,
    faces,
    proceduralFallback: {
      material: { ...mat },
      font: source.font || fallback?.font || DEFAULT_DICE_FONT,
      faces: structuredClone(faces),
    },
  };
}

function buildInlineStyles() {
  return `
.dice3d-editor-backdrop {
  position: fixed; inset: 0; z-index: 1400;
  background: rgba(2, 6, 23, 0.72); backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center; padding: 16px;
}
.dice3d-editor-card {
  width: min(760px, 96vw); max-height: 90vh; overflow-y: auto;
  background: var(--bg-panel, #0f172a); color: var(--text-primary, #f8fafc);
  border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 14px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55); padding: 16px 18px;
  display: flex; flex-direction: column; gap: 12px; font-size: 13px;
}
.dice3d-editor-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dice3d-editor-head h3 { margin: 0; font-size: 15px; }
.dice3d-editor-grid { display: grid; grid-template-columns: 220px 1fr; gap: 14px; align-items: start; }
@media (max-width: 680px) { .dice3d-editor-grid { grid-template-columns: 1fr; } }
.dice3d-preview-box {
  background: radial-gradient(circle at 50% 45%, rgba(56, 189, 248, 0.16), rgba(15, 23, 42, 0.92));
  border: 1px solid rgba(148, 163, 184, 0.24); border-radius: 12px; padding: 10px;
  display: flex; flex-direction: column; align-items: center; gap: 8px;
}
.dice3d-preview-canvas { width: 196px; height: 196px; display: block; border-radius: 8px; }
.dice3d-preset-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.dice3d-preset-chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px;
  border-radius: 8px; border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(30, 41, 59, 0.75); color: inherit; cursor: pointer; font-size: 12px;
}
.dice3d-preset-chip.is-active { border-color: #38bdf8; background: rgba(14, 165, 233, 0.2); }
.dice3d-swatch { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.4); }
.dice3d-form-rows { display: flex; flex-direction: column; gap: 8px; }
.dice3d-form-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.dice3d-form-row label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
.dice3d-form-row input[type="text"], .dice3d-form-row select {
  background: rgba(15, 23, 42, 0.85); color: inherit;
  border: 1px solid rgba(148, 163, 184, 0.3); border-radius: 6px; padding: 4px 8px; font-size: 12px;
}
.dice3d-editor-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; border-top: 1px solid rgba(148, 163, 184, 0.18); }
.dice3d-editor-status { font-size: 12px; color: #94a3b8; min-height: 18px; }
.dice3d-editor-btn {
  padding: 5px 11px; border-radius: 7px; border: 1px solid rgba(148, 163, 184, 0.32);
  background: rgba(30, 41, 59, 0.85); color: inherit; cursor: pointer; font-size: 12px;
}
.dice3d-editor-btn.is-primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
`;
}

/**
 * 打开 3D 骰子 L1 外观捏脸编辑器弹窗（随 dice-3d-engine 异步分包加载，不进首屏）。
 */
export function openDiceAppearanceEditor({
  documentNode = document,
  container = null,
  currentPref = {},
  onApply = null,
} = {}) {
  const host = container || documentNode.body;
  if (!host) return () => {};

  const win = documentNode.defaultView || globalThis;
  const styleId = 'rpgmap-dice3d-editor-style';
  if (!documentNode.getElementById(styleId)) {
    const styleEl = documentNode.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent = buildInlineStyles();
    (documentNode.head || host).append(styleEl);
  }

  const builtins = listBuiltinDicePresets();
  const initialBase = currentPref?.customPreset
    || getBuiltinDicePreset(currentPref?.presetId)
    || SYSTEM_DEFAULT_DICE_APPEARANCE;
  let draft = clonePreset(initialBase);
  let selectedPresetId = currentPref?.customPreset ? '' : (currentPref?.presetId || 'classic-slate');
  let overrideOthers = Boolean(currentPref?.overrideOthers);
  let previewDieType = 'd20';

  const backdrop = documentNode.createElement('div');
  backdrop.className = 'dice3d-editor-backdrop';
  backdrop.dataset.dice3dEditor = 'true';
  backdrop.innerHTML = `
    <div class="dice3d-editor-card" role="dialog" aria-label="3D 骰子外观设置">
      <div class="dice3d-editor-head">
        <h3>3D 骰子外观设置（L1 自定义）</h3>
        <button type="button" class="dice3d-editor-btn" data-editor-close>关闭</button>
      </div>
      <div class="dice3d-preset-chips" data-preset-chips></div>
      <div class="dice3d-editor-grid">
        <div class="dice3d-preview-box">
          <canvas class="dice3d-preview-canvas" width="196" height="196" data-preview-canvas></canvas>
          <select data-preview-die>
            ${PREVIEW_DICE.map(d => `<option value="${d}">${d.toUpperCase()} 预览</option>`).join('')}
          </select>
        </div>
        <div class="dice3d-form-rows">
          <div class="dice3d-form-row">
            <label>预设名 <input type="text" data-field="name" maxlength="32" /></label>
            <label>材质
              <select data-field="type">
                ${DICE_MATERIAL_TYPES.map(t => `<option value="${t}">${t}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="dice3d-form-row">
            <label>骰体色 <input type="color" data-field="bodyColor" /></label>
            <label>数字色 <input type="color" data-field="labelColor" /></label>
            <label>棱边色 <input type="color" data-field="edgeColor" /></label>
          </div>
          <div class="dice3d-form-row">
            <label>粗糙度 <input type="range" min="0" max="1" step="0.02" data-field="roughness" /><span data-roughness-val></span></label>
            <label>金属度 <input type="range" min="0" max="1" step="0.02" data-field="metalness" /><span data-metalness-val></span></label>
          </div>
          <div class="dice3d-form-row">
            <label>字体
              <select data-field="font">
                ${FONT_OPTIONS.map(f => `<option value="${f.value.replace(/"/g, '&quot;')}">${f.label}</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="dice3d-form-row">
            <label>d20 最大面(20)符号 <input type="text" data-face="d20:20" maxlength="8" placeholder="如 ★" style="width:72px" /></label>
            <label>d20 最小面(1)符号 <input type="text" data-face="d20:1" maxlength="8" placeholder="如 ☠" style="width:72px" /></label>
          </div>
          <div class="dice3d-form-row">
            <label><input type="checkbox" data-override-others /> <span>覆盖他人皮肤（他人掷骰也使用我的本机配色）</span></label>
          </div>
        </div>
      </div>
      <div class="dice3d-editor-status" data-editor-status></div>
      <div class="dice3d-editor-foot">
        <div class="dice3d-form-row">
          <button type="button" class="dice3d-editor-btn" data-export-json>导出预设 JSON</button>
          <button type="button" class="dice3d-editor-btn" data-import-json>导入预设 JSON</button>
          <button type="button" class="dice3d-editor-btn" data-import-glb-pack>导入 .glb 骰子包</button>
          <input type="file" accept="application/json,.json" hidden data-import-file />
          <input type="file" accept=".json,.glb,.png,.jpg,.jpeg,.webp" multiple hidden data-import-glb-files />
        </div>
        <div class="dice3d-form-row">
          <button type="button" class="dice3d-editor-btn" data-reset-default>恢复系统默认</button>
          <button type="button" class="dice3d-editor-btn is-primary" data-apply-preset>应用并保存</button>
        </div>
      </div>
    </div>
  `;
  host.append(backdrop);

  const chipsWrap = backdrop.querySelector('[data-preset-chips]');
  const statusEl = backdrop.querySelector('[data-editor-status]');
  const previewCanvas = backdrop.querySelector('[data-preview-canvas]');
  const previewDieSel = backdrop.querySelector('[data-preview-die]');
  const overrideInput = backdrop.querySelector('[data-override-others]');
  const importFileInput = backdrop.querySelector('[data-import-file]');
  const roughnessVal = backdrop.querySelector('[data-roughness-val]');
  const metalnessVal = backdrop.querySelector('[data-metalness-val]');

  const setStatus = msg => {
    if (statusEl) statusEl.textContent = msg || '';
  };

  // 小窗实时 3D 预览
  let previewRenderer = null;
  let previewScene = null;
  let previewCamera = null;
  let previewMesh = null;
  let previewAtlas = null;
  let previewGeo = null;
  let previewRaf = 0;

  function disposePreviewMesh() {
    if (previewMesh && previewScene) {
      previewScene.remove(previewMesh);
      const mats = Array.isArray(previewMesh.material) ? previewMesh.material : [previewMesh.material];
      for (const m of mats) m?.dispose?.();
      previewMesh = null;
    }
    previewGeo?.dispose?.();
    previewGeo = null;
  }

  function rebuildPreviewMesh() {
    if (!previewScene || !previewAtlas) return;
    disposePreviewMesh();
    previewGeo = createDieGeometry(previewDieType);
    const faceCount = previewGeo.groups?.length || 20;
    const identityRemap = Array.from({ length: faceCount }, (_, i) => i);
    const mats = previewAtlas.createMaterialsForDie(previewDieType, identityRemap, {
      appearance: draft,
    });
    previewMesh = new Mesh(previewGeo, mats);
    previewScene.add(previewMesh);
  }

  try {
    previewRenderer = new WebGLRenderer({ canvas: previewCanvas, alpha: true, antialias: true });
    previewRenderer.setClearColor(0x000000, 0);
    previewRenderer.setSize(196, 196, false);
    previewScene = new Scene();
    previewCamera = new PerspectiveCamera(36, 1, 0.5, 40);
    previewCamera.position.set(0, 1.4, 3.6);
    previewCamera.lookAt(0, 0, 0);
    previewScene.add(new AmbientLight(0xffffff, 1.4));
    const light = new DirectionalLight(0xfffbeb, 1.8);
    light.position.set(4, 6, 5);
    previewScene.add(light);
    previewAtlas = new DiceTextureAtlas();
    rebuildPreviewMesh();
    const tick = () => {
      if (!previewRenderer) return;
      if (previewMesh) {
        previewMesh.rotation.y += 0.012;
        previewMesh.rotation.x += 0.006;
      }
      previewRenderer.render(previewScene, previewCamera);
      previewRaf = win.requestAnimationFrame(tick);
    };
    previewRaf = win.requestAnimationFrame(tick);
  } catch {
    setStatus('当前环境不支持 WebGL 预览，仍可正常配置并保存预设');
  }

  function syncFormFromDraft() {
    const setVal = (sel, val) => {
      const el = backdrop.querySelector(sel);
      if (el) el.value = val;
    };
    setVal('[data-field="name"]', draft.name);
    setVal('[data-field="type"]', draft.material.type);
    setVal('[data-field="bodyColor"]', draft.material.bodyColor);
    setVal('[data-field="labelColor"]', draft.material.labelColor);
    setVal('[data-field="edgeColor"]', draft.material.edgeColor);
    setVal('[data-field="roughness"]', String(draft.material.roughness));
    setVal('[data-field="metalness"]', String(draft.material.metalness));
    setVal('[data-field="font"]', draft.font);
    setVal('[data-face="d20:20"]', draft.faces?.d20?.['20']?.text || '');
    setVal('[data-face="d20:1"]', draft.faces?.d20?.['1']?.text || '');
    if (roughnessVal) roughnessVal.textContent = draft.material.roughness.toFixed(2);
    if (metalnessVal) metalnessVal.textContent = draft.material.metalness.toFixed(2);
    if (overrideInput) overrideInput.checked = overrideOthers;
    renderPresetChips();
  }

  function renderPresetChips() {
    if (!chipsWrap) return;
    chipsWrap.innerHTML = '';
    for (const preset of builtins) {
      const btn = documentNode.createElement('button');
      btn.type = 'button';
      btn.className = `dice3d-preset-chip${selectedPresetId === preset.id ? ' is-active' : ''}`;
      btn.innerHTML = `<span class="dice3d-swatch" style="background:${preset.material.bodyColor};border-color:${preset.material.edgeColor}"></span><span>${preset.name}</span>`;
      btn.addEventListener('click', () => {
        selectedPresetId = preset.id;
        draft = clonePreset(preset);
        syncFormFromDraft();
        rebuildPreviewMesh();
        setStatus(`已切换内置皮肤：${preset.name}`);
      });
      chipsWrap.append(btn);
    }
  }

  function syncDraftFromForm() {
    selectedPresetId = '';
    draft.id = draft.id && !getBuiltinDicePreset(draft.id) ? draft.id : 'custom-local';
    draft.name = backdrop.querySelector('[data-field="name"]')?.value?.trim() || '自定义骰子';
    draft.material.type = backdrop.querySelector('[data-field="type"]')?.value || 'stone';
    draft.material.bodyColor = backdrop.querySelector('[data-field="bodyColor"]')?.value || '#1e293b';
    draft.material.labelColor = backdrop.querySelector('[data-field="labelColor"]')?.value || '#f8fafc';
    draft.material.edgeColor = backdrop.querySelector('[data-field="edgeColor"]')?.value || '#475569';
    draft.material.roughness = Number(backdrop.querySelector('[data-field="roughness"]')?.value ?? 0.42);
    draft.material.metalness = Number(backdrop.querySelector('[data-field="metalness"]')?.value ?? 0.14);
    draft.font = backdrop.querySelector('[data-field="font"]')?.value || DEFAULT_DICE_FONT;
    const face20 = backdrop.querySelector('[data-face="d20:20"]')?.value?.trim() || '';
    const face1 = backdrop.querySelector('[data-face="d20:1"]')?.value?.trim() || '';
    draft.faces = {};
    if (face20 || face1) {
      draft.faces.d20 = {};
      if (face20) draft.faces.d20['20'] = { text: face20 };
      if (face1) draft.faces.d20['1'] = { text: face1 };
    }
    draft.proceduralFallback = {
      material: { ...draft.material },
      font: draft.font,
      faces: structuredClone(draft.faces),
    };
    if (roughnessVal) roughnessVal.textContent = draft.material.roughness.toFixed(2);
    if (metalnessVal) metalnessVal.textContent = draft.material.metalness.toFixed(2);
    renderPresetChips();
    rebuildPreviewMesh();
  }

  backdrop.querySelectorAll('[data-field], [data-face]').forEach(el => {
    el.addEventListener('input', syncDraftFromForm);
    el.addEventListener('change', syncDraftFromForm);
  });
  overrideInput?.addEventListener('change', () => {
    overrideOthers = Boolean(overrideInput.checked);
  });
  previewDieSel?.addEventListener('change', () => {
    previewDieType = previewDieSel.value || 'd20';
    rebuildPreviewMesh();
  });

  backdrop.querySelector('[data-export-json]')?.addEventListener('click', () => {
    try {
      const envelope = exportDicePresetJson(draft);
      const jsonText = JSON.stringify(envelope, null, 2);
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = documentNode.createElement('a');
      a.href = url;
      a.download = `${draft.id || 'dice-preset'}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`已导出预设 JSON（${draft.name}）`);
    } catch (error) {
      setStatus(`导出失败：${error?.message || error}`);
    }
  });

  backdrop.querySelector('[data-import-json]')?.addEventListener('click', () => {
    importFileInput?.click();
  });

  importFileInput?.addEventListener('change', async () => {
    const file = importFileInput.files?.[0];
    importFileInput.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseDicePresetJson(text);
      if (!parsed.ok) {
        setStatus(`导入失败：${parsed.error}`);
        return;
      }
      draft = clonePreset(parsed.preset);
      selectedPresetId = getBuiltinDicePreset(draft.id) ? draft.id : '';
      syncFormFromDraft();
      rebuildPreviewMesh();
      setStatus(`已导入预设「${draft.name}」，点击「应用并保存」生效`);
    } catch (error) {
      setStatus(`读取文件失败：${error?.message || error}`);
    }
  });

  const importGlbInput = backdrop.querySelector('[data-import-glb-files]');

  backdrop.querySelector('[data-import-glb-pack]')?.addEventListener('click', () => {
    importGlbInput?.click();
  });

  importGlbInput?.addEventListener('change', async () => {
    const fileList = Array.from(importGlbInput.files || []);
    importGlbInput.value = '';
    if (!fileList.length) return;
    try {
      const manifestFile = fileList.find(f => f.name.toLowerCase() === 'manifest.json');
      if (!manifestFile) {
        setStatus('请同时选中 manifest.json 与对应的 .glb 模型文件');
        return;
      }
      const manifest = JSON.parse(await manifestFile.text());
      const files = {};
      for (const file of fileList) {
        if (file === manifestFile) continue;
        if (file.name.toLowerCase().endsWith('.glb') && file.size > 2 * 1024 * 1024) {
          setStatus(`导入失败：${file.name} 体积超过 2 MB 上限`);
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        }
        files[file.name] = btoa(binary);
      }
      const res = await fetch('/api/dice-packs/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manifest, files }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setStatus(`导入失败：${data?.message || data?.error || `HTTP ${res.status}`}`);
        return;
      }
      const pack = data.pack;
      const firstPreset = Array.isArray(pack?.presets) ? pack.presets[0] : null;
      if (firstPreset) {
        const models = {};
        for (const [dieType, spec] of Object.entries(firstPreset.models || {})) {
          models[dieType] = {
            ...spec,
            url: `${pack.assetBaseUrl}${spec.file}`,
          };
        }
        const fallback = firstPreset.proceduralFallback || draft;
        draft = {
          ...clonePreset(fallback),
          id: firstPreset.id || `${pack.packId}-preset`,
          name: firstPreset.name || pack.name || '自定义 .glb 骰子',
          tier: 'glb',
          packId: pack.packId,
          models,
          proceduralFallback: clonePreset(fallback),
        };
        selectedPresetId = '';
        syncFormFromDraft();
        rebuildPreviewMesh();
      }
      setStatus(`已导入 .glb 骰子包「${pack?.name || pack?.packId}」，点击「应用并保存」生效`);
    } catch (error) {
      setStatus(`导入 .glb 骰子包失败：${error?.message || error}`);
    }
  });

  backdrop.querySelector('[data-reset-default]')?.addEventListener('click', () => {
    selectedPresetId = 'classic-slate';
    draft = clonePreset(SYSTEM_DEFAULT_DICE_APPEARANCE);
    overrideOthers = false;
    syncFormFromDraft();
    rebuildPreviewMesh();
    setStatus('已恢复系统默认外观（经典石板）');
  });

  function close() {
    if (previewRaf) {
      win.cancelAnimationFrame?.(previewRaf);
      previewRaf = 0;
    }
    disposePreviewMesh();
    previewAtlas?.dispose?.();
    previewRenderer?.dispose?.();
    previewRenderer = null;
    backdrop.remove();
  }

  backdrop.querySelector('[data-apply-preset]')?.addEventListener('click', () => {
    const nextPref = selectedPresetId
      ? { presetId: selectedPresetId, customPreset: null, overrideOthers }
      : { presetId: '', customPreset: clonePreset(draft), overrideOthers };
    onApply?.(nextPref);
    close();
  });

  backdrop.querySelector('[data-editor-close]')?.addEventListener('click', close);
  backdrop.addEventListener('click', event => {
    if (event.target === backdrop) close();
  });

  syncFormFromDraft();
  return close;
}
