import { BUILTIN_AMBIENCE_TRACKS } from './audio-engine.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function createAudioPanel({
  documentNode = globalThis.document,
  fetchFn = globalThis.fetch,
  engine = null,
  onBroadcastSync = null,
  isGm = () => true,
} = {}) {
  if (!documentNode?.body) return { open() {}, close() {}, destroy() {} };

  let activeTab = 'table';
  let packs = [];
  let smtc = { supported: false, active: false };
  const root = documentNode.createElement('div');
  root.className = 'rpg-audio-panel';
  root.hidden = true;
  root.style.cssText = 'position:fixed;right:16px;top:64px;z-index:960;width:300px;max-width:92vw;padding:12px;border-radius:12px;background:rgba(15,23,42,0.96);border:1px solid rgba(148,163,184,0.32);color:#f1f5f9;font-size:12px;box-shadow:0 12px 32px rgba(2,6,23,0.65);';
  documentNode.body.appendChild(root);

  const loadPacks = async () => {
    try {
      const resp = await fetchFn?.('/api/audio-packs');
      const data = await resp?.json?.();
      packs = Array.isArray(data?.packs) ? data.packs : [];
    } catch { packs = []; }
  };

  const loadSmtc = async () => {
    try {
      const resp = await fetchFn?.('/api/audio/smtc');
      smtc = await resp?.json?.() || { supported: false };
    } catch { smtc = { supported: false }; }
  };

  const render = () => {
    const st = engine?.getState?.() || { volume: 0.5, loop: true, paused: true, ambienceId: null, trackId: null };
    const ambHtml = BUILTIN_AMBIENCE_TRACKS.map(t => `<button type="button" class="small-button" data-audio-amb="${escapeHtml(t.id)}" style="${st.ambienceId === t.id && !st.paused ? 'border-color:#38bdf8;color:#7dd3fc;' : ''}">${escapeHtml(t.title)}</button>`).join('');
    const trackHtml = packs.flatMap(p => (p.tracks || []).map(t => `<button type="button" class="small-button" data-audio-track="${escapeHtml(t.id)}" data-audio-url="${escapeHtml(t.url || '')}" style="text-align:left;">${escapeHtml(t.title)}</button>`)).join('');
    const body = activeTab === 'table'
      ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${ambHtml}</div>
         <div style="display:flex;flex-direction:column;gap:4px;max-height:130px;overflow:auto;margin-bottom:8px;">${trackHtml || '<span style="color:#94a3b8;">暂未检测到 UserData/audio-packs/ 外置歌单</span>'}</div>
         <label style="display:flex;align-items:center;gap:6px;">音量<input type="range" min="0" max="1" step="0.05" value="${st.volume}" data-audio-vol style="flex:1;"></label>
         <div style="display:flex;gap:6px;margin-top:8px;">
           <button type="button" class="small-button" data-audio-toggle-pause>${st.paused ? '播放' : '暂停'}</button>
           <button type="button" class="small-button" data-audio-stop>全部停止</button>
         </div>`
      : (smtc.supported
        ? `<div style="margin-bottom:8px;">${smtc.active ? `<strong>${escapeHtml(smtc.title || '未知曲目')}</strong><div style="color:#94a3b8;">${escapeHtml(smtc.artist || '')} · ${escapeHtml(smtc.status || '')}</div>` : '<span style="color:#94a3b8;">未检测到活跃的本机播放器会话</span>'}</div>
           <div style="display:flex;gap:6px;">
             <button type="button" class="small-button" data-smtc-act="previous">上一曲</button>
             <button type="button" class="small-button" data-smtc-act="playPause">播放/暂停</button>
             <button type="button" class="small-button" data-smtc-act="next">下一曲</button>
           </div>
           <div style="margin-top:6px;font-size:11px;color:#94a3b8;">仅控制主持人本机播放器，不抓取或转发版权音频流。</div>`
        : '<div style="color:#94a3b8;">当前环境不支持 Windows SMTC 桥接，可继续使用全桌同步音频轨。</div>');

    root.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <strong>音频控制台</strong>
      <button type="button" class="small-button" data-audio-close>×</button>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:8px;">
      <button type="button" class="small-button" data-audio-tab="table" style="${activeTab === 'table' ? 'border-color:#f59e0b;' : ''}">全桌同步</button>
      <button type="button" class="small-button" data-audio-tab="smtc" style="${activeTab === 'smtc' ? 'border-color:#f59e0b;' : ''}">本机播放器</button>
    </div>${body}`;
  };

  const emitSync = patch => {
    const next = { ...patch, startedAtEpoch: Date.now() };
    void engine?.unlock?.();
    const state = engine?.applySync?.(next) || next;
    if (isGm()) onBroadcastSync?.(state);
    render();
  };

  const onClick = async event => {
    if (event.target?.closest?.('[data-audio-close]')) { root.hidden = true; return; }
    const tab = event.target?.closest?.('[data-audio-tab]');
    if (tab) { activeTab = tab.dataset.audioTab; if (activeTab === 'smtc') await loadSmtc(); render(); return; }
    const amb = event.target?.closest?.('[data-audio-amb]');
    if (amb) { emitSync({ ambienceId: amb.dataset.audioAmb, paused: false }); return; }
    const tr = event.target?.closest?.('[data-audio-track]');
    if (tr) { emitSync({ trackId: tr.dataset.audioTrack, trackUrl: tr.dataset.audioUrl, paused: false }); return; }
    if (event.target?.closest?.('[data-audio-toggle-pause]')) {
      emitSync({ paused: !(engine?.getState?.()?.paused ?? true) });
      return;
    }
    if (event.target?.closest?.('[data-audio-stop]')) {
      emitSync({ ambienceId: null, trackId: null, trackUrl: null, paused: true });
      return;
    }
    const smtcBtn = event.target?.closest?.('[data-smtc-act]');
    if (smtcBtn) {
      await fetchFn?.('/api/audio/smtc/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: smtcBtn.dataset.smtcAct }),
      }).catch(() => {});
      await loadSmtc();
      render();
    }
  };

  const onInput = event => {
    if (event.target?.matches?.('[data-audio-vol]')) {
      emitSync({ volume: Number(event.target.value) });
    }
  };

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);

  return {
    async open() { root.hidden = false; await loadPacks(); if (activeTab === 'smtc') await loadSmtc(); render(); },
    close() { root.hidden = true; },
    render,
    destroy() { root.removeEventListener('click', onClick); root.removeEventListener('input', onInput); root.remove(); },
  };
}
