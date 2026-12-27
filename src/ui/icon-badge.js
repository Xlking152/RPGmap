import { resolveIconSpec, renderBuiltinIconSvg } from './icon-catalog.js';
import { ruleIconUrl } from './rule-icon-url.js';
export { ruleIconUrl };
import { spellGlyph } from './spell-glyphs.js';

const BADGE_STYLE_ID = 'rpgmap-icon-badge-style';

const ICON_BADGE_CSS = `
.rpg-slot {
  --slot-size: 36px;
  --slot-bg: #1f2830;
  --slot-border: #6c7c89;
  --slot-fg: #e2e9ef;
  --slot-glow: rgba(108, 124, 137, 0.28);
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--slot-size);
  height: var(--slot-size);
  min-width: var(--slot-size);
  min-height: var(--slot-size);
  border-radius: 7px;
  background: radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.14), transparent 62%), var(--slot-bg);
  color: var(--slot-fg);
  box-sizing: border-box;
  overflow: hidden;
  user-select: none;
  flex-shrink: 0;
  transition: transform 0.12s ease, filter 0.14s ease, box-shadow 0.16s ease;
}
.rpg-slot--interactive { cursor: pointer; }
.rpg-slot--interactive:hover { filter: brightness(1.12); box-shadow: 0 0 0 1px var(--slot-border), 0 0 10px var(--slot-glow); }
.rpg-slot--interactive:active { transform: scale(0.95); }
.rpg-slot-core { position: relative; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; overflow: hidden; border-radius: inherit; }
.rpg-slot-img { position: relative; z-index: 1; width: 100%; height: 100%; object-fit: cover; display: block; }
.rpg-slot-fallback { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; color: var(--slot-fg); }
.rpg-slot-core.has-img .rpg-slot-fallback { display: none; }
.rpg-slot-core.is-fallback .rpg-slot-img { display: none; }
.rpg-slot-core.is-fallback .rpg-slot-fallback { display: flex; }
.rpg-slot-vignette { position: absolute; inset: 0; z-index: 2; pointer-events: none; background: radial-gradient(circle at center, transparent 48%, rgba(8, 12, 16, 0.56) 100%); }
.rpg-slot-frame { position: absolute; inset: 0; z-index: 3; border-radius: inherit; pointer-events: none; border: 1.5px solid var(--slot-border); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -2px 5px rgba(0, 0, 0, 0.35); }
.rpg-slot--buff .rpg-slot-frame { border-color: #3fbf7f; box-shadow: inset 0 0 0 1px rgba(63, 191, 127, 0.35), 0 0 6px rgba(63, 191, 127, 0.28); }
.rpg-slot--debuff .rpg-slot-frame { border-color: #d64f4f; box-shadow: inset 0 0 0 1px rgba(214, 79, 79, 0.38), 0 0 6px rgba(214, 79, 79, 0.28); }
.rpg-slot--aura-active .rpg-slot-frame { border-color: #e8b948; box-shadow: inset 0 0 8px rgba(232, 185, 72, 0.45), 0 0 10px rgba(232, 185, 72, 0.55); }
.rpg-slot--disabled { filter: grayscale(0.75) brightness(0.72); opacity: 0.72; }
.rpg-slot-corner { position: absolute; z-index: 4; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 3px; font-size: 9px; font-weight: 800; line-height: 14px; letter-spacing: -0.02em; color: #fff; background: rgba(12, 16, 20, 0.82); border: 1px solid rgba(255, 255, 255, 0.22); pointer-events: none; white-space: nowrap; }
.rpg-slot-corner--tl { top: 2px; left: 2px; }
.rpg-slot-corner--tr { top: 2px; right: 2px; }
.rpg-slot-corner--br { bottom: 2px; right: 2px; }
.rpg-slot--micro { border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.42); background: var(--slot-bg); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
.rpg-slot--micro .rpg-slot-vignette, .rpg-slot--micro .rpg-slot-frame, .rpg-slot--micro .rpg-slot-corner { display: none; }
.rpg-slot--micro .rpg-builtin-svg { width: 72%; height: 72%; }
@media (prefers-reduced-motion: reduce) { .rpg-slot, .rpg-slot--interactive:hover, .rpg-slot--interactive:active { transition: none; transform: none; } }
`;

