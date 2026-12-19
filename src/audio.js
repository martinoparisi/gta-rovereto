// Audio tutto sintetizzato con WebAudio: effetti posizionali, motore, sirena bitonale, clacson, ambiente, 4 radio procedurali.
import { G } from './g.js';
import { clamp } from './util.js';

let ctx = null, master, sfxBus, musicBus, noiseBuf, comp;
export const audioReady = () => !!ctx;
export function initAudio() {
  if (ctx) return ctx.resume();
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master = ctx.createGain();
  master.gain.value = G.settings.volume;
  master.connect(comp).connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = G.settings.music;
  musicBus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  initLoops();
}
export function setVolumes() {
  if (!ctx) return;
  master.gain.value = G.settings.volume;
  musicBus.gain.value = G.settings.music;
}
// posizionale: volume e panorama rispetto alla camera
function spatial(x, y, z, vol = 1, ref = 12) {
  const cam = G.camera, dx = x - cam.position.x, dy = y - cam.position.y, dz = z - cam.position.z, d = Math.hypot(dx, dy, dz);
  const g = ctx.createGain(), p = ctx.createStereoPanner();
  g.gain.value = (vol * ref) / (ref + d);
  const yaw = G.camYaw ?? 0, rx = -Math.cos(yaw), rz = Math.sin(yaw);
  p.pan.value = clamp(((dx * rx + dz * rz) / (d || 1)) * 0.8, -1, 1);
  g.connect(p).connect(sfxBus);
  return { node: g, d };
}
const noise = (t0, dur) => {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.start(t0, Math.random() * 1.5, dur + 0.05);
  return s;
};
const env = (g, t0, a, peak, dec, end = 0.0001) => {
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(peak, t0 + a);
  g.gain.exponentialRampToValueAtTime(end, t0 + a + dec);
};
function burst(out, t0, { f = 1200, q = 0.7, type = 'lowpass', peak = 1, dec = 0.2, a = 0.002 }) {
  const n = noise(t0, a + dec), fl = ctx.createBiquadFilter(), g = ctx.createGain();
  fl.type = type;
  fl.frequency.value = f;
  fl.Q.value = q;
  env(g, t0, a, peak, dec);
  n.connect(fl).connect(g).connect(out);
}
function tone(out, t0, { f = 100, f2 = f, type = 'sine', peak = 1, dec = 0.2, a = 0.003 }) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t0);
  o.frequency.exponentialRampToValueAtTime(Math.max(f2, 1), t0 + a + dec);
  env(g, t0, a, peak, dec);
  o.connect(g).connect(out);
  o.start(t0);
  o.stop(t0 + a + dec + 0.05);
}
const SHOT = { pistol: [1800, 0.16, 1.0, 140], smg: [2200, 0.1, 0.8, 160], shotgun: [900, 0.38, 1.3, 90], rifle: [1600, 0.2, 1.1, 120] };
export const sfx = {
  shot(w, x, y, z) {
    if (!ctx) return;
    const s = SHOT[w] || SHOT.pistol, { node, d } = spatial(x, y, z, 1.1, 18), t = ctx.currentTime;
    const far = d > 80;
    burst(node, t, { f: far ? 700 : s[0], dec: s[1] * (far ? 1.8 : 1), peak: s[2] });
    tone(node, t, { f: s[3], f2: 40, dec: 0.15, peak: 0.9 });
  },
  impact(kind, x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 0.4), t = ctx.currentTime;
    burst(node, t, { f: 3200, type: 'bandpass', q: 2, dec: 0.05 });
    if (kind === 'metal') tone(node, t, { f: 1300 + Math.random() * 600, f2: 1100, dec: 0.12, peak: 0.25, type: 'triangle' });
  },
  swing(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 0.3), t = ctx.currentTime;
    burst(node, t, { f: 900, type: 'bandpass', q: 1.5, dec: 0.14, a: 0.05 });
  },
  punch(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 0.9), t = ctx.currentTime;
    tone(node, t, { f: 120, f2: 45, dec: 0.13 });
    burst(node, t, { f: 2000, dec: 0.04, peak: 0.6 });
  },
  explosion(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 2.2, 40), t = ctx.currentTime;
    burst(node, t, { f: 900, dec: 1.8, peak: 1.4, a: 0.01 });
    burst(node, t + 0.05, { f: 220, dec: 2.4, peak: 1.2, a: 0.02 });
    tone(node, t, { f: 70, f2: 25, dec: 1.2, peak: 1.2 });
  },
  crash(x, y, z, k = 1) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, clamp(k, 0.2, 1.4), 16), t = ctx.currentTime;
    burst(node, t, { f: 1400, dec: 0.35, peak: 1 });
    tone(node, t, { f: 90, f2: 40, dec: 0.25, peak: 0.8 });
    tone(node, t + 0.02, { f: 700 + Math.random() * 500, f2: 500, dec: 0.3, peak: 0.25, type: 'square' });
  },
  thunder() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.4 + Math.random() * 1.5, g = ctx.createGain();
    g.connect(sfxBus);
    burst(g, t, { f: 300, dec: 3.5, peak: 0.9, a: 0.08 });
    burst(g, t + 0.3, { f: 120, dec: 4, peak: 0.8, a: 0.3 });
  },
  door(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 0.6), t = ctx.currentTime;
    tone(node, t, { f: 160, f2: 70, dec: 0.12 });
    burst(node, t, { f: 1500, dec: 0.06, peak: 0.4 });
  },
  splash(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 1), t = ctx.currentTime;
    burst(node, t, { f: 1800, dec: 0.6, a: 0.02 });
  },
  trainHorn(x, y, z) {
    if (!ctx) return;
    const { node } = spatial(x, y, z, 1.4, 60), t = ctx.currentTime;
    for (const [f, d] of [[311, 0], [370, 0], [311, 0.9], [262, 0.9]]) tone(node, t + d, { f, f2: f * 0.99, type: 'sawtooth', dec: 0.75, a: 0.04, peak: 0.22 });
  },
  ui(kind) {
    if (!ctx) return;
    const t = ctx.currentTime, g = ctx.createGain();
    g.gain.value = 0.35;
    g.connect(sfxBus);
    if (kind === 'blip') tone(g, t, { f: 880, dec: 0.08, type: 'triangle' });
    else if (kind === 'back') tone(g, t, { f: 520, dec: 0.08, type: 'triangle' });
    else if (kind === 'cash') [988, 1319].forEach((f, i) => tone(g, t + i * 0.08, { f, dec: 0.18, type: 'square', peak: 0.4 }));
    else if (kind === 'pass') [523, 659, 784, 1047, 1319].forEach((f, i) => tone(g, t + i * 0.11, { f, dec: 0.45, type: 'triangle' }));
    else if (kind === 'fail') [392, 330, 262].forEach((f, i) => tone(g, t + i * 0.18, { f, dec: 0.5, type: 'sawtooth', peak: 0.3 }));
    else if (kind === 'wanted') [220, 165].forEach((f, i) => tone(g, t + i * 0.12, { f, dec: 0.25, type: 'square', peak: 0.3 }));
    else if (kind === 'phone') [1319, 1568, 1319, 1568].forEach((f, i) => tone(g, t + i * 0.09, { f, dec: 0.07, type: 'sine' }));
    else if (kind === 'death') tone(g, t, { f: 200, f2: 50, dec: 1.6, type: 'sawtooth', peak: 0.5 });
    else if (kind === 'check') [660, 990].forEach((f, i) => tone(g, t + i * 0.07, { f, dec: 0.12, type: 'triangle' }));
  },
};

