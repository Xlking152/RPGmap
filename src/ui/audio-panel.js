import { BUILTIN_AMBIENCE_TRACKS } from './audio-engine.js';

const AUDIO_PANEL_STYLE_ID = 'rpgmap-audio-panel-style';

function installAudioPanelStyles(documentNode) {
  if (!documentNode?.head || documentNode.getElementById(AUDIO_PANEL_STYLE_ID)) return;
  const style = documentNode.createElement('style');
  style.id = AUDIO_PANEL_STYLE_ID;
  style.textContent = `
    .rpg-audio-panel {
      position: fixed; right: 16px; top: 64px; z-index: 960;
      width: 312px; max-width: 92vw; padding: 14px;
      border-radius: 14px;
      background: rgba(15, 23, 42, 0.96);
      border: 1px solid rgba(148, 163, 184, 0.3);
      backdrop-filter: blur(12px);
      color: #f8fafc; font-size: 12px;
      box-shadow: 0 18px 42px rgba(2, 6, 23, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.06);
    }
    .rpg-audio-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .rpg-audio-head strong { font-size: 14px; color: #f8fafc; letter-spacing: 0.02em; }
    .rpg-audio-tabs { display: flex; gap: 6px; margin-bottom: 10px; }
    .rpg-audio-btn {
      padding: 5px 10px; border-radius: 8px;
      border: 1px solid rgba(148, 163, 184, 0.32);
      background: rgba(30, 41, 59, 0.94);
      color: #e2e8f0; font-size: 12px; font-weight: 500;
      cursor: pointer; transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
    }
    .rpg-audio-btn:hover { border-color: rgba(125, 211, 252, 0.75); background: rgba(51, 65, 85, 0.96); color: #f8fafc; }
    .rpg-audio-btn.is-active-cyan { border-color: #38bdf8; background: rgba(14, 165, 233, 0.24); color: #e0f2fe; box-shadow: 0 0 10px rgba(56, 189, 248, 0.22); }
    .rpg-audio-btn.is-active-gold { border-color: #f59e0b; background: rgba(245, 158, 11, 0.22); color: #fef3c7; }
    .rpg-audio-btn.is-danger { border-color: rgba(248, 113, 113, 0.45); background: rgba(127, 29, 29, 0.45); color: #fecaca; }
    .rpg-audio-btn.is-danger:hover { border-color: #f87171; background: rgba(153, 27, 27, 0.65); color: #fff; }
    .rpg-audio-btn.is-close { padding: 2px 8px; font-size: 14px; line-height: 1.2; color: #cbd5e1; }
    .rpg-audio-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .rpg-audio-tracks { display: flex; flex-direction: column; gap: 5px; max-height: 140px; overflow: auto; margin-bottom: 10px; }
    .rpg-audio-tracks .rpg-audio-btn { text-align: left; }
    .rpg-audio-muted { color: #cbd5e1; opacity: 0.78; font-size: 11px; line-height: 1.5; }
    .rpg-audio-vol-row { display: flex; align-items: center; gap: 8px; color: #cbd5e1; font-size: 12px; }
    .rpg-audio-vol {
      flex: 1; height: 6px; border-radius: 999px; appearance: none; -webkit-appearance: none;
      background: rgba(51, 65, 85, 0.96); border: 1px solid rgba(148, 163, 184, 0.32); cursor: pointer;
    }
    .rpg-audio-vol::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none; width: 14px; height: 14px; border-radius: 50%;
      background: #38bdf8; border: 2px solid #f8fafc; box-shadow: 0 0 8px rgba(56, 189, 248, 0.6); cursor: pointer;
    }
    .rpg-audio-vol::-moz-range-thumb {
      width: 14px; height: 14px; border-radius: 50%;
      background: #38bdf8; border: 2px solid #f8fafc; box-shadow: 0 0 8px rgba(56, 189, 248, 0.6); cursor: pointer;
    }
  `;
  documentNode.head.append(style);
}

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
  installAudioPanelStyles(documentNode);

  let activeTab = 'table';
  let packs = [];
  let smtc = { supported: false, active: false };
  const root = documentNode.createElement('div');
  root.className = 'rpg-audio-panel';
  root.hidden = true;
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
    const volPct = Math.round((Number(st.volume) || 0) * 100);
    const ambHtml = BUILTIN_AMBIENCE_TRACKS.map(t => `<button type="button" class="rpg-audio-btn${st.ambienceId === t.id && !st.paused ? ' is-active-cyan' : ''}" data-audio-amb="${escapeHtml(t.id)}">${escapeHtml(t.title)}</button>`).join('');
    const trackHtml = packs.flatMap(p => (p.tracks || []).map(t => `<button type="button" class="rpg-audio-btn${st.trackId === t.id && !st.paused ? ' is-active-cyan' : ''}" data-audio-track="${escapeHtml(t.id)}" data-audio-url="${escapeHtml(t.url || '')}">${escapeHtml(t.title)}</button>`)).join('');
    const body = activeTab === 'table'
      ? `<div class="rpg-audio-grid">${ambHtml}</div>
         <div class="rpg-audio-tracks">${trackHtml || '<span class="rpg-audio-muted">暂未检测到 UserData/audio-packs/ 外置歌单</span>'}</div>
         <label class="rpg-audio-vol-row"><span>音量</span><input type="range" class="rpg-audio-vol" min="0" max="1" step="0.05" value="${st.volume}" data-audio-vol><span style="min-width:34px;text-align:right;color:#f8fafc;">${volPct}%</span></label>
         <div style="display:flex;gap:6px;margin-top:10px;">
           <button type="button" class="rpg-audio-btn${!st.paused ? ' is-active-cyan' : ''}" data-audio-toggle-pause style="flex:1;">${st.paused ? '播放' : '暂停'}</button>
           <button type="button" class="rpg-audio-btn is-danger" data-audio-stop>全部停止</button>
         </div>`
      : (smtc.supported
        ? `<div style="margin-bottom:10px;">${smtc.active ? `<strong style="color:#f8fafc;">${escapeHtml(smtc.title || '未知曲目')}</strong><div class="rpg-audio-muted">${escapeHtml(smtc.artist || '')} · ${escapeHtml(smtc.status || '')}</div>` : '<span class="rpg-audio-muted">未检测到活跃的本机播放器会话</span>'}</div>
           <div style="display:flex;gap:6px;">
             <button type="button" class="rpg-audio-btn" data-smtc-act="previous" style="flex:1;">上一曲</button>
             <button type="button" class="rpg-audio-btn is-active-gold" data-smtc-act="playPause" style="flex:1;">播放/暂停</button>
             <button type="button" class="rpg-audio-btn" data-smtc-act="next" style="flex:1;">下一曲</button>
           </div>
           <div class="rpg-audio-muted" style="margin-top:8px;">仅控制主持人本机播放器，不抓取或转发版权音频流。</div>`
        : '<div class="rpg-audio-muted">当前环境不支持 Windows SMTC 桥接，可继续使用全桌同步音频轨。</div>');

    root.innerHTML = `<div class="rpg-audio-head">
      <strong>音频控制台</strong>
      <button type="button" class="rpg-audio-btn is-close" data-audio-close aria-label="关闭音频控制台">×</button>
    </div>
    <div class="rpg-audio-tabs">
      <button type="button" class="rpg-audio-btn${activeTab === 'table' ? ' is-active-gold' : ''}" data-audio-tab="table" style="flex:1;">全桌同步</button>
      <button type="button" class="rpg-audio-btn${activeTab === 'smtc' ? ' is-active-gold' : ''}" data-audio-tab="smtc" style="flex:1;">本机播放器</button>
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
