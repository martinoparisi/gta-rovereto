// Veicoli: modelli procedurali (scocca, vetri, luci, ruote istanziate), fisica arcade, danni, incendio, esplosione.
import * as THREE from 'three';
import { G } from './g.js';
import { clamp, lerp, damp, wrapAngle, pick, TAU } from './util.js';
import { collideCircle, PUSH } from './city.js';
import { groundAt, nearestEdge, NEAR, breakPost } from './roads.js';
import { waterAt } from './terrain.js';
import { fx } from './fx.js';

// low: [z, yBasso, yAlto, larghezza%]; cab: [z, yTetto, larghezzaTetto%] (primo/ultimo degeneri = lunotto/parabrezza)
export const MODELS = {
  pantera: { name: 'Pantera', L: 3.6, W: 1.62, wr: 0.29, wb: 2.3, mass: 950, power: 6.6, vmax: 39, grip: 9, steer: 0.62, price: 350,
    low: [[-1.8, 0.36, 0.92, 0.92], [-1.68, 0.2, 1.0, 1], [1.0, 0.2, 0.98, 1], [1.62, 0.22, 0.86, 0.98], [1.8, 0.36, 0.78, 0.9]],
    cab: [[-1.72, 0, 0.9], [-1.52, 1.56, 0.84], [0.42, 1.58, 0.86], [1.0, 0, 0.9]], seat: [0.34, 0.06, -0.15] },
  brezza: { name: 'Brezza', L: 3.95, W: 1.7, wr: 0.3, wb: 2.5, mass: 1100, power: 7.4, vmax: 45, grip: 9.5, steer: 0.6, price: 500,
    low: [[-1.97, 0.34, 0.9, 0.92], [-1.82, 0.19, 0.96, 1], [0.95, 0.19, 0.93, 1], [1.75, 0.21, 0.76, 0.97], [1.97, 0.34, 0.68, 0.88]],
    cab: [[-1.88, 0, 0.88], [-1.4, 1.44, 0.8], [0.3, 1.46, 0.82], [1.0, 0, 0.9]], seat: [0.36, 0.0, -0.2] },
  stella: { name: 'Stella', L: 4.6, W: 1.8, wr: 0.32, wb: 2.75, mass: 1350, power: 8.2, vmax: 52, grip: 10, steer: 0.58, price: 900,
    low: [[-2.3, 0.36, 0.86, 0.92], [-2.12, 0.2, 0.96, 1], [-1.4, 0.2, 0.97, 1], [1.25, 0.2, 0.95, 1], [2.08, 0.22, 0.76, 0.97], [2.3, 0.36, 0.68, 0.88]],
    cab: [[-1.45, 0, 0.88], [-0.82, 1.42, 0.8], [0.45, 1.43, 0.82], [1.3, 0, 0.9]], seat: [0.38, -0.02, -0.15] },
  ventura: { name: 'Ventura SW', L: 4.72, W: 1.82, wr: 0.32, wb: 2.8, mass: 1450, power: 7.8, vmax: 50, grip: 9.8, steer: 0.58, price: 800,
    low: [[-2.36, 0.36, 0.92, 0.92], [-2.2, 0.2, 0.99, 1], [1.25, 0.2, 0.96, 1], [2.12, 0.22, 0.77, 0.97], [2.36, 0.36, 0.69, 0.88]],
    cab: [[-2.3, 0, 0.88], [-2.12, 1.48, 0.82], [0.45, 1.5, 0.82], [1.3, 0, 0.9]], seat: [0.38, -0.02, -0.12] },
  furia: { name: 'Furia GT', L: 4.45, W: 1.96, wr: 0.34, wb: 2.65, mass: 1400, power: 13.5, vmax: 74, grip: 12.5, steer: 0.55, price: 6000,
    low: [[-2.22, 0.3, 0.78, 0.92], [-2.05, 0.15, 0.88, 1], [-1.3, 0.15, 0.84, 1], [0.95, 0.15, 0.78, 1], [1.95, 0.16, 0.62, 0.96], [2.22, 0.27, 0.52, 0.85]],
    cab: [[-1.45, 0, 0.84], [-0.7, 1.14, 0.7], [0.15, 1.15, 0.72], [1.0, 0, 0.86]], seat: [0.4, -0.12, -0.35] },
  toro: { name: 'Toro 4x4', L: 4.6, W: 1.92, wr: 0.38, wb: 2.75, mass: 1900, power: 8.0, vmax: 47, grip: 9, steer: 0.56, price: 1200,
    low: [[-2.3, 0.46, 1.1, 0.94], [-2.15, 0.3, 1.18, 1], [1.25, 0.3, 1.15, 1], [2.05, 0.32, 1.02, 0.98], [2.3, 0.46, 0.92, 0.9]],
    cab: [[-2.22, 0, 0.9], [-2.08, 1.78, 0.86], [0.6, 1.8, 0.86], [1.28, 0, 0.92]], seat: [0.4, 0.22, -0.15] },
  mulo: { name: 'Mulo furgone', L: 5.3, W: 2.04, wr: 0.34, wb: 3.3, mass: 2300, power: 5.8, vmax: 38, grip: 8, steer: 0.55, price: 700, cargo: 1.1,
    low: [[-2.65, 0.4, 1.15, 0.96], [-2.55, 0.25, 1.2, 1], [1.85, 0.25, 1.17, 1], [2.45, 0.27, 1.0, 0.97], [2.65, 0.4, 0.92, 0.9]],
    cab: [[-2.6, 0, 1.0], [-2.6, 2.38, 0.98], [1.15, 2.38, 0.98], [1.95, 0, 0.96]], seat: [0.45, 0.25, 0.75] },
};
MODELS.polizia = { ...MODELS.stella, name: 'Polizia', power: 9.4, vmax: 60, grip: 11, police: true, mass: 1450 };
// scooter: due ruote, piega in curva, chi guida vola via negli urti forti
MODELS.taxi = { ...MODELS.stella, name: 'Taxi', taxi: true, price: 800 };
MODELS.lampo = { name: 'Lampo 125', bike: true, L: 1.85, W: 0.72, wr: 0.27, wb: 1.3, mass: 140, power: 7.2, vmax: 31, grip: 10.5, steer: 0.72, price: 250, seat: [0, 0.41, -0.12] };
export const TRAFFIC_MODELS = ['pantera', 'pantera', 'brezza', 'brezza', 'stella', 'stella', 'ventura', 'toro', 'mulo', 'furia', 'lampo', 'taxi'];
export const COLORS = ['#e8e8e6', '#f2f2f0', '#9aa0a6', '#5c6268', '#1d1f22', '#203252', '#7a1a1f', '#b3261e', '#2f4b3a', '#c9b27a', '#3d6e9e', '#d8c23a', '#6b4b8a', '#3a3f45', '#bfc4c9', '#8c2f1d'];