export function installIconBadgeStyles(documentNode = globalThis.document) {
  if (!documentNode?.head || documentNode.getElementById?.(BADGE_STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = BADGE_STYLE_ID;
  style.textContent = ICON_BADGE_CSS;
  documentNode.head.append(style);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

let cachedActivePackIndex = null;
const iconScopes = new WeakMap();
export const currentIconScope = documentNode => iconScopes.get(documentNode);
export function bindRuleIcons(documentNode, ruleset) {
  const scope = new AbortController();
  iconScopes.get(documentNode)?.close();
  const close = () => {
    if (scope.signal.aborted) return;
    scope.abort();
    iconScopes.delete(documentNode);
    cachedActivePackIndex = null;
  };
  iconScopes.set(documentNode, { ruleset, signal: scope.signal, close });
  return close;
}

/**
 * 可选：同步当前已启用的外置图标主题包索引，供所有 renderIconBadge 调用共享。
 */
export function setGlobalActiveIconPackIndex(packIndex) {
  cachedActivePackIndex = packIndex || null;
}

export function getGlobalActiveIconPackIndex() {
  return cachedActivePackIndex;
}

const VALID_VARIANTS = new Set(['action', 'buff', 'debuff', 'aura-active', 'disabled']);

/**
 * 尺寸感知三层技能槽渲染函数：
 * - size <= 20：自动启用 .rpg-slot--micro（强制高对比度内置矢量剪影 + 语义底色，避免微缩糊图）
 * - size >= 28（或 > 20）：完整三层质感槽位（画芯层 + 语义边框与状态层 + 可选四角插槽）
 */
export function renderIconBadge(entryOrSpec, options = {}) {
  if (globalThis.document?.head) installIconBadgeStyles(globalThis.document);

  const {
    size = 36,
    variant = 'action',
    activePackIndex = cachedActivePackIndex,
    overlays = null,
    className = '',
    title = '',
    interactive = false,
    tone = '',
    attrs = '',
  } = options;

  const numSize = Math.max(12, Math.min(96, Math.round(Number(size) || 36)));
  const ruleset = options.ruleset || currentIconScope(globalThis.document)?.ruleset;
  let url = ruleIconUrl(ruleset, entryOrSpec?.icon ?? entryOrSpec);
  const isMicro = numSize <= 20 && !url;
  const fallback = entryOrSpec && typeof entryOrSpec === 'object' && entryOrSpec.palette && entryOrSpec.fallbackBuiltinId
    ? entryOrSpec
    : resolveIconSpec(entryOrSpec, activePackIndex, {
      ...(tone ? { tone } : {}),
      ...(isMicro ? { forceBuiltin: true } : {}),
    });

  if (!url && !isMicro && fallback.source !== 'pack' && entryOrSpec?.id &&
      (!entryOrSpec.icon || /^sem:/.test(entryOrSpec.icon))) {
    const item = entryOrSpec;
    const ref = ruleset?.catalogue?.compendium?.actionIcon?.(item);
    if (ref) url = ruleIconUrl(ruleset, ref);
    else if (['feature','features','feat','trait','classFeature','background','bloodline'].includes(item.category)) {
      url = ruleIconUrl(ruleset, 'icon.features.' + item.id) ||
        (item.ruleId ? ruleIconUrl(ruleset,'icon.features.' + item.ruleId) : '');
    } else if (item.category==='classes') url = ruleIconUrl(ruleset,'icon.classes.' + (item.classPackId || item.id));
    else if (['items','weapon','gear','armor','magic','consumable','ammo'].includes(item.category)) {
      url = ruleIconUrl(ruleset,'icon.items.' + item.id);
    } else if (['attack','ability','spell','actions','spells'].includes(item.category) &&
        (!item.icon || !ruleset?.catalogue?.compendium?.actionIcon)) {
      const spell = item.category==='spell' || item.category==='spells';
      url = (spell && ruleIconUrl(ruleset,'icon.spells.' + item.id)) || ruleIconUrl(ruleset,'icon.actions.' + item.id);
    } else if (item.category==='statuses') url = ruleIconUrl(ruleset,'icon.statuses.' + item.id);
  }
  const spec = url ? { ...fallback, source: 'pack', url } : fallback;
  const palette = spec.palette || {};
  const styleVars = `--slot-size:${numSize}px;--slot-bg:${escapeHtml(palette.bg || '#1f2830')};--slot-border:${escapeHtml(palette.border || '#6c7c89')};--slot-fg:${escapeHtml(palette.fg || '#e2e9ef')};--slot-glow:${escapeHtml(palette.glow || 'rgba(108,124,137,0.28)')};`;
  const safeVariant = VALID_VARIANTS.has(variant) ? variant : 'action';
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  const extraClass = className ? ` ${escapeHtml(className)}` : '';
  const extraAttrs = attrs ? ` ${attrs}` : '';
  const glyph = spec.source !== 'pack' && spec.protocol !== 'builtin' && spellGlyph(entryOrSpec, numSize, ruleset);
  if (glyph && !overlays) return `<span class="rpg-slot rpg-slot--${safeVariant}${extraClass}" style="${styleVars}" data-icon-source="builtin" data-icon-tone="${escapeHtml(spec.tone)}"${titleAttr}${extraAttrs}>${glyph}</span>`;

  if (isMicro) {
    const iconSvg = renderBuiltinIconSvg(spec.fallbackBuiltinId || spec.builtinId || 'circle-dot', {
      size: Math.max(10, Math.round(numSize * 0.72)),
      strokeWidth: 2.2,
    });
    return `<span class="rpg-slot rpg-slot--micro rpg-slot--${safeVariant}${extraClass}" style="${styleVars}" data-icon-source="builtin" data-icon-tone="${escapeHtml(spec.tone || 'neutral')}"${titleAttr}${extraAttrs}>${iconSvg}</span>`;
  }

  const iconSize = Math.max(14, Math.round(numSize * 0.56));
  const fallbackSvg = renderBuiltinIconSvg(spec.fallbackBuiltinId || spec.builtinId || 'circle-dot', {
    size: iconSize,
    strokeWidth: 1.85,
  });

  const useImage = spec.source === 'pack' && Boolean(spec.url);
  const coreInner = useImage
    ? `<img class="rpg-slot-img" src="${escapeHtml(spec.url)}" alt="" loading="lazy" decoding="async" onerror="this.parentElement.classList.remove('has-img');this.parentElement.classList.add('is-fallback');this.remove();" /><span class="rpg-slot-fallback" aria-hidden="true">${fallbackSvg}</span>`
    : `<span class="rpg-slot-fallback" aria-hidden="true">${fallbackSvg}</span>`;

  let cornersHtml = '';
  if (overlays && typeof overlays === 'object') {
    if (overlays.topLeft !== undefined && overlays.topLeft !== null && overlays.topLeft !== '') {
      cornersHtml += `<span class="rpg-slot-corner rpg-slot-corner--tl">${escapeHtml(overlays.topLeft)}</span>`;
    }
    if (overlays.topRight !== undefined && overlays.topRight !== null && overlays.topRight !== '') {
      cornersHtml += `<span class="rpg-slot-corner rpg-slot-corner--tr">${escapeHtml(overlays.topRight)}</span>`;
    }
    if (overlays.bottomRight !== undefined && overlays.bottomRight !== null && overlays.bottomRight !== '') {
      cornersHtml += `<span class="rpg-slot-corner rpg-slot-corner--br">${escapeHtml(overlays.bottomRight)}</span>`;
    }
  }

  const interactiveClass = interactive ? ' rpg-slot--interactive' : '';
  return `<span class="rpg-slot rpg-slot--${safeVariant}${interactiveClass}${extraClass}" style="${styleVars}" data-icon-source="${escapeHtml(useImage ? 'pack' : 'builtin')}" data-icon-tone="${escapeHtml(spec.tone || 'neutral')}"${spec.semanticKey ? ` data-icon-sem="${escapeHtml(spec.semanticKey)}"` : ''}${titleAttr}${extraAttrs}><span class="rpg-slot-core${useImage ? ' has-img' : ' is-fallback'}">${coreInner}<span class="rpg-slot-vignette" aria-hidden="true"></span></span><span class="rpg-slot-frame" aria-hidden="true"></span>${cornersHtml}</span>`;
}
