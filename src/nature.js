// Alberi (OSM, parchi, boschi, cipressi nei cimiteri, bosco sui pendii) e filari di vigneti e meleti.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { M } from './data.js';
import { heightAt, forestAt, DENSE } from './terrain.js';
import { insideBuilding, obb, addPost } from './city.js';
import { nearestEdge, NEAR } from './roads.js';
import { pointInPoly, rng, clamp } from './util.js';
import { G } from './g.js';

const colorize = (g0, hex) => {
  const g = g0.index ? g0.toNonIndexed() : g0;
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) (a[i * 3] = c.r), (a[i * 3 + 1] = c.g), (a[i * 3 + 2] = c.b);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
};
function treeGeos() {
  const trunk = () => colorize(new THREE.CylinderGeometry(0.14, 0.22, 2.6, 5).translate(0, 1.3, 0), '#5a4532');
  const broad = mergeGeometries([trunk(), colorize(new THREE.IcosahedronGeometry(2.3, 1).scale(1, 0.9, 1).translate(0, 3.9, 0), '#ffffff')]);
  const round = mergeGeometries([trunk(), colorize(new THREE.IcosahedronGeometry(1.7, 1).translate(0, 3.2, 0), '#ffffff'), colorize(new THREE.IcosahedronGeometry(1.3, 0).translate(0.8, 4.3, 0.3), '#ffffff')]);
  const conifer = mergeGeometries([
    colorize(new THREE.CylinderGeometry(0.12, 0.2, 2, 5).translate(0, 1, 0), '#4d3b2b'),
    colorize(new THREE.ConeGeometry(2.1, 4.2, 7).translate(0, 3.6, 0), '#ffffff'),
    colorize(new THREE.ConeGeometry(1.5, 3.4, 7).translate(0, 5.6, 0), '#ffffff'),
  ]);
  const cypress = mergeGeometries([
    colorize(new THREE.CylinderGeometry(0.1, 0.14, 1, 5).translate(0, 0.5, 0), '#4d3b2b'),
    colorize(new THREE.SphereGeometry(1, 7, 6).scale(0.75, 4.2, 0.75).translate(0, 4.6, 0), '#ffffff'),
  ]);
  // versione lontana: solo chioma, pochi triangoli
  const far = {
    broad: colorize(new THREE.IcosahedronGeometry(2.4, 0).scale(1, 1.2, 1).translate(0, 3.6, 0), '#ffffff'),
    round: colorize(new THREE.IcosahedronGeometry(2, 0).scale(1, 1.2, 1).translate(0, 3.3, 0), '#ffffff'),
    conifer: colorize(new THREE.ConeGeometry(2.1, 7.5, 5, 1, true).translate(0, 4.2, 0), '#ffffff'),
    cypress: colorize(new THREE.ConeGeometry(0.8, 8.5, 4, 1, true).translate(0, 4.6, 0), '#ffffff'),
  };
  return { broad, round, conifer, cypress, far };
}
const TINT = {
  broad: ['#5d8a3a', '#6d9640', '#4f7d33', '#7a9c45', '#58803a'],
  round: ['#5f8f3c', '#739b44', '#4b7632', '#86a24a'],
  conifer: ['#2f5530', '#3a5f35', '#2a4a2c', '#43683b'],
  cypress: ['#2d4b2a', '#35532f'],
};
export const vegChunks = [];
const CH = 400;

