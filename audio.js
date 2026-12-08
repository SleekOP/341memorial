let ctx, master, bus;
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let muted = store.get('m341.mute') === '1';
const mtof = (n) => 440 * 2 ** ((n - 69) / 12);
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m; store.set('m341.mute', m ? '1' : '0');
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.5, ctx.currentTime, 0.25);
}
export function startMusic() {
  if (ctx) { ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
  master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 2.5);
  const len = ctx.sampleRate * 3, ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.8; }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  const wet = ctx.createGain(); wet.gain.value = 0.6; conv.connect(wet); wet.connect(master);
  bus = ctx.createGain(); bus.gain.value = 0.8; bus.connect(master); bus.connect(conv);

  // soft wind
  const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
  const ns = ctx.createBufferSource(); ns.buffer = nb; ns.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.5;
  const wg = ctx.createGain(); wg.gain.value = 0.025;
  ns.connect(bp); bp.connect(wg); wg.connect(master); ns.start();
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lg = ctx.createGain(); lg.gain.value = 0.018; lfo.connect(lg); lg.connect(wg.gain); lfo.start();

  // slow pads: Am - F - C - G
  const chords = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 52, 55, 64], [55, 59, 62, 67]];
  let step = 0;
  const pad = (n, t, dur) => {
    for (const det of [-6, 6]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(n); o.detune.value = det;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1100;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 3); g.gain.linearRampToValueAtTime(0, t + dur + 2);
      o.connect(f); f.connect(g); g.connect(bus); o.start(t); o.stop(t + dur + 2.2);
    }
  };
  const chord = () => { chords[step++ % 4].forEach((n) => pad(n, ctx.currentTime, 8)); setTimeout(chord, 8000); };
  // sparse bell notes
  const scale = [69, 72, 74, 76, 79, 81, 84];
  const bell = () => {
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = mtof(scale[Math.floor(Math.random() * scale.length)]);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.07, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
    o.connect(g); g.connect(bus); o.start(t); o.stop(t + 3.6);
    setTimeout(bell, 1800 + Math.random() * 3500);
  };
  chord(); setTimeout(bell, 3000);
  document.addEventListener('visibilitychange', () => (document.hidden ? ctx.suspend() : ctx.resume()));
}