const PART = { paint: 0, dark: 1, chrome: 2, plate: 3, livery: 4 };
const PCOL = [null, new THREE.Color('#17181b'), new THREE.Color('#b7bcc2'), new THREE.Color('#f2f2ee'), new THREE.Color('#f4f6f8')];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _n = new THREE.Vector3();

function builder() {
  const pos = [], part = [];
  const center = new THREE.Vector3();
  const tri = (a, b, c, p) => {
    _a.subVectors(b, a);
    _b.subVectors(c, a);
    _n.crossVectors(_a, _b);
    _c.set((a.x + b.x + c.x) / 3 - center.x, (a.y + b.y + c.y) / 3 - center.y, ((a.z + b.z + c.z) / 3 - center.z) * 0.6);
    if (_n.dot(_c) < 0) [b, c] = [c, b];
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    part.push(p, p, p);
  };
  const quad = (a, b, c, d, p) => (tri(a, b, c, p), tri(a, c, d, p));
  const box = (w, h, d, x, y, z, p) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, z), a = g.attributes.position.array;
    for (let i = 0; i < a.length; i++) pos.push(a[i]);
    for (let i = 0; i < a.length / 3; i++) part.push(p);
  };
  const geo = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
    g.computeVertexNormals();
    return g;
  };
  return { tri, quad, box, geo, center };
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function buildBike(m) {
  const body = builder(), glass = builder(), lights = builder(), b = body.box;
  b(0.5, 0.72, 0.1, 0, 0.68, 0.56, PART.paint); // scudo
  b(0.34, 0.07, 0.6, 0, 0.36, 0.18, PART.dark); // pedana
  b(0.44, 0.4, 0.78, 0, 0.6, -0.4, PART.paint); // scocca posteriore
  b(0.32, 0.11, 0.66, 0, 0.86, -0.32, PART.dark); // sella
  b(0.18, 0.12, 0.42, 0, 0.38, 0.68, PART.paint); // parafango
  b(0.06, 0.5, 0.06, 0, 1.0, 0.62, PART.chrome); // piantone
  b(0.64, 0.05, 0.05, 0, 1.22, 0.58, PART.dark); // manubrio
  b(0.3, 0.14, 0.14, 0, 1.15, 0.62, PART.paint); // fanale
  b(0.1, 0.06, 0.02, 0, 0.5, -0.8, PART.plate);
  lights.box(0.14, 0.09, 0.04, 0, 1.15, 0.7, 0);
  lights.box(0.16, 0.06, 0.04, 0, 0.74, -0.8, 1);
  const lg = lights.geo(), lp = lg.attributes.part.array, la = new Float32Array(lp.length * 3);
  const LC = [new THREE.Color('#fff6dc'), new THREE.Color('#ff1a12')];
  for (let i = 0; i < lp.length; i++) LC[lp[i]].toArray(la, i * 3);
  lg.setAttribute('color', new THREE.BufferAttribute(la, 3));
  return { body: body.geo(), glass: glass.geo(), lights: lg, H: 1.3 };
}
function buildModel(m) {
  if (m.bike) return buildBike(m);
  const body = builder(), glass = builder(), lights = builder();
  const { W, L } = m, H = Math.max(...m.cab.map((c) => c[1]));
  for (const b of [body, glass, lights]) b.center.set(0, H * 0.42, 0);
  const lowAt = (z) => {
    const l = m.low;
    for (let i = 1; i < l.length; i++)
      if (z <= l[i][0]) {
        const t = (z - l[i - 1][0]) / (l[i][0] - l[i - 1][0]);
        return lerp(l[i - 1][2], l[i][2], clamp(t, 0, 1));
      }
    return l[l.length - 1][2];
  };
  // scocca bassa: sezione ottagonale smussata
  const sec = m.low.map(([z, yb, yt, w]) => {
    const hw = (W / 2) * w;
    return [V3(-hw, yb + 0.1, z), V3(-hw, yt - 0.1, z), V3(-hw + 0.1, yt, z), V3(hw - 0.1, yt, z), V3(hw, yt - 0.1, z), V3(hw, yb + 0.1, z), V3(hw - 0.08, yb, z), V3(-hw + 0.08, yb, z)];
  });
  const edgePart = [PART.paint, PART.paint, PART.paint, PART.paint, PART.paint, PART.dark, PART.dark, PART.dark];
  const cz0 = m.cab[0][0], cz1 = m.cab[m.cab.length - 1][0];
  for (let i = 0; i + 1 < sec.length; i++)
    for (let k = 0; k < 8; k++) {
      const k2 = (k + 1) % 8;
      // il "pavimento" visibile dai vetri è l'abitacolo: scuro
      const inside = k === 2 && m.low[i][0] >= cz0 - 0.05 && m.low[i + 1][0] <= cz1 + 0.05;
      body.quad(sec[i][k], sec[i + 1][k], sec[i + 1][k2], sec[i][k2], inside ? PART.dark : edgePart[k]);
    }
  for (const s of [sec[0], sec[sec.length - 1]]) for (let k = 1; k < 7; k++) body.tri(s[0], s[k], s[k + 1], PART.paint);
  // abitacolo: telaio in tinta + vetri rientrati
  const cs = m.cab.map(([z, yt, wt]) => {
    const yb = lowAt(z) - 0.01, hb = (W / 2) * 0.94, ht = yt ? (W / 2) * wt : hb;
    return { z, deg: !yt, p: [V3(-hb, yb, z), V3(-ht, yt || yb, z), V3(ht, yt || yb, z), V3(hb, yb, z)] };
  });
  const inset = (pts, k, out) => {
    const c = pts.reduce((a, p) => a.add(p), V3(0, 0, 0)).multiplyScalar(1 / pts.length);
    return pts.map((p) => {
      const d = p.clone().sub(c), l = d.length();
      return p.clone().sub(d.multiplyScalar(Math.min(k, l * 0.45) / l)).add(out);
    });
  };
  for (let i = 0; i + 1 < cs.length; i++) {
    const A = cs[i], Bq = cs[i + 1];
    for (const side of [0, 2]) {
      const pts = side === 0 ? [A.p[0], Bq.p[0], Bq.p[1], A.p[1]] : [A.p[3], Bq.p[3], Bq.p[2], A.p[2]];
      const uniq = pts.filter((p, j) => pts.findIndex((q) => q.distanceTo(p) < 1e-3) === j);
      if (uniq.length < 3) continue;
      const out = V3(side === 0 ? -0.012 : 0.012, 0, 0);
      if (uniq.length === 3) body.tri(uniq[0], uniq[1], uniq[2], PART.paint);
      else body.quad(pts[0], pts[1], pts[2], pts[3], PART.paint);
      const isCargo = m.cargo !== undefined && (A.z + Bq.z) / 2 < m.cargo;
      if (!isCargo) {
        const g = inset(uniq, 0.08, out);
        if (g.length === 3) glass.tri(g[0], g[1], g[2], 0);
        else glass.quad(g[0], g[1], g[2], g[3], 0);
      }
    }
    // tetto / parabrezza / lunotto
    const top = [A.p[1], Bq.p[1], Bq.p[2], A.p[2]];
    body.quad(top[0], top[1], top[2], top[3], PART.paint);
    if (A.deg || Bq.deg) {
      const nz = A.deg ? -1 : 1, g = inset(top, 0.07, V3(0, 0.01, nz * 0.01));
      glass.quad(g[0], g[1], g[2], g[3], 0);
    }
  }
  // paraurti, griglia, targhe, specchietti
  const zf = L / 2, zr = -L / 2, yb0 = m.low[1][1];
  body.box(W * 0.94, 0.2, 0.14, 0, yb0 + 0.12, zf - 0.02, PART.dark);
  body.box(W * 0.94, 0.2, 0.14, 0, yb0 + 0.12, zr + 0.02, PART.dark);
  const yh = m.low[m.low.length - 1][2];
  body.box(W * 0.5, 0.12, 0.04, 0, yh - 0.17, zf + 0.01, PART.dark);
  body.box(0.52, 0.11, 0.02, 0, yb0 + 0.12, zf + 0.06, PART.plate);
  body.box(0.52, 0.11, 0.02, 0, yb0 + 0.32, zr - 0.02, PART.plate);
  const zm = m.cab[m.cab.length - 1][0] - 0.1, ym = lowAt(zm) + 0.12;
  for (const s of [1, -1]) body.box(0.16, 0.1, 0.08, s * (W / 2 + 0.05), ym, zm, PART.paint);
  if (m.police) {
    // fascia chiara sulle fiancate
    for (const s of [1, -1]) body.box(0.02, 0.16, L * 0.8, s * (W / 2 + 0.005), 0.62, 0, PART.livery);
    body.box(0.9, 0.06, 0.3, 0, H + 0.03, -0.1, PART.dark);
  }
  if (m.taxi) body.box(0.56, 0.05, 0.22, 0, H + 0.025, -0.1, PART.dark);
  // luci (geometria a parte: colori fissi, si illuminano di notte e in frenata)
  const lbox = lights.box;
  if (m.taxi) lbox(0.5, 0.15, 0.18, 0, H + 0.12, -0.1, 0); // insegna TAXI sul tetto
  for (const s of [1, -1]) {
    lbox(0.3, 0.1, 0.05, s * (W / 2 - 0.26), yh - 0.1, zf - 0.005, 0);
    lbox(0.28, 0.12, 0.05, s * (W / 2 - 0.22), m.low[1][2] - 0.14, zr + 0.005, 1);
    lbox(0.06, 0.05, 0.04, s * (W / 2 - 0.05), yh - 0.12, zf - 0.03, 2);
  }
  const lg = lights.geo(), lp = lg.attributes.part.array, la = new Float32Array(lp.length * 3);
  const LC = [new THREE.Color('#fff6dc'), new THREE.Color('#ff1a12'), new THREE.Color('#ff9a1a')];
  for (let i = 0; i < lp.length; i++) LC[lp[i]].toArray(la, i * 3);
  lg.setAttribute('color', new THREE.BufferAttribute(la, 3));
  const out = { body: body.geo(), glass: glass.geo(), lights: lg, H };
  if (m.police) {
    const a = builder(), b = builder();
    a.box(0.36, 0.1, 0.22, 0.22, H + 0.11, -0.1, 0);
    b.box(0.36, 0.1, 0.22, -0.22, H + 0.11, -0.1, 0);
    out.barA = a.geo();
    out.barB = b.geo();
  }
  return out;
}

