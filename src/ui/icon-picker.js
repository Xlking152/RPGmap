import {
  ICON_TONES,
  ICON_TONE_PALETTE,
  SEMANTIC_DOMAINS,
  SEMANTIC_ICON_MAP,
  buildActivePackIndex,
  listBuiltinIcons,
  resolveIconSpec,
} from './icon-catalog.js';
import { iconCaptions } from './compendium/icon-captions.js';
import { currentIconScope, renderIconBadge, ruleIconUrl, setGlobalActiveIconPackIndex } from './icon-badge.js';

const PICKER_STYLE_ID = 'rpgmap-icon-picker-style';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

function installPickerStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(PICKER_STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = PICKER_STYLE_ID;
  style.textContent = `
    .rpg-ip-backdrop {
      position: fixed;
      inset: 0;
      z-index: 5200;
      display: grid;
      place-items: center;
      padding: 16px;
      background: rgba(14, 19, 24, 0.56);
    }
    .rpg-ip-dialog {
      width: min(760px, 96vw);
      max-height: min(640px, 90vh);
      display: flex;
      flex-direction: column;
      background: var(--ui-surface, #fff);
      color: var(--ui-ink, #222c33);
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: 10px;
      box-shadow: 0 20px 54px rgba(0, 0, 0, 0.34);
      overflow: hidden;
      font-family: var(--ui-font, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif);
    }
    .rpg-ip-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 11px 14px;
      background: var(--ui-surface-alt, #f5f7f9);
      border-bottom: 1px solid var(--ui-line, #dce3e8);
    }
    .rpg-ip-head h3 { margin: 0; font-size: 15px; font-weight: 700; }
    .rpg-ip-controls {
      display: grid;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--ui-line, #dce3e8);
    }
    .rpg-ip-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .rpg-ip-input, .rpg-ip-select {
      height: 30px;
      padding: 0 8px;
      border: 1px solid var(--ui-line-strong, #c5cfd7);
      border-radius: 6px;
      background: var(--ui-surface, #fff);
      color: var(--ui-ink, #222c33);
      font: inherit;
      font-size: 12px;
    }
    .rpg-ip-input { flex: 1; min-width: 160px; }
    .rpg-ip-pills {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .rpg-ip-pill {
      height: 24px;
      padding: 0 9px;
      font: inherit;
      font-size: 11px;
      font-weight: 600;
      border-radius: 999px;
      border: 1px solid var(--ui-line, #dce3e8);
      background: var(--ui-surface-alt, #f5f7f9);
      color: var(--ui-muted, #64717e);
      cursor: pointer;
    }
    .rpg-ip-pill.active {
      background: var(--ui-accent, #087e85);
      border-color: var(--ui-accent, #087e85);
      color: #fff;
    }
    .rpg-ip-body {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 188px;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .rpg-ip-grid {
      overflow-y: auto;
      padding: 12px;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(74px, 1fr));
      gap: 8px;
      align-content: start;
    }
    .rpg-ip-cell {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      padding: 6px 4px;
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: 7px;
      background: var(--ui-surface, #fff);
      cursor: pointer;
      font: inherit;
      color: var(--ui-ink, #222c33);
    }
    .rpg-ip-cell:hover { border-color: var(--ui-accent, #087e85); }
    .rpg-ip-cell.selected {
      border-color: var(--ui-accent, #087e85);
      background: var(--ui-accent-soft, #e7f3f5);
    }
    .rpg-ip-cell-label {
      width: 100%;
      font-size: 10px;
      text-align: center;
      color: var(--ui-muted, #64717e);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .rpg-ip-side {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 12px;
      border-left: 1px solid var(--ui-line, #dce3e8);
      background: var(--ui-surface-alt, #f5f7f9);
      overflow-y: auto;
    }
    .rpg-ip-preview-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 12px 8px;
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: 8px;
      background: #171d23;
      color: #e6edf3;
    }
    .rpg-ip-preview-key {
      max-width: 100%;
      font-size: 10px;
      color: #9fb0be;
      word-break: break-all;
      text-align: center;
    }
    .rpg-ip-tones {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 5px;
    }
    .rpg-ip-tone-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      padding: 4px 2px;
      border: 1px solid var(--ui-line, #dce3e8);
      border-radius: 6px;
      background: var(--ui-surface, #fff);
      font-size: 10px;
      cursor: pointer;
    }
    .rpg-ip-tone-btn.active {
      border-color: var(--ui-accent, #087e85);
      box-shadow: 0 0 0 1px var(--ui-accent, #087e85);
      font-weight: 700;
    }
    .rpg-ip-swatch {
      width: 16px;
      height: 16px;
      border-radius: 999px;
      border: 1.5px solid transparent;
    }
    .rpg-ip-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 14px;
      border-top: 1px solid var(--ui-line, #dce3e8);
      background: var(--ui-surface-alt, #f5f7f9);
    }
    .rpg-ip-foot { flex-wrap:wrap; }
    .rpg-ip-pages { display:flex; align-items:center; gap:8px; font-size:13px; }
    .rpg-ip-pages[hidden] { display:none; }
    @media (max-width: 640px) {
      .rpg-ip-body { grid-template-columns: 1fr; }
      .rpg-ip-side { border-left: 0; border-top: 1px solid var(--ui-line, #dce3e8); }
    }
  `;
  documentNode.head.append(style);
}