// ---------- suoni continui: motore, gomme, sirena, clacson, ambiente ----------
let eng, tires, siren, horn, amb, rain, rumble;
function loopNoise(f, type = 'bandpass', q = 1) {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  s.loop = true;
  const fl = ctx.createBiquadFilter();
  fl.type = type;
  fl.frequency.value = f;
  fl.Q.value = q;
  const g = ctx.createGain();
  g.gain.value = 0;
  s.connect(fl).connect(g).connect(sfxBus);
  s.start();
  return { g, fl };
}
function initLoops() {
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  o1.type = 'sawtooth';
  o2.type = 'square';
  lp.type = 'lowpass';
  lp.frequency.value = 600;
  g.gain.value = 0;
  o1.connect(lp);
  o2.connect(lp);
  lp.connect(g).connect(sfxBus);
  o1.start();
  o2.start();
  eng = { o1, o2, lp, g };
  tires = loopNoise(1700, 'bandpass', 3);
  const so = ctx.createOscillator(), sg = ctx.createGain(), sp = ctx.createStereoPanner(), sl = ctx.createBiquadFilter();
  so.type = 'square';
  sl.type = 'lowpass';
  sl.frequency.value = 2400;
  sg.gain.value = 0;
  so.connect(sl).connect(sg).connect(sp).connect(sfxBus);
  so.start();
  siren = { o: so, g: sg, p: sp };
  const h1 = ctx.createOscillator(), h2 = ctx.createOscillator(), hg = ctx.createGain(), hl = ctx.createBiquadFilter();
  h1.type = h2.type = 'square';
  h1.frequency.value = 415;
  h2.frequency.value = 523;
  hl.type = 'lowpass';
  hl.frequency.value = 1800;
  hg.gain.value = 0;
  h1.connect(hl);
  h2.connect(hl);
  hl.connect(hg).connect(sfxBus);
  h1.start();
  h2.start();
  horn = { g: hg };
  amb = loopNoise(380, 'lowpass', 0.5);
  rain = loopNoise(3800, 'highpass', 0.3);
  rumble = loopNoise(140, 'lowpass', 0.8);
}
export function updateAudio(dt) {
  if (!ctx) return;
  const t = ctx.currentTime, p = G.player, v = p?.vehicle;
  const set = (param, val, k = 0.08) => param.setTargetAtTime(val, t, k);
  if (v && !v.dead && G.state === 'play') {
    const sp = Math.abs(v.fwdSpeed), r = clamp(sp / v.m.vmax, 0, 1), gear = Math.min(4, Math.floor(r * 5)), gr = r * 5 - gear;
    const f = (38 + (0.3 + gr * 0.7) * 95 * (1 + gear * 0.12)) * (v.m.power > 12 ? 1.25 : v.key === 'mulo' ? 0.75 : v.m.bike ? 1.7 : 1);
    set(eng.o1.frequency, f);
    set(eng.o2.frequency, f * 0.5);
    set(eng.lp.frequency, 300 + v.ctrl.accel * 900 + r * 600);
    set(eng.g.gain, 0.09 + v.ctrl.accel * 0.1);
    set(tires.g.gain, v.onGround && v.slip > 3.5 ? clamp((v.slip - 3.5) / 8, 0, 0.35) : 0, 0.05);
  } else {
    set(eng.g.gain, 0);
    set(tires.g.gain, 0);
  }
  set(horn.g.gain, v && p.horn ? 0.12 : 0, 0.02);
  // sirena: la volante più vicina
  let best = null, bd = 1e9;
  for (const c of G.vehicles) {
    if (!c.siren || c.dead) continue;
    const d = c.pos.distanceTo(G.camera.position);
    if (d < bd) (bd = d), (best = c);
  }
  if (best && bd < 400) {
    set(siren.o.frequency, (G.time % 1.3) < 0.65 ? 870 : 650, 0.01);
    set(siren.g.gain, (0.11 * 25) / (25 + bd), 0.05);
    const dx = best.pos.x - G.camera.position.x, dz = best.pos.z - G.camera.position.z, yaw = G.camYaw ?? 0;
    set(siren.p.pan, clamp(((dx * -Math.cos(yaw) + dz * Math.sin(yaw)) / (bd || 1)) * 0.8, -1, 1));
  } else set(siren.g.gain, 0);
  set(amb.g.gain, G.state === 'play' || G.state === 'title' ? 0.05 + (1 - G.night) * 0.03 : 0, 0.5);
  set(rain.g.gain, (G.rainAmt || 0) * 0.07, 0.5);
  set(rumble.g.gain, G.state === 'play' ? G.trainRumble || 0 : 0, 0.3);
  updateRadio();
}

