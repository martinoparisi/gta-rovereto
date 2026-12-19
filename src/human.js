// Personaggi procedurali: SkinnedMesh a pelle rigida (1 draw call ciascuno) + animazioni procedurali + movimento.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { G } from './g.js';
import { clamp, lerp, damp, dampAngle, pick, TAU } from './util.js';
import { collideCircle, PUSH } from './city.js';
import { groundAt } from './roads.js';
import { waterAt } from './terrain.js';

const NAMES = ['root', 'hips', 'spine', 'chest', 'neck', 'head', 'uaL', 'faL', 'hL', 'uaR', 'faR', 'hR', 'thL', 'shL', 'ftL', 'thR', 'shR', 'ftR'];
const PARENT = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 3, 9, 10, 1, 12, 13, 1, 15, 16];
const B = Object.fromEntries(NAMES.map((n, i) => [n, i]));
const P = { skin: 0, hair: 1, shirt: 2, pants: 3, shoes: 4, eyes: 5, sleeve: 6 };

function restOffsets(f) {
  const sw = f ? 0.18 : 0.2, hw = f ? 0.1 : 0.095;
  return [[0, 0, 0], [0, 0.95, 0], [0, 0.1, 0], [0, 0.2, 0], [0, 0.27, 0], [0, 0.08, 0],
    [sw, 0.2, 0], [0, -0.28, 0], [0, -0.26, 0], [-sw, 0.2, 0], [0, -0.28, 0], [0, -0.26, 0],
    [hw, -0.06, 0], [0, -0.41, 0], [0, -0.4, 0], [-hw, -0.06, 0], [0, -0.41, 0], [0, -0.4, 0]];
}
function baseGeometry(f) {
  const off = restOffsets(f), wp = [];
  off.forEach((o, i) => {
    const p = PARENT[i] < 0 ? [0, 0, 0] : wp[PARENT[i]];
    wp.push([p[0] + o[0], p[1] + o[1], p[2] + o[2]]);
  });
  const parts = [];
  const add = (geo, bone, part, x = 0, y = 0, z = 0) => {
    const g = (geo.index ? geo.toNonIndexed() : geo).translate(wp[bone][0] + x, wp[bone][1] + y, wp[bone][2] + z);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4).map((_, i) => (i % 4 ? 0 : bone)), 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 ? 0 : 1)), 4));
    g.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
    parts.push(g);
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cap = (r, l, s = 6) => new THREE.CapsuleGeometry(r, l, 2, s);
  add(box(f ? 0.36 : 0.34, 0.2, 0.21), B.hips, P.pants);
  add(box(f ? 0.28 : 0.31, 0.22, 0.19), B.spine, P.shirt, 0, 0.1, 0);
  add(box(f ? 0.36 : 0.41, 0.29, 0.23), B.chest, P.shirt, 0, 0.13, 0);
  if (f) add(new THREE.SphereGeometry(0.075, 8, 5).scale(1.4, 0.8, 0.8), B.chest, P.shirt, 0, 0.12, 0.1);
  for (const s of [1, -1]) add(new THREE.SphereGeometry(0.075, 7, 5), B.chest, P.shirt, s * (f ? 0.17 : 0.19), 0.22, 0);
  add(new THREE.CylinderGeometry(0.052, 0.058, 0.12, 7), B.neck, P.skin, 0, 0.03, 0);
  add(new THREE.SphereGeometry(0.118, 10, 8).scale(0.9, 1.07, 1.02), B.head, P.skin, 0, 0.11, 0);
  add(new THREE.SphereGeometry(0.126, 10, 6, 0, TAU, 0, Math.PI * 0.52).scale(0.93, 1.04, 1.06), B.head, P.hair, 0, 0.125, -0.012);
  if (f) {
    add(box(0.21, 0.26, 0.07), B.head, P.hair, 0, 0.0, -0.085);
    add(new THREE.SphereGeometry(0.06, 7, 5).scale(1, 1.6, 1), B.head, P.hair, 0, 0.02, -0.15);
  }
  add(box(0.032, 0.05, 0.05), B.head, P.skin, 0, 0.1, 0.115);
  for (const s of [1, -1]) add(box(0.03, 0.02, 0.012), B.head, P.eyes, s * 0.042, 0.135, 0.108);
  for (const s of [1, -1]) {
    const ua = s > 0 ? B.uaL : B.uaR, fa = s > 0 ? B.faL : B.faR, h = s > 0 ? B.hL : B.hR, th = s > 0 ? B.thL : B.thR, sh = s > 0 ? B.shL : B.shR, ft = s > 0 ? B.ftL : B.ftR;
    add(cap(f ? 0.05 : 0.058, 0.17), ua, P.sleeve, 0, -0.13, 0);
    add(cap(f ? 0.042 : 0.048, 0.18), fa, P.skin, 0, -0.13, 0);
    add(box(0.065, 0.1, 0.035), h, P.skin, 0, -0.05, 0.005);
    add(cap(f ? 0.078 : 0.08, 0.28), th, P.pants, 0, -0.2, 0);
    add(cap(0.06, 0.3), sh, P.pants, 0, -0.2, 0);
    add(box(0.1, 0.08, 0.25), ft, P.shoes, 0, -0.04, 0.05);
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  g.boundingSphere.radius = 1.2;
  g.userData.wp = wp;
  g.userData.off = off;
  return g;
}
let GEO = null, MAT = null;
const SKIN = ['#f1c9a5', '#e6b58f', '#d39a74', '#b97c56', '#8d5a3b', '#5f3b26', '#f4d3b8'];
const HAIR = ['#1d1612', '#3a271a', '#5b3a22', '#8a6439', '#c9a46a', '#9a9a9a', '#6e2d1a', '#d8d2c8'];
const SHIRT = ['#e9e5dd', '#1f2a44', '#7b1e2b', '#2f5d50', '#d9a13b', '#3c3c3c', '#5a7fa8', '#b9533a', '#6b4e8a', '#88a05a', '#c7c0b2', '#22363f', '#e07b9a'];
const PANTS = ['#2b3a55', '#1d2433', '#3a3a3a', '#7a6a55', '#4a4f57', '#283a2c', '#20262e', '#b8ab92'];
const SHOES = ['#ececec', '#1b1b1b', '#5a3a24', '#2d2d38', '#9b2d2d'];
export function randomLook(r = Math.random) {
  const pk = (a) => a[Math.floor(r() * a.length)];
  const shirt = pk(SHIRT);
  return { female: r() < 0.48, skin: pk(SKIN), hair: pk(HAIR), shirt, sleeve: r() < 0.4 ? pk(SKIN) : shirt, pants: pk(PANTS), shoes: pk(SHOES), scale: 0.93 + r() * 0.1 };
}
export const LOOKS = {
  nico: { female: false, skin: '#e0ad86', hair: '#2b1d14', shirt: '#4a5058', sleeve: '#4a5058', pants: '#27344d', shoes: '#e8e8e8', scale: 1.0 },
  giada: { female: true, skin: '#eec09c', hair: '#5a2a18', shirt: '#9d2b2b', sleeve: '#9d2b2b', pants: '#1c1c22', shoes: '#1b1b1b', scale: 0.97 },
  police: { female: false, skin: '#e6b58f', hair: '#2b1d14', shirt: '#22304f', sleeve: '#22304f', pants: '#1a2238', shoes: '#111111', scale: 1, hat: '#1a2238' },
  goon: { female: false, skin: '#d39a74', hair: '#151515', shirt: '#151515', sleeve: '#151515', pants: '#151515', shoes: '#111', scale: 1.02 },
  guard: { female: false, skin: '#e6b58f', hair: '#3a271a', shirt: '#7d8794', sleeve: '#7d8794', pants: '#2d333b', shoes: '#111', scale: 1, hat: '#2d333b' },
  conte: { female: false, skin: '#f1c9a5', hair: '#d8d2c8', shirt: '#3b2a4a', sleeve: '#3b2a4a', pants: '#20192a', shoes: '#3a2215', scale: 1.0 },
};

