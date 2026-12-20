/**
 * Ruleset-agnostic dual-mode audio engine:
 * - Zero-byte built-in WebAudio procedural ambience synthesizer (rain, wind, fireplace, tavern)
 * - External `/api/audio-packs/...` track player synced via timestamp offset
 */

export const BUILTIN_AMBIENCE_TRACKS = Object.freeze([
  Object.freeze({ id: 'rain', title: '雨声（程序化）', category: 'ambience', procedural: true }),
  Object.freeze({ id: 'wind', title: '寒风（程序化）', category: 'ambience', procedural: true }),
  Object.freeze({ id: 'fireplace', title: '壁炉（程序化）', category: 'ambience', procedural: true }),
  Object.freeze({ id: 'tavern', title: '酒馆低噪（程序化）', category: 'ambience', procedural: true }),
]);

function createNoiseBuffer(ctx, seconds = 2) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    // Soft pink-ish blend
    data[i] = (last + 0.06 * white) / 1.06;
    last = data[i];
    data[i] *= 2.4;
  }
  return buffer;
}

export function createAudioEngine({ windowNode = globalThis.window } = {}) {
  let ctx = null;
  let masterGain = null;
  let ambienceSource = null;
  let ambienceFilter = null;
  let bgmEl = null;
  let unlocked = false;

  const state = {
    trackId: null,
    trackUrl: null,
    ambienceId: null,
    volume: 0.5,
    loop: true,
    paused: true,
    startedAtEpoch: 0,
  };

  function ensureContext() {
    if (!ctx && windowNode) {
      const AudioCtx = windowNode.AudioContext || windowNode.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      masterGain = ctx.createGain();
      masterGain.gain.value = state.volume;
      masterGain.connect(ctx.destination);
    }
    return ctx;
  }

  async function unlock() {
    const audioCtx = ensureContext();
    if (!audioCtx) return false;
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    unlocked = audioCtx.state === 'running';
    return unlocked;
  }

  function stopAmbience() {
    try { ambienceSource?.stop?.(); } catch { /* noop */ }
    ambienceSource?.disconnect?.();
    ambienceFilter?.disconnect?.();
    ambienceSource = null;
    ambienceFilter = null;
  }

  function startAmbience(id) {
    stopAmbience();
    if (!id || state.paused) return;
    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return;
    const source = audioCtx.createBufferSource();
    source.buffer = createNoiseBuffer(audioCtx, 2.5);
    source.loop = true;

    const filter = audioCtx.createBiquadFilter();
    if (id === 'rain') { filter.type = 'bandpass'; filter.frequency.value = 1800; filter.Q.value = 0.7; }
    else if (id === 'wind') { filter.type = 'bandpass'; filter.frequency.value = 420; filter.Q.value = 2.4; }
    else if (id === 'fireplace') { filter.type = 'lowpass'; filter.frequency.value = 320; filter.Q.value = 1.2; }
    else { filter.type = 'lowpass'; filter.frequency.value = 680; filter.Q.value = 0.8; }

    source.connect(filter);
    filter.connect(masterGain);
    source.start(0);
    ambienceSource = source;
    ambienceFilter = filter;
  }

  function applySync(payload = {}, nowEpoch = Date.now()) {
    if (payload.volume !== undefined) state.volume = Math.max(0, Math.min(1, Number(payload.volume) || 0));
    if (payload.loop !== undefined) state.loop = payload.loop !== false;
    if (payload.paused !== undefined) state.paused = Boolean(payload.paused);
    if (payload.ambienceId !== undefined) state.ambienceId = payload.ambienceId || null;
    if (payload.trackId !== undefined) state.trackId = payload.trackId || null;
    if (payload.trackUrl !== undefined) state.trackUrl = payload.trackUrl || null;
    if (Number.isFinite(Number(payload.startedAtEpoch))) state.startedAtEpoch = Number(payload.startedAtEpoch);

    if (masterGain) masterGain.gain.value = state.volume;

    if (state.paused || !state.ambienceId) stopAmbience();
    else if (unlocked) startAmbience(state.ambienceId);

    if (windowNode?.Audio) {
      if (state.trackUrl) {
        if (!bgmEl) bgmEl = new windowNode.Audio();
        if (bgmEl.src !== state.trackUrl) bgmEl.src = state.trackUrl;
        bgmEl.loop = state.loop;
        bgmEl.volume = state.volume;
        if (state.paused) {
          bgmEl.pause();
        } else {
          const offsetSec = Math.max(0, (nowEpoch - state.startedAtEpoch) / 1000);
          if (Number.isFinite(offsetSec) && offsetSec > 0.5 && bgmEl.readyState >= 1) {
            try { bgmEl.currentTime = bgmEl.duration ? offsetSec % bgmEl.duration : offsetSec; } catch { /* noop */ }
          }
          void bgmEl.play?.().catch(() => {});
        }
      } else if (bgmEl) {
        bgmEl.pause();
      }
    }
    return { ...state, unlocked };
  }

  function destroy() {
    stopAmbience();
    bgmEl?.pause?.();
    bgmEl = null;
    void ctx?.close?.().catch?.(() => {});
    ctx = null;
    masterGain = null;
  }

  return {
    unlock,
    applySync,
    getState: () => ({ ...state, unlocked }),
    destroy,
  };
}
