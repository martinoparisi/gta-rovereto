// Treni regionali sui due binari della linea vera: passano in sensi opposti, si fermano in stazione,
// travolgono persone e auto che restano sui binari.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G } from './g.js';
import { M } from './data.js';
import { groundAt } from './roads.js';
import { baseHeight } from './terrain.js';
import { clamp, rand } from './util.js';
import { sfx } from './audio.js';
import { fx } from './fx.js';

const CAR_L = 20, GAP = 1.1, CARS = 4, HW = 1.5, VMAX = 24;
const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) < 2.5;

// unisce i pezzi di binario (OSM li spezza) in linee continue; tiene le due più lunghe
function chains() {
  const segs = M.rail.map((r) => r.pts), used = new Set(), out = [];
  for (let s = 0; s < segs.length; s++) {
    if (used.has(s)) continue;
    used.add(s);
    let ch = segs[s].slice();
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        if (used.has(i)) continue;
        const p = segs[i], head = ch[0], tail = ch[ch.length - 1];
        if (near(tail, p[0])) ch = ch.concat(p.slice(1));
        else if (near(tail, p[p.length - 1])) ch = ch.concat(p.slice(0, -1).reverse());
        else if (near(head, p[p.length - 1])) ch = p.slice(0, -1).concat(ch);
        else if (near(head, p[0])) ch = p.slice(1).reverse().concat(ch);
        else continue;
        used.add(i);
        grew = true;
      }
    }
    const cum = [0];
    for (let k = 1; k < ch.length; k++) cum.push(cum[k - 1] + Math.hypot(ch[k].x - ch[k - 1].x, ch[k].z - ch[k - 1].z));
    out.push({ pts: ch, cum, len: cum[cum.length - 1] });
  }
  return out.filter((c) => c.len > 1500).sort((a, b) => b.len - a.len).slice(0, 2);
}
function at(c, s) {
  s = clamp(s, 0, c.len);
  let lo = 1, hi = c.cum.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (c.cum[m] < s) lo = m + 1;
    else hi = m;
  }
  const a = c.pts[lo - 1], b = c.pts[lo], t = (s - c.cum[lo - 1]) / (c.cum[lo] - c.cum[lo - 1] || 1);
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

// carrozza: cassa bianca, fascia dei finestrini, riga verde acqua, porte, tetto, carrelli; fari sulle testate
function coachGeo(front, back) {
  const parts = [];
  const add = (w, h, d, x, y, z, col) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
    g.deleteAttribute('uv');
    const c = new THREE.Color(col), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.toArray(a, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    parts.push(g);
  };
  const L = CAR_L;
  add(2.84, 2.95, L - 0.3, 0, 2.38, 0, '#e9ebe8');
  add(2.86, 0.82, L - 2.2, 0, 2.7, 0, '#1c2730');
  add(2.88, 0.3, L - 0.5, 0, 1.5, 0, '#1f8a86');
  add(2.6, 0.28, L - 1, 0, 3.95, 0, '#a7abae');
  for (const z of [-L / 4, L / 4]) add(2.87, 2.0, 1.3, 0, 1.95, z, '#9aa3a8');
  for (const z of [-(L / 2 - 3), L / 2 - 3]) add(2.3, 0.85, 3.2, 0, 0.45, z, '#26282b');
  for (const [on, sz] of [[front, 1], [back, -1]]) {
    if (!on) continue;
    add(2.4, 1.0, 0.06, 0, 2.85, sz * (L / 2 - 0.12), '#141c22');
    for (const sx of [-0.9, 0.9]) add(0.32, 0.2, 0.06, sx, 1.25, sz * (L / 2 - 0.1), sz > 0 ? '#fff6dc' : '#ff2a1a');
  }
  return mergeGeometries(parts);
}

