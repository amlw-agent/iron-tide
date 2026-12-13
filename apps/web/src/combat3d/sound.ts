// Tiny procedural sound kit (WebAudio synthesis, no sample files). Off until the player enables it.
let ctx: AudioContext | null = null; let master: GainNode | null = null; let noiseBuf: AudioBuffer | null = null; let enabled = false; let lastBoom = 0;

function ensure() {
  if (!enabled) return null;
  if (!ctx) {
    try { ctx = new AudioContext(); } catch { return null; }
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
const vol = (dist: number) => Math.max(0.08, Math.min(1, 1.3 / (1 + dist / 60)));

function noise(c: AudioContext, dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = "lowpass", sweep = 0.3) {
  const s = c.createBufferSource(); s.buffer = noiseBuf; const f = c.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, c.currentTime); f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), c.currentTime + dur); f.Q.value = q;
  const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); s.connect(f); f.connect(g); g.connect(master!); s.start(); s.stop(c.currentTime + dur + 0.05);
}
function thump(c: AudioContext, f0: number, dur: number, gain: number) {
  const o = c.createOscillator(); o.type = "sine"; o.frequency.setValueAtTime(f0, c.currentTime); o.frequency.exponentialRampToValueAtTime(28, c.currentTime + dur);
  const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur); o.connect(g); g.connect(master!); o.start(); o.stop(c.currentTime + dur + 0.05);
}
export const sfx = {
  setEnabled(v: boolean) { enabled = v; if (v) ensure(); },
  isEnabled: () => enabled,
  boom(size: number, dist: number) { const c = ensure(); if (!c) return; const now = c.currentTime; if (now - lastBoom < 0.04) return; lastBoom = now; const v = vol(dist) * Math.min(1.4, 0.5 + size * 0.4); noise(c, 0.9 + size * 0.5, 900 + size * 300, 0.7, 0.9 * v); thump(c, 120, 0.7 + size * 0.2, 0.9 * v); },
  cannon(size: number, dist: number) { const c = ensure(); if (!c) return; const v = vol(dist); noise(c, 0.35 + size * 0.1, 2400, 1, 0.7 * v, "lowpass", 0.1); thump(c, 90 + size * 20, 0.35, 0.8 * v); },
  rattle(size: number, dist: number) { const c = ensure(); if (!c) return; const v = vol(dist) * 0.5; for (let i = 0; i < 6; i++) setTimeout(() => { const cc = ensure(); if (cc) noise(cc, 0.06, 3500, 2, 0.35 * v * size, "bandpass", 0.6); }, i * 60); },
  whistle() { const c = ensure(); if (!c) return; const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.setValueAtTime(1800, c.currentTime); o.frequency.exponentialRampToValueAtTime(500, c.currentTime + 1.4); const g = c.createGain(); g.gain.setValueAtTime(0.0, c.currentTime); g.gain.linearRampToValueAtTime(0.06, c.currentTime + 0.2); g.gain.linearRampToValueAtTime(0, c.currentTime + 1.5); o.connect(g); g.connect(master!); o.start(); o.stop(c.currentTime + 1.6); },
};
