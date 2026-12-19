// Funzioni di base condivise: matematica, numeri casuali, griglie spaziali.
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const wrapAngle = (a) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
export const dampAngle = (a, b, k, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-k * dt));
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = (arr, r = Math.random) => arr[Math.floor(r() * arr.length)];
export const chance = (p) => Math.random() < p;

export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const hash2 = (x, z) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// rumore a valori, liscio, ~[0,1]
export function vnoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j;
  const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return (a + (b - a) * su) * (1 - sv) + (c + (d - c) * su) * sv;
}

// punto più vicino su un segmento: risultato in SEG (niente allocazioni nei cicli caldi)
export const SEG = { d: 0, t: 0, x: 0, z: 0 };
export function segClosest(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
  let t = L2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / L2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  SEG.t = t;
  SEG.x = ax + dx * t;
  SEG.z = az + dz * t;
  SEG.d = Math.hypot(px - SEG.x, pz - SEG.z);
  return SEG;
}
export function pointInPoly(x, z, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}
export function signedArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].z - pts[i].x * pts[j].z;
  return s / 2;
}
export function centroid(pts) {
  let x = 0, z = 0;
  for (const p of pts) (x += p.x), (z += p.z);
  return { x: x / pts.length, z: z / pts.length };
}
// intersezione raggio 2D (o + d t) con segmento ab: t o Infinity
export function raySeg(ox, oz, dx, dz, ax, az, bx, bz) {
  const ex = bx - ax, ez = bz - az, den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const fx = ax - ox, fz = az - oz;
  const t = (fx * ez - fz * ex) / den, u = (fx * dz - fz * dx) / den;
  return t >= 0 && u >= 0 && u <= 1 ? t : Infinity;
}

// griglia statica: gli oggetti si registrano su tutte le celle del loro rettangolo
let STAMP = 0;
export class Grid {
  constructor(cell, minX, minZ, maxX, maxZ) {
    this.c = cell;
    this.x0 = minX;
    this.z0 = minZ;
    this.w = Math.ceil((maxX - minX) / cell) + 1;
    this.h = Math.ceil((maxZ - minZ) / cell) + 1;
    this.cells = new Array(this.w * this.h);
  }
  ix(x) {
    return clamp(Math.floor((x - this.x0) / this.c), 0, this.w - 1);
  }
  iz(z) {
    return clamp(Math.floor((z - this.z0) / this.c), 0, this.h - 1);
  }
  add(item, x0, z0, x1, z1) {
    for (let j = this.iz(Math.min(z0, z1)); j <= this.iz(Math.max(z0, z1)); j++)
      for (let i = this.ix(Math.min(x0, x1)); i <= this.ix(Math.max(x0, x1)); i++) (this.cells[j * this.w + i] ||= []).push(item);
  }
  // fn(item) una volta per oggetto; se fn ritorna false si ferma
  query(x0, z0, x1, z1, fn) {
    const s = ++STAMP;
    for (let j = this.iz(z0), j1 = this.iz(z1); j <= j1; j++)
      for (let i = this.ix(x0), i1 = this.ix(x1); i <= i1; i++) {
        const c = this.cells[j * this.w + i];
        if (c)
          for (const it of c)
            if (it._s !== s) {
              it._s = s;
              if (fn(it) === false) return;
            }
      }
  }
}

// griglia dinamica ricostruita a ogni frame (veicoli, persone)
export class DynGrid {
  constructor(cell = 16) {
    this.c = cell;
    this.map = new Map();
  }
  clear() {
    for (const a of this.map.values()) a.length = 0;
  }
  key(i, j) {
    return (i + 4096) * 8192 + (j + 4096);
  }
  add(o, x, z) {
    const k = this.key(Math.floor(x / this.c), Math.floor(z / this.c));
    let a = this.map.get(k);
    if (!a) this.map.set(k, (a = []));
    a.push(o);
  }
  near(x, z, r, fn) {
    const c = this.c;
    for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++)
      for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
        const a = this.map.get(this.key(i, j));
        if (a) for (const o of a) fn(o);
      }
  }
}

export const fmtMoney = (v) => '€ ' + Math.floor(v).toLocaleString('it-IT');
