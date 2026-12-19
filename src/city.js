// Edifici veri (impronte OSM) estrusi sul terreno, tetti a padiglione/capanna, collisioni con i muri.
import * as THREE from 'three';
import { M } from './data.js';
import { heightAt, snowU } from './terrain.js';
import { Grid, signedArea, centroid, pointInPoly, segClosest, raySeg, rng, hash2 } from './util.js';
import { facade, roofTiles, flatRoof } from './textures.js';

export const wallGrid = new Grid(24, -2500, -2800, 2500, 2800);
export const bGrid = new Grid(48, -2500, -2800, 2500, 2800);
export const buildings = [];
export const chunkMeshes = [];

// ---------- accumulatori di geometria per blocco (400 m) e materiale ----------
const chunks = new Map();
export function acc(x, z, mat) {
  const key = Math.floor(x / 400) + ',' + Math.floor(z / 400);
  let ch = chunks.get(key);
  if (!ch) chunks.set(key, (ch = new Map()));
  let a = ch.get(mat);
  if (!a) ch.set(mat, (a = { p: [], n: [], u: [], c: [], i: [] }));
  return a;
}
export const V = (a, x, y, z, nx, ny, nz, u, v, col) => {
  a.p.push(x, y, z);
  a.n.push(nx, ny, nz);
  a.u.push(u, v);
  a.c.push(col.r, col.g, col.b);
  return a.p.length / 3 - 1;
};
// poligono piano convesso/ventaglio; verts [[x,y,z]], uv da funzione
export function face(a, verts, col, uvf, up = false) {
  let [p0, p1, p2] = verts;
  let nx = (p1[1] - p0[1]) * (p2[2] - p0[2]) - (p1[2] - p0[2]) * (p2[1] - p0[1]);
  let ny = (p1[2] - p0[2]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[2] - p0[2]);
  let nz = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
  const L = Math.hypot(nx, ny, nz) || 1;
  (nx /= L), (ny /= L), (nz /= L);
  let order = verts;
  if (up && ny < 0) (order = verts.slice().reverse()), (nx = -nx), (ny = -ny), (nz = -nz);
  const base = order.map((p) => V(a, p[0], p[1], p[2], nx, ny, nz, ...uvf(p, nx, ny, nz), col));
  for (let k = 1; k < base.length - 1; k++) a.i.push(base[0], base[k], base[k + 1]);
}
// scatola orientata (angolo attorno a y), senza fondo
export function box(a, cx, y0, cz, sx, sy, sz, ang, col, uvScale = 0.5) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = (lx, ly, lz) => [cx + lx * c + lz * s, y0 + ly, cz - lx * s + lz * c];
  const hx = sx / 2, hz = sz / 2;
  const q = [
    [P(-hx, 0, hz), P(hx, 0, hz), P(hx, sy, hz), P(-hx, sy, hz)],
    [P(hx, 0, -hz), P(-hx, 0, -hz), P(-hx, sy, -hz), P(hx, sy, -hz)],
    [P(hx, 0, hz), P(hx, 0, -hz), P(hx, sy, -hz), P(hx, sy, hz)],
    [P(-hx, 0, -hz), P(-hx, 0, hz), P(-hx, sy, hz), P(-hx, sy, -hz)],
    [P(-hx, sy, hz), P(hx, sy, hz), P(hx, sy, -hz), P(-hx, sy, -hz)],
  ];
  for (const f of q) face(a, f, col, (p, nx, ny) => (Math.abs(ny) > 0.5 ? [p[0] * uvScale, p[2] * uvScale] : [(p[0] + p[2]) * uvScale, p[1] * uvScale]));
}
export function flushChunks(scene, castShadow = true) {
  for (const [key, ch] of chunks) {
    const [ix, iz] = key.split(',').map(Number);
    for (const [mat, a] of ch) {
      if (!a.i.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(a.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(a.n, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(a.u, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(a.c, 3));
      g.setIndex(a.i);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, mat);
      m.castShadow = castShadow && !mat.userData.noShadow;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      m.userData.cx = ix * 400 + 200;
      m.userData.cz = iz * 400 + 200;
      scene.add(m);
      chunkMeshes.push(m);
    }
  }
  chunks.clear();
}

// ---------- materiali ----------
function tintMat(t) {
  const m = new THREE.MeshLambertMaterial({ map: t.map, emissiveMap: t.emissive, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', 'vec4 texelColor = texture2D( map, vMapUv );\ndiffuseColor.rgb *= texelColor.rgb;\nfloat tintMask = texelColor.a;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= mix(vec3(1.0), vColor.rgb, tintMask);');
  };
  return m;
}
export const MAT = {};
const PAL = {
  res: ['#e3c48f', '#dcae84', '#e9d5a6', '#efe2c6', '#e2b9a5', '#c98f6c', '#e8dcc0', '#d9c39a', '#cfd1b8', '#eeeae0', '#d7a98c', '#e6cfa0', '#e9c9b4', '#d8b77c'],
  com: ['#e4e2dc', '#d2d0ca', '#c9c4b9', '#ddd6c8', '#bfc3c6', '#e8e0cf'],
  ind: ['#c2c5c7', '#9aa6b0', '#c7c0b0', '#a9b0a4', '#d0cdc6', '#b8b2a5'],
  stone: ['#e2d9c8', '#d6ccb9', '#cbbfa9', '#e8e1d2'],
};
const ROOF = ['#a5532f', '#b5603b', '#934a2f', '#a35d3e', '#b86c45', '#8c4a34', '#9e4f33'];
const col = (hex) => new THREE.Color(hex);
const PALC = Object.fromEntries(Object.entries(PAL).map(([k, v]) => [k, v.map(col)]));
const ROOFC = ROOF.map(col);
const GREY = [col('#8c8a86'), col('#9b9893'), col('#7d7c79')];

export function initMaterials(size) {
  for (const s of ['res', 'res2', 'res3', 'com', 'ind', 'stone']) MAT[s] = tintMat(facade(s, s.length * 17 + s.charCodeAt(0), size));
  MAT.tiles = new THREE.MeshLambertMaterial({ map: roofTiles(), vertexColors: true });
  MAT.flat = new THREE.MeshLambertMaterial({ map: flatRoof(), vertexColors: true });
  // tetti imbiancati quando nevica
  for (const m of [MAT.tiles, MAT.flat])
    m.onBeforeCompile = (sh) => {
      sh.uniforms.snowCover = snowU;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float snowCover;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.92, 0.96), snowCover * 0.85);');
    };
}
export function setNightWindows(k) {
  for (const s of ['res', 'res2', 'res3', 'com', 'ind', 'stone']) MAT[s].emissiveIntensity = k * 1.25;
}

// ---------- tetti ----------
export function obb(pts) {
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 0.5) continue;
    const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L;
    let mnu = 1e9, mxu = -1e9, mnv = 1e9, mxv = -1e9;
    for (const p of pts) {
      const pu = p.x * ux + p.z * uz, pv = -p.x * uz + p.z * ux;
      if (pu < mnu) mnu = pu;
      if (pu > mxu) mxu = pu;
      if (pv < mnv) mnv = pv;
      if (pv > mxv) mxv = pv;
    }
    const area = (mxu - mnu) * (mxv - mnv);
    if (!best || area < best.area) best = { area, ux, uz, mnu, mxu, mnv, mxv };
  }
  if (!best) return null;
  const cu = (best.mnu + best.mxu) / 2, cv = (best.mnv + best.mxv) / 2;
  let o = { area: best.area, ux: best.ux, uz: best.uz, cx: cu * best.ux - cv * best.uz, cz: cu * best.uz + cv * best.ux, hu: (best.mxu - best.mnu) / 2, hv: (best.mxv - best.mnv) / 2 };
  if (o.hv > o.hu) o = { ...o, ux: -o.uz, uz: o.ux, hu: o.hv, hv: o.hu };
  return o;
}
const roofUV = (p, nx, ny, nz) => {
  // u lungo la gronda (orizzontale), v lungo la falda
  const ex = -nz, ez = nx, el = Math.hypot(ex, ez) || 1;
  return [(p[0] * ex + p[2] * ez) / el / 2, (p[1] * 1.2 + (p[0] * nx + p[2] * nz)) / 2];
};
function pitchedRoof(a, aw, o, top, gable, pitch, color, wallCol) {
  const ov = 0.45, U = [o.ux, o.uz], W = [-o.uz, o.ux];
  const P = (su, sv, y) => [o.cx + U[0] * su + W[0] * sv, y, o.cz + U[1] * su + W[1] * sv];
  const hu = o.hu + ov, hv = o.hv + ov, rh = top + o.hv * pitch;
  if (gable) {
    const r1 = P(-hu, 0, rh), r2 = P(hu, 0, rh);
    face(a, [P(-hu, hv, top - ov * pitch), P(hu, hv, top - ov * pitch), r2, r1], color, roofUV, true);
    face(a, [P(hu, -hv, top - ov * pitch), P(-hu, -hv, top - ov * pitch), r1, r2], color, roofUV, true);
    // timpani nel colore del muro
    for (const su of [-1, 1]) {
      const tri = [P(su * o.hu, -o.hv, top), P(su * o.hu, o.hv, top), P(su * o.hu, 0, rh)];
      if (su > 0) tri.reverse();
      face(aw, tri, wallCol, (p) => [(p[0] + p[2]) / 24, (p[1] - top) / 25.6 + 0.62]);
    }
  } else {
    const d = Math.max(0, hu - hv), r1 = P(-d, 0, rh), r2 = P(d, 0, rh);
    const e = top - ov * pitch;
    face(a, [P(-hu, hv, e), P(hu, hv, e), r2, r1], color, roofUV, true);
    face(a, [P(hu, -hv, e), P(-hu, -hv, e), r1, r2], color, roofUV, true);
    face(a, [P(hu, hv, e), P(hu, -hv, e), r2], color, roofUV, true);
    face(a, [P(-hu, -hv, e), P(-hu, hv, e), r1], color, roofUV, true);
  }
}
function flatTop(a, pts, y, color) {
  const tri = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p.x, p.z)), []);
  for (const t of tri) face(a, t.map((k) => [pts[k].x, y, pts[k].z]), color, (p) => [p[0] / 8, p[2] / 8], true);
}

