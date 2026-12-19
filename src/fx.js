// Particelle (scintille, fumo, fuoco, sangue, polvere), traccianti, lampi di luce per esplosioni e spari.
import * as THREE from 'three';
import { G } from './g.js';

const vs = `attribute float size; attribute vec4 col; varying vec4 vCol;
void main(){ vCol = col; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(size * (720.0 / -mv.z), 240.0); vCol.a *= smoothstep(1.2, 3.5, -mv.z); gl_Position = projectionMatrix * mv; }`;
const fs = `varying vec4 vCol; uniform float soft;
void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float a = mix(1.0, smoothstep(0.5, 0.0, r), soft); gl_FragColor = vec4(vCol.rgb, vCol.a * a); }`;
class System {
  constructor(n, additive) {
    this.n = n;
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.c = new Float32Array(n * 4);
    this.s = new Float32Array(n);
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.grow = new Float32Array(n);
    this.grav = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.i = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('col', new THREE.BufferAttribute(this.c, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.s, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms: { soft: { value: additive ? 1 : 0.6 } }, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.pts = new THREE.Points(g, this.mat);
    this.pts.frustumCulled = false;
    this.g = g;
    G.scene.add(this.pts);
  }
  emit(x, y, z, vx, vy, vz, size, life, r, gg, b, a, grow = 0, grav = 0) {
    const i = this.i;
    this.i = (i + 1) % this.n;
    this.p.set([x, y, z], i * 3);
    this.v.set([vx, vy, vz], i * 3);
    this.c.set([r, gg, b, a], i * 4);
    this.a0[i] = a;
    this.s[i] = size;
    this.life[i] = life;
    this.max[i] = life;
    this.grow[i] = grow;
    this.grav[i] = grav;
  }
  update(dt) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        if (this.c[i * 4 + 3] !== 0) this.c[i * 4 + 3] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.max[i]);
      this.v[i * 3 + 1] -= this.grav[i] * dt;
      this.p[i * 3] += this.v[i * 3] * dt;
      this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt;
      this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      const dr = Math.exp(-1.5 * dt);
      this.v[i * 3] *= dr;
      this.v[i * 3 + 2] *= dr;
      this.s[i] += this.grow[i] * dt;
      this.c[i * 4 + 3] = Math.min(1, k * 1.6) * this.a0[i];
    }
    this.g.attributes.position.needsUpdate = true;
    this.g.attributes.col.needsUpdate = true;
    this.g.attributes.size.needsUpdate = true;
  }
}
let add, alpha, tracer, tracerPos, tracerLife, tIdx = 0, flash, flashT = 0, skids, skidI = 0;
const SK = 700, _sm = new THREE.Matrix4(), _sq = new THREE.Quaternion(), _sp = new THREE.Vector3(), _ss = new THREE.Vector3(), _sy = new THREE.Vector3(0, 1, 0);
const TR = 64;
export function initFx() {
  add = new System(1500, true);
  alpha = new System(1500, false);
  const g = new THREE.BufferGeometry();
  tracerPos = new Float32Array(TR * 6);
  tracerLife = new Float32Array(TR);
  g.setAttribute('position', new THREE.BufferAttribute(tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
  tracer = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ffe2a0', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  tracer.frustumCulled = false;
  G.scene.add(tracer);
  flash = new THREE.PointLight('#ffb35a', 0, 40, 1.6);
  G.scene.add(flash);
  // segni di gomma sull'asfalto: anello di quadrati piatti
  skids = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#141414', transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }),
    SK,
  );
  _sm.makeScale(0, 0, 0);
  for (let i = 0; i < SK; i++) skids.setMatrixAt(i, _sm);
  skids.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  skids.frustumCulled = false;
  G.scene.add(skids);
}
export function updateFx(dt) {
  add.update(dt);
  alpha.update(dt);
  for (let i = 0; i < TR; i++)
    if (tracerLife[i] > 0 && (tracerLife[i] -= dt) <= 0) tracerPos.fill(0, i * 6, i * 6 + 6);
  tracer.geometry.attributes.position.needsUpdate = true;
  flashT = Math.max(0, flashT - dt);
  flash.intensity = flashT > 0 ? flash.userData.i * (flashT / flash.userData.t) : 0;
}
const R = (a) => (Math.random() - 0.5) * a;
export const fx = {
  tracer(ax, ay, az, bx, by, bz) {
    const i = tIdx;
    tIdx = (tIdx + 1) % TR;
    tracerPos.set([ax, ay, az, bx, by, bz], i * 6);
    tracerLife[i] = 0.05;
  },
  muzzle(x, y, z) {
    add.emit(x, y, z, 0, 0, 0, 0.5, 0.05, 1, 0.8, 0.4, 1);
    this.light(x, y, z, 6, 0.06, '#ffc070');
  },
  light(x, y, z, i, t, col) {
    if (flashT > 0 && flash.userData.i > i) return;
    flash.position.set(x, y, z);
    flash.color.set(col);
    flash.userData.i = i;
    flash.userData.t = t;
    flashT = t;
  },
  sparks(x, y, z, n = 8, nx = 0, ny = 1, nz = 0) {
    for (let k = 0; k < n; k++) add.emit(x, y, z, nx * 3 + R(6), ny * 3 + Math.random() * 3, nz * 3 + R(6), 0.07, 0.3 + Math.random() * 0.3, 1, 0.75, 0.35, 1, 0, 9);
  },
  dust(x, y, z, n = 5, col = [0.55, 0.5, 0.45]) {
    for (let k = 0; k < n; k++) alpha.emit(x, y, z, R(1.5), Math.random() * 1.2, R(1.5), 0.25, 0.6 + Math.random() * 0.4, col[0], col[1], col[2], 0.7, 0.8, 0.5);
  },
  blood(x, y, z, n = 8) {
    for (let k = 0; k < n; k++) alpha.emit(x, y, z, R(2.5), Math.random() * 2, R(2.5), 0.09, 0.5, 0.45, 0.02, 0.02, 1, 0, 9);
  },
  smoke(x, y, z, dark = 0.25, size = 0.8) {
    alpha.emit(x + R(0.5), y, z + R(0.5), R(0.6), 1.5 + Math.random(), R(0.6), size, 2.2, dark, dark, dark, 0.55, 1.3, -0.2);
  },
  fire(x, y, z, s = 1) {
    add.emit(x + R(0.8 * s), y, z + R(0.8 * s), R(0.4), 2 + Math.random() * 2, R(0.4), 0.7 * s, 0.5 + Math.random() * 0.3, 1, 0.45 + Math.random() * 0.2, 0.1, 1, -0.6);
  },
  tire(x, y, z) {
    alpha.emit(x, y + 0.2, z, R(0.8), 0.6, R(0.8), 0.5, 1.2, 0.85, 0.85, 0.85, 0.35, 1.6);
  },
  splash(x, y, z, n = 12) {
    for (let k = 0; k < n; k++) alpha.emit(x, y, z, R(3), 2 + Math.random() * 3, R(3), 0.2, 0.7, 0.85, 0.92, 1, 0.8, 0.3, 9);
  },
  // zampillo e ricaduta delle fontane
  fountain(x, y, z) {
    for (let k = 0; k < 2; k++) alpha.emit(x + R(0.08), y, z + R(0.08), R(1.3), 3.1 + Math.random() * 0.9, R(1.3), 0.13, 0.95, 0.82, 0.9, 0.98, 0.55, 0.15, 9);
  },
  drip(x, y, z, nx, nz) {
    alpha.emit(x, y, z, nx * 0.5, -0.3, nz * 0.5, 0.11, 0.5, 0.8, 0.88, 0.95, 0.45, 0.1, 9);
  },
  // striscia di gomma da (ax,az) a (bx,bz) alla quota y
  skid(ax, az, bx, bz, y, w = 0.24) {
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 0.05) return;
    _sm.compose(_sp.set((ax + bx) / 2, y, (az + bz) / 2), _sq.setFromAxisAngle(_sy, Math.atan2(bx - ax, bz - az)), _ss.set(w, 1, L + 0.04));
    skids.setMatrixAt(skidI, _sm);
    skidI = (skidI + 1) % SK;
    skids.instanceMatrix.needsUpdate = true;
  },
  explosion(x, y, z) {
    for (let k = 0; k < 60; k++) add.emit(x, y + 0.5, z, R(14), Math.random() * 10, R(14), 1.2 + Math.random(), 0.5 + Math.random() * 0.5, 1, 0.55 + Math.random() * 0.3, 0.15, 1, 3, 2);
    for (let k = 0; k < 40; k++) alpha.emit(x + R(3), y + 1 + Math.random() * 2, z + R(3), R(4), 2 + Math.random() * 3, R(4), 1.5, 3 + Math.random() * 2, 0.12, 0.11, 0.1, 0.75, 2.2, -0.3);
    this.sparks(x, y + 1, z, 30);
    this.light(x, y + 2, z, 60, 0.7, '#ff9a40');
  },
};
