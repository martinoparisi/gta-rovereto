// Strade vere (grafo OSM): nastri d'asfalto, incroci, marciapiedi, strisce, ponti, ferrovia,
// lampioni, semafori; corsie e percorsi (A*) per traffico, polizia e GPS.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { M, DRIVABLE } from './data.js';
import { heightAt, baseHeight } from './terrain.js';
import { acc, V, face, box, bGrid, wallGrid, addPost } from './city.js';
import { Grid, segClosest, lerp, rng, clamp, hash2 } from './util.js';
import { asphalt, porphyry, plainTex, railTex, zebraTex, glowTex } from './textures.js';
import { G } from './g.js';

const WHITE = new THREE.Color(1, 1, 1);
const cumOf = (pts) => {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  return c;
};
function pointAt(pts, cum, s) {
  let k = 1;
  while (k < cum.length - 1 && cum[k] < s) k++;
  const a = pts[k - 1], b = pts[k], t = clamp((s - cum[k - 1]) / (cum[k] - cum[k - 1] || 1), 0, 1);
  return { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), s, dx: (b.x - a.x) / (cum[k] - cum[k - 1] || 1), dz: (b.z - a.z) / (cum[k] - cum[k - 1] || 1) };
}
function slice(pts, cum, s0, s1, step = 6) {
  const out = [pointAt(pts, cum, s0)];
  for (let k = 0; k < pts.length; k++) if (cum[k] > s0 + 0.05 && cum[k] < s1 - 0.05) out.push({ x: pts[k].x, z: pts[k].z, s: cum[k] });
  out.push(pointAt(pts, cum, s1));
  const res = [out[0]];
  for (let i = 1; i < out.length; i++) {
    const a = out[i - 1], b = out[i], n = Math.max(1, Math.ceil((b.s - a.s) / step));
    for (let k = 1; k <= n; k++) res.push({ x: lerp(a.x, b.x, k / n), z: lerp(a.z, b.z, k / n), s: lerp(a.s, b.s, k / n) });
  }
  return res;
}
function offsetLine(pts, off) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let dx = b.x - a.x, dz = b.z - a.z;
    const L = Math.hypot(dx, dz) || 1;
    return { x: p.x - (dz / L) * off, z: p.z + (dx / L) * off };
  });
}
function ribbon(a, pts, w0, w1, y, vs, hf, u0 = 0, u1 = 1, col = WHITE) {
  const base = a.p.length / 3;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(pts.length - 1, i + 1)];
    let dx = q1.x - q0.x, dz = q1.z - q0.z;
    const L = Math.hypot(dx, dz) || 1;
    (dx /= L), (dz /= L);
    for (const [w, u] of [[w0, u0], [w1, u1]]) {
      const x = p.x - dz * w, z = p.z + dx * w;
      V(a, x, hf(x, z, p.s) + y, z, 0, 1, 0, u, p.s / vs, col);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const k = base + i * 2;
    a.i.push(k, k + 1, k + 3, k, k + 3, k + 2);
  }
}

// ---------- ponti ----------
const bridgeGrid = new Grid(24, -2500, -2800, 2500, 2800);
function addDeck(pts, half, list) {
  const cum = cumOf(pts), len = cum[cum.length - 1];
  const ya = baseHeight(pts[0].x, pts[0].z), yb = baseHeight(pts[pts.length - 1].x, pts[pts.length - 1].z);
  const deck = (s) => lerp(ya, yb, s / len) + Math.sin((Math.PI * clamp(s, 0, len)) / len) * Math.min(1.2, len * 0.015);
  for (let i = 1; i < pts.length; i++) {
    const sg = { ax: pts[i - 1].x, az: pts[i - 1].z, bx: pts[i].x, bz: pts[i].z, s0: cum[i - 1], s1: cum[i], half, deck };
    bridgeGrid.add(sg, Math.min(sg.ax, sg.bx) - half, Math.min(sg.az, sg.bz) - half, Math.max(sg.ax, sg.bx) + half, Math.max(sg.az, sg.bz) + half);
  }
  list.push({ pts, cum, len, deck, half });
  return deck;
}
// quota del suolo calpestabile: terreno o impalcato di un ponte (se ci si arriva da sopra)
export function groundAt(x, z, yRef = 1e9) {
  let g = heightAt(x, z);
  bridgeGrid.query(x, z, x, z, (s) => {
    const q = segClosest(x, z, s.ax, s.az, s.bx, s.bz);
    if (q.d > s.half) return;
    const y = s.deck(lerp(s.s0, s.s1, q.t)) + 0.08;
    if (y > g && yRef > y - 2.2) g = y;
  });
  return g;
}