export function buildNature(scene, q) {
  const r = rng(4242);
  const out = { broad: [], round: [], conifer: [], cypress: [] };
  const free = (x, z, clear = 2.5) => {
    const e = nearestEdge(x, z, 14);
    if (e && NEAR.d < e.width / 2 + clear) return false;
    return !insideBuilding(x, z);
  };
  const add = (type, x, z, s = 1) => out[type].push([x, z, s * (0.75 + r() * 0.5), r() * 6.28]);
  for (const t of M.trees) if (free(t.x, t.z, 0.5)) add(r() < 0.6 ? 'broad' : 'round', t.x, t.z);
  const scatter = (pts, step, fn) => {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of pts) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (z0 = Math.min(z0, p.z)), (z1 = Math.max(z1, p.z));
    for (let z = z0; z < z1; z += step)
      for (let x = x0; x < x1; x += step) {
        const jx = x + (r() - 0.5) * step * 0.8, jz = z + (r() - 0.5) * step * 0.8;
        if (pointInPoly(jx, jz, pts)) fn(jx, jz);
      }
  };
  const dens = q.trees;
  for (const a of M.areas) {
    if (a.kind === 'park') scatter(a.pts, 13 / dens, (x, z) => r() < 0.7 && free(x, z) && add(r() < 0.5 ? 'broad' : 'round', x, z));
    else if (a.kind === 'forest') scatter(a.pts, 9 / dens, (x, z) => free(x, z) && add(heightAt(x, z) > 650 || r() < 0.25 ? 'conifer' : r() < 0.5 ? 'broad' : 'round', x, z));
    else if (a.kind === 'grass' || a.kind === 'scrub') scatter(a.pts, 26 / dens, (x, z) => r() < 0.35 && free(x, z) && add('round', x, z, 0.8));
    else if (a.kind === 'cemetery')
      for (let i = 0; i < a.pts.length; i++) {
        const p = a.pts[i], n = a.pts[(i + 1) % a.pts.length], L = Math.hypot(n.x - p.x, n.z - p.z);
        for (let s = 0; s < L; s += 6) add('cypress', p.x + ((n.x - p.x) * s) / L, p.z + ((n.z - p.z) * s) / L);
      }
  }
  // bosco sui pendii attorno alla città (dove non c'è OSM)
  const step = 11 / dens;
  for (let z = DENSE.z0; z < DENSE.z1; z += step)
    for (let x = DENSE.x0; x < DENSE.x1; x += step) {
      const jx = x + (r() - 0.5) * step, jz = z + (r() - 0.5) * step;
      if (r() > forestAt(jx, jz) * 0.9 || !free(jx, jz, 4)) continue;
      add(heightAt(jx, jz) > 700 || r() < 0.3 ? 'conifer' : 'broad', jx, jz);
    }

  // istanze per blocchi da 300 m (si spengono con la distanza)
  const geos = treeGeos();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  let total = 0;
  for (const type of ['broad', 'round', 'conifer', 'cypress']) {
    const byChunk = new Map();
    for (const t of out[type]) {
      const k = Math.floor(t[0] / CH) + ',' + Math.floor(t[1] / CH);
      if (!byChunk.has(k)) byChunk.set(k, []);
      byChunk.get(k).push(t);
    }
    for (const [k, list] of byChunk) {
      total += list.length;
      const [cx, cz] = k.split(',').map(Number);
      // stesso set di istanze in due dettagli: vicino (hi) e lontano (lo)
      const hi = new THREE.InstancedMesh(geos[type], mat, list.length), lo = new THREE.InstancedMesh(geos.far[type], mat, list.length);
      list.forEach(([x, z, s, a], i) => {
        const y = heightAt(x, z);
        m4.compose(new THREE.Vector3(x, y - 0.1, z), qn.setFromAxisAngle(up, a), new THREE.Vector3(s, s * (0.85 + r() * 0.3), s));
        addPost(x, z, (type === 'cypress' ? 0.16 : 0.24) * s, y - 1, y + 6 * s);
        col.set(TINT[type][Math.floor(r() * TINT[type].length)]);
        for (const im of [hi, lo]) im.setMatrixAt(i, m4), im.setColorAt(i, col);
      });
      for (const im of [hi, lo]) {
        im.computeBoundingSphere();
        im.receiveShadow = true;
        im.userData.cx = cx * CH + CH / 2;
        im.userData.cz = cz * CH + CH / 2;
        scene.add(im);
        vegChunks.push(im);
      }
      hi.castShadow = true;
      hi.userData.lod = 0;
      lo.userData.lod = 1;
    }
  }
  console.log('alberi', total);

  // filari di vigneti (pergola trentina) e meleti
  const rows = { vineyard: [], orchard: [] };
  for (const a of M.areas) {
    if (a.kind !== 'vineyard' && a.kind !== 'orchard') continue;
    const o = obb(a.pts);
    if (!o) continue;
    const ux = o.ux, uz = o.uz, vx = -uz, vz = ux, gap = a.kind === 'vineyard' ? 3.4 : 3.8;
    for (let v = -o.hv + gap / 2; v < o.hv; v += gap) {
      // intersezioni della riga con il poligono
      const xs = [];
      const ox = o.cx + vx * v, oz = o.cz + vz * v;
      for (let i = 0; i < a.pts.length; i++) {
        const p = a.pts[i], n = a.pts[(i + 1) % a.pts.length];
        const pv = (p.x - o.cx) * vx + (p.z - o.cz) * vz, nv = (n.x - o.cx) * vx + (n.z - o.cz) * vz;
        if (pv > v === nv > v) continue;
        const t = (v - pv) / (nv - pv), ix = p.x + (n.x - p.x) * t, iz = p.z + (n.z - p.z) * t;
        xs.push((ix - ox) * ux + (iz - oz) * uz);
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const u0 = xs[k] + 1, u1 = xs[k + 1] - 1;
        for (let u = u0; u < u1 - 1; u += 14) {
          const ue = Math.min(u + 14, u1), ax = ox + ux * u, az = oz + uz * u, bx = ox + ux * ue, bz = oz + uz * ue;
          rows[a.kind].push([ax, az, bx, bz]);
        }
      }
    }
  }
  const rowGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const rowMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  for (const kind of ['vineyard', 'orchard']) {
    const byChunk = new Map();
    for (const rw of rows[kind]) {
      const k = Math.floor(rw[0] / CH) + ',' + Math.floor(rw[1] / CH);
      if (!byChunk.has(k)) byChunk.set(k, []);
      byChunk.get(k).push(rw);
    }
    const e = new THREE.Euler();
    for (const [k, list] of byChunk) {
      const im = new THREE.InstancedMesh(rowGeo, rowMat, list.length);
      list.forEach(([ax, az, bx, bz], i) => {
        const L = Math.hypot(bx - ax, bz - az), ha = heightAt(ax, az), hb = heightAt(bx, bz);
        const yaw = Math.atan2(-(bz - az), bx - ax), tilt = Math.atan2(hb - ha, L);
        const H = kind === 'vineyard' ? 1.9 : 3, W = kind === 'vineyard' ? 1.7 : 1.3;
        qn.setFromEuler(e.set(0, yaw, tilt, 'YZX'));
        im.setMatrixAt(i, m4.compose(new THREE.Vector3((ax + bx) / 2, (ha + hb) / 2 + (kind === 'vineyard' ? 0.35 : 0), (az + bz) / 2), qn, new THREE.Vector3(L, H, W)));
        im.setColorAt(i, col.set(kind === 'vineyard' ? (r() < 0.5 ? '#5d7f2a' : '#6a8a30') : r() < 0.5 ? '#3f6a2c' : '#4a7433'));
      });
      im.computeBoundingSphere();
      im.castShadow = true;
      im.receiveShadow = true;
      const [cx, cz] = k.split(',').map(Number);
      im.userData.cx = cx * CH + CH / 2;
      im.userData.cz = cz * CH + CH / 2;
      im.userData.lod = 2;
      scene.add(im);
      vegChunks.push(im);
    }
  }
  return out;
}