// ---------- armi e oggetti in mano ----------
const PROPS = {};
// borse condivise: i pedoni nascono e spariscono di continuo, niente geometrie nuove per ognuno
let bagGeo, bagMats;
function props() {
  bagGeo = new THREE.BoxGeometry(0.3, 0.32, 0.18);
  bagMats = ['#2a2f26', '#9d2b2b', '#c8a24a', '#1f5a3a', '#e8e2d6'].map((color) => new THREE.MeshLambertMaterial({ color }));
  const metal = new THREE.MeshStandardMaterial({ color: '#25272b', metalness: 0.6, roughness: 0.45 });
  const wood = new THREE.MeshLambertMaterial({ color: '#5a3a22' });
  const mk = (parts) => {
    const g = new THREE.Group();
    for (const [w, h, d, x, y, z, m] of parts) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m || metal);
      mesh.position.set(x, y, z);
      g.add(mesh);
    }
    g.rotation.x = Math.PI / 2; // canna lungo -y della mano
    return g;
  };
  PROPS.pistol = () => mk([[0.035, 0.05, 0.2, 0, 0.0, 0.06], [0.032, 0.1, 0.045, 0, -0.06, -0.01]]);
  PROPS.smg = () => mk([[0.045, 0.07, 0.34, 0, 0, 0.08], [0.035, 0.12, 0.045, 0, -0.07, 0.0], [0.03, 0.16, 0.04, 0, -0.07, 0.12]]);
  PROPS.shotgun = () => mk([[0.045, 0.06, 0.78, 0, 0.0, 0.2], [0.05, 0.09, 0.3, 0, -0.04, -0.16, wood], [0.05, 0.05, 0.22, 0, -0.045, 0.22, wood]]);
  PROPS.rifle = () => mk([[0.045, 0.08, 0.74, 0, 0.0, 0.16], [0.04, 0.16, 0.06, 0, -0.1, 0.13], [0.05, 0.1, 0.26, 0, -0.03, -0.17], [0.03, 0.05, 0.2, 0, 0.06, 0.1]]);
  PROPS.grenade = () => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), new THREE.MeshLambertMaterial({ color: '#3d4a2c' }));
    m.position.y = -0.08;
    return m;
  };
  PROPS.phone = () => mk([[0.075, 0.012, 0.15, 0, 0.03, 0.02, new THREE.MeshBasicMaterial({ color: '#7fb0ff' })]]);
  // ombrello: tenuto davanti al petto, chioma sopra la testa (attaccato al torace)
  const stickG = new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5).translate(0.12, 0.42, 0.2);
  const canopyG = new THREE.ConeGeometry(0.62, 0.26, 8, 1, true).translate(0.12, 0.98, 0.2);
  const stickM = new THREE.MeshLambertMaterial({ color: '#2a2a2a' });
  const canopyM = ['#1d2433', '#7b1e2b', '#2f5d50', '#d9a13b', '#3c3c3c', '#5a7fa8', '#e07b9a'].map((c) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide }));
  PROPS.umbrella = () => {
    const g = new THREE.Group();
    const cn = new THREE.Mesh(canopyG, canopyM[Math.floor(Math.random() * canopyM.length)]);
    cn.castShadow = true;
    g.add(new THREE.Mesh(stickG, stickM), cn);
    return g;
  };
  PROPS.bag = () => {
    const m = new THREE.Mesh(bagGeo, bagMats[Math.floor(Math.random() * bagMats.length)]);
    m.position.y = -0.2;
    return m;
  };
  // armi e telefono: un modello per tipo, clonato (clone condivide geometrie e materiali)
  for (const k of ['pistol', 'smg', 'shotgun', 'rifle', 'grenade', 'phone']) {
    const make = PROPS[k];
    let proto = null;
    PROPS[k] = () => (proto ||= make()).clone();
  }
}

