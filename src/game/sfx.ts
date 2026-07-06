// Procedural sound effects via WebAudio — no audio files, no licensing
// concerns, nothing to load. Every sound is synthesized on demand.
// All entry points are wrapped so a hostile/absent AudioContext (headless
// Chromium, autoplay-block before the first gesture) never throws.

type ToneOpts = {
  type?: OscillatorType;
  freq: number;
  endFreq?: number;
  duration: number;
  gain?: number;
  delay?: number;
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
let muted = false;
const BASE_GAIN = 0.32;

try {
  muted = localStorage.getItem('tidefire:muted') === '1';
} catch {
  /* storage unavailable — default unmuted */
}

function ensureCtx(): AudioContext | null {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : BASE_GAIN;
      master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

/** Call from the first pointerdown/click so browsers' autoplay gate lifts. */
export function unlockAudio(): void {
  ensureCtx();
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(m: boolean): void {
  muted = m;
  if (master) master.gain.value = m ? 0 : BASE_GAIN;
  try {
    localStorage.setItem('tidefire:muted', m ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function toggleMuted(): boolean {
  setMuted(!muted);
  return muted;
}

function getNoiseBuffer(c: AudioContext): AudioBuffer {
  if (!noiseBuffer || noiseBuffer.sampleRate !== c.sampleRate) {
    const len = c.sampleRate * 1;
    noiseBuffer = c.createBuffer(1, len, c.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

function tone(opts: ToneOpts): void {
  const c = ensureCtx();
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + (opts.delay ?? 0);
    const osc = c.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), t0 + opts.duration);
    }
    const gain = c.createGain();
    const g = opts.gain ?? 0.5;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(g, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);
    osc.connect(gain).connect(master);
    osc.start(t0);
    osc.stop(t0 + opts.duration + 0.02);
  } catch {
    /* ignore */
  }
}

function noiseBurst(duration: number, filterFreq: number, gain = 0.4, filterType: BiquadFilterType = 'lowpass', delay = 0): void {
  const c = ensureCtx();
  if (!c || !master) return;
  try {
    const t0 = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = getNoiseBuffer(c);
    const filter = c.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filter).connect(g).connect(master);
    src.start(t0);
    src.stop(t0 + duration + 0.02);
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------- SFX

export const sfx = {
  fireShot(): void {
    tone({ type: 'sawtooth', freq: 620, endFreq: 180, duration: 0.16, gain: 0.22 });
  },
  waterShot(): void {
    tone({ type: 'sine', freq: 520, endFreq: 300, duration: 0.22, gain: 0.2 });
  },
  slashHit(): void {
    noiseBurst(0.08, 4200, 0.28, 'highpass');
  },
  enemyHit(kind: 'fire' | 'water' | 'slash'): void {
    if (kind === 'slash') noiseBurst(0.05, 3000, 0.12, 'highpass');
    else noiseBurst(0.06, 900, 0.12, 'lowpass');
  },
  enemyDeath(isBoss: boolean): void {
    if (isBoss) {
      tone({ type: 'sawtooth', freq: 220, endFreq: 40, duration: 0.6, gain: 0.3 });
      noiseBurst(0.5, 500, 0.3);
    } else {
      tone({ type: 'triangle', freq: 340, endFreq: 90, duration: 0.22, gain: 0.18 });
    }
  },
  enemyLeak(): void {
    tone({ type: 'square', freq: 180, endFreq: 90, duration: 0.35, gain: 0.25 });
  },
  goldChime(): void {
    tone({ type: 'triangle', freq: 880, duration: 0.14, gain: 0.16 });
    tone({ type: 'triangle', freq: 1320, duration: 0.18, gain: 0.14, delay: 0.07 });
  },
  towerBuild(): void {
    tone({ type: 'triangle', freq: 440, endFreq: 660, duration: 0.12, gain: 0.18 });
  },
  towerUpgrade(): void {
    tone({ type: 'triangle', freq: 440, duration: 0.1, gain: 0.16 });
    tone({ type: 'triangle', freq: 660, duration: 0.1, gain: 0.16, delay: 0.08 });
    tone({ type: 'triangle', freq: 880, duration: 0.16, gain: 0.16, delay: 0.16 });
  },
  denied(): void {
    tone({ type: 'square', freq: 160, duration: 0.12, gain: 0.15 });
  },
  waveStart(hasBoss: boolean): void {
    tone({ type: 'sawtooth', freq: hasBoss ? 130 : 220, endFreq: hasBoss ? 90 : 260, duration: hasBoss ? 0.7 : 0.35, gain: 0.22 });
    if (hasBoss) tone({ type: 'sawtooth', freq: 90, duration: 0.9, gain: 0.18, delay: 0.15 });
  },
  meteorBoom(): void {
    tone({ type: 'sine', freq: 90, endFreq: 30, duration: 0.7, gain: 0.35 });
    noiseBurst(0.6, 350, 0.35);
  },
  victory(): void {
    [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', freq: f, duration: 0.35, gain: 0.22, delay: i * 0.14 }));
  },
  defeat(): void {
    [392, 349, 294, 220].forEach((f, i) => tone({ type: 'sawtooth', freq: f, duration: 0.5, gain: 0.2, delay: i * 0.18 }));
  },
  steamBlast(): void {
    noiseBurst(0.35, 1200, 0.32, 'bandpass');
    tone({ type: 'triangle', freq: 400, endFreq: 900, duration: 0.25, gain: 0.15 });
  },
  shatter(): void {
    tone({ type: 'sine', freq: 1600, endFreq: 4000, duration: 0.12, gain: 0.25 });
    noiseBurst(0.18, 5000, 0.35, 'highpass');
  },
};

// ------------------------------------------------------------------- ambient

const AMBIENT_THEME: Record<string, { freqs: number[]; type: OscillatorType }> = {
  swamp: { freqs: [82, 123.5], type: 'sine' },
  rocky: { freqs: [98, 146.8], type: 'triangle' },
  cave: { freqs: [65.4, 98], type: 'sine' },
};

let ambientNodes: { osc: OscillatorNode; gain: GainNode }[] = [];

export function startAmbient(theme: string): void {
  stopAmbient();
  const c = ensureCtx();
  if (!c || !master) return;
  const cfg = AMBIENT_THEME[theme] ?? AMBIENT_THEME.swamp;
  try {
    for (const freq of cfg.freqs) {
      const osc = c.createOscillator();
      osc.type = cfg.type;
      osc.frequency.value = freq;
      const gain = c.createGain();
      gain.gain.setValueAtTime(0, c.currentTime);
      gain.gain.linearRampToValueAtTime(0.05, c.currentTime + 2);
      osc.connect(gain).connect(master);
      osc.start();
      ambientNodes.push({ osc, gain });
    }
  } catch {
    /* ignore */
  }
}

export function stopAmbient(): void {
  const c = ctx;
  for (const { osc, gain } of ambientNodes) {
    try {
      if (c) {
        gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.4);
        osc.stop(c.currentTime + 0.5);
      } else {
        osc.stop();
      }
    } catch {
      /* ignore */
    }
  }
  ambientNodes = [];
}
