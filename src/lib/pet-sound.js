/**
 * 《云枢灵宠》Web Audio 五声音阶国风合成音效引擎（零外部音频文件）
 */

const MUTE_KEY = 'yc_pet_sound_muted_v1';
let audioCtx = null;

function getCtx() {
  if (typeof window === 'undefined') return null;
  if (audioCtx) {
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor();
    return audioCtx;
  } catch {
    return null;
  }
}

export function isSoundMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // ignore
  }
}

function tone(ctx, freq, startOffset, duration, gainPeak = 0.08, type = 'sine', endFreq = null) {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

// 五声音阶频率（宫商角徵羽：C5 D5 E5 G5 A5 C6 D6 E6）
const PENTA = {
  C5: 523.25,
  D5: 587.33,
  E5: 659.25,
  G5: 783.99,
  A5: 880.0,
  C6: 1046.5,
  D6: 1174.66,
  E6: 1318.51,
};

export function playSfx(kind) {
  if (isSoundMuted()) return;
  const ctx = getCtx();
  if (!ctx) return;

  try {
    switch (kind) {
      case 'pat':
        tone(ctx, PENTA.E5, 0, 0.14, 0.07, 'sine');
        tone(ctx, PENTA.A5, 0.07, 0.22, 0.075, 'triangle');
        break;
      case 'feed':
        tone(ctx, PENTA.C5, 0, 0.1, 0.06, 'sine', PENTA.E5);
        tone(ctx, PENTA.G5, 0.08, 0.12, 0.06, 'sine', PENTA.A5);
        tone(ctx, PENTA.C6, 0.16, 0.18, 0.065, 'triangle');
        break;
      case 'wash':
        tone(ctx, PENTA.G5, 0, 0.14, 0.055, 'triangle');
        tone(ctx, PENTA.E5, 0.07, 0.14, 0.055, 'triangle');
        tone(ctx, PENTA.C6, 0.14, 0.28, 0.07, 'sine');
        break;
      case 'washRare':
        [PENTA.C5, PENTA.E5, PENTA.G5, PENTA.A5, PENTA.C6, PENTA.E6].forEach((f, idx) => {
          tone(ctx, f, idx * 0.055, 0.36, 0.07, 'triangle');
        });
        break;
      case 'book':
        tone(ctx, PENTA.D5, 0, 0.12, 0.07, 'triangle');
        tone(ctx, PENTA.A5, 0.09, 0.24, 0.08, 'sine');
        break;
      case 'evolve':
        [PENTA.C5, PENTA.D5, PENTA.E5, PENTA.G5, PENTA.C6, PENTA.E6].forEach((f, idx) => {
          tone(ctx, f, idx * 0.07, 0.52, 0.08, 'sine');
        });
        tone(ctx, PENTA.G5, 0.35, 0.55, 0.05, 'triangle');
        break;
      case 'hit':
        tone(ctx, 220, 0, 0.09, 0.09, 'sawtooth', 90);
        break;
      case 'crit':
        tone(ctx, 320, 0, 0.14, 0.1, 'sawtooth', 75);
        tone(ctx, PENTA.A5, 0.03, 0.2, 0.06, 'triangle');
        break;
      case 'magic':
        tone(ctx, PENTA.E5, 0, 0.16, 0.06, 'sine', PENTA.C6);
        break;
      case 'heal':
        tone(ctx, PENTA.G5, 0, 0.15, 0.06, 'sine');
        tone(ctx, PENTA.C6, 0.08, 0.24, 0.06, 'sine');
        break;
      case 'revive':
        [PENTA.E5, PENTA.G5, PENTA.C6, PENTA.E6].forEach((f, idx) => {
          tone(ctx, f, idx * 0.06, 0.32, 0.07, 'sine');
        });
        break;
      case 'win':
        [PENTA.C5, PENTA.E5, PENTA.G5, PENTA.C6].forEach((f, idx) => {
          tone(ctx, f, idx * 0.09, 0.34, 0.075, 'triangle');
        });
        break;
      case 'lose':
        [PENTA.G5, PENTA.E5, PENTA.D5, PENTA.C5].forEach((f, idx) => {
          tone(ctx, f, idx * 0.11, 0.28, 0.06, 'sine');
        });
        break;
      default:
        break;
    }
  } catch {
    // Ignore audio context errors
  }
}
