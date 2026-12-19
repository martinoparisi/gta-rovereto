// Terreno dalle quote reali (DEM): griglia fitta in città, larga per le montagne; fiumi scavati; texture d'uso del suolo.
import * as THREE from 'three';
import { M } from './data.js';
import { clamp, lerp, smoothstep, segClosest, Grid, vnoise } from './util.js';
import { maskedTex, detailNoise, normalFrom } from './textures.js';

const E = M.elev, F = M.elevHi;
const CX0 = E.x0 / 10, CZ0 = E.z0 / 10, CD = E.d / 10;
const CX1 = CX0 + (E.nx - 1) * CD, CZ1 = CZ0 + (E.nz - 1) * CD;
const FX0 = F.x0 / 10, FZ0 = F.z0 / 10, FD = F.d / 10;
const FX1 = FX0 + (F.nx - 1) * FD, FZ1 = FZ0 + (F.nz - 1) * FD;

// quote fini con leggera sfocatura (toglie il rumore di tetti e chiome dal DEM)
const fh = new Float32Array(F.nx * F.nz);
for (let j = 0; j < F.nz; j++)
  for (let i = 0; i < F.nx; i++) {
    let s = 0, n = 0;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const w = di || dj ? 1 : 2;
        s += F.h[clamp(j + dj, 0, F.nz - 1) * F.nx + clamp(i + di, 0, F.nx - 1)] * w;
        n += w;
      }
    fh[j * F.nx + i] = s / n / 10;
  }
function coarse(x, z) {
  const fx = clamp((x - CX0) / CD, 0, E.nx - 1.001), fz = clamp((z - CZ0) / CD, 0, E.nz - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, o = j * E.nx + i, h = E.h;
  return ((h[o] * (1 - u) + h[o + 1] * u) * (1 - v) + (h[o + E.nx] * (1 - u) + h[o + E.nx + 1] * u) * v) / 10;
}
const cr = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
function fine(x, z) {
  const fx = (x - FX0) / FD, fz = (z - FZ0) / FD, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const row = (jj) => {
    const o = clamp(jj, 0, F.nz - 1) * F.nx, g = (ii) => fh[o + clamp(ii, 0, F.nx - 1)];
    return cr(g(i - 1), g(i), g(i + 1), g(i + 2), u);
  };
  return cr(row(j - 1), row(j), row(j + 1), row(j + 2), v);
}
// quota naturale (prima di scavare i fiumi)
export function baseHeight(x, z) {
  const m = Math.min(x - FX0, FX1 - x, z - FZ0, FZ1 - z);
  if (m <= 0) return coarse(x, z);
  const hf = fine(x, z);
  return m >= 240 ? hf : lerp(coarse(x, z), hf, smoothstep(0, 240, m));
}

// ---------- fiumi ----------
export const rivers = [];
const riverGrid = new Grid(32, -2500, -2800, 2500, 2800);
for (const w of M.water) {
  if (w.width < 10 || w.pts.length < 2) continue;
  const p = [];
  for (let i = 1; i < w.pts.length; i++) {
    const a = w.pts[i - 1], b = w.pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 8));
    for (let k = 0; k < n; k++) p.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
  }
  p.push(w.pts[w.pts.length - 1]);
  const big = w.width > 30;
  let lv = p.map((q) => baseHeight(q.x, q.z) - (big ? 1.2 : 0.9));
  for (let it = 0; it < 6; it++) lv = lv.map((v, i) => (lv[Math.max(0, i - 1)] + v * 2 + lv[Math.min(lv.length - 1, i + 1)]) / 4);
  for (let i = 1; i < lv.length; i++) lv[i] = Math.min(lv[i], lv[i - 1]); // l'acqua scende a valle
  const r = { width: w.width, name: w.name, pts: p, lv, bank: big ? 16 : 5, depth: big ? 2.6 : 1.6 };
  rivers.push(r);
  const R = w.width / 2 + r.bank;
  for (let i = 1; i < p.length; i++) {
    const s = { ax: p[i - 1].x, az: p[i - 1].z, bx: p[i].x, bz: p[i].z, la: lv[i - 1], lb: lv[i], r };
    riverGrid.add(s, Math.min(s.ax, s.bx) - R, Math.min(s.az, s.bz) - R, Math.max(s.ax, s.bx) + R, Math.max(s.az, s.bz) + R);
  }
}
function carve(x, z, h) {
  let out = h;
  riverGrid.query(x, z, x, z, (s) => {
    const q = segClosest(x, z, s.ax, s.az, s.bx, s.bz), half = s.r.width / 2, lim = half + s.r.bank;
    if (q.d >= lim) return;
    const wl = lerp(s.la, s.lb, q.t);
    out = Math.min(out, lerp(wl - s.r.depth, Math.max(h, wl + 0.6), smoothstep(half - 3, lim, q.d)));
  });
  return out;
}
// livello dell'acqua se (x,z) è dentro un fiume
export function waterAt(x, z) {
  let lvl = null;
  riverGrid.query(x, z, x, z, (s) => {
    const q = segClosest(x, z, s.ax, s.az, s.bx, s.bz);
    if (q.d < s.r.width / 2) lvl = Math.max(lvl ?? -1e9, lerp(s.la, s.lb, q.t));
  });
  return lvl;
}

