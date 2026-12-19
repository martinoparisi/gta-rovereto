// Armi: raycast su persone/veicoli/muri/terreno, traccianti, corpo a corpo, granate, esplosioni.
import * as THREE from 'three';
import { G } from './g.js';
import { clamp, rand } from './util.js';
import { rayWalls, RAY } from './city.js';
import { heightAt } from './terrain.js';
import { groundAt } from './roads.js';
import { fx } from './fx.js';
import { sfx } from './audio.js';

export const WEAPONS = {
  fists: { id: 'fists', name: 'Pugni', melee: true, dmg: 14, rate: 0.42 },
  pistol: { id: 'pistol', name: 'Pistola', prop: 'pistol', dmg: 28, rate: 0.22, mag: 12, spread: 0.012, range: 120, price: 600, ammoPrice: 60, ammoPack: 24, driveBy: true },
  smg: { id: 'smg', name: 'Mitraglietta', prop: 'smg', dmg: 17, rate: 0.075, mag: 32, spread: 0.032, range: 90, auto: true, price: 1800, ammoPrice: 90, ammoPack: 64, driveBy: true },
  shotgun: { id: 'shotgun', name: 'Fucile a pompa', prop: 'shotgun', dmg: 13, pellets: 9, rate: 0.85, mag: 6, spread: 0.075, range: 45, twoHand: true, price: 2400, ammoPrice: 80, ammoPack: 12 },
  rifle: { id: 'rifle', name: "Fucile d'assalto", prop: 'rifle', dmg: 31, rate: 0.11, mag: 30, spread: 0.016, range: 170, auto: true, twoHand: true, price: 4800, ammoPrice: 120, ammoPack: 60 },
  grenade: { id: 'grenade', name: 'Granate', prop: 'grenade', throw: true, rate: 1.0, price: 300, ammoPrice: 300, ammoPack: 1 },
};
export const ORDER = ['fists', 'pistol', 'smg', 'shotgun', 'rifle', 'grenade'];

// colpo: ritorna { t, kind, obj, x, y, z, head }
const HIT = { t: 0, kind: '', obj: null, x: 0, y: 0, z: 0, head: false, nx: 0, nz: 0 };
export function castRay(ox, oy, oz, dx, dy, dz, maxT, ignore, ignoreVeh) {
  let best = maxT, kind = '', obj = null, head = false;
  const w = rayWalls(ox, oy, oz, dx, dy, dz, best);
  if (w < best) (best = w), (kind = 'wall'), (HIT.nx = RAY.nx), (HIT.nz = RAY.nz);
  // terreno: passi da 2 m poi bisezione
  for (let t = 0.5; t < best; t += 2) {
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    if (y < groundAt(x, z, y + 0.5) - 0.02) {
      let a = Math.max(0, t - 2), b = t;
      for (let k = 0; k < 8; k++) {
        const m = (a + b) / 2;
        if (oy + dy * m < groundAt(ox + dx * m, oz + dz * m, oy + dy * m + 0.5)) b = m;
        else a = m;
      }
      if (b < best) (best = b), (kind = 'ground');
      break;
    }
  }
  for (const h of G.humans) {
    if (h === ignore || h.removed || !h.mesh.visible) continue;
    const ex = h.pos.x - ox, ez = h.pos.z - oz;
    if (ex * ex + ez * ez > (best + 2) * (best + 2)) continue;
    const t = h.hitTest(ox, oy, oz, dx, dy, dz, best);
    if (t < best) (best = t), (kind = 'human'), (obj = h), (head = h.hitHead);
  }
  for (const v of G.vehicles) {
    if (v === ignoreVeh || v.removed || !v.group.visible) continue;
    const ex = v.pos.x - ox, ez = v.pos.z - oz;
    if (ex * ex + ez * ez > (best + 6) * (best + 6)) continue;
    const t = v.hitTest(ox, oy, oz, dx, dy, dz, best);
    if (t < best) (best = t), (kind = 'vehicle'), (obj = v);
  }
  const hl = G.getHeli?.();
  if (hl && !hl.dead) {
    const t = hl.hitTest(ox, oy, oz, dx, dy, dz, best);
    if (t < best) (best = t), (kind = 'heli'), (obj = hl);
  }
  HIT.t = best;
  HIT.kind = kind;
  HIT.obj = obj;
  HIT.head = head;
  HIT.x = ox + dx * best;
  HIT.y = oy + dy * best;
  HIT.z = oz + dz * best;
  return HIT;
}