async function fetchIconPacks(fetchFn, signal) {
  try {
    const res = await fetchFn('/api/icon-packs', { cache: 'no-store', signal });
    if (!res.ok) return { packs: [], activePackIds: [] };
    const data = await res.json();
    return {
      packs: Array.isArray(data.packs) ? data.packs : [],
      activePackIds: Array.isArray(data.activePackIds) ? data.activePackIds : [],
    };
  } catch {
    return { packs: [], activePackIds: [] };
  }
}

function buildCatalogCandidates({ packs, activePackIds }, ruleset, captions) {
  const activeIndex = buildActivePackIndex(packs, activePackIds);
  const files = new Map();
  for (const [id,path] of Object.entries(ruleset?.metadata?.resources || {})) {
    const existing = files.get(path);
    const info = captions[id];
    // A whole progression tree can share a crest. Avoid rebuilding the URL
    // and repeating an entire list of names for each individual grant.
    if (existing && !info) continue;
    const file = existing ? null : ruleIconUrl(ruleset,id);
    if (!existing && !file) continue;
    const search = ['规则包',id,info?.name,info?.label,info?.keywords,...(info?.aliases||[]),...(info?.related||[]).map(r=>r.name)].join(' ').toLowerCase();
    if (!existing || (info && !captions[existing.iconRef.slice(9)])) {
      files.set(path,{ iconRef:'resource:'+id,label:info?.name||id,domain:'all',tone:'neutral',source:'ruleset',search });
    } else existing.search += ' '+search;
  }
  const entries = [...files.values()];

  // Semantic domain slots (recommended default protocol sem:*)
  for (const [semKey, meta] of Object.entries(SEMANTIC_ICON_MAP)) {
    if (semKey.endsWith('.*')) continue;
    const domain = semKey.slice(4).split('.')[0] || 'spell';
    entries.push({
      iconRef: semKey,
      label: meta.label || semKey,
      domain,
      tone: meta.tone || 'neutral',
      source: 'semantic',
      search: `${semKey} ${meta.label || ''} ${meta.builtin || ''} ${domain}`.toLowerCase(),
    });
  }

  // Built-in vector icons
  for (const item of listBuiltinIcons()) {
    entries.push({
      iconRef: item.iconRef,
      label: item.label,
      domain: 'all',
      tone: 'neutral',
      source: 'builtin',
      search: `${item.iconRef} ${item.id} ${item.label}`.toLowerCase(),
    });
  }

  // External icon pack entries
  for (const pack of packs) {
    const icons = Array.isArray(pack.icons) ? pack.icons : [];
    for (const icon of icons) {
      const ref = `pack:${pack.packId}/${icon.file}`;
      const tagsText = Array.isArray(icon.tags) ? icon.tags.join(' ') : '';
      entries.push({
        iconRef: ref,
        label: icon.label || icon.id || icon.file,
        domain: icon.domain || 'all',
        tone: icon.tone || 'neutral',
        source: `pack:${pack.packId}`,
        search: `${ref} ${icon.label || ''} ${icon.id || ''} ${tagsText} ${pack.name || ''}`.toLowerCase(),
      });
    }
  }

  return { entries, activeIndex };
}