// ---------- grafo ----------
export const edgeGrid = new Grid(32, -2500, -2800, 2500, 2800);
for (const e of M.edges)
  for (let i = 1; i < e.pts.length; i++) {
    const a = e.pts[i - 1], b = e.pts[i];
    edgeGrid.add({ e, i, ax: a.x, az: a.z, bx: b.x, bz: b.z }, a.x, a.z, b.x, b.z);
  }
export const NEAR = { e: null, d: 0, s: 0, x: 0, z: 0 };
export function nearestEdge(x, z, maxD = 40, filter = null) {
  let best = maxD;
  NEAR.e = null;
  edgeGrid.query(x - maxD, z - maxD, x + maxD, z + maxD, (sg) => {
    if (filter && !filter(sg.e)) return;
    const q = segClosest(x, z, sg.ax, sg.az, sg.bx, sg.bz);
    if (q.d < best) {
      best = q.d;
      NEAR.e = sg.e;
      NEAR.d = q.d;
      NEAR.x = q.x;
      NEAR.z = q.z;
      NEAR.s = sg.e.cum[sg.i - 1] + q.t * (sg.e.cum[sg.i] - sg.e.cum[sg.i - 1]);
    }
  });
  return NEAR.e;
}
for (const n of M.nodes) {
  const inc = n.edges.map((i) => M.edges[i]).filter((e) => e.cls <= 9);
  n.deg = inc.length;
  n.r = n.deg >= 3 ? Math.min(14, Math.max(...inc.map((e) => e.width)) * 0.55 + 1.2) : 0;
  n.sigOff = Math.random() * 34;
}

// corsie per il traffico (si guida a destra)
export const lanes = [];
export const lanesFrom = new Map();
const SPEED = [25, 20, 14, 13.5, 12.5, 11, 10, 6];
for (const e of M.edges) {
  if (!DRIVABLE(e.cls) || e.len < 1.5) continue;
  for (const dir of e.oneway ? [1] : [1, -1]) {
    const from = dir > 0 ? e.a : e.b, to = dir > 0 ? e.b : e.a;
    const raw = dir > 0 ? e.pts : e.pts.slice().reverse();
    const cum = cumOf(raw), len = cum[cum.length - 1];
    let rs = M.nodes[from].r, re = M.nodes[to].r;
    if (len - rs - re < 2) rs = re = 0;
    const base = slice(raw, cum, rs, len - re, 1e9);
    const pts = e.oneway ? base.map((p) => ({ x: p.x, z: p.z })) : offsetLine(base, Math.min(e.width / 4, 2.1));
    const lane = { id: lanes.length, e, dir, from, to, pts, cum: cumOf(pts), speed: e.roundabout ? 8 : SPEED[e.cls], sig: -1 };
    lane.len = lane.cum[lane.cum.length - 1];
    lanes.push(lane);
    if (!lanesFrom.has(from)) lanesFrom.set(from, []);
    lanesFrom.get(from).push(lane);
  }
}
export const laneAt = (lane, s) => pointAt(lane.pts, lane.cum, s);