const _d = new THREE.Vector3();
// spara: origine della canna (mx,my,mz), punto mirato (tx,ty,tz)
export function shoot(shooter, wid, mx, my, mz, tx, ty, tz, opts = {}) {
  const w = WEAPONS[wid], pellets = w.pellets || 1, acc = opts.spread ?? w.spread;
  let any = false;
  for (let k = 0; k < pellets; k++) {
    _d.set(tx - mx, ty - my, tz - mz).normalize();
    _d.x += rand(-acc, acc);
    _d.y += rand(-acc, acc) * 0.7;
    _d.z += rand(-acc, acc);
    _d.normalize();
    const h = castRay(mx, my, mz, _d.x, _d.y, _d.z, w.range, shooter, shooter?.vehicle || opts.ignoreVeh);
    if (k < 3) fx.tracer(mx + _d.x * 0.6, my + _d.y * 0.6, mz + _d.z * 0.6, h.x, h.y, h.z);
    applyHit(h, shooter, w.dmg * (opts.dmgMul || 1), _d);
    any = any || h.kind === 'human';
  }
  fx.muzzle(mx, my, mz);
  sfx.shot(wid, mx, my, mz);
  G.onShot?.(shooter, mx, mz, wid);
  return any;
}
function applyHit(h, shooter, dmg, d) {
  if (h.kind === 'human') {
    const v = h.obj;
    const n = dmg * (h.head ? 2.6 : 1) * (shooter && shooter !== G.player?.h && v === G.player?.h ? G.diffMul || 1 : 1);
    if (!v.dead) {
      v.damage(n, shooter, 'gun');
      if (v.dead) {
        v.vel.x += d.x * 3;
        v.vel.z += d.z * 3;
      }
    }
    fx.blood(h.x, h.y, h.z, h.head ? 14 : 7);
    if (shooter === G.player?.h) G.onHitMarker?.(v.dead);
  } else if (h.kind === 'vehicle') {
    h.obj.damage(dmg * 1.7, shooter, 'gun');
    fx.sparks(h.x, h.y, h.z, 4, -d.x, 0.3, -d.z);
    sfx.impact('metal', h.x, h.y, h.z);
    h.obj.onShot?.(shooter);
  } else if (h.kind === 'wall') {
    fx.dust(h.x, h.y, h.z, 3, [0.75, 0.72, 0.66]);
    fx.sparks(h.x, h.y, h.z, 2, HIT.nx, 0.4, HIT.nz);
  } else if (h.kind === 'heli') {
    G.damageHeli?.(dmg);
    fx.sparks(h.x, h.y, h.z, 5);
  } else if (h.kind === 'ground') fx.dust(h.x, h.y, h.z, 4);
}

// pugno: colpisce la persona davanti
export function melee(att, dmg = 14) {
  const fx_ = Math.sin(att.heading), fz = Math.cos(att.heading);
  let best = null, bd = 1.7;
  for (const h of G.humans) {
    if (h === att || h.dead || h.vehicle) continue;
    const dx = h.pos.x - att.pos.x, dz = h.pos.z - att.pos.z, d = Math.hypot(dx, dz);
    if (d < bd && (dx * fx_ + dz * fz) / (d || 1) > 0.45 && Math.abs(h.pos.y - att.pos.y) < 1.2) (best = h), (bd = d);
  }
  att.a.punch = 0.38;
  att.a.punchSide = -att.a.punchSide || 1;
  sfx.swing(att.pos.x, att.pos.y, att.pos.z);
  if (!best) return null;
  setTimeout(() => {
    if (best.dead) return;
    best.damage(dmg * (att === G.player?.h ? 1 : 0.6), att, 'melee');
    best.vel.x += fx_ * 2.5;
    best.vel.z += fz * 2.5;
    if (!best.dead && Math.random() < 0.2 && best !== G.player?.h) best.knock?.(1.6);
    sfx.punch(best.pos.x, best.pos.y + 1.4, best.pos.z);
    G.onMelee?.(att, best);
  }, 150);
  return best;
}

