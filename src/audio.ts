// Zvuky a krátké melodie, vše syntetizované přes Web Audio.

import type { Sfx } from './game';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = localStorage.getItem('bajaja.muted') === '1';

export function unlockAudio(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.45;
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

export const isMuted = () => muted;

export function toggleMute(): boolean {
  muted = !muted;
  localStorage.setItem('bajaja.muted', muted ? '1' : '0');
  if (master) master.gain.value = muted ? 0 : 0.45;
  return muted;
}

interface ToneOpts { type?: OscillatorType; vol?: number; slideTo?: number; delay?: number; attack?: number }

function tone(freq: number, dur: number, o: ToneOpts = {}) {
  if (!ctx || !master) return;
  const t = ctx.currentTime + (o.delay ?? 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = o.type ?? 'square';
  osc.frequency.setValueAtTime(freq, t);
  if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t + dur);
  const a = o.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.vol ?? 0.15, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function noise(dur: number, o: { cutoff?: number; vol?: number; delay?: number; type?: BiquadFilterType; q?: number } = {}) {
  if (!ctx || !master || !noiseBuf) return;
  const t = ctx.currentTime + (o.delay ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'lowpass';
  f.frequency.value = o.cutoff ?? 2000;
  f.Q.value = o.q ?? 1;
  const g = ctx.createGain();
  g.gain.setValueAtTime(o.vol ?? 0.3, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

export function play(s: Sfx) {
  switch (s) {
    case 'step': noise(0.05, { cutoff: 900, vol: 0.06 }); break;
    case 'land': noise(0.12, { cutoff: 500, vol: 0.25 }); break;
    case 'thud': noise(0.3, { cutoff: 300, vol: 0.5 }); tone(70, 0.25, { type: 'sine', vol: 0.4, slideTo: 40 }); break;
    case 'bump': noise(0.08, { cutoff: 400, vol: 0.2 }); break;
    case 'jump': noise(0.1, { cutoff: 1500, vol: 0.06, type: 'bandpass' }); break;
    case 'grab': noise(0.06, { cutoff: 1200, vol: 0.12 }); break;
    case 'climb': noise(0.25, { cutoff: 700, vol: 0.08 }); break;
    case 'gate': for (let i = 0; i < 8; i++) tone(180 + (i % 2) * 40, 0.05, { type: 'square', vol: 0.05, delay: i * 0.09 }); break;
    case 'gateClose': noise(0.2, { cutoff: 1800, vol: 0.2, type: 'bandpass' }); tone(110, 0.25, { type: 'square', vol: 0.08 }); break;
    case 'plate': tone(220, 0.06, { type: 'square', vol: 0.08 }); noise(0.05, { cutoff: 2500, vol: 0.1 }); break;
    case 'loose': for (let i = 0; i < 5; i++) noise(0.04, { cutoff: 1500, vol: 0.12, delay: i * 0.07 }); break;
    case 'crash': noise(0.45, { cutoff: 900, vol: 0.5 }); break;
    case 'impale': noise(0.2, { cutoff: 3000, vol: 0.3, type: 'highpass' }); tone(90, 0.6, { type: 'sawtooth', vol: 0.15, slideTo: 40 }); break;
    case 'blade': noise(0.12, { cutoff: 4000, vol: 0.15, type: 'highpass' }); tone(900, 0.08, { type: 'triangle', vol: 0.06 }); break;
    case 'potion': [523, 659, 784].forEach((f, i) => tone(f, 0.2, { type: 'triangle', vol: 0.12, delay: i * 0.08 })); break;
    case 'lifeup': [392, 523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.13, delay: i * 0.09 })); break;
    case 'poison': [400, 300, 200].forEach((f, i) => tone(f, 0.25, { type: 'sawtooth', vol: 0.08, delay: i * 0.12 })); break;
    case 'sword': [330, 440, 554, 660, 880].forEach((f, i) => tone(f, 0.35, { type: 'triangle', vol: 0.12, delay: i * 0.1 })); break;
    case 'swing': noise(0.12, { cutoff: 2500, vol: 0.1, type: 'bandpass', q: 3 }); break;
    case 'clang': tone(1250, 0.25, { type: 'triangle', vol: 0.15 }); tone(1870, 0.18, { type: 'sine', vol: 0.08 }); noise(0.05, { cutoff: 5000, vol: 0.15, type: 'highpass' }); break;
    case 'hit': noise(0.1, { cutoff: 800, vol: 0.3 }); tone(160, 0.12, { type: 'square', vol: 0.1, slideTo: 90 }); break;
    case 'hurt': tone(300, 0.15, { type: 'square', vol: 0.08, slideTo: 150 }); break;
    case 'death': [392, 370, 349, 262].forEach((f, i) => tone(f, 0.4, { type: 'triangle', vol: 0.12, delay: i * 0.22 })); break;
    case 'doorOpen': for (let i = 0; i < 14; i++) tone(90 + (i % 3) * 15, 0.08, { type: 'square', vol: 0.06, delay: i * 0.1 }); break;
    case 'roar': noise(0.6, { cutoff: 400, vol: 0.4 }); tone(80, 0.6, { type: 'sawtooth', vol: 0.18, slideTo: 50 }); break;
    case 'draw': tone(1400, 0.15, { type: 'triangle', vol: 0.06, slideTo: 2200 }); break;
  }
}

/** Krátká melodie – začátek úrovně, vítězství, konec hry. */
export function jingle(kind: 'start' | 'win' | 'over' | 'level') {
  const seq: Record<string, [number, number][]> = {
    // lidová lydická melodie, vlastní
    start: [[293, 0.25], [370, 0.25], [440, 0.25], [415, 0.25], [440, 0.5], [370, 0.25], [293, 0.6]],
    level: [[440, 0.15], [554, 0.15], [659, 0.15], [880, 0.5]],
    win: [[523, 0.25], [659, 0.25], [784, 0.25], [1046, 0.5], [880, 0.25], [1046, 0.8]],
    over: [[330, 0.4], [311, 0.4], [294, 0.4], [220, 1.0]],
  };
  let t = 0;
  for (const [f, d] of seq[kind]) {
    tone(f, d * 1.1, { type: 'triangle', vol: 0.11, delay: t, attack: 0.02 });
    tone(f / 2, d * 1.1, { type: 'sine', vol: 0.06, delay: t, attack: 0.02 });
    t += d;
  }
}