const trains = [];
G.trains = trains;
let mat = null;
export function initTrains(scene) {
  const cs = chains();
  if (!cs.length) return;
  mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const geos = [coachGeo(true, false), coachGeo(false, false), coachGeo(false, true)];
  const st = M.landmarks.stazione;
  cs.forEach((c, k) => {
    // fermata: punto della linea più vicino alla stazione
    let stopS = -1, bd = 160;
    for (let s = 0; s < c.len; s += 4) {
      const p = at(c, s), d = Math.hypot(p.x - st.x, p.z - st.z);
      if (d < bd) (bd = d), (stopS = s);
    }
    const dir = k === 0 ? 1 : -1; // binari in sensi opposti
    const meshes = [];
    for (let i = 0; i < CARS; i++) {
      const m = new THREE.Mesh(geos[i === 0 ? 0 : i === CARS - 1 ? 2 : 1], mat);
      m.castShadow = true;
      m.visible = false;
      m.matrixAutoUpdate = true;
      scene.add(m);
      meshes.push({ m, y: null });
    }
    // il primo parte subito ma lontano, l'altro dopo un po'
    trains.push({ c, dir, stopS: stopS < 0 ? -1 : dir > 0 ? stopS : c.len - stopS, s: -400 - k * 900, v: VMAX, stopT: 0, stopped: false, wait: 0, meshes, hornT: 0, boxes: [] });
  });
}
const TL = CARS * (CAR_L + GAP);
// posizione lungo la linea nel verso del treno
const posAt = (t, s) => at(t.c, t.dir > 0 ? s : t.c.len - s);