// granate
const grenades = [];
let gGeo, gMat;
export function throwGrenade(owner, ox, oy, oz, dx, dy, dz, power = 17) {
  gGeo ||= new THREE.SphereGeometry(0.07, 8, 6);
  gMat ||= new THREE.MeshLambertMaterial({ color: '#3d4a2c' });
  const m = new THREE.Mesh(gGeo, gMat);
  m.position.set(ox, oy, oz);
  G.scene.add(m);
  grenades.push({ m, vx: dx * power, vy: dy * power + 4, vz: dz * power, t: 2.6, owner });
  sfx.swing(ox, oy, oz);
}
export function updateWeapons(dt) {
  for (let i = grenades.length - 1; i >= 0; i--) {
    const g = grenades[i], p = g.m.position;
    g.vy -= 20 * dt;
    const nx = p.x + g.vx * dt, nz = p.z + g.vz * dt;
    const hs = Math.hypot(g.vx, g.vz) || 1;
    if (rayWalls(p.x, p.y, p.z, g.vx / hs, 0, g.vz / hs, hs * dt + 0.1) !== Infinity) {
      g.vx *= -0.4;
      g.vz *= -0.4;
    } else (p.x = nx), (p.z = nz);
    p.y += g.vy * dt;
    const gy = groundAt(p.x, p.z, p.y + 0.5);
    if (p.y < gy + 0.07) {
      p.y = gy + 0.07;
      g.vy = Math.abs(g.vy) * 0.3;
      g.vx *= 0.6;
      g.vz *= 0.6;
    }
    g.t -= dt;
    if (g.t <= 0) {
      G.scene.remove(g.m);
      grenades.splice(i, 1);
      explode(p.x, p.y, p.z, 7.5, g.owner);
    }
  }
}
// esplosione: danni a persone e veicoli, spinta
export function explode(x, y, z, r, src, selfVeh) {
  fx.explosion(x, y, z);
  sfx.explosion(x, y, z);
  G.shake = Math.max(G.shake || 0, clamp(1.2 - Math.hypot(x - G.camera.position.x, z - G.camera.position.z) / 60, 0, 1.2));
  for (const h of G.humans) {
    if (h.removed) continue;
    const d = Math.hypot(h.pos.x - x, h.pos.y + 1 - y, h.pos.z - z);
    if (d > r) continue;
    const k = 1 - d / r;
    if (h.vehicle) {
      if (h.vehicle !== selfVeh) continue;
    }
    h.damage(160 * k, src, 'explosion');
    if (!h.vehicle) {
      h.vel.x += ((h.pos.x - x) / (d || 1)) * 9 * k;
      h.vel.z += ((h.pos.z - z) / (d || 1)) * 9 * k;
      h.vel.y += 6 * k;
      h.knock?.(2.5);
    }
  }
  for (const v of G.vehicles) {
    if (v === selfVeh || v.removed) continue;
    const d = Math.hypot(v.pos.x - x, v.pos.z - z);
    if (d > r * 1.2) continue;
    const k = 1 - d / (r * 1.2);
    v.damage(900 * k, src, 'explosion');
    if (v.mode === 'ai') G.toPhysics?.(v);
    v.vel.x += ((v.pos.x - x) / (d || 1)) * 8 * k;
    v.vel.z += ((v.pos.z - z) / (d || 1)) * 8 * k;
    v.vy += 5 * k;
  }
  G.onExplosion?.(x, z, src);
}
G.explode = explode;
