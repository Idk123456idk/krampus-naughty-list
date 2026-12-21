// Small synthesised sound kit: everything is made from noise and oscillators.
let ctx = null, master = null, noiseBuf = null;
export const sound = { on: true };

export function unlockAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.7; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch (e) { ctx = null; }
}

function ok() { return ctx && sound.on && ctx.state === 'running'; }

function noise(dur, type, freq, q, gain, attack = 0.003, sweepTo = null) {
  const t = ctx.currentTime;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  src.playbackRate.value = 0.7 + Math.random() * 0.6;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
}
function tone(freq, dur, gain, type = 'sine', to = null) {
  const t = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}

export const sfx = {
  thud(power) { // 0..1
    if (!ok()) return;
    const p = Math.min(1, power);
    noise(0.18 + p * 0.2, 'lowpass', 300 + p * 500, 0.8, 0.25 + p * 0.6);
    tone(90 + p * 40, 0.2 + p * 0.15, 0.2 + p * 0.5, 'sine', 40);
  },
  squish(power = 0.5) {
    if (!ok()) return;
    noise(0.22, 'bandpass', 900, 3, 0.18 + power * 0.25, 0.01, 260);
  },
  stab() {
    if (!ok()) return;
    noise(0.12, 'bandpass', 2400, 2, 0.35, 0.002, 600);
    noise(0.3, 'bandpass', 700, 4, 0.25, 0.02, 250);
  },
  crack() {
    if (!ok()) return;
    noise(0.09, 'highpass', 1800, 0.7, 0.9, 0.001);
    noise(0.06, 'highpass', 3000, 0.7, 0.6, 0.001);
    tone(160, 0.12, 0.3, 'square', 70);
  },
  tink() {
    if (!ok()) return;
    tone(2600, 0.35, 0.25, 'sine'); tone(3900, 0.2, 0.12, 'sine');
  },
  whoosh() {
    if (!ok()) return;
    noise(0.22, 'bandpass', 500, 1.5, 0.2, 0.05, 2500);
  },
  sculpt() {
    if (!ok()) return;
    noise(0.08, 'bandpass', 600 + Math.random() * 400, 2, 0.05, 0.02);
  },
  beat(strength = 1) {
    if (!ok()) return;
    tone(58, 0.14, 0.32 * strength, 'sine', 42);
  },
  die() {
    if (!ok()) return;
    tone(220, 1.4, 0.25, 'triangle', 55);
  },
  pop() {
    if (!ok()) return;
    tone(500, 0.08, 0.15, 'sine', 900);
  },
};