// ---------- edifici ----------
export function buildCity(scene, q) {
  initMaterials(q.facadeRes);
  for (const b of M.buildings) {
    let pts = b.pts.filter((p, i, arr) => {
      const n = arr[(i + 1) % arr.length];
      return Math.hypot(n.x - p.x, n.z - p.z) > 0.15;
    });
    if (pts.length < 3) continue;
    const area = signedArea(pts);
    if (area < 0) pts = pts.reverse();
    const absA = Math.abs(area), c = centroid(pts), r = rng(b.id * 7919 + 13);
    let gmin = 1e9, gmax = -1e9;
    for (const p of pts) {
      const h = heightAt(p.x, p.z);
      gmin = Math.min(gmin, h);
      gmax = Math.max(gmax, h);
    }
    const t = b.type;
    let style = t === 8 || t === 5 ? 'stone' : t === 4 || t === 6 ? 'ind' : t === 3 || t === 7 ? 'com' : r() < 0.5 ? 'res' : r() < 0.6 ? 'res2' : 'res3';
    if (b.name && /mart|museo di arte/i.test(b.name)) style = 'com';
    let h = b.h;
    if (style.startsWith('res')) h = Math.max(3.2, Math.round(h / 3.2) * 3.2) + 0.25;
    const ground = gmin, top = ground + h + (gmax - gmin), y0 = b.minH > 1 ? ground + b.minH : ground - 1.5;
    const palKey = style.startsWith('res') ? 'res' : style;
    let wallCol = PALC[palKey][Math.floor(r() * PALC[palKey].length)];
    if (b.name && /mart|museo di arte/i.test(b.name)) wallCol = col('#d9ccb0');
    const aw = acc(c.x, c.z, MAT[style]);
    const uoff = Math.floor(r() * 8) * 3;
    let cum = 0;
    let minX = 1e9, minZ = 1e9, maxX = -1e9, maxZ = -1e9;
    const rec = { id: b.id, pts, ground, top, cx: c.x, cz: c.z, type: t, name: b.name, area: absA };
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], n = pts[(i + 1) % pts.length], dx = n.x - p.x, dz = n.z - p.z, L = Math.hypot(dx, dz);
      const nx = dz / L, nz = -dx / L, u0 = (uoff + cum) / 24, u1 = (uoff + cum + L) / 24;
      cum += L;
      const vb = (y0 - ground) / 25.6, vt = (top - ground) / 25.6;
      const A = V(aw, p.x, y0, p.z, nx, 0, nz, u0, vb, wallCol), B = V(aw, n.x, y0, n.z, nx, 0, nz, u1, vb, wallCol);
      const C = V(aw, n.x, top, n.z, nx, 0, nz, u1, vt, wallCol), D = V(aw, p.x, top, p.z, nx, 0, nz, u0, vt, wallCol);
      aw.i.push(A, C, B, A, D, C);
      const seg = { ax: p.x, az: p.z, bx: n.x, bz: n.z, nx, nz, y0, y1: top, b: rec };
      wallGrid.add(seg, p.x, p.z, n.x, n.z);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    Object.assign(rec, { minX, minZ, maxX, maxZ });
    buildings.push(rec);
    bGrid.add(rec, minX, minZ, maxX, maxZ);

    // tetto
    const o = obb(pts);
    const rect = o ? absA / o.area : 0;
    const wantsPitched = b.roof === 1 || (b.roof === 2 && (t === 0 || t === 1 || t === 2 || t === 5) && absA < 2500);
    const roofCol = ROOFC[Math.floor(r() * ROOFC.length)];
    if (o && wantsPitched && rect > 0.74 && o.hv > 1.5) {
      const gable = t === 5 || (t !== 2 && r() < 0.45);
      pitchedRoof(acc(c.x, c.z, MAT.tiles), aw, o, top, gable, t === 5 ? 0.75 : 0.5 + r() * 0.12, roofCol, wallCol);
    } else {
      const flatCol = style.startsWith('res') && r() < 0.5 ? roofCol : GREY[Math.floor(r() * GREY.length)];
      flatTop(acc(c.x, c.z, style.startsWith('res') ? MAT.tiles : MAT.flat), pts, top, flatCol);
    }
    // campanile per le chiese
    if (t === 5 && o) {
      const tx = o.cx + o.ux * (o.hu - 2.6) + -o.uz * (o.hv + 2.4), tz = o.cz + o.uz * (o.hu - 2.6) + o.ux * (o.hv + 2.4);
      const tg = heightAt(tx, tz), th = top - tg + 12 + r() * 8, ang = Math.atan2(o.ux, o.uz);
      box(acc(tx, tz, MAT.stone), tx, tg - 1, tz, 4.6, th + 1, 4.6, ang, wallCol, 1 / 24);
      const sp = acc(tx, tz, MAT.tiles), yt = tg + th, s2 = 2.6;
      const cc = [[-s2, -s2], [s2, -s2], [s2, s2], [-s2, s2]].map(([lx, lz]) => [tx + lx * Math.cos(ang) + lz * Math.sin(ang), yt, tz - lx * Math.sin(ang) + lz * Math.cos(ang)]);
      const apex = [tx, yt + 7, tz], spireCol = r() < 0.5 ? col('#6f8f7f') : roofCol;
      for (let k = 0; k < 4; k++) face(sp, [cc[k], cc[(k + 1) % 4], apex], spireCol, roofUV, true);
      // perimetro della torre, antiorario, per le collisioni
      let tp = cc.map((p) => ({ x: p[0] * 0.885 + tx * 0.115, z: p[2] * 0.885 + tz * 0.115 }));
      if (signedArea(tp) < 0) tp = tp.reverse();
      for (let k = 0; k < 4; k++) {
        const A = tp[k], B = tp[(k + 1) % 4], L = Math.hypot(B.x - A.x, B.z - A.z);
        wallGrid.add({ ax: A.x, az: A.z, bx: B.x, bz: B.z, nx: (B.z - A.z) / L, nz: -(B.x - A.x) / L, y0: tg - 1, y1: yt, b: rec }, A.x, A.z, B.x, B.z);
      }
    }
    // merli per il castello
    if (t === 8) {
      const am = acc(c.x, c.z, MAT.stone);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i], n = pts[(i + 1) % pts.length], L = Math.hypot(n.x - p.x, n.z - p.z), ang = Math.atan2(n.x - p.x, n.z - p.z) + Math.PI / 2;
        for (let s = 1; s < L - 0.5; s += 2.2) {
          const k = s / L, inx = (n.z - p.z) / L, inz = -(n.x - p.x) / L;
          box(am, p.x + (n.x - p.x) * k - inx * 0.35, top, p.z + (n.z - p.z) * k - inz * 0.35, 1.1, 1.3, 0.6, ang, wallCol, 1 / 24);
        }
      }
    }
  }
}

