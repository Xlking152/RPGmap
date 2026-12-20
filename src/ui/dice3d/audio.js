/**
 * 原生 WebAudio 程序化 3D 骰子碰撞音效合成器（零外部音频资产，随 dice-3d-engine 异步分包加载）。
 * - table：低频木质桌面闷响（短促正弦/三角波音高下坠 + 低通噪声瞬态）
 * - dice：高频骰子互撞清脆敲击声（带通噪声 + 树脂/石质泛音）
 */

export function createDiceAudioSynthesizer({ windowNode = globalThis } = {}) {
  let ctx = null;
  let noiseBuffer = null;
  let disposed = false;

  function ensureContext() {
    if (disposed) return null;
    if (ctx) {
      if (ctx.state === 'suspended') {
        try { void ctx.resume?.(); } catch {}
      }
      return ctx;
    }
    const AudioCtx = windowNode?.AudioContext || windowNode?.webkitAudioContext;
    if (typeof AudioCtx !== 'function') return null;
    try {
      ctx = new AudioCtx();
      // 预生成 0.12s 白噪声缓冲，供撞击瞬态复用
      const sampleRate = ctx.sampleRate || 44100;
      const length = Math.max(256, Math.floor(sampleRate * 0.12));
      noiseBuffer = ctx.createBuffer(1, length, sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
      }
      if (ctx.state === 'suspended') {
        try { void ctx.resume?.(); } catch {}
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function playImpact({ kind = 'table', speed = 4 } = {}) {
    const audioCtx = ensureContext();
    if (!audioCtx || audioCtx.state === 'closed') return false;

    const clampedSpeed = Math.max(0.6, Math.min(20, Number(speed) || 2));
    const intensity = Math.min(1, Math.max(0.12, (clampedSpeed - 0.5) / 11));
    const now = audioCtx.currentTime;

    try {
      if (kind === 'dice') {
        // 骰子互撞：清脆高频敲击 + 短带通噪声
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const baseFreq = 1650 + Math.random() * 650 + intensity * 420;
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(baseFreq, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(420, baseFreq * 0.45), now + 0.045);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.16 * intensity, now + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.055);

        if (noiseBuffer) {
          const src = audioCtx.createBufferSource();
          src.buffer = noiseBuffer;
          const filter = audioCtx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(2400 + intensity * 900, now);
          filter.Q.setValueAtTime(2.6, now);
          const nGain = audioCtx.createGain();
          nGain.gain.setValueAtTime(0.18 * intensity, now);
          nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
          src.connect(filter);
          filter.connect(nGain);
          nGain.connect(audioCtx.destination);
          src.start(now);
          src.stop(now + 0.045);
        }
      } else {
        // 桌面撞击：低频木质闷响
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const startFreq = 145 + intensity * 65 + Math.random() * 25;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(startFreq, now);
        osc.frequency.exponentialRampToValueAtTime(52, now + 0.075);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.24 * intensity, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.09);

        if (noiseBuffer) {
          const src = audioCtx.createBufferSource();
          src.buffer = noiseBuffer;
          const filter = audioCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(620 + intensity * 420, now);
          const nGain = audioCtx.createGain();
          nGain.gain.setValueAtTime(0.16 * intensity, now);
          nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
          src.connect(filter);
          filter.connect(nGain);
          nGain.connect(audioCtx.destination);
          src.start(now);
          src.stop(now + 0.07);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    noiseBuffer = null;
    if (ctx) {
      try { void ctx.close?.(); } catch {}
      ctx = null;
    }
  }

  return Object.freeze({
    playImpact,
    dispose,
  });
}
