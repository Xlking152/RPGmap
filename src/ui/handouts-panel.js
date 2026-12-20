/**
 * Pure permission filter + compact modal panel for room Handouts.
 * Supports `all`, `selected` (recipientIds), and `gm` visibility tiers.
 */
export function filterHandoutsForViewer(handouts = [], { isGm = false, playerId = null } = {}) {
  const list = Array.isArray(handouts) ? handouts : [];
  if (isGm) return list.slice();
  const pid = String(playerId || '').trim();
  return list.filter(h => {
    const vis = String(h?.visibility || 'gm');
    if (vis === 'all') return true;
    if (vis === 'selected') {
      return pid && Array.isArray(h?.recipientIds) && h.recipientIds.map(String).includes(pid);
    }
    return false;
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function createHandoutsPanel({ documentNode = globalThis.document } = {}) {
  if (!documentNode?.body) return { show() {}, close() {}, destroy() {} };

  const root = documentNode.createElement('div');
  root.className = 'rpg-handout-modal';
  root.hidden = true;
  root.style.cssText = 'position:fixed;inset:0;z-index:990;display:grid;place-items:center;background:rgba(2,6,23,0.68);padding:16px;';
  documentNode.body.appendChild(root);

  const close = () => { root.hidden = true; root.style.display = 'none'; };

  const show = handout => {
    if (!handout) return;
    const img = typeof handout.imageUrl === 'string' && handout.imageUrl.trim()
      ? `<img src="${escapeHtml(handout.imageUrl)}" alt="" style="max-width:100%;max-height:52vh;border-radius:8px;margin-bottom:10px;">`
      : '';
    root.innerHTML = `<div style="width:min(560px,92vw);max-height:82vh;overflow:auto;padding:18px;border-radius:14px;background:rgba(15,23,42,0.96);border:1px solid rgba(148,163,184,0.3);backdrop-filter:blur(12px);color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.68);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <h3 style="margin:0;font-size:16px;color:#f8fafc;">${escapeHtml(handout.title || '讲义')}</h3>
        <button type="button" data-handout-close style="padding:4px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.35);background:rgba(30,41,59,0.94);color:#f1f5f9;font-size:12px;cursor:pointer;">关闭</button>
      </div>
      ${img}
      <div style="white-space:pre-wrap;line-height:1.6;font-size:13px;color:#cbd5e1;">${escapeHtml(handout.content || '')}</div>
    </div>`;
    root.hidden = false;
    root.style.display = 'grid';
  };

  const onClick = event => {
    if (event.target === root || event.target?.closest?.('[data-handout-close]')) close();
  };
  root.addEventListener('click', onClick);
  root.style.display = 'none';

  return {
    show,
    close,
    destroy() { root.removeEventListener('click', onClick); root.remove(); },
  };
}