// ---------- collisioni ----------
// pali e tronchi: cerchi statici (alberi, lampioni, semafori) per persone, auto, camera e colpi
export const postGrid = new Grid(16, -2500, -2800, 2500, 2800);
export function addPost(x, z, r, y0, y1, brk = null) {
  const o = { x, z, r, y0, y1, brk };
  postGrid.add(o, x - r, z - r, x + r, z + r);
  return o;
}
export const PUSH = { x: 0, z: 0, nx: 0, nz: 0, hit: false, post: null };
export function collideCircle(x, z, r, yLow = -1e9, yHigh = 1e9) {
  PUSH.x = x;
  PUSH.z = z;
  PUSH.hit = false;
  PUSH.post = null;
  let sx = 0, sz = 0;
  wallGrid.query(x - r - 1, z - r - 1, x + r + 1, z + r + 1, (s) => {
    if (s.y1 < yLow || s.y0 > yHigh) return;
    const q = segClosest(PUSH.x, PUSH.z, s.ax, s.az, s.bx, s.bz);
    if (q.d >= r) return;
    const side = (PUSH.x - q.x) * s.nx + (PUSH.z - q.z) * s.nz;
    let dx, dz, pen;
    if (side < 0 && q.t > 0 && q.t < 1) (dx = s.nx), (dz = s.nz), (pen = r + q.d);
    else if (q.d > 1e-6) (dx = (PUSH.x - q.x) / q.d), (dz = (PUSH.z - q.z) / q.d), (pen = r - q.d);
    else (dx = s.nx), (dz = s.nz), (pen = r);
    PUSH.x += dx * pen;
    PUSH.z += dz * pen;
    sx += dx;
    sz += dz;
    PUSH.hit = true;
  });
  postGrid.query(x - r - 1, z - r - 1, x + r + 1, z + r + 1, (o) => {
    if (o.y1 < yLow || o.y0 > yHigh) return;
    const dx = PUSH.x - o.x, dz = PUSH.z - o.z, d = Math.hypot(dx, dz), R = r + o.r;
    if (d >= R) return;
    const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
    PUSH.x += nx * (R - d);
    PUSH.z += nz * (R - d);
    sx += nx;
    sz += nz;
    PUSH.hit = true;
    PUSH.post = o;
  });
  const L = Math.hypot(sx, sz) || 1;
  PUSH.nx = sx / L;
  PUSH.nz = sz / L;
  return PUSH.hit;
}
export function insideBuilding(x, z, y = null) {
  let found = null;
  bGrid.query(x, z, x, z, (b) => {
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return;
    if (y !== null && y > b.top) return;
    if (pointInPoly(x, z, b.pts)) {
      found = b;
      return false;
    }
  });
  return found;
}
// raggio contro i muri: distanza o Infinity; normale in RAY
// (dx,dy,dz) normalizzato; posts=false ignora pali e tronchi (camera in auto)
export const RAY = { t: 0, nx: 0, nz: 0 };
export function rayWalls(ox, oy, oz, dx, dy, dz, maxT, posts = true) {
  const a2 = dx * dx + dz * dz;
  if (a2 < 1e-12) return Infinity;
  let best = maxT, hit = false, hnx = 0, hnz = 0;
  for (let t0 = 0; t0 < best; t0 += 20) {
    const t1 = Math.min(t0 + 20, best);
    const x0 = ox + dx * t0, z0 = oz + dz * t0, x1 = ox + dx * t1, z1 = oz + dz * t1;
    const qx0 = Math.min(x0, x1), qz0 = Math.min(z0, z1), qx1 = Math.max(x0, x1), qz1 = Math.max(z0, z1);
    wallGrid.query(qx0, qz0, qx1, qz1, (s) => {
      const t = raySeg(ox, oz, dx, dz, s.ax, s.az, s.bx, s.bz);
      if (t < best) {
        const y = oy + dy * t;
        if (y >= s.y0 && y <= s.y1) (best = t), (hit = true), (hnx = s.nx), (hnz = s.nz);
      }
    });
    if (posts)
      postGrid.query(qx0 - 1, qz0 - 1, qx1 + 1, qz1 + 1, (o) => {
        // raggio contro cerchio (in pianta)
        const fx = ox - o.x, fz = oz - o.z, b = fx * dx + fz * dz, c = fx * fx + fz * fz - o.r * o.r, disc = b * b - a2 * c;
        if (c < 0 || disc < 0) return;
        const t = (-b - Math.sqrt(disc)) / a2;
        if (t < 0 || t >= best) return;
        const y = oy + dy * t;
        if (y < o.y0 || y > o.y1) return;
        best = t;
        hit = true;
        hnx = (ox + dx * t - o.x) / o.r;
        hnz = (oz + dz * t - o.z) / o.r;
      });
    if (hit && best <= t1) break;
  }
  if (!hit) return Infinity;
  RAY.t = best;
  RAY.nx = hnx;
  RAY.nz = hnz;
  return best;
}
export const lineOfSight = (ax, ay, az, bx, by, bz) => {
  const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz);
  return rayWalls(ax, ay, az, dx / L, dy / L, dz / L, L) === Infinity;
};
export const randomColorFor = (seed) => PALC.res[Math.floor(hash2(seed, 3) * PALC.res.length)];