// ---------- radio procedurali ----------
export const STATIONS = [
  { name: 'Radio Quercia', genre: 'italo disco · 118 bpm', bpm: 118, beats: 4 },
  { name: 'Adige Techno', genre: 'techno · 128 bpm', bpm: 128, beats: 4 },
  { name: 'Radio Pace', genre: 'lofi · 78 bpm', bpm: 78, beats: 4, swing: 0.18 },
  { name: 'Lagarina Folk', genre: 'valzer e balli · 150 bpm', bpm: 150, beats: 3 },
  { name: 'Radio Neve', genre: 'campanelli di dicembre · 104 bpm', bpm: 104, beats: 4, swing: 0.1 },
];
export const radio = { on: -1, step: 0, next: 0, out: null, song: 0 };
const N = (m) => 440 * 2 ** ((m - 69) / 12);
const PROG = [
  [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],
  [[50, 53, 57], [50, 53, 57], [46, 50, 53], [48, 52, 55]],
  [[50, 53, 57, 60, 64], [55, 59, 62, 65, 69], [48, 52, 55, 59, 62], [57, 61, 64, 67]],
  [[48, 52, 55], [53, 57, 60], [55, 59, 62], [48, 52, 55]],
  [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
];
function inst(kind, t, note, dur, vel = 1) {
  const o = radio.out;
  if (kind === 'kick') return tone(o, t, { f: 150, f2: 42, dec: 0.28, peak: 0.95 * vel });
  if (kind === 'snare') return burst(o, t, { f: 1800, type: 'bandpass', q: 0.6, dec: 0.16, peak: 0.45 * vel }), tone(o, t, { f: 190, f2: 140, dec: 0.08, peak: 0.25 * vel });
  if (kind === 'clap') return burst(o, t, { f: 1300, type: 'bandpass', q: 1.2, dec: 0.12, peak: 0.5 * vel });
  if (kind === 'hat') return burst(o, t, { f: 7500, type: 'highpass', dec: 0.04 * dur, peak: 0.2 * vel });
  if (kind === 'crackle') return burst(o, t, { f: 3000, type: 'highpass', dec: 0.01, peak: 0.08 * vel });
  const osc = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  let a = 0.005, rel = 0.08, peak = 0.2 * vel;
  if (kind === 'bass') (osc.type = 'sawtooth'), f.frequency.setValueAtTime(1600, t), f.frequency.exponentialRampToValueAtTime(260, t + dur), (peak = 0.32 * vel);
  if (kind === 'acid') (osc.type = 'sawtooth'), (f.Q.value = 9), f.frequency.setValueAtTime(300 + 2200 * vel, t), f.frequency.exponentialRampToValueAtTime(200, t + dur), (peak = 0.22);
  if (kind === 'arp') (osc.type = 'square'), (f.frequency.value = 2600), (peak = 0.07 * vel);
  if (kind === 'pad') (osc.type = 'sawtooth'), (f.frequency.value = 1400), (a = 0.25), (rel = 0.5), (peak = 0.045 * vel);
  if (kind === 'keys') (osc.type = 'triangle'), (f.frequency.value = 2200), (a = 0.01), (rel = 0.6), (peak = 0.1 * vel);
  if (kind === 'bell') {
    // campana: sinusoide con un parziale inarmonico, attacco secco e coda lunga
    (osc.type = 'sine'), (f.frequency.value = 9000), (rel = 1.2), (peak = 0.09 * vel);
    const o2 = ctx.createOscillator(), g2 = ctx.createGain();
    o2.frequency.value = N(note) * 2.76;
    g2.gain.setValueAtTime(0.35, t);
    g2.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o2.connect(g2).connect(f);
    o2.start(t);
    o2.stop(t + 0.5);
  }
  if (kind === 'accordion') {
    (osc.type = 'square'), (f.frequency.value = 2000), (a = 0.03), (peak = 0.06 * vel);
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = N(note) * 1.006;
    o2.connect(f);
    o2.start(t);
    o2.stop(t + dur + rel + 0.05);
  }
  osc.frequency.value = N(note);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.setValueAtTime(peak, t + Math.max(a, dur));
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a, dur) + rel);
  osc.connect(f).connect(g).connect(o);
  osc.start(t);
  osc.stop(t + dur + rel + 0.1);
}
function schedule(st, i, t, sd) {
  const s = STATIONS[st], spb = s.beats * 4, bar = Math.floor(i / spb), k = i % spb, prog = PROG[st], ch = prog[(bar + radio.song) % prog.length];
  const sect = Math.floor(bar / 8 + radio.song) % 4, root = ch[0];
  if (st === 0) {
    if (k % 4 === 0) inst('kick', t);
    if (k % 8 === 4) inst('clap', t);
    if (k % 2 === 1) inst('hat', t, 0, 1.4, 0.8);
    inst('bass', t, root - 24 + (k % 2) * 12, sd * 0.8, 0.9);
    if (sect !== 1) inst('arp', t, ch[k % 3] + 12 + (k % 8 >= 4 ? 12 : 0), sd * 0.7);
    if (k === 0) ch.forEach((n) => inst('pad', t, n + 12, sd * 15));
    if (sect >= 2 && k % 4 === 2) inst('keys', t, ch[(k / 2 + bar) % 3] + 24, sd * 1.5, 0.8);
  } else if (st === 1) {
    if (k % 4 === 0) inst('kick', t);
    if (k % 4 === 2) inst('hat', t, 0, 3, 1);
    if (sect > 0 && k % 8 === 4) inst('clap', t, 0, 1, 0.7);
    const acid = [0, 0, 12, 0, 3, 0, 15, 0, 0, 7, 0, 10, 0, 12, 3, 0];
    if (sect !== 3 || k % 2 === 0) inst('acid', t, 38 + acid[k] + (bar % 4 === 3 ? 5 : 0), sd * 0.9, 0.5 + 0.5 * Math.sin((i / 64) * Math.PI));
    if (sect >= 2 && k === 6) ch.forEach((n) => inst('pad', t, n + 12, sd * 4, 1.2));
  } else if (st === 2) {
    if (k === 0 || k === 10) inst('kick', t, 0, 1, 0.8);
    if (k === 4 || k === 12) inst('snare', t, 0, 1, 0.7);
    if (k % 2 === 0) inst('hat', t, 0, 1, 0.5);
    if (k % 3 === 0) inst('crackle', t);
    if (k === 0 || k === 7) ch.forEach((n) => inst('keys', t + Math.random() * 0.02, n, sd * 6, 0.8));
    if (k === 0) inst('bass', t, root - 12, sd * 5, 0.6);
    if (k === 8) inst('bass', t, ch[2] - 12, sd * 3, 0.5);
    if (sect % 2 === 1 && (k === 3 || k === 11 || k === 14)) inst('arp', t, ch[(k + bar) % ch.length] + 12, sd * 1.5, 0.6);
  } else if (st === 4) {
    // campanelli: sonagli su ogni sedicesimo, basso che cammina, melodia pentatonica che cambia a ogni giro
    inst('hat', t, 0, k % 4 === 0 ? 2 : 1, k % 2 ? 0.25 : 0.45);
    if (k === 0 || k === 8) inst('kick', t, 0, 1, 0.45);
    if (k === 4 || k === 12) inst('snare', t, 0, 1, 0.35);
    if (k % 4 === 0) inst('bass', t, root - 24 + [0, 4, 7, 9][k / 4], sd * 3, 0.55);
    if (k === 0 || k === 8) ch.forEach((n) => inst('keys', t, n, sd * 7, 0.6));
    const PENT = [0, 2, 4, 7, 9, 12, 14, 16], hsh = (a) => Math.abs(Math.sin(a * 91.7 + radio.song * 13.1) * 4375.5) % 1;
    if (k % 2 === 0 && hsh(bar * 16 + k) < (sect === 1 ? 0.45 : 0.8)) inst('bell', t, 72 + PENT[Math.floor(hsh(bar * 7 + k * 3 + (bar % 4)) * PENT.length)] - (root % 12 === 9 ? 3 : 0), sd * 1.2, 0.9);
  } else {
    // valzer: um-pa-pa
    if (k % 4 === 0) {
      const beat = k / 4;
      if (beat === 0) inst('bass', t, root - 12, sd * 2, 0.8), inst('kick', t, 0, 1, 0.5);
      else ch.forEach((n) => inst('accordion', t, n, sd * 1.5, 0.6));
    }
    const mel = [0, 4, 7, 9, 7, 4, 2, 4, 5, 9, 12, 9];
    if (k % 2 === 0 && (k / 2 + bar) % 5 !== 4) inst('accordion', t, root + 12 + mel[(k / 2 + bar * 3) % mel.length], sd * 1.8, 1);
  }
}
function updateRadio() {
  const want = G.player?.vehicle && !G.player.vehicle.dead && G.state === 'play' ? radio.on : -1;
  if (want !== radio.cur) {
    if (radio.out) {
      const o = radio.out;
      o.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      setTimeout(() => o.disconnect(), 400);
    }
    radio.out = null;
    radio.cur = want;
    if (want >= 0) {
      radio.out = ctx.createGain();
      radio.out.gain.value = 0.9;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 7000;
      radio.out.connect(lp).connect(musicBus);
      radio.next = ctx.currentTime + 0.1;
      radio.song = Math.floor(Math.random() * 8);
      radio.step = Math.floor(Math.random() * 64) * 16;
    }
  }
  if (want < 0) return;
  const s = STATIONS[want], sd = 60 / s.bpm / 4;
  while (radio.next < ctx.currentTime + 0.2) {
    const swing = s.swing && radio.step % 2 ? sd * s.swing : 0;
    schedule(want, radio.step, radio.next + swing, sd);
    radio.step++;
    radio.next += sd;
  }
}
// voce sintetica (opzionale) per le battute dei personaggi
export function speak(text, who) {
  if (!G.settings.voices || !window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text.replace(/<[^>]+>/g, ''));
  u.lang = 'it-IT';
  const vs = speechSynthesis.getVoices().filter((v) => v.lang?.startsWith('it'));
  if (vs.length) u.voice = vs[(who || '').length % vs.length];
  u.rate = 1.05;
  u.pitch = who === 'Giada' || who === 'Mara' ? 1.15 : 0.9;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