// A* sui nodi; ritorna l'elenco di corsie (o null)
export function findPath(from, to, ignoreOneway = false) {
  if (from === to) return [];
  const N = M.nodes.length, g = new Float64Array(N).fill(Infinity), via = new Array(N), closed = new Uint8Array(N);
  const heap = [];
  const push = (n, f) => {
    heap.push([f, n]);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top[1];
  };
  const T = M.nodes[to], h = (n) => Math.hypot(M.nodes[n].x - T.x, M.nodes[n].z - T.z) / 25;
  g[from] = 0;
  push(from, h(from));
  let it = 0;
  while (heap.length && it++ < 40000) {
    const n = pop();
    if (n === to) break;
    if (closed[n]) continue;
    closed[n] = 1;
    const outs = lanesFrom.get(n) || [];
    const extra = ignoreOneway ? M.nodes[n].edges.map((i) => M.edges[i]).filter((e) => DRIVABLE(e.cls) && e.oneway && e.b === n) : [];
    for (const l of outs) {
      const c = g[n] + l.len / l.speed;
      if (c < g[l.to]) (g[l.to] = c), (via[l.to] = l), push(l.to, c + h(l.to));
    }
    for (const e of extra) {
      const c = g[n] + e.len / 10;
      if (c < g[e.a]) (g[e.a] = c), (via[e.a] = { e, from: n, to: e.a, rev: true }), push(e.a, c + h(e.a));
    }
  }
  if (!via[to]) return null;
  const path = [];
  for (let n = to; n !== from; n = via[n].from) path.push(via[n]);
  return path.reverse();
}
// nodo del grafo stradale più adatto vicino a un punto
export function nearestNode(x, z) {
  const e = nearestEdge(x, z, 150, (e) => DRIVABLE(e.cls));
  if (!e) return -1;
  const a = M.nodes[e.a], b = M.nodes[e.b];
  return Math.hypot(a.x - x, a.z - z) < Math.hypot(b.x - x, b.z - z) ? e.a : e.b;
}
// polilinea (centri strada) di un percorso, per GPS e mappa
export function pathLine(path) {
  const out = [];
  for (const l of path) {
    const pts = l.rev || l.dir < 0 ? l.e.pts.slice().reverse() : l.e.pts;
    for (const p of pts) out.push(p);
  }
  return out;
}

// semafori: fase per gruppo di direzioni
export function signalState(node, group) {
  const t = (G.time + node.sigOff) % 34;
  if (group === 0) return t < 13 ? 0 : t < 16 ? 1 : 2;
  return t < 17 ? 2 : t < 30 ? 0 : t < 33 ? 1 : 2;
}