export class Human {
  constructor(look, opts = {}) {
    if (!GEO) {
      GEO = [baseGeometry(false), baseGeometry(true)];
      MAT = new THREE.MeshLambertMaterial({ vertexColors: true });
      props();
    }
    this.look = look;
    const base = GEO[look.female ? 1 : 0], g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'skinIndex', 'skinWeight']) g.setAttribute(k, base.attributes[k]);
    g.boundingSphere = base.boundingSphere;
    this.setColors(g, base, look);
    const mesh = new THREE.SkinnedMesh(g, MAT);
    const off = base.userData.off, bones = off.map((o, i) => {
      const b = new THREE.Bone();
      b.position.set(o[0], o[1], o[2]);
      return b;
    });
    bones.forEach((b, i) => PARENT[i] >= 0 && bones[PARENT[i]].add(b));
    mesh.add(bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(bones));
    mesh.castShadow = true;
    mesh.frustumCulled = true;
    mesh.scale.setScalar(look.scale || 1);
    this.mesh = mesh;
    this.b = bones;
    this.rest = off;
    if (look.hat) {
      const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 10), new THREE.MeshLambertMaterial({ color: look.hat }));
      hat.position.set(0, 0.23, 0);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.015, 0.09), hat.material);
      visor.position.set(0, -0.025, 0.14);
      hat.add(visor);
      bones[B.head].add(hat);
    }
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.health = opts.health ?? 100;
    this.maxHealth = this.health;
    this.armor = 0;
    this.dead = false;
    this.onGround = true;
    this.swim = false;
    this.radius = 0.33;
    this.vehicle = null;
    this.prop = null;
    this.propName = '';
    this.a = { phase: Math.random() * TAU, speed: 0, crouch: 0, aim: 0, pitch: 0, punch: 0, punchSide: 1, recoil: 0, sit: 0, hands: 0, cower: 0, film: 0, fall: 0, fallDir: 1, air: 0, swim: 0, t: Math.random() * 10, talk: 0, lean: 0, twoHand: false, umb: 0 };
    this.lastHit = 0;
    G.scene.add(mesh);
  }
  setColors(g, base, look) {
    const part = base.attributes.part.array, n = part.length, col = new Float32Array(n * 3), c = new THREE.Color();
    const map = [look.skin, look.hair, look.shirt, look.pants, look.shoes, '#1a1a1a', look.sleeve];
    const lin = map.map((h) => new THREE.Color(h));
    for (let i = 0; i < n; i++) {
      c.copy(lin[part[i]]);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  // cambio d'abito: nuovi colori sulla stessa geometria
  recolor(look) {
    this.look = look;
    this.setColors(this.mesh.geometry, GEO[look.female ? 1 : 0], look);
  }
  setProp(name) {
    if (this.propName === name) return;
    if (this.prop) this.prop.parent.remove(this.prop);
    this.prop = null;
    this.propName = name;
    if (name && PROPS[name]) {
      this.prop = PROPS[name]();
      this.b[name === 'bag' ? B.hL : name === 'umbrella' ? B.chest : B.hR].add(this.prop);
    }
  }
  dispose() {
    G.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.skeleton.dispose();
  }
  // movimento a piedi con gravità, muri, acqua; wish = velocità orizzontale desiderata
  move(dt, wx, wz, accel = 10) {
    const k = this.onGround || this.swim ? accel : 1.5;
    this.vel.x = damp(this.vel.x, wx, k, dt);
    this.vel.z = damp(this.vel.z, wz, k, dt);
    this.vel.y -= 22 * dt;
    const p = this.pos;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;
    p.y += this.vel.y * dt;
    if (collideCircle(p.x, p.z, this.radius, p.y + 0.35, p.y + 1.7)) {
      p.x = PUSH.x;
      p.z = PUSH.z;
      this.hitWall = true;
    } else this.hitWall = false;
    const gy = groundAt(p.x, p.z, p.y + 0.6);
    const wl = waterAt(p.x, p.z);
    this.swim = wl !== null && wl - gy > 1.3 && p.y < wl - 0.9;
    if (this.swim) {
      p.y = wl - 1.25;
      this.vel.y = 0;
      this.onGround = false;
    } else if (p.y <= gy + 0.02) {
      if (this.vel.y < -16 && !this.dead) this.damage((-this.vel.y - 16) * 9, null, 'fall');
      p.y = gy;
      this.vel.y = 0;
      this.onGround = true;
    } else this.onGround = p.y < gy + 0.25 && this.vel.y <= 0;
    if (this.onGround && !this.swim && p.y - gy < 0.25) p.y = gy;
    this.a.speed = Math.hypot(this.vel.x, this.vel.z);
  }
  damage(n, from, kind) {
    if (this.dead || this.god) return;
    if (this.armor > 0 && kind !== 'fall') {
      const a = Math.min(this.armor, n * 0.7);
      this.armor -= a;
      n -= a;
    }
    this.health -= n;
    this.lastHit = G.time;
    this.lastAttacker = from;
    this.onDamage?.(n, from, kind);
    if (this.health <= 0) this.die(from, kind);
  }
  die(from, kind) {
    if (this.dead) return;
    this.dead = true;
    this.health = 0;
    this.deathTime = G.time;
    this.a.fallDir = Math.random() < 0.5 ? 1 : -1;
    this.a.limb = [Math.random(), Math.random(), Math.random(), Math.random()];
    this.setProp('');
    this.onDeath?.(from, kind);
  }
  place() {
    const m = this.mesh;
    if (this.vehicle) return;
    m.position.copy(this.pos);
    m.rotation.set(0, this.heading, 0);
  }
  // pose procedurale
  animate(dt) {
    const a = this.a, b = this.b, R = this.rest;
    a.t += dt;
    const sp = a.speed, run = clamp((sp - 2.4) / 3, 0, 1), walk = clamp(sp / 1.2, 0, 1);
    a.phase += (dt * sp * TAU) / lerp(1.45, 2.6, run);
    const ph = a.phase, s = Math.sin(ph), c = Math.cos(ph);
    for (const bone of b) bone.rotation.set(0, 0, 0);
    b[B.hips].position.set(R[1][0], R[1][1], R[1][2]);
    b[0].position.set(0, 0, 0);
    // gambe
    const ampL = lerp(0.42, 0.82, run) * walk, knee = lerp(0.55, 1.45, run) * walk;
    let thL = -s * ampL, thR = s * ampL, shL = 0.04 + Math.max(0, c) * knee, shR = 0.04 + Math.max(0, -c) * knee;
    let uaLx = s * lerp(0.35, 0.7, run) * walk, uaRx = -s * lerp(0.35, 0.7, run) * walk, faL = -lerp(0.15, 1.3, run) * walk - 0.08, faR = faL;
    let uaLz = 0.07, uaRz = -0.07, uaLy = 0, uaRy = 0;
    let hipsY = -Math.abs(c) * lerp(0.02, 0.06, run) * walk + Math.sin(a.t * 1.6) * 0.004;
    let spineX = run * 0.18 + 0.02 * walk, chestX = Math.sin(a.t * 1.5) * 0.015, chestY = s * 0.12 * walk, hipsRotY = -s * 0.1 * walk;
    let headX = 0, headY = 0;
    // in aria
    if (!this.onGround && !this.swim && !this.vehicle) {
      a.air = damp(a.air, 1, 10, dt);
    } else a.air = damp(a.air, 0, 12, dt);
    if (a.air > 0.01) {
      thL = lerp(thL, -0.6, a.air);
      thR = lerp(thR, -0.1, a.air);
      shL = lerp(shL, 1.0, a.air);
      shR = lerp(shR, 0.5, a.air);
      uaLz = lerp(uaLz, 0.5, a.air);
      uaRz = lerp(uaRz, -0.5, a.air);
    }
    // accovacciato
    const cr = a.crouch;
    if (cr > 0.01) {
      hipsY -= 0.36 * cr;
      thL = lerp(thL, -1.15 + thL * 0.5, cr);
      thR = lerp(thR, -1.15 + thR * 0.5, cr);
      shL = lerp(shL, 1.75, cr);
      shR = lerp(shR, 1.75, cr);
      spineX += 0.35 * cr;
    }
    // mira
    const am = a.aim, pitch = a.pitch;
    if (am > 0.01) {
      const twoH = a.twoHand;
      uaRx = lerp(uaRx, -Math.PI / 2 - pitch * 0.8, am);
      uaRz = lerp(uaRz, twoH ? 0.2 : 0.05, am);
      faR = lerp(faR, twoH ? -0.2 : 0, am);
      uaLx = lerp(uaLx, -1.3 - pitch * 0.8, am);
      uaLz = lerp(uaLz, twoH ? -0.62 : -0.25, am);
      faL = lerp(faL, twoH ? -0.55 : -0.35, am);
      chestX = lerp(chestX, -pitch * 0.25, am);
      headX = -pitch * 0.4 * am;
      chestY = lerp(chestY, twoH ? 0.25 : 0.1, am);
      spineX *= 1 - am * 0.5;
      uaRx -= a.recoil * 0.25;
      faR -= a.recoil * 0.2;
    }
    // pugno
    if (a.punch > 0) {
      a.punch = Math.max(0, a.punch - dt);
      const k = Math.sin((1 - a.punch / 0.38) * Math.PI);
      if (a.punchSide > 0) (uaRx = lerp(uaRx, -1.55, k)), (faR = lerp(faR, -0.05, k)), (uaRz = lerp(uaRz, 0.25, k));
      else (uaLx = lerp(uaLx, -1.55, k)), (faL = lerp(faL, -0.05, k)), (uaLz = lerp(uaLz, -0.25, k));
      chestY += a.punchSide * 0.35 * k;
    }
    // mani in alto / riparo / riprese col telefono
    if (a.hands > 0.01) {
      uaLx = lerp(uaLx, -2.8, a.hands);
      uaRx = lerp(uaRx, -2.8, a.hands);
      uaLz = lerp(uaLz, 0.35, a.hands);
      uaRz = lerp(uaRz, -0.35, a.hands);
      faL = lerp(faL, -0.5, a.hands);
      faR = lerp(faR, -0.5, a.hands);
    }
    if (a.cower > 0.01) {
      hipsY -= 0.4 * a.cower;
      thL = lerp(thL, -1.3, a.cower);
      thR = lerp(thR, -1.3, a.cower);
      shL = lerp(shL, 2.0, a.cower);
      shR = lerp(shR, 2.0, a.cower);
      spineX = lerp(spineX, 0.6, a.cower);
      uaLx = lerp(uaLx, -2.4, a.cower);
      uaRx = lerp(uaRx, -2.4, a.cower);
      faL = lerp(faL, -2.1, a.cower);
      faR = lerp(faR, -2.1, a.cower);
    }
    if (this.propName === 'umbrella') {
      uaLx = -0.35;
      faL = -1.55;
      uaLz = 0.3;
    }
    if (a.film > 0.01) {
      uaRx = lerp(uaRx, -1.3, a.film);
      faR = lerp(faR, -0.7, a.film);
      uaRz = lerp(uaRz, 0.4, a.film);
    }
    if (a.talk > 0) {
      a.talk = Math.max(0, a.talk - dt);
      uaRx += -0.5 - Math.sin(a.t * 5) * 0.25;
      faR += -0.6;
      headY = Math.sin(a.t * 1.7) * 0.2;
    }
    // seduto alla guida
    if (a.sit > 0.01) {
      const k = a.sit;
      hipsY = lerp(hipsY, -0.42, k);
      thL = lerp(thL, -1.45, k);
      thR = lerp(thR, -1.45, k);
      shL = lerp(shL, 1.35, k);
      shR = lerp(shR, 1.35, k);
      if (am < 0.5) {
        uaLx = lerp(uaLx, -1.0, k);
        uaRx = lerp(uaRx, -1.0, k);
        faL = lerp(faL, -0.55, k);
        faR = lerp(faR, -0.55, k);
        uaLz = lerp(uaLz, -0.12, k);
        uaRz = lerp(uaRz, 0.12, k);
      }
      spineX = lerp(spineX, -0.12, k);
      chestY = lerp(chestY, 0, k);
      hipsRotY = 0;
    }
    // nuoto
    if (this.swim && !this.dead) {
      a.swim = damp(a.swim, 1, 6, dt);
      const t = a.t * 4;
      b[0].rotation.x = 1.25 * a.swim;
      b[0].position.y = 0.8 * a.swim;
      uaLx = -Math.PI + Math.sin(t) * 1.6;
      uaRx = -Math.PI + Math.sin(t + Math.PI) * 1.6;
      thL = Math.sin(t * 1.5) * 0.3;
      thR = -thL;
      headX = -0.9;
    } else a.swim = 0;
    // a terra (morto o investito)
    if (this.dead || a.fall > 0) {
      const f = this.dead ? 1 : a.fall;
      this.fallT = Math.min(1, (this.fallT || 0) + dt * 2.6);
      const k = Math.min(f, this.fallT) ** 1.6;
      b[0].rotation.x = -a.fallDir * (Math.PI / 2) * k;
      b[0].position.y = 0.12 * k;
      const l = a.limb || [0.5, 0.5, 0.5, 0.5];
      uaLz = lerp(uaLz, 0.6 + l[0], k);
      uaRz = lerp(uaRz, -0.6 - l[1], k);
      uaLx = lerp(uaLx, -0.4 * l[2], k);
      thL = lerp(thL, -0.2 * l[3], k);
      thR = lerp(thR, -0.5 * l[2], k);
      shL = lerp(shL, 0.3 + l[0], k);
      shR = lerp(shR, 0.2, k);
      b[B.thL].rotation.z = 0.15 * k;
      b[B.thR].rotation.z = -0.2 * k;
      headY = (l[1] - 0.5) * 1.2 * k;
      spineX = lerp(spineX, 0, k);
      hipsY = lerp(hipsY, 0, k);
    } else this.fallT = 0;

    b[B.hips].position.y += hipsY;
    b[B.hips].rotation.y = hipsRotY;
    b[B.spine].rotation.x = spineX;
    b[B.chest].rotation.set(chestX, chestY, 0);
    b[B.head].rotation.set(headX, headY, 0);
    b[B.thL].rotation.x = thL;
    b[B.thR].rotation.x = thR;
    b[B.shL].rotation.x = shL;
    b[B.shR].rotation.x = shR;
    b[B.ftL].rotation.x = -thL * 0.25 - shL * 0.35;
    b[B.ftR].rotation.x = -thR * 0.25 - shR * 0.35;
    b[B.uaL].rotation.set(uaLx, uaLy, uaLz);
    b[B.uaR].rotation.set(uaRx, uaRy, uaRz);
    b[B.faL].rotation.x = faL;
    b[B.faR].rotation.x = faR;
    a.recoil = Math.max(0, a.recoil - dt * 8);
  }
  // punti per i colpi: centro del corpo e testa (coordinate mondo)
  hitTest(ox, oy, oz, dx, dy, dz, maxT) {
    if (this.vehicle) return Infinity;
    const p = this.pos, lying = this.dead || this.a.fall > 0.5;
    const pts = lying ? [[0, 0.25, 0, 0.45]] : this.a.crouch > 0.5 || this.a.sit > 0.5 ? [[0, 0.65, 0, 0.42], [0, 1.15, 0, 0.17]] : [[0, 0.55, 0, 0.3], [0, 1.15, 0, 0.32], [0, 1.68, 0, 0.16]];
    let best = Infinity;
    this.hitHead = false;
    for (let i = 0; i < pts.length; i++) {
      const [ , hy, , r] = pts[i];
      const cx = p.x - ox, cy = p.y + hy - oy, cz = p.z - oz, t = cx * dx + cy * dy + cz * dz;
      if (t < 0 || t > maxT) continue;
      const d2 = cx * cx + cy * cy + cz * cz - t * t;
      if (d2 < r * r && t < best) {
        best = t;
        this.hitHead = !lying && i === pts.length - 1 && pts.length === 3;
      }
    }
    return best;
  }
}
export const HB = B;