/**
 * 打开懒加载可视化图标选图器，返回 Promise<{ icon, iconTone } | null>。
 */
export async function openIconPicker({
  documentNode = globalThis.document,
  ruleset = currentIconScope(documentNode)?.ruleset,
  initialIcon = '',
  initialTone = '',
  title = '选择技能 / 物品图标',
  fetchFn = globalThis.fetch?.bind(globalThis),
  onThemeChange = null,
} = {}) {
  if (!documentNode?.body) return null;
  installPickerStyles(documentNode);

  const signal = currentIconScope(documentNode)?.signal;
  const [packState, captions] = await Promise.all([
    fetchFn ? fetchIconPacks(fetchFn, signal) : { packs: [], activePackIds: [] },
    iconCaptions(ruleset, fetchFn),
  ]);
  const pageSize = 60;
  let page = 0;
  if (signal?.aborted) return null;
  let { entries, activeIndex } = buildCatalogCandidates(packState, ruleset, captions);
  setGlobalActiveIconPackIndex(activeIndex);

  let selectedIcon = String(initialIcon || '').trim() || 'sem:spell.fire.ball';
  let selectedTone = String(initialTone || '').trim() || resolveIconSpec(selectedIcon, activeIndex).tone || 'neutral';
  let searchQuery = '';
  let sourceFilter = 'all';
  let domainFilter = 'all';

  return new Promise(resolve => {
    const backdrop = documentNode.createElement('div');
    backdrop.className = 'rpg-ip-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', title);

    const buildSourceOptions = () => {
      const opts = [
        `<option value="all"${sourceFilter === 'all' ? ' selected' : ''}>全部来源</option>`,
        `<option value="semantic"${sourceFilter === 'semantic' ? ' selected' : ''}>语义槽位 (推荐)</option>`,
        `<option value="builtin"${sourceFilter === 'builtin' ? ' selected' : ''}>内置矢量</option>`,
      ];
      if (entries.some(item => item.source === 'ruleset')) opts.push('<option value="ruleset">当前规则包</option>');
      for (const pack of packState.packs) {
        const val = `pack:${pack.packId}`;
        opts.push(`<option value="${escapeHtml(val)}"${sourceFilter === val ? ' selected' : ''}>外置包：${escapeHtml(pack.name)}</option>`);
      }
      return opts.join('');
    };

    const buildThemeOptions = () => {
      const current = packState.activePackIds[0] || '';
      const opts = [`<option value=""${!current ? ' selected' : ''}>主题包：内置矢量兜底</option>`];
      for (const pack of packState.packs) {
        opts.push(`<option value="${escapeHtml(pack.packId)}"${current === pack.packId ? ' selected' : ''}>主题包：${escapeHtml(pack.name)} (${escapeHtml(pack.version)})</option>`);
      }
      return opts.join('');
    };

    backdrop.innerHTML = `
      <div class="rpg-ip-dialog">
        <header class="rpg-ip-head">
          <h3>${escapeHtml(title)}</h3>
          <button type="button" class="small-button" data-ip-cancel>关闭</button>
        </header>
        <div class="rpg-ip-controls">
          <div class="rpg-ip-row">
            <input type="search" class="rpg-ip-input" data-ip-search placeholder="搜索中英文关键词（如 火球 / fire / 药水 / 剑）…" autocomplete="off" />
            <select class="rpg-ip-select" data-ip-source aria-label="来源筛选">${buildSourceOptions()}</select>
            <select class="rpg-ip-select" data-ip-theme aria-label="切换外置图标主题包">${buildThemeOptions()}</select>
          </div>
          <div class="rpg-ip-pills" data-ip-domains>
            <button type="button" class="rpg-ip-pill active" data-ip-domain="all">全部域</button>
            ${SEMANTIC_DOMAINS.map(d => `<button type="button" class="rpg-ip-pill" data-ip-domain="${escapeHtml(d.id)}">${escapeHtml(d.label)}</button>`).join('')}
          </div>
        </div>
        <div class="rpg-ip-body">
          <div class="rpg-ip-grid" data-ip-grid></div>
          <aside class="rpg-ip-side">
            <div class="rpg-ip-preview-box">
              <div data-ip-preview></div>
              <small class="rpg-ip-preview-key" data-ip-preview-key></small>
            </div>
            <div>
              <div style="font-size:11px;font-weight:700;margin-bottom:6px;color:var(--ui-muted,#64717e);">语义色板</div>
              <div class="rpg-ip-tones" data-ip-tones>
                ${ICON_TONES.map(tone => {
                  const pal = ICON_TONE_PALETTE[tone];
                  return `<button type="button" class="rpg-ip-tone-btn" data-ip-tone="${tone}"><span class="rpg-ip-swatch" style="background:${pal.bg};border-color:${pal.border}"></span><span>${escapeHtml(pal.label)}</span></button>`;
                }).join('')}
              </div>
            </div>
          </aside>
        </div>
        <footer class="rpg-ip-foot">
          <small style="color:var(--ui-muted,#64717e);" data-ip-count></small>
          <div class="rpg-ip-pages" data-ip-pages hidden>
            <button type="button" class="small-button" data-ip-page="-1">上一页</button>
            <span aria-live="polite" data-ip-page-label></span>
            <button type="button" class="small-button" data-ip-page="1">下一页</button>
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="small-button" data-ip-clear>清除自定义图标</button>
            <button type="button" class="small-button" data-ip-cancel>取消</button>
            <button type="button" class="small-button primary" data-ip-confirm>确认选择</button>
          </div>
        </footer>
      </div>
    `;

    documentNode.body.append(backdrop);
    const gridEl = backdrop.querySelector('[data-ip-grid]');
    const previewEl = backdrop.querySelector('[data-ip-preview]');
    const previewKeyEl = backdrop.querySelector('[data-ip-preview-key]');
    const countEl = backdrop.querySelector('[data-ip-count]');
    const searchEl = backdrop.querySelector('[data-ip-search]');
    const sourceEl = backdrop.querySelector('[data-ip-source]');
    const themeEl = backdrop.querySelector('[data-ip-theme]');

    function renderPreview() {
      previewEl.innerHTML = renderIconBadge(selectedIcon, { ruleset, activePackIndex: activeIndex, tone: selectedTone, size: 48, interactive: true });
      previewKeyEl.textContent = selectedIcon || '默认自动推导';
      backdrop.querySelectorAll('[data-ip-tone]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.ipTone === selectedTone);
      });
    }

    function renderGrid(nextPage = 0, keepScroll = false) {
      const q = searchQuery.trim().toLowerCase();
      const filtered = entries.filter(item => {
        if (sourceFilter !== 'all' && item.source !== sourceFilter) return false;
        if (domainFilter !== 'all' && item.domain !== domainFilter) return false;
        if (q && !item.search.includes(q)) return false;
        return true;
      });
      countEl.textContent = `共 ${filtered.length} 个图标`;
      const pages = Math.ceil(filtered.length / pageSize);
      page = Math.max(0,Math.min(nextPage,pages-1));
      backdrop.querySelector('[data-ip-pages]').hidden = pages<=1;
      backdrop.querySelector('[data-ip-page-label]').textContent = (page+1)+' / '+pages;
      backdrop.querySelector('[data-ip-page="-1"]').disabled = page<=0;
      backdrop.querySelector('[data-ip-page="1"]').disabled = page>=pages-1;
      if (!keepScroll) gridEl.scrollTop=0;
      if (!filtered.length) {
        gridEl.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:24px;color:var(--ui-muted,#64717e);font-size:12px;">没有匹配的图标</div>';
        return;
      }
      const file = ruleIconUrl(ruleset,selectedIcon);
      gridEl.innerHTML = filtered.slice(page*pageSize,(page+1)*pageSize).map(item => {
        const isSelected = item.iconRef === selectedIcon || (file && file===ruleIconUrl(ruleset,item.iconRef));
        return `<button type="button" class="rpg-ip-cell${isSelected ? ' selected' : ''}" data-ip-pick="${escapeHtml(item.iconRef)}" data-ip-pick-tone="${escapeHtml(item.tone)}" title="${escapeHtml(item.iconRef)}">
          ${renderIconBadge(item.iconRef, { size: 32, ruleset, activePackIndex: activeIndex, tone: item.tone })}
          <span class="rpg-ip-cell-label">${escapeHtml(item.label)}</span>
        </button>`;
      }).join('');
    }

    const close = () => cleanup(null);
    let closed = false;
    const cleanup = result => {
      closed = true;
      signal?.removeEventListener('abort', close);
      documentNode.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
      resolve(result);
    };

    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cleanup(null);
      }
    };
    signal?.addEventListener('abort', close, { once: true });
    documentNode.addEventListener('keydown', onKeyDown);

    searchEl?.addEventListener('input', () => {
      searchQuery = searchEl.value || '';
      renderGrid();
    });
    sourceEl?.addEventListener('change', () => {
      sourceFilter = sourceEl.value || 'all';
      renderGrid();
    });
    themeEl?.addEventListener('change', async () => {
      const nextId = String(themeEl.value || '').trim();
      const nextIds = nextId ? [nextId] : [];
      if (fetchFn) {
        try {
          const res = await fetchFn('/api/icon-packs/active', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activePackIds: nextIds }),
          });
          if (res.ok) {
            const data = await res.json();
            packState.activePackIds = Array.isArray(data.activePackIds) ? data.activePackIds : nextIds;
          }
        } catch {
          packState.activePackIds = nextIds;
        }
      } else {
        packState.activePackIds = nextIds;
      }
      if (closed) return;
      ({ entries, activeIndex } = buildCatalogCandidates(packState, ruleset, captions));
      setGlobalActiveIconPackIndex(activeIndex);
      onThemeChange?.(activeIndex, packState.activePackIds);
      renderGrid();
      renderPreview();
    });

    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) {
        cleanup(null);
        return;
      }
      if (event.target.closest('[data-ip-cancel]')) {
        cleanup(null);
        return;
      }
      if (event.target.closest('[data-ip-clear]')) {
        cleanup({ icon: '', iconTone: '' });
        return;
      }
      if (event.target.closest('[data-ip-confirm]')) {
        cleanup({ icon: selectedIcon, iconTone: selectedTone });
        return;
      }
      const pageBtn = event.target.closest('[data-ip-page]');
      if (pageBtn) { renderGrid(page + Number(pageBtn.dataset.ipPage)); return; }
      const domainBtn = event.target.closest('[data-ip-domain]');
      if (domainBtn) {
        domainFilter = domainBtn.dataset.ipDomain || 'all';
        backdrop.querySelectorAll('[data-ip-domain]').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.ipDomain === domainFilter);
        });
        renderGrid();
        return;
      }
      const toneBtn = event.target.closest('[data-ip-tone]');
      if (toneBtn) {
        selectedTone = toneBtn.dataset.ipTone || 'neutral';
        renderPreview();
        return;
      }
      const pickBtn = event.target.closest('[data-ip-pick]');
      if (pickBtn) {
        selectedIcon = pickBtn.dataset.ipPick || '';
        const pickTone = pickBtn.dataset.ipPickTone || '';
        if (pickTone && pickTone !== 'neutral') selectedTone = pickTone;
        renderGrid(page,true);
        renderPreview();
      }
    });

    const selected = entries.findIndex(item=>item.iconRef===initialIcon);
    renderGrid(Math.floor(Math.max(0,selected)/pageSize));
    renderPreview();
    searchEl?.focus?.();
  });
}