export function updateTrains(dt) {
  let rumble = 0;
  const cam = G.camera.position;
  for (const t of trains) {
    if (t.wait > 0) {
      t.wait -= dt;
      if (t.wait <= 0) (t.s = -40), (t.v = VMAX), (t.stopped = false), (t.boxes = []);
      continue;
    }
    // velocità: frenata per la fermata, sosta, ripartenza
    const toStop = t.stopS - (t.s - TL / 2);
    let want = VMAX;
    if (!t.stopped && t.stopS > 0 && toStop > -1) want = Math.min(VMAX, Math.sqrt(2 * 0.7 * Math.max(0, toStop)) + 0.3);
    if (!t.stopped && t.stopS > 0 && toStop < 1.5 && t.v < 1.5) (t.stopped = true), (t.stopT = 22);
    if (t.stopT > 0) (t.stopT -= dt), (want = 0);
    t.v += clamp(want - t.v, -1.2 * dt, 0.55 * dt);
    if (t.stopT > 0) t.v = 0;
    t.s += t.v * dt;
    if (t.s - TL > t.c.len) {
      t.wait = rand(50, 110);
      for (const o of t.meshes) o.m.visible = false;
      t.boxes = [];
      continue;
    }
    // carrozze: posizione e direzione dai due carrelli
    t.boxes = [];
    for (let i = 0; i < CARS; i++) {
      const o = t.meshes[i], sc = t.s - i * (CAR_L + GAP) - CAR_L / 2;
      const vis = sc + CAR_L / 2 > 0 && sc - CAR_L / 2 < t.c.len;
      o.m.visible = vis;
      if (!vis) continue;
      const f = posAt(t, sc + CAR_L / 2 - 3), b = posAt(t, sc - CAR_L / 2 + 3);
      const x = (f.x + b.x) / 2, z = (f.z + b.z) / 2;
      if (o.y === null) o.y = baseHeight(x, z);
      const yf = groundAt(f.x, f.z, o.y + 1.5), yb = groundAt(b.x, b.z, o.y + 1.5);
      o.y = (yf + yb) / 2;
      const h = Math.atan2(f.x - b.x, f.z - b.z), L = Math.hypot(f.x - b.x, f.z - b.z) || 1;
      o.m.position.set(x, o.y + 0.12, z);
      o.m.rotation.set(-Math.atan2(yf - yb, L), h, 0, 'YXZ');
      t.boxes.push({ x, y: o.y, z, h, c: Math.cos(h), s: Math.sin(h) });
      const dc = Math.hypot(x - cam.x, z - cam.z);
      rumble = Math.max(rumble, (t.v / VMAX) * clamp(1 - dc / 220, 0, 1));
    }
    if (t.boxes.length && G.state === 'play') hit(t, dt);
  }
  G.trainRumble = rumble * 0.16;
}
// urti: chi è sui binari davanti viene travolto, le auto spinte via
function hit(t, dt) {
  const b0 = t.boxes[0], fwdX = Math.sin(b0.h), fwdZ = Math.cos(b0.h), moving = t.v > 1.5;
  const pl = G.player, pp = pl.vehicle ? pl.vehicle.pos : pl.h.pos;
  // clacson se il giocatore è sui binari davanti
  t.hornT -= dt;
  const ahead = (pp.x - b0.x) * fwdX + (pp.z - b0.z) * fwdZ, side = Math.abs((pp.x - b0.x) * fwdZ - (pp.z - b0.z) * fwdX);
  if (moving && ahead > 0 && ahead < 140 && side < 3 && t.hornT < 0) (t.hornT = 4), sfx.trainHorn(b0.x, b0.y + 3, b0.z);
  for (const b of t.boxes) {
    for (const h of G.humans) {
      if (h.vehicle || h.removed) continue;
      const dx = h.pos.x - b.x, dz = h.pos.z - b.z;
      if (dx * dx + dz * dz > 14 * 14 || Math.abs(h.pos.y - b.y) > 3) continue;
      const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c;
      if (Math.abs(lx) > HW + 0.3 || Math.abs(lz) > CAR_L / 2) continue;
      const sx = Math.sign(lx) || 1;
      h.pos.x += b.c * sx * (HW + 0.35 - Math.abs(lx));
      h.pos.z -= b.s * sx * (HW + 0.35 - Math.abs(lx));
      if (moving && !h.dead) {
        h.vel.set(fwdX * t.v * 0.6 + b.c * sx * 4, 4, fwdZ * t.v * 0.6 - b.s * sx * 4);
        h.onGround = false;
        h.damage(t.v > 8 ? 1000 : 40, null, 'train');
        h.knock?.(3);
        if (h === pl.h) (h.a.fall = 1), (pl.downT = 2);
        fx.blood(h.pos.x, h.pos.y + 1, h.pos.z, 10);
        sfx.punch(h.pos.x, h.pos.y + 1, h.pos.z);
      }
    }
    for (const v of G.vehicles) {
      if (v.removed) continue;
      const dx = v.pos.x - b.x, dz = v.pos.z - b.z;
      if (dx * dx + dz * dz > 16 * 16 || Math.abs(v.pos.y - b.y) > 3) continue;
      const lx = dx * b.c - dz * b.s, lz = dx * b.s + dz * b.c, R = HW + v.m.W / 2;
      if (Math.abs(lx) > R || Math.abs(lz) > CAR_L / 2 + v.m.L / 2 - 0.6) continue;
      const sx = Math.sign(lx) || 1;
      if (v.mode === 'ai') G.toPhysics?.(v);
      v.pos.x += b.c * sx * (R - Math.abs(lx));
      v.pos.z -= b.s * sx * (R - Math.abs(lx));
      if (moving && !v.trainHit) {
        v.trainHit = 1.5;
        v.vel.set(fwdX * t.v * 0.8 + b.c * sx * 6, 0, fwdZ * t.v * 0.8 - b.s * sx * 6);
        v.vy = 4;
        v.yawRate += sx * 3;
        v.damage(t.v * 45, null, 'crash');
        v.dent(b.x + b.c * sx * HW, b.z - b.s * sx * HW, 0.3);
        fx.sparks(v.pos.x, v.pos.y + 0.8, v.pos.z, 25);
        G.onCrash?.(v, 14);
      }
    }
  }
  for (const v of G.vehicles) if (v.trainHit > 0) v.trainHit -= dt;
}