// ---------- costruzione grafica ----------
export const sidewalkEdges = [];
const decks = [];
let lensMesh = null, pools = null, lampHeadMat = null, wetMats = [], wetK = -1;
const heads = [];
export function buildRoads(scene, q) {
  const mk = (t, off, extra = {}) => {
    const m = new THREE.MeshLambertMaterial({ map: t, vertexColors: true, polygonOffset: true, polygonOffsetFactor: off, polygonOffsetUnits: off * 2, ...extra });
    m.userData.noShadow = true;
    return m;
  };
  const RM = {
    main: mk(asphalt('main'), -2), oneway: mk(asphalt('oneway'), -2), plain: mk(asphalt('plain'), -2), junction: mk(asphalt('plain'), -3),
    porphyry: mk(porphyry(), -2), gravel: mk(plainTex('#9b9080', 50, 21), -1), path: mk(plainTex('#aaa293', 34, 22), -1),
    sidewalk: mk(plainTex('#bab6ad', 18, 23, 64), -1), zebra: mk(zebraTex(), -4), rail: mk(railTex(), -2),
    concrete: new THREE.MeshLambertMaterial({ map: plainTex('#a9a7a1', 25, 24, 128), vertexColors: true }),
  };
  wetMats = [[RM.main, 0.34], [RM.oneway, 0.34], [RM.plain, 0.34], [RM.junction, 0.34], [RM.zebra, 0.3], [RM.porphyry, 0.3], [RM.sidewalk, 0.22], [RM.gravel, 0.15], [RM.path, 0.15]];
  for (const e of M.edges) {
    if (e.bridge) e.deck = addDeck(e.pts, e.width / 2 + 0.6, decks);
    e.hf = e.bridge ? (x, z, s) => e.deck(s) : (x, z) => heightAt(x, z);
  }
  // marciapiedi solo dove ci sono case vicino
  for (const e of M.edges) {
    e.urban = false;
    if (e.cls < 2 || e.cls > 7 || e.link || e.bridge) continue;
    const m = e.pts[Math.floor(e.pts.length / 2)];
    bGrid.query(m.x - 28, m.z - 28, m.x + 28, m.z + 28, () => {
      e.urban = true;
      return false;
    });
    if (e.urban) sidewalkEdges.push(e);
  }
  const lampPos = [], poolPos = [];
  for (const e of M.edges) {
    const ra = e.cls <= 9 ? M.nodes[e.a].r : 0, rb = e.cls <= 9 ? M.nodes[e.b].r : 0;
    if (e.len - ra - rb < 0.8) continue;
    const pts = slice(e.pts, e.cum, ra, e.len - rb);
    const m = pts[Math.floor(pts.length / 2)];
    const w = e.width;
    let mat;
    if (e.cls === 9) mat = RM.porphyry;
    else if (e.cls === 10) mat = RM.gravel;
    else if (e.cls === 11) mat = RM.path;
    else if (e.cls >= 7 || w < 5.5) mat = RM.plain;
    else mat = e.oneway ? RM.oneway : RM.main;
    ribbon(acc(m.x, m.z, mat), pts, -w / 2, w / 2, e.cls >= 10 ? 0.04 : 0.06, e.cls === 9 ? 3 : 8, e.hf);
    if (e.bridge) {
      // impalcato, parapetti
      const ac = acc(m.x, m.z, RM.concrete);
      ribbon(ac, pts, w / 2 + 0.5, -w / 2 - 0.5, -0.9, 4, e.hf); // faccia verso il basso
      for (const side of [-1, 1]) {
        const rail = offsetLine(pts, side * (w / 2 + 0.35));
        for (let i = 1; i < rail.length; i++) {
          const a = rail[i - 1], b = rail[i], L = Math.hypot(b.x - a.x, b.z - a.z), ya = e.deck(pts[i - 1].s), yb = e.deck(pts[i].s);
          box(ac, (a.x + b.x) / 2, (ya + yb) / 2, (a.z + b.z) / 2, L + 0.05, 1.05, 0.3, Math.atan2(b.x - a.x, b.z - a.z) + Math.PI / 2, WHITE, 0.5);
          const nx = (b.z - a.z) / L, nz = -(b.x - a.x) / L;
          wallGrid.add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, nx: nx * side, nz: nz * side, y0: Math.min(ya, yb) - 1, y1: Math.max(ya, yb) + 1.05, b: null }, a.x, a.z, b.x, b.z);
        }
      }
      for (let s = 12; s < e.len - 6; s += 22) {
        const p = pointAt(e.pts, e.cum, s), gy = heightAt(p.x, p.z), dy = e.deck(s);
        if (dy - gy > 2) box(ac, p.x, gy - 1, p.z, 1.2, dy - gy, w * 0.7, Math.atan2(p.dx, p.dz) + Math.PI / 2, WHITE, 0.5);
      }
    }
    if (e.urban) {
      const as = acc(m.x, m.z, RM.sidewalk);
      ribbon(as, pts, w / 2, w / 2 + 2.2, 0.16, 2, e.hf, 0, 2.2 / 2);
      ribbon(as, pts, -w / 2 - 2.2, -w / 2, 0.16, 2, e.hf, 0, 2.2 / 2);
      // lampioni alternati sui due lati
      for (let s = ra + 10, k = 0; s < e.len - rb - 6; s += 29, k++) {
        const p = pointAt(e.pts, e.cum, s), side = k % 2 ? 1 : -1, rx = -p.dz * side, rz = p.dx * side;
        const x = p.x + rx * (w / 2 + 0.7), z = p.z + rz * (w / 2 + 0.7);
        lampPos.push([x, heightAt(x, z) + 0.16, z, Math.atan2(side * p.dx, side * p.dz)]);
        const px = p.x + rx * (w / 2 - 1.2), pz = p.z + rz * (w / 2 - 1.2);
        poolPos.push([px, heightAt(px, pz) + 0.12, pz]);
      }
    }
  }
  // incroci: poligono fra le estremità tagliate
  for (const n of M.nodes) {
    if (n.deg < 3) continue;
    const corners = [];
    let allPed = true;
    for (const ei of n.edges) {
      const e = M.edges[ei];
      if (e.cls > 9) continue;
      if (e.cls !== 9) allPed = false;
      const fwd = e.a === n.id, s = Math.min(n.r, e.len), p = pointAt(e.pts, e.cum, fwd ? s : e.len - s);
      const dx = fwd ? p.dx : -p.dx, dz = fwd ? p.dz : -p.dz, h = e.width / 2;
      for (const sd of [-1, 1]) {
        const x = p.x - dz * h * sd, z = p.z + dx * h * sd;
        corners.push({ x, z, a: Math.atan2(z - n.z, x - n.x), y: e.hf(x, z, fwd ? s : e.len - s) });
      }
    }
    if (corners.length < 3) continue;
    corners.sort((a, b) => a.a - b.a);
    const a = acc(n.x, n.z, allPed ? RM.porphyry : RM.junction), cy = M.edges[n.edges[0]].bridge ? corners[0].y : heightAt(n.x, n.z);
    const c0 = V(a, n.x, cy + 0.07, n.z, 0, 1, 0, n.x / 8, n.z / 8, WHITE);
    const idx = corners.map((c) => V(a, c.x, c.y + 0.07, c.z, 0, 1, 0, c.x / 8, c.z / 8, WHITE));
    for (let i = 0; i < idx.length; i++) a.i.push(c0, idx[(i + 1) % idx.length], idx[i]);
    // strisce pedonali sulle strade urbane
    // solo strade di quartiere larghe, sempre ai semafori, altrimenti su un braccio su due
    for (const ei of n.edges) {
      const e = M.edges[ei];
      if (!e.urban || e.width < 5.5 || e.cls > 6 || e.len < n.r + 9 || (!n.signal && hash2(n.id, ei) < 0.45)) continue;
      const fwd = e.a === n.id;
      const s0 = fwd ? n.r + 0.8 : e.len - n.r - 3.4, s1 = s0 + 2.6;
      const pts = slice(e.pts, e.cum, s0, s1, 3);
      const mm = pts[0];
      ribbon(acc(mm.x, mm.z, RM.zebra), pts.map((p) => ({ ...p, s: p.s * 0 })), -e.width / 2 + 0.5, e.width / 2 - 0.5, 0.08, 1, e.hf, 0, e.width - 1);
    }
  }
  // ferrovia, pali della linea aerea, banchine
  const catenary = [];
  for (const r of M.rail) {
    const cum = cumOf(r.pts), len = cum[cum.length - 1];
    if (len < 2) continue;
    const deck = r.bridge ? addDeck(r.pts, 2.2, decks) : null;
    const hf = deck ? (x, z, s) => deck(s) : (x, z) => heightAt(x, z);
    const pts = slice(r.pts, cum, 0, len);
    const m = pts[Math.floor(pts.length / 2)];
    ribbon(acc(m.x, m.z, RM.rail), pts, -1.7, 1.7, 0.1, 7.2, hf);
    if (deck) ribbon(acc(m.x, m.z, RM.concrete), pts, -2.4, 2.4, -1, 4, hf);
    for (let s = 20; s < len; s += 48) {
      const p = pointAt(r.pts, cum, s);
      catenary.push([p.x + p.dz * 2.6, hf(p.x, p.z, s), p.z - p.dx * 2.6, Math.atan2(p.dx, p.dz)]);
    }
  }
  for (const pl of M.platforms) {
    const cum = cumOf(pl), len = cum[cum.length - 1];
    if (len < 4) continue;
    const pts = slice(pl, cum, 0, len, 5), m = pts[Math.floor(pts.length / 2)];
    const hf = (x, z) => heightAt(x, z);
    ribbon(acc(m.x, m.z, RM.sidewalk), pts, -2, 2, 0.85, 2, hf, 0, 2);
    for (const sd of [-2, 2]) {
      const a = acc(m.x, m.z, RM.concrete);
      const line = offsetLine(pts, sd);
      for (let i = 1; i < line.length; i++) {
        const A = line[i - 1], B = line[i];
        face(a, [[A.x, heightAt(A.x, A.z) - 0.3, A.z], [B.x, heightAt(B.x, B.z) - 0.3, B.z], [B.x, heightAt(B.x, B.z) + 0.85, B.z], [A.x, heightAt(A.x, A.z) + 0.85, A.z]], WHITE, (p) => [(p[0] + p[2]) / 4, p[1] / 4]);
      }
    }
  }

  // lampioni (istanziati) e pozze di luce notturne
  const poleMat = new THREE.MeshLambertMaterial({ color: '#3b3d40' });
  lampHeadMat = new THREE.MeshLambertMaterial({ color: '#d8d4c8', emissive: '#ffd59a', emissiveIntensity: 0 });
  const pole = new THREE.CylinderGeometry(0.07, 0.11, 6.6, 6).translate(0, 3.3, 0);
  const arm = new THREE.BoxGeometry(1.7, 0.08, 0.08).translate(0.85, 6.5, 0);
  const head = new THREE.BoxGeometry(0.62, 0.14, 0.32).translate(1.55, 6.42, 0);
  const lampGeo = mergeGeometries([pole, arm, head], true);
  const lamps = new THREE.InstancedMesh(lampGeo, [poleMat, poleMat, lampHeadMat], lampPos.length);
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
  lampPos.forEach(([x, y, z, a], i) => {
    lamps.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), qn.setFromAxisAngle(up, a), one));
    addPost(x, z, 0.12, y - 0.5, y + 6.6, { im: lamps, i, a, pool: i < poolPos.length ? i : -1 });
  });
  lamps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lamps.computeBoundingSphere();
  scene.add(lamps);
  const poolMat = new THREE.MeshBasicMaterial({ map: glowTex(), color: '#ffc982', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 });
  pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), poolMat, poolPos.length);
  poolPos.forEach(([x, y, z], i) => pools.setMatrixAt(i, m4.makeTranslation(x, y, z)));
  pools.computeBoundingSphere();
  pools.visible = false;
  scene.add(pools);
  const catGeo = mergeGeometries([new THREE.CylinderGeometry(0.12, 0.15, 7.5, 6).translate(0, 3.75, 0), new THREE.BoxGeometry(0.1, 0.1, 3.4).translate(0, 7, -1.6)]);
  const cat = new THREE.InstancedMesh(catGeo, poleMat, catenary.length);
  catenary.forEach(([x, y, z, a], i) => {
    cat.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), qn.setFromAxisAngle(up, a + Math.PI / 2), one));
    addPost(x, z, 0.16, y - 0.5, y + 7.5);
  });
  cat.computeBoundingSphere();
  scene.add(cat);

  // semafori
  const lens = [];
  for (const n of M.nodes) {
    if (!n.signal) continue;
    const appr = (n.edges || []).map((i) => M.edges[i]).filter((e) => DRIVABLE(e.cls) && (!e.oneway || e.b === n.id));
    let d0 = null;
    for (const e of appr) {
      const fwdIn = e.b === n.id; // traffico che arriva percorre l'arco verso n
      const s = fwdIn ? Math.max(0, e.len - n.r - 1) : Math.min(e.len, n.r + 1);
      const p = pointAt(e.pts, e.cum, s);
      const dx = fwdIn ? p.dx : -p.dx, dz = fwdIn ? p.dz : -p.dz; // direzione di marcia in arrivo
      if (!d0) d0 = [dx, dz];
      const group = Math.abs(dx * d0[0] + dz * d0[1]) > 0.7 ? 0 : 1;
      for (const l of lanesFrom.get(fwdIn ? e.a : e.b) || []) if (l.e === e && l.to === n.id) l.sig = group;
      const x = p.x - dz * (e.width / 2 + 0.9), z = p.z + dx * (e.width / 2 + 0.9), y = heightAt(x, z);
      const ac = acc(x, z, MAT_POLE());
      box(ac, x, y, z, 0.16, 3.6, 0.16, 0, DARK);
      addPost(x, z, 0.1, y - 0.5, y + 3.6);
      const ang = Math.atan2(-dx, -dz);
      box(ac, x - dx * 0.15, y + 2.6, z - dz * 0.15, 0.36, 1.05, 0.24, ang, DARK);
      const h = { node: n, group, idx: lens.length, last: -1 };
      for (let k = 0; k < 3; k++) lens.push([x - dx * 0.3, y + 3.45 - k * 0.32, z - dz * 0.3]);
      heads.push(h);
    }
  }
  lensMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshBasicMaterial(), Math.max(1, lens.length));
  lens.forEach(([x, y, z], i) => {
    lensMesh.setMatrixAt(i, m4.makeTranslation(x, y, z));
    lensMesh.setColorAt(i, OFF);
  });
  lensMesh.count = lens.length;
  lensMesh.computeBoundingSphere();
  scene.add(lensMesh);
  buildXmasLights(scene);
}
// luminarie di dicembre tese sopra le vie del centro storico, accese di notte
const XMAS = new Set(['Corso Bettini', 'Via Rialto', 'Via Roma', 'Via della Terra', 'Via Mercerie', 'Via Portici', 'Via Santa Maria', 'Via Valbusa Grande', 'Via Setaioli', 'Piazza del Podestà', 'Piazza Malfatti', 'Via Gerolamo Tartarotti', 'Via Paganini', 'Piazza Rosmini', 'Via Carlo Bertolini', 'Via Calcinari']);
let xmasMat = null;
function buildXmasLights(scene) {
  const bulbs = [], cable = [], PAL = ['#ffd27a', '#fff1d0', '#ffd27a', '#bfe4ff'];
  for (const e of M.edges) {
    if (!XMAS.has(e.name) || e.len < 14) continue;
    for (let s = 7, k = 0; s < e.len - 5; s += 12, k++) {
      const p = pointAt(e.pts, e.cum, s), half = e.width / 2 + 1.2, nx = -p.dz, nz = p.dx;
      const ax = p.x + nx * half, az = p.z + nz * half, bx = p.x - nx * half, bz = p.z - nz * half;
      const y = groundAt(p.x, p.z, heightAt(p.x, p.z) + 3) + 6.2, ya = y, yb = y, n = Math.max(6, Math.round(half * 2 / 0.8));
      const col = PAL[(e.id + k) % PAL.length];
      let prev = null;
      for (let i = 0; i <= n; i++) {
        const t = i / n, q = [lerp(ax, bx, t), lerp(ya, yb, t) - 4 * t * (1 - t) * 0.55, lerp(az, bz, t)];
        if (prev) cable.push(...prev, ...q);
        prev = q;
        if (i > 0 && i < n) bulbs.push(q[0], q[1] - 0.05, q[2], col);
      }
    }
  }
  if (!bulbs.length) return;
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(cable, 3));
  const line = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#1d1d1d' }));
  scene.add(line);
  const n = bulbs.length / 4;
  xmasMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
  const im = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.075), xmasMat, n);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    im.setMatrixAt(i, m4.makeTranslation(bulbs[i * 4], bulbs[i * 4 + 1], bulbs[i * 4 + 2]));
    im.setColorAt(i, c.set(bulbs[i * 4 + 3]));
  }
  im.computeBoundingSphere();
  scene.add(im);
}
// lampione abbattuto da un'auto: si piega nella direzione dell'urto e smette di collidere
const _bm = new THREE.Matrix4(), _bq = new THREE.Quaternion(), _bq2 = new THREE.Quaternion(), _bv = new THREE.Vector3(), _bs = new THREE.Vector3(1, 1, 1), _by = new THREE.Vector3(0, 1, 0);
export function breakPost(o, vx, vz) {
  const b = o.brk;
  if (!b || b.down) return;
  b.down = true;
  o.y1 = -1e9;
  const L = Math.hypot(vx, vz) || 1;
  b.im.getMatrixAt(b.i, _bm);
  _bq2.setFromAxisAngle(_bv.set(vz / L, 0, -vx / L), 1.35);
  _bq.setFromAxisAngle(_by, b.a).premultiply(_bq2);
  _bm.compose(_bv.setFromMatrixPosition(_bm), _bq, _bs);
  b.im.setMatrixAt(b.i, _bm);
  b.im.instanceMatrix.needsUpdate = true;
  if (b.pool >= 0 && pools) {
    pools.setMatrixAt(b.pool, _bm.makeScale(0, 0, 0));
    pools.instanceMatrix.needsUpdate = true;
  }
}
const DARK = new THREE.Color('#2e3134'), OFF = new THREE.Color(0.05, 0.05, 0.05);
const ON = [new THREE.Color(0.1, 3, 0.6), new THREE.Color(3, 1.8, 0.1), new THREE.Color(3, 0.15, 0.08)];
let poleMatCache = null;
const MAT_POLE = () => (poleMatCache ||= new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true }));

export function updateRoads() {
  // asfalto bagnato: più scuro finché piove
  const wk = Math.round(clamp(G.rainAmt || 0, 0, 1) * 20) / 20;
  if (wk !== wetK) {
    wetK = wk;
    for (const [m, k] of wetMats) m.color.setScalar(1 - k * wk);
  }
  if (lensMesh && heads.length) {
    let dirty = false;
    for (const h of heads) {
      const st = signalState(h.node, h.group);
      if (st === h.last) continue;
      h.last = st;
      dirty = true;
      lensMesh.setColorAt(h.idx, st === 2 ? ON[2] : OFF);
      lensMesh.setColorAt(h.idx + 1, st === 1 ? ON[1] : OFF);
      lensMesh.setColorAt(h.idx + 2, st === 0 ? ON[0] : OFF);
    }
    if (dirty) lensMesh.instanceColor.needsUpdate = true;
  }
  if (xmasMat) xmasMat.color.setScalar(0.35 + G.night * 2.2);
  if (pools) {
    pools.visible = G.night > 0.05;
    pools.material.opacity = G.night * 0.55;
    lampHeadMat.emissiveIntensity = G.night * 3;
  }
}