// ---------- griglia del terreno (passo 12 m in città, 120 m fuori) ----------
const S = 12;
export const DENSE = { x0: -2112, x1: 2112, z0: -2400, z1: 2400 };
const xs = [], zs = [];
function axis(arr, C0, C1, D0, D1) {
  for (let v = C0; v < D0 - 60; v += CD) arr.push(v);
  const d0 = arr.length;
  for (let v = D0; v <= D1 + 1e-6; v += S) arr.push(v);
  for (let v = C0 + Math.ceil((D1 + 60 - C0) / CD) * CD; v <= C1 + 1e-6; v += CD) arr.push(v);
  return d0;
}
const xd0 = axis(xs, CX0, CX1, DENSE.x0, DENSE.x1), zd0 = axis(zs, CZ0, CZ1, DENSE.z0, DENSE.z1);
const NX = xs.length, NZ = zs.length;
const H = new Float32Array(NX * NZ);
for (let j = 0; j < NZ; j++)
  for (let i = 0; i < NX; i++) {
    const x = xs[i], z = zs[j], h = baseHeight(x, z);
    H[j * NX + i] = x > DENSE.x0 - 1 && x < DENSE.x1 + 1 && z > DENSE.z0 - 1 && z < DENSE.z1 + 1 ? carve(x, z, h) : h;
  }