let GEOS = {}, MATS = null, wheels = null, wheelN = 0, beams = null;
const MAXW = 4 * 70;
function initShared() {
  MATS = {
    body: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.38, envMapIntensity: 1.1 }),
    glass: new THREE.MeshStandardMaterial({ color: '#16222b', metalness: 0.85, roughness: 0.06, transparent: true, opacity: 0.62, envMapIntensity: 1.5 }),
    lights: new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(0.8, 0.8, 0.8) }),
    brake: new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2.2, 2.2, 2.2) }),
    barOn: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 0.7, 4) }),
    barOff: new THREE.MeshBasicMaterial({ color: '#16224a' }),
    beam: new THREE.MeshBasicMaterial({ color: '#fff1c8', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
  for (const k of Object.keys(MODELS)) GEOS[k] = buildModel(MODELS[k]);
  // ruote: pneumatico + cerchio
  const tire = new THREE.CylinderGeometry(1, 1, 1, 16).rotateZ(Math.PI / 2).toNonIndexed();
  const rim = new THREE.CylinderGeometry(0.62, 0.62, 1.04, 10).rotateZ(Math.PI / 2).toNonIndexed();
  const colr = (g, c) => {
    const n = g.attributes.position.count, a = new Float32Array(n * 3), cc = new THREE.Color(c);
    for (let i = 0; i < n; i++) cc.toArray(a, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    g.deleteAttribute('uv');
    return g;
  };
  const wg = new THREE.BufferGeometry(), t = colr(tire, '#1a1a1a'), r = colr(rim, '#a7abb0');
  for (const k of ['position', 'normal', 'color']) wg.setAttribute(k, new THREE.Float32BufferAttribute([...t.attributes[k].array, ...r.attributes[k].array], 3));
  wheels = new THREE.InstancedMesh(wg, new THREE.MeshLambertMaterial({ vertexColors: true }), MAXW);
  wheels.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wheels.frustumCulled = false;
  wheels.castShadow = true;
  G.scene.add(wheels);
  beams = new THREE.PlaneGeometry(3.4, 9).rotateX(-Math.PI / 2).translate(0, 0, 6);
}

const _m = new THREE.Matrix4(), _w = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
export class Vehicle {
  constructor(key, color, x, z, h) {
    if (!MATS) initShared();
    const m = MODELS[key], geo = GEOS[key];
    this.key = key;
    this.m = m;
    this.color = color ?? (m.police ? '#1f3a78' : m.taxi ? '#f0f0ec' : pick(COLORS));
    this.group = new THREE.Group();
    const bg = new THREE.BufferGeometry();
    for (const k of ['position', 'normal']) bg.setAttribute(k, geo.body.attributes[k]);
    bg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.8, 0), m.L * 0.6);
    this.bodyGeo = bg;
    this.paint(this.color);
    this.body = new THREE.Mesh(bg, MATS.body);
    this.body.castShadow = true;
    this.glass = new THREE.Mesh(geo.glass, MATS.glass);
    this.lights = new THREE.Mesh(geo.lights, MATS.lights);
    this.group.add(this.body, this.glass, this.lights);
    if (m.police) {
      this.barA = new THREE.Mesh(geo.barA, MATS.barOff);
      this.barB = new THREE.Mesh(geo.barB, MATS.barOff);
      this.group.add(this.barA, this.barB);
    }
    this.beam = new THREE.Mesh(beams, MATS.beam);
    this.beam.position.y = 0.06;
    if (m.bike) this.beam.scale.set(0.45, 1, 0.7);
    this.group.add(this.beam);
    G.scene.add(this.group);
    this.pos = new THREE.Vector3(x, groundAt(x, z), z);
    this.h = h;
    this.vel = new THREE.Vector3();
    this.vy = 0;
    this.yawRate = 0;
    this.steerA = 0;
    this.spin = 0;
    this.pitch = 0;
    this.roll = 0;
    this.health = 1000;
    this.fire = 0;
    this.dead = false;
    this.driver = null;
    this.mode = 'parked';
    this.ctrl = { accel: 0, brake: 0, steer: 0, handbrake: false };
    this.rpm = 0;
    this.slip = 0;
    this.onGround = true;
    this.offroad = 0;
    this.offT = Math.random() * 0.2;
    this.siren = false;
    this.mass = m.mass;
    this.r = m.W / 2;
    this.wheelIdx = wheelN < MAXW ? wheelN : -1;
    if (this.wheelIdx >= 0) wheelN += 4;
    else this.wheelIdx = freeWheelSlot();
    this.sync();
    G.vehicles.push(this);
  }
  paint(hex, burnt = false) {
    const p = GEOS[this.key].body.attributes.part.array, a = new Float32Array(p.length * 3), c = new THREE.Color(hex);
    if (burnt) c.set('#1e1c1a');
    for (let i = 0; i < p.length; i++) (p[i] === 0 ? c : burnt ? c : PCOL[p[i]]).toArray(a, i * 3);
    this.bodyGeo.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.color = hex;
  }
  // ammaccatura della scocca vicino al punto d'urto (mondo); amt in metri
  dent(wx, wz, amt) {
    if (amt < 0.02) return;
    const g = this.bodyGeo, src = GEOS[this.key].body.attributes;
    if (!this.orig) {
      g.setAttribute('position', src.position.clone());
      g.setAttribute('normal', src.normal.clone());
      this.orig = src.position.array;
    }
    const c = Math.cos(this.h), s = Math.sin(this.h), dx = wx - this.pos.x, dz = wz - this.pos.z, hw = this.m.W / 2, hl = this.m.L / 2;
    let lx = dx * c - dz * s, lz = dx * s + dz * c, nx = lx / hw, nz = lz / hl;
    const nl = Math.hypot(nx, nz) || 1;
    (nx /= nl), (nz /= nl);
    lx = clamp(lx, -hw, hw);
    lz = clamp(lz, -hl, hl);
    const P = g.attributes.position.array, O = this.orig, R = 1.15;
    amt = Math.min(amt, 0.3);
    for (let i = 0; i < P.length; i += 3) {
      const d = Math.hypot(O[i] - lx, (O[i + 1] - 0.6) * 0.7, O[i + 2] - lz);
      if (d > R) continue;
      // stesso spostamento per i vertici coincidenti (niente crepe), un po' irregolare
      const j = Math.abs(Math.sin(O[i] * 12.9 + O[i + 1] * 78.2 + O[i + 2] * 37.7) * 43758.5) % 1;
      const k = (1 - d / R) ** 2 * amt * (0.7 + 0.6 * j);
      let px = P[i] - nx * k, pz = P[i + 2] - nz * k;
      const ox = px - O[i], oz = pz - O[i + 2], ol = Math.hypot(ox, oz);
      if (ol > 0.38) (px = O[i] + (ox / ol) * 0.38), (pz = O[i + 2] + (oz / ol) * 0.38);
      P[i] = px;
      P[i + 1] = Math.max(P[i + 1] - k * 0.2, O[i + 1] - 0.15);
      P[i + 2] = pz;
    }
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
  }
  // carrozzeria: forma originale
  fix() {
    if (!this.orig) return;
    const src = GEOS[this.key].body.attributes;
    this.bodyGeo.setAttribute('position', src.position);
    this.bodyGeo.setAttribute('normal', src.normal);
    this.orig = null;
  }
  get speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }
  // piega dello scooter: verso l'interno della curva; fermo e senza pilota sul cavalletto
  lean() {
    if (this.fallen) return this.fallen;
    if (!this.driver && this.speed < 1) return -0.13;
    return -clamp(this.yawRate * this.fwdSpeed * 0.055, -0.62, 0.62);
  }
  get fwdSpeed() {
    return this.vel.x * Math.sin(this.h) + this.vel.z * Math.cos(this.h);
  }
  // punti (centri dei cerchi di collisione)
  circles() {
    const f = this.m.L / 2 - this.r * 0.9, sx = Math.sin(this.h), cz = Math.cos(this.h);
    return [[this.pos.x + sx * f, this.pos.z + cz * f], [this.pos.x, this.pos.z], [this.pos.x - sx * f, this.pos.z - cz * f]];
  }
  physics(dt) {
    const m = this.m, c = this.ctrl;
    const fx_ = Math.sin(this.h), fz = Math.cos(this.h), rx = -fz, rz = fx_;
    let vf = this.vel.x * fx_ + this.vel.z * fz, vr = this.vel.x * rx + this.vel.z * rz;
    // fuori strada: più attrito, meno aderenza
    this.offT -= dt;
    if (this.offT < 0) {
      this.offT = 0.25;
      const e = nearestEdge(this.pos.x, this.pos.z, 30);
      this.offroad = !e || NEAR.d > e.width / 2 + 2.5 ? 1 : 0;
    }
    const dead = this.dead || this.drowned, ground = this.onGround;
    const tp = this.tune?.engine ? 1.22 : 1, vmax = m.vmax * (this.offroad ? 0.6 : 1) * (this.health < 200 ? 0.6 : 1) * (tp > 1 ? 1.08 : 1);
    let a = 0;
    if (!dead && ground) {
      if (c.accel > 0) a += vf < -0.5 ? 16 * c.accel : m.power * tp * c.accel * clamp(1.15 - Math.max(0, vf) / vmax, 0, 1.15);
      if (c.brake > 0) a -= vf > 0.5 ? 16 * c.brake : m.power * 0.55 * c.brake * (vf > -12 ? 1 : 0);
      if (c.handbrake) vf = damp(vf, 0, 0.9, dt);
    }
    vf += a * dt;
    if (ground) vf -= vf * (0.05 + (this.offroad ? 0.25 : 0) + Math.abs(vf) * 0.0016) * dt + (c.accel === 0 && c.brake === 0 ? Math.sign(vf) * Math.min(Math.abs(vf), 1.2 * dt) : 0);
    // sterzo
    const st = c.steer * m.steer / (1 + Math.abs(vf) / 22);
    this.steerA = damp(this.steerA, st, 9, dt);
    // aderenza laterale
    const hb = c.handbrake && Math.abs(vf) > 4;
    let grip = (hb ? 1.3 : m.grip) * (this.offroad ? 0.7 : 1) * (G.wet ? 0.8 : 1) * (G.snowCover > 0.5 ? 0.72 : 1);
    if (!ground) grip = 0;
    vr *= Math.exp(-grip * dt);
    this.slip = Math.abs(vr);
    // imbardata
    let yt = (-vf / m.wb) * Math.tan(this.steerA);
    if (hb) yt *= 1.7;
    this.yawRate = damp(this.yawRate, ground ? yt : this.yawRate * 0.98, ground ? (hb ? 6 : 11) : 0.3, dt);
    this.h = wrapAngle(this.h + this.yawRate * dt);
    const nfx = Math.sin(this.h), nfz = Math.cos(this.h);
    this.vel.x = nfx * vf - nfz * vr;
    this.vel.z = nfz * vf + nfx * vr;
    this.rpm = damp(this.rpm, clamp(Math.abs(vf) / vmax, 0, 1) * (c.accel > 0 ? 1 : 0.7) + (c.accel > 0 ? 0.15 : 0), 6, dt);
    this.integrate(dt);
  }
  integrate(dt) {
    const p = this.pos;
    p.x += this.vel.x * dt;
    p.z += this.vel.z * dt;
    // muri: tre cerchi
    let hit = false;
    for (const [cx, cz] of this.circles()) {
      if (collideCircle(cx, cz, this.r, p.y + 0.3, p.y + 1.6)) {
        // lampione: si abbatte invece di fermare l'auto
        if (PUSH.post?.brk && this.speed > 6) {
          breakPost(PUSH.post, this.vel.x, this.vel.z);
          this.vel.multiplyScalar(0.82);
          this.damage(35, null, 'crash');
          fx.sparks(PUSH.post.x, p.y + 0.8, PUSH.post.z, 14);
          G.onCrash?.(this, 6);
          continue;
        }
        const dx = PUSH.x - cx, dz = PUSH.z - cz;
        p.x += dx;
        p.z += dz;
        const vn = this.vel.x * PUSH.nx + this.vel.z * PUSH.nz;
        if (vn < 0) {
          this.vel.x -= 1.3 * vn * PUSH.nx;
          this.vel.z -= 1.3 * vn * PUSH.nz;
          if (-vn > 4) {
            this.damage((-vn - 3) * 22, null, 'crash');
            this.dent(cx - PUSH.nx * this.r, cz - PUSH.nz * this.r, (-vn - 3) * 0.025);
            fx.sparks(cx + PUSH.nx * -this.r, p.y + 0.6, cz + PUSH.nz * -this.r, 10, PUSH.nx, 0.5, PUSH.nz);
            G.onCrash?.(this, -vn);
          }
          this.yawRate *= 0.5;
        }
        hit = true;
      }
    }
    this.hitWall = hit;
    // suolo, salti
    const gy = groundAt(p.x, p.z, p.y + 1.2);
    this.vy -= 22 * dt;
    p.y += this.vy * dt;
    if (p.y <= gy) {
      if (this.vy < -9) {
        this.damage((-this.vy - 8) * 18, null, 'land');
        G.onLand?.(this, -this.vy);
      }
      const prev = this.gPrev ?? gy;
      p.y = gy;
      this.vy = clamp((gy - prev) / Math.max(dt, 1e-3), -6, 12);
      this.onGround = true;
    } else this.onGround = p.y < gy + 0.12;
    this.gPrev = gy;
    // acqua
    const wl = waterAt(p.x, p.z);
    if (wl !== null && p.y < wl - 0.6) {
      if (!this.drowned) {
        this.drowned = true;
        fx.splash(p.x, wl, p.z, 30);
        G.onDrown?.(this);
      }
      this.vel.multiplyScalar(Math.exp(-2.5 * dt));
      p.y = Math.max(p.y, wl - 1.6);
      this.vy = Math.max(this.vy, -1);
    }
    // inclinazione dal terreno
    const sx = Math.sin(this.h), cz = Math.cos(this.h), hw = this.m.wb / 2, ww = this.m.W / 2;
    if (this.onGround) {
      const hf = groundAt(p.x + sx * hw, p.z + cz * hw, p.y + 1.2), hr = groundAt(p.x - sx * hw, p.z - cz * hw, p.y + 1.2);
      const hl = groundAt(p.x + cz * ww, p.z - sx * ww, p.y + 1.2), hrt = groundAt(p.x - cz * ww, p.z + sx * ww, p.y + 1.2);
      this.pitch = damp(this.pitch, -Math.atan2(hf - hr, this.m.wb), 10, dt);
      this.roll = damp(this.roll, this.m.bike ? this.lean() : Math.atan2(hl - hrt, this.m.W), 10, dt);
    }
    this.spin += (this.fwdSpeed * dt) / this.m.wr;
  }
  damage(n, from, kind) {
    if (this.dead || n <= 0) return;
    if (this.god) return;
    this.health -= this.tune?.armor ? n * 0.55 : n;
    this.lastHitBy = from;
    this.onDamage?.(n, from, kind);
    if (this.health <= 0 && !this.fire) this.fire = 5 + Math.random() * 3;
  }
  explode() {
    if (this.dead) return;
    this.dead = true;
    this.fire = 0;
    this.health = 0;
    this.paint(this.color, true);
    this.lights.visible = false;
    this.beam.visible = false;
    this.vy = 7;
    this.yawRate += (Math.random() - 0.5) * 3;
    G.explode?.(this.pos.x, this.pos.y + 0.8, this.pos.z, 9, this.lastHitBy, this);
    this.burn = 25;
  }
  update(dt) {
    if (this.mode === 'parked' || this.mode === 'physics' || this.mode === 'player' || this.mode === 'police' || this.mode === 'chase') {
      if (this.mode === 'parked' && this.speed < 0.05 && this.onGround && !this.fire && !this.dead) {
        this.sleep = (this.sleep || 0) + dt;
        if (this.sleep > 1) return;
      } else this.sleep = 0;
      if (this.mode === 'parked') (this.ctrl.accel = 0), (this.ctrl.brake = 0), (this.ctrl.steer = 0), (this.ctrl.handbrake = true);
      const n = dt > 0.02 ? 2 : 1;
      for (let i = 0; i < n; i++) this.physics(dt / n);
    }
    if (this.fire > 0) {
      this.fire -= dt;
      if (Math.random() < 0.6) fx.fire(this.pos.x + Math.sin(this.h) * this.m.L * 0.32, this.pos.y + 0.9, this.pos.z + Math.cos(this.h) * this.m.L * 0.32);
      if (this.fire <= 0) this.explode();
    } else if (!this.dead && this.health < 300 && Math.random() < 0.15) fx.smoke(this.pos.x + Math.sin(this.h) * this.m.L * 0.35, this.pos.y + 1, this.pos.z + Math.cos(this.h) * this.m.L * 0.35, this.health < 150 ? 0.12 : 0.45, 0.6);
    if (this.burn > 0) {
      this.burn -= dt;
      if (Math.random() < 0.3) fx.smoke(this.pos.x, this.pos.y + 1, this.pos.z, 0.1, 1);
    }
    this.sync(dt);
  }
  // pose kinematica (traffico)
  setPose(x, z, h, speed, dt) {
    const p = this.pos;
    this.vel.x = (x - p.x) / Math.max(dt, 1e-3);
    this.vel.z = (z - p.z) / Math.max(dt, 1e-3);
    if (Math.hypot(this.vel.x, this.vel.z) > 40) this.vel.set(Math.sin(h) * speed, 0, Math.cos(h) * speed);
    p.x = x;
    p.z = z;
    const gy = groundAt(x, z, p.y + 1.2);
    p.y = gy;
    this.yawRate = wrapAngle(h - this.h) / Math.max(dt, 1e-3);
    this.h = h;
    this.spin += (speed * dt) / this.m.wr;
    this.onGround = true;
    const sx = Math.sin(h), cz = Math.cos(h), hw = this.m.wb / 2;
    const hf = groundAt(x + sx * hw, z + cz * hw, gy + 1.2), hr = groundAt(x - sx * hw, z - cz * hw, gy + 1.2);
    this.pitch = damp(this.pitch, -Math.atan2(hf - hr, this.m.wb), 8, dt);
    this.roll = damp(this.roll, this.m.bike ? this.lean() : 0, 8, dt);
    this.vy = 0;
    this.gPrev = gy;
  }
  sync(dt = 0) {
    const g = this.group;
    g.position.copy(this.pos);
    _e.set(this.pitch, this.h, this.roll, 'YXZ');
    g.quaternion.setFromEuler(_e);
    const brake = (this.ctrl.brake > 0 && this.fwdSpeed > 0.5) || this.braking;
    this.lights.material = brake && !this.dead ? MATS.brake : MATS.lights;
    if (this.barA) {
      const on = this.siren && !this.dead, t = (G.time * 3) % 1;
      this.barA.material = on && t < 0.5 ? MATS.barOn : MATS.barOff;
      this.barB.material = on && t >= 0.5 ? MATS.barOn : MATS.barOff;
    }
    if (this.wheelIdx < 0 || !this.group.visible) return;
    g.updateMatrix();
    const m = this.m, r = m.wr, xw = m.bike ? 0 : m.W / 2 - 0.2, zf = m.wb / 2 - 0.05, zr = -m.wb / 2 - 0.05;
    const W4 = [[xw, zf, 1], [-xw, zf, 1], [xw, zr, 0], [-xw, zr, 0]];
    for (let i = 0; i < 4; i++) {
      const [x, z, front] = W4[i];
      _e.set(this.spin, front ? this.steerA : 0, 0, 'YXZ');
      _q.setFromEuler(_e);
      _w.compose(_p.set(x, r, z), _q, m.bike && i % 2 ? _s.set(0, 0, 0) : _s.set(m.bike ? 0.13 : 0.24, r, r));
      _m.multiplyMatrices(g.matrix, _w);
      wheels.setMatrixAt(this.wheelIdx + i, _m);
    }
    wheels.instanceMatrix.needsUpdate = true;
  }
  remove() {
    G.scene.remove(this.group);
    this.bodyGeo.dispose();
    if (this.wheelIdx >= 0) {
      _m.makeScale(0, 0, 0);
      for (let i = 0; i < 4; i++) wheels.setMatrixAt(this.wheelIdx + i, _m);
      freeSlots.push(this.wheelIdx);
      wheels.instanceMatrix.needsUpdate = true;
    }
    const i = G.vehicles.indexOf(this);
    if (i >= 0) G.vehicles.splice(i, 1);
    this.removed = true;
  }
  // punto della portiera (lato guida = sinistra = +x locale)
  door(side = 1) {
    const s = side * (this.m.W / 2 + 0.55), z = 0.1;
    return { x: this.pos.x + Math.cos(this.h) * s + Math.sin(this.h) * z, z: this.pos.z - Math.sin(this.h) * s + Math.cos(this.h) * z };
  }
  // raggio contro la scocca (box orientato), ritorna distanza o Infinity
  hitTest(ox, oy, oz, dx, dy, dz, maxT) {
    const c = Math.cos(this.h), s = Math.sin(this.h), px = ox - this.pos.x, py = oy - this.pos.y, pz = oz - this.pos.z;
    // nel sistema dell'auto: x locale = (c, -s), z locale = (s, c)
    const lo = [px * c - pz * s, py, px * s + pz * c], ld = [dx * c - dz * s, dy, dx * s + dz * c];
    const H = GEOS[this.key].H;
    const mn = [-this.m.W / 2, 0.15, -this.m.L / 2], mx = [this.m.W / 2, H, this.m.L / 2];
    let t0 = 0, t1 = maxT;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(ld[i]) < 1e-8) {
        if (lo[i] < mn[i] || lo[i] > mx[i]) return Infinity;
        continue;
      }
      let a = (mn[i] - lo[i]) / ld[i], b = (mx[i] - lo[i]) / ld[i];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) return Infinity;
    }
    return t0;
  }
}
const freeSlots = [];
function freeWheelSlot() {
  return freeSlots.length ? freeSlots.pop() : -1;
}
// notte: fari e coni di luce
export function updateVehicleLights(night) {
  if (!MATS) return;
  MATS.lights.color.setScalar(0.75 + night * 1.6);
  MATS.beam.opacity = night * 0.16;
}
// urti tra veicoli (cerchi) — e passaggio da cinematico a fisico quando urtati
export function collideVehicles(onHit) {
  const vs = G.vehicles;
  for (let i = 0; i < vs.length; i++) {
    const a = vs[i];
    if (a.removed || !a.group.visible) continue;
    for (let j = i + 1; j < vs.length; j++) {
      const b = vs[j];
      if (b.removed || !b.group.visible) continue;
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, R = (a.m.L + b.m.L) / 2;
      if (dx * dx + dz * dz > R * R || Math.abs(a.pos.y - b.pos.y) > 2.5) continue;
      if (a.mode === 'ai' && b.mode === 'ai') continue;
      let best = null;
      for (const ca of a.circles())
        for (const cb of b.circles()) {
          const ex = cb[0] - ca[0], ez = cb[1] - ca[1], d = Math.hypot(ex, ez), pen = a.r + b.r - d;
          if (pen > 0 && (!best || pen > best.pen)) best = { pen, nx: ex / (d || 1), nz: ez / (d || 1), x: (ca[0] + cb[0]) / 2, z: (ca[1] + cb[1]) / 2 };
        }
      if (!best) continue;
      const rv = (b.vel.x - a.vel.x) * best.nx + (b.vel.z - a.vel.z) * best.nz;
      onHit?.(a, b, -rv, best);
      const ka = a.mode === 'ai' ? 0 : 1 / a.mass, kb = b.mode === 'ai' ? 0 : 1 / b.mass, k = ka + kb || 1;
      if (ka) (a.pos.x -= (best.nx * best.pen * ka) / k), (a.pos.z -= (best.nz * best.pen * ka) / k);
      if (kb) (b.pos.x += (best.nx * best.pen * kb) / k), (b.pos.z += (best.nz * best.pen * kb) / k);
      if (rv < 0) {
        const j = (-(1.3) * rv) / k;
        if (ka) (a.vel.x -= j * ka * best.nx), (a.vel.z -= j * ka * best.nz), (a.yawRate += (Math.random() - 0.5) * -rv * 0.05);
        if (kb) (b.vel.x += j * kb * best.nx), (b.vel.z += j * kb * best.nz), (b.yawRate += (Math.random() - 0.5) * -rv * 0.05);
        if (-rv > 5) {
          a.damage((-rv - 4) * 14, b.driver, 'crash');
          b.damage((-rv - 4) * 14, a.driver, 'crash');
          a.dent(best.x, best.z, (-rv - 4) * 0.022);
          b.dent(best.x, best.z, (-rv - 4) * 0.022);
          fx.sparks(best.x, a.pos.y + 0.6, best.z, 12);
        }
      }
    }
  }
}
export const vehicleModels = MODELS;
