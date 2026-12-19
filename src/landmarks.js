// Monumenti di Rovereto: cupola del Mart, Campana dei Caduti, Ossario di Castel Dante, fontane.
import * as THREE from 'three';
import { M } from './data.js';
import { heightAt } from './terrain.js';
import { wallGrid, insideBuilding } from './city.js';
import { G } from './g.js';
import { fx } from './fx.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// muro di collisione a poligono regolare (antiorario)
function ringWalls(x, z, r, n, y0, y1) {
  const pts = [];
  for (let i = 0; i < n; i++) pts.push({ x: x + Math.cos((-i / n) * Math.PI * 2) * r, z: z + Math.sin((-i / n) * Math.PI * 2) * r });
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], L = Math.hypot(b.x - a.x, b.z - a.z);
    wallGrid.add({ ax: a.x, az: a.z, bx: b.x, bz: b.z, nx: (b.z - a.z) / L, nz: -(b.x - a.x) / L, y0, y1, b: null }, a.x, a.z, b.x, b.z);
  }
}
let bell = null;
export function buildLandmarks(scene) {
  const L = M.landmarks;
  const stone = new THREE.MeshLambertMaterial({ color: '#d2cab9' });
  const shadow = (m) => ((m.castShadow = m.receiveShadow = true), m);

  // Mart: cupola di vetro e acciaio sulla piazza
  {
    const p = L.mart, b = insideBuilding(p.x, p.z), base = b ? b.top - 1.5 : heightAt(p.x, p.z) + 10;
    const glass = new THREE.MeshStandardMaterial({ color: '#9fc0cc', metalness: 0.75, roughness: 0.1, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(20, 40, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass);
    const ribs = new THREE.Mesh(new THREE.SphereGeometry(20.08, 24, 7, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#c9d0d4', wireframe: true }));
    for (const m of [dome, ribs]) {
      m.scale.y = 0.62;
      m.position.set(p.x, base, p.z);
      scene.add(m);
    }
    const ring = shadow(new THREE.Mesh(new THREE.CylinderGeometry(20.6, 20.6, 1.4, 40, 1, true), stone));
    ring.position.set(p.x, base + 0.3, p.z);
    scene.add(ring);
  }
  // Campana dei Caduti (Maria Dolens) sul colle di Miravalle
  {
    const p = L.campana, y = heightAt(p.x, p.z), g = new THREE.Group();
    g.position.set(p.x, y, p.z);
    g.rotation.y = 0.5;
    g.add(shadow(new THREE.Mesh(new THREE.CylinderGeometry(11, 11.5, 0.6, 40), new THREE.MeshLambertMaterial({ color: '#bdb6a6' }))));
    for (const sx of [-4.4, 4.4]) {
      const m = shadow(new THREE.Mesh(new THREE.BoxGeometry(1.3, 9, 1.6), stone));
      m.position.set(sx, 4.5, 0);
      g.add(m);
    }
    const beam = shadow(new THREE.Mesh(new THREE.BoxGeometry(10.2, 1.3, 1.9), stone));
    beam.position.y = 9.4;
    g.add(beam);
    const prof = [[0, 0], [1.75, 0], [1.72, 0.22], [1.5, 0.75], [1.22, 1.55], [1.08, 2.35], [1.02, 2.9], [0.75, 3.25], [0.25, 3.42], [0, 3.42]].map(([r, h]) => new THREE.Vector2(r, h - 3.42));
    bell = shadow(new THREE.Mesh(new THREE.LatheGeometry(prof, 32), new THREE.MeshStandardMaterial({ color: '#7d5b31', metalness: 0.85, roughness: 0.32, side: THREE.DoubleSide })));
    bell.position.y = 8.7;
    g.add(bell);
    for (let i = 0; i < 7; i++) {
      // pennoni delle bandiere attorno
      const a = (i / 7) * Math.PI * 2, pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 8, 5), new THREE.MeshLambertMaterial({ color: '#dddddd' }));
      pole.position.set(Math.cos(a) * 15, 4, Math.sin(a) * 15);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.1), new THREE.MeshLambertMaterial({ color: ['#2a5bd7', '#ffffff', '#d72a2a', '#1c9e4a', '#f2c31b', '#e86f1c', '#7a2ad7'][i], side: THREE.DoubleSide }));
      flag.position.set(Math.cos(a) * 15 + 0.9, 7.3, Math.sin(a) * 15);
      g.add(pole, flag);
    }
    scene.add(g);
    for (const sx of [-4.4, 4.4]) {
      const c = Math.cos(0.5), s = Math.sin(0.5);
      ringWalls(p.x + sx * c, p.z - sx * s, 1.0, 6, y - 1, y + 9);
    }
  }
  // Ossario di Castel Dante
  {
    const p = L.ossario, y = heightAt(p.x, p.z);
    const t1 = shadow(new THREE.Mesh(new THREE.CylinderGeometry(13, 14.5, 18, 32), stone));
    t1.position.set(p.x, y + 8, p.z);
    const t2 = shadow(new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 7, 32), stone));
    t2.position.set(p.x, y + 20.5, p.z);
    const d = shadow(new THREE.Mesh(new THREE.SphereGeometry(8.6, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#9da39a' })));
    d.scale.y = 0.55;
    d.position.set(p.x, y + 24, p.z);
    scene.add(t1, t2, d);
    ringWalls(p.x, p.z, 14.4, 24, y - 2, y + 30);
  }
  // fontane: vasca ottagonale con bordo, colonna, catino alto e zampillo (particelle in updateLandmarks)
  const fStone = new THREE.MeshLambertMaterial({ color: '#d8d0bf', side: THREE.DoubleSide });
  const water = new THREE.MeshStandardMaterial({ color: '#5d93a3', roughness: 0.04, metalness: 0.3, envMapIntensity: 1.4 });
  const V2 = (r, h) => new THREE.Vector2(r, h);
  const basinG = new THREE.LatheGeometry([V2(0, 0.55), V2(2.72, 0.55), V2(2.78, 0.82), V2(3.0, 0.86), V2(3.08, 0.78), V2(3.08, -0.1)], 8);
  const bowlG = new THREE.LatheGeometry([V2(0, 1.82), V2(0.42, 1.86), V2(1.15, 2.02), V2(1.22, 2.12), V2(1.1, 2.12), V2(0, 2.0)], 16);
  const stoneG = mergeGeometries([basinG, bowlG, new THREE.CylinderGeometry(0.3, 0.46, 1.4, 8).translate(0, 1.2, 0), new THREE.CylinderGeometry(0.07, 0.12, 0.55, 8).translate(0, 2.35, 0)]);
  const waterG = mergeGeometries([new THREE.CircleGeometry(2.74, 8).rotateX(-Math.PI / 2).translate(0, 0.7, 0), new THREE.CircleGeometry(1.12, 16).rotateX(-Math.PI / 2).translate(0, 2.07, 0)]);
  for (const f of M.pois) {
    if (f.kind !== 'fountain') continue;
    const y = heightAt(f.x, f.z), rot = (f.x * 0.37) % 1;
    const st = shadow(new THREE.Mesh(stoneG, fStone)), w = new THREE.Mesh(waterG, water);
    for (const m of [st, w]) m.position.set(f.x, y, f.z), (m.rotation.y = rot), scene.add(m);
    ringWalls(f.x, f.z, 3.1, 10, y - 1, y + 0.86);
    fountains.push({ x: f.x, y, z: f.z });
  }
}
const fountains = [];
export function updateLandmarks() {
  const cam = G.camera.position;
  for (const f of fountains) {
    if (Math.abs(f.x - cam.x) > 80 || Math.abs(f.z - cam.z) > 80) continue;
    fx.fountain(f.x, f.y + 2.6, f.z);
    const a = Math.random() * Math.PI * 2;
    fx.drip(f.x + Math.cos(a) * 1.2, f.y + 2.1, f.z + Math.sin(a) * 1.2, Math.cos(a), Math.sin(a));
  }
  if (!bell) return;
  // la campana suona alle 21:30 (100 rintocchi nella realtà)
  const m = G.clock / 60, ringing = m > 21 * 60 + 30 && m < 21 * 60 + 45;
  bell.rotation.x = Math.sin(G.time * 1.6) * (ringing ? 0.35 : 0.015);
  G.bellRinging = ringing;
}