function idx(arr, d0, D0, D1, v) {
  if (v >= D0 && v < D1) return d0 + Math.floor((v - D0) / S);
  let lo = 0, hi = arr.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
// quota del terreno esattamente come la mesh (stessi triangoli)
export function heightAt(x, z) {
  const i = idx(xs, xd0, DENSE.x0, DENSE.x1, x), j = idx(zs, zd0, DENSE.z0, DENSE.z1, z);
  const fx = clamp((x - xs[i]) / (xs[i + 1] - xs[i]), 0, 1), fz = clamp((z - zs[j]) / (zs[j + 1] - zs[j]), 0, 1);
  const o = j * NX + i, a = H[o], b = H[o + 1], c = H[o + NX], d = H[o + NX + 1];
  return fx > fz ? a + (b - a) * fx + (d - b) * fz : a + (c - a) * fz + (d - c) * fx;
}

// ---------- colori naturali ----------
const C = (h) => new THREE.Color(h);
const PAL = {
  grass: C('#6b893b'), grass2: C('#87a04c'), forest: C('#2b4524'), forest2: C('#3d5b2d'),
  rock: C('#6f6c65'), rock2: C('#8b877d'), snow: C('#eef2f6'), alp: C('#8d9866'),
};
const _c = new THREE.Color(), _t = new THREE.Color();
function natural(x, z, h, slope) {
  const n1 = vnoise(x / 70, z / 70), n2 = vnoise(x / 19 + 100, z / 19);
  _c.copy(PAL.grass).lerp(PAL.grass2, n1 * 0.8);
  const forest = smoothstep(212, 250, h) * (1 - smoothstep(1450, 1750, h)) * smoothstep(0.1, 0.22, slope + (n1 - 0.5) * 0.12);
  _c.lerp(_t.copy(PAL.forest).lerp(PAL.forest2, n2), forest);
  _c.lerp(PAL.alp, smoothstep(1450, 1700, h) * 0.8);
  _c.lerp(_t.copy(PAL.rock).lerp(PAL.rock2, n1), clamp(smoothstep(0.75, 1.1, slope + (n2 - 0.5) * 0.3) + smoothstep(1850, 2050, h) * 0.4, 0, 1));
  _c.lerp(PAL.snow, smoothstep(1580, 1780, h + n1 * 90) * (1 - smoothstep(0.9, 1.3, slope)));
  return _c;
}
export function forestAt(x, z) {
  const h = heightAt(x, z), g = Math.hypot(heightAt(x + 4, z) - heightAt(x - 4, z), heightAt(x, z + 4) - heightAt(x, z - 4)) / 8;
  return smoothstep(212, 250, h) * (1 - smoothstep(1450, 1750, h)) * smoothstep(0.1, 0.22, g + (vnoise(x / 70, z / 70) - 0.5) * 0.12);
}

// ---------- uso del suolo dipinto su texture ----------
const LU = {
  residential: '#a39b8b', industrial: '#95928c', paving: '#a59e92', grass: '#7a9a47', park: '#6d9845', farm: '#98a657',
  vineyard: '#83973f', orchard: '#6f8d3a', scrub: '#6f7a46', forest: '#35532a', cemetery: '#8f9585', pitch: '#5b9846',
  parking: '#5d5d5f', plaza: '#988a7f', water: '#3d5d60',
};
const ROADCOL = ['#545456', '#545456', '#545456', '#545456', '#545456', '#58585a', '#58585a', '#5d5d5f', '#605f5e', '#8c7c72', '#9b9080', '#a59d8d'];
export let landuseCanvas = null; // riusato per la mappa
function drawLanduse(W) {
  const Hh = Math.round((W * (DENSE.z1 - DENSE.z0)) / (DENSE.x1 - DENSE.x0));
  const sx = W / (DENSE.x1 - DENSE.x0), sz = Hh / (DENSE.z1 - DENSE.z0);
  const col = document.createElement('canvas'), msk = document.createElement('canvas');
  col.width = msk.width = W;
  col.height = msk.height = Hh;
  const c = col.getContext('2d'), m = msk.getContext('2d');
  c.fillStyle = '#6f8f3e';
  c.fillRect(0, 0, W, Hh);
  m.fillStyle = '#000';
  m.fillRect(0, 0, W, Hh);
  const path = (ctx, pts, close = true) => {
    ctx.beginPath();
    pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo']((p.x - DENSE.x0) * sx, (p.z - DENSE.z0) * sz));
    if (close) ctx.closePath();
  };
  const fill = (pts, color) => {
    for (const [ctx, cl] of [[c, color], [m, '#fff']]) {
      path(ctx, pts);
      ctx.fillStyle = cl;
      ctx.fill();
    }
  };
  const stroke = (pts, color, width, close) => {
    for (const [ctx, cl] of [[c, color], [m, '#fff']]) {
      path(ctx, pts, close);
      ctx.strokeStyle = cl;
      ctx.lineWidth = Math.max(1, width * sx);
      ctx.lineJoin = ctx.lineCap = 'round';
      ctx.stroke();
    }
  };
  const order = (k) => ['residential', 'industrial'].includes(k) ? 0 : ['parking', 'plaza', 'pitch', 'cemetery'].includes(k) ? 2 : k === 'water' ? 3 : 1;
  for (const a of M.areas) if (order(a.kind) === 0) fill(a.pts, LU[a.kind]);
  for (const b of M.buildings) stroke(b.pts, LU.paving, 8, true);
  for (const a of M.areas) if (order(a.kind) === 1) fill(a.pts, LU[a.kind]);
  for (const a of M.areas) if (order(a.kind) === 2) fill(a.pts, LU[a.kind]);
  for (const e of M.edges) stroke(e.pts, ROADCOL[e.cls], e.width + 1.5, false);
  for (const a of M.areas) if (order(a.kind) === 3) fill(a.pts, LU.water);
  landuseCanvas = col;
  return maskedTex(col, msk, { flip: false, repeat: false });
}

// ---------- costruzione mesh ----------
// neve posata (0..1), condivisa con i tetti; la aggiorna sky.js
export const snowU = { value: 0 };
export const terrainMeshes = [];
let waterMat = null;
export function buildTerrain(scene, q) {
  const luTex = drawLanduse(q.landuseRes);
  const det = detailNoise();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.luMap = { value: luTex };
    sh.uniforms.detailMap = { value: det.tex };
    sh.uniforms.luRect = { value: new THREE.Vector4(DENSE.x0, DENSE.z0, 1 / (DENSE.x1 - DENSE.x0), 1 / (DENSE.z1 - DENSE.z0)) };
    sh.uniforms.snowCover = snowU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;\nvarying vec3 vWN;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWN = normalize(mat3(modelMatrix) * objectNormal);');
    // dettaglio triplanare: sui pendii ripidi la proiezione dall'alto si stirava in strisce
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vWP;
        varying vec3 vWN;
        uniform sampler2D luMap;
        uniform sampler2D detailMap;
        uniform vec4 luRect;
        uniform float snowCover;
        float triD(vec3 p, vec3 w, float s) {
          return texture2D(detailMap, p.zy * s).r * w.x + texture2D(detailMap, p.xz * s).r * w.y + texture2D(detailMap, p.xy * s).r * w.z;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 bw = pow(abs(normalize(vWN)), vec3(4.0));
        bw /= bw.x + bw.y + bw.z;
        vec2 luv = (vWP.xz - luRect.xy) * luRect.zw;
        if (luv.x > 0.0 && luv.x < 1.0 && luv.y > 0.0 && luv.y < 1.0) { vec4 lu = texture2D(luMap, luv); diffuseColor.rgb = mix(diffuseColor.rgb, lu.rgb, lu.a * smoothstep(0.35, 0.6, bw.y)); }
        float dn = triD(vWP, bw, 0.09) * 0.45 + triD(vWP, bw, 0.011) * 0.45 + mix(0.15, texture2D(detailMap, vWP.xz * 0.61).r * 0.3, bw.y);
        diffuseColor.rgb *= 0.62 + dn * 0.65;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.92, 0.96) * (0.8 + dn * 0.3), snowCover * smoothstep(0.45, 0.8, bw.y + (dn - 0.6) * 0.5));`,
      );
  };
  const TS = 40;
  for (let tj = 0; tj < NZ - 1; tj += TS)
    for (let ti = 0; ti < NX - 1; ti += TS) {
      const i1 = Math.min(ti + TS, NX - 1), j1 = Math.min(tj + TS, NZ - 1), w = i1 - ti + 1, h = j1 - tj + 1;
      const pos = new Float32Array(w * h * 3), nor = new Float32Array(w * h * 3), colr = new Float32Array(w * h * 3);
      let p = 0;
      for (let j = tj; j <= j1; j++)
        for (let i = ti; i <= i1; i++, p += 3) {
          const x = xs[i], z = zs[j], y = H[j * NX + i];
          const il = Math.max(i - 1, 0), ir = Math.min(i + 1, NX - 1), jl = Math.max(j - 1, 0), jr = Math.min(j + 1, NZ - 1);
          const gx = (H[j * NX + ir] - H[j * NX + il]) / (xs[ir] - xs[il]), gz = (H[jr * NX + i] - H[jl * NX + i]) / (zs[jr] - zs[jl]);
          const L = Math.hypot(gx, 1, gz);
          pos[p] = x;
          pos[p + 1] = y;
          pos[p + 2] = z;
          nor[p] = -gx / L;
          nor[p + 1] = 1 / L;
          nor[p + 2] = -gz / L;
          const cc = natural(x, z, y, Math.hypot(gx, gz));
          colr[p] = cc.r;
          colr[p + 1] = cc.g;
          colr[p + 2] = cc.b;
        }
      const ind = [];
      for (let j = 0; j < h - 1; j++)
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
          ind.push(a, d, b, a, c, d);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
      g.setIndex(ind);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
      terrainMeshes.push(mesh);
    }

  // acqua dei fiumi
  const nrm = normalFrom(det.canvas, 3);
  waterMat = new THREE.MeshStandardMaterial({ color: '#2a4649', roughness: 0.1, metalness: 0.05, normalMap: nrm, normalScale: new THREE.Vector2(0.35, 0.35) });
  const wp = [], wu = [], wi = [];
  for (const r of rivers) {
    const p = r.pts, half = r.width / 2 + 1.5;
    let vlen = 0;
    const base = wp.length / 3;
    for (let i = 0; i < p.length; i++) {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      let dx = b.x - a.x, dz = b.z - a.z;
      const L = Math.hypot(dx, dz) || 1;
      (dx /= L), (dz /= L);
      if (i) vlen += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z);
      // destra = (-dz, dx)
      wp.push(p[i].x + dz * half, r.lv[i], p[i].z - dx * half, p[i].x - dz * half, r.lv[i], p[i].z + dx * half);
      wu.push(0, vlen / 25, (r.width + 3) / 25, vlen / 25);
      if (i) {
        const k = base + (i - 1) * 2;
        wi.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3));
  wg.setAttribute('uv', new THREE.Float32BufferAttribute(wu, 2));
  wg.setIndex(wi);
  wg.computeVertexNormals();
  // le normali devono puntare in su qualunque sia il verso del fiume
  const n = wg.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const water = new THREE.Mesh(wg, waterMat);
  water.receiveShadow = true;
  scene.add(water);
  // i triangoli possono essere orientati al contrario: disegna entrambe le facce
  waterMat.side = THREE.DoubleSide;
}
export function updateWater(dt) {
  if (waterMat) waterMat.normalMap.offset.y -= dt * 0.04;
}
