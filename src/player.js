// Giocatore: due protagonisti (Nico e Giada, si cambia con Z), a piedi e alla guida, armi, camera in terza persona.
import * as THREE from 'three';
import { G } from './g.js';
import { clamp, lerp, damp, dampAngle, wrapAngle, TAU, fmtMoney } from './util.js';
import { C } from './input.js';
import { Human, LOOKS } from './human.js';
import { rayWalls, collideCircle, PUSH, insideBuilding } from './city.js';
import { groundAt } from './roads.js';
import { heightAt, waterAt } from './terrain.js';
import { WEAPONS, ORDER, shoot, melee, castRay, throwGrenade } from './weapons.js';
import { seat, unseat, crime, flee, W, throwRider } from './npc.js';
import { fx } from './fx.js';
import { hud } from './hud.js';
import { sfx, radio, STATIONS } from './audio.js';

export const HEROES = {
  nico: { name: 'Nico Valduga', short: 'Nico', look: LOOKS.nico },
  giada: { name: 'Giada Tomasi', short: 'Giada', look: LOOKS.giada },
};
export const player = {
  h: null, cur: 'nico', vehicle: null, weapon: 'fists', chars: {},
  inv: { fists: { ammo: Infinity, mag: Infinity } },
  camYaw: 0, camPitch: -0.15, camDist: 4.2, camMode: 0, carCam: 0, manualT: 0, fov: 65,
  fireT: 0, reloadT: 0, stamina: 1, crouch: false, enterT: 0, enterV: null, bustT: 0, downT: 0, horn: false, aiming: false,
  lockT: null, swapT: 0, deadT: 0, lastShot: -99,
};
G.player = player;
export function makeHero(id, x, z, h = 0) {
  const hero = new Human(HEROES[id].look, { health: 100 });
  hero.isHero = true;
  hero.team = 'player';
  hero.heroId = id;
  hero.pos.set(x, groundAt(x, z), z);
  hero.heading = h;
  G.humans.push(hero);
  hero.place();
  hero.knock = (t) => {
    if (hero === player.h) (player.downT = t), (hero.a.fall = 1);
  };
  player.chars[id] = { h: hero, unlocked: true, vehicle: null };
  return hero;
}
export function setCurrent(id) {
  const c = player.chars[id];
  if (player.h) player.h.god = true;
  player.cur = id;
  player.h = c.h;
  c.h.god = false;
  player.vehicle = c.h.vehicle;
  if (player.vehicle) (player.vehicle.mode = 'player'), (player.vehicle.keep = true);
  player.camYaw = c.h.vehicle ? c.h.vehicle.h : c.h.heading;
  equip(player.inv[player.weapon] ? player.weapon : 'fists');
}
export function giveWeapon(id, ammo) {
  const w = WEAPONS[id];
  if (!player.inv[id]) player.inv[id] = { ammo: 0, mag: 0 };
  const s = player.inv[id];
  if (w.throw) s.mag += ammo;
  else s.ammo += ammo;
  if (!w.throw && s.mag === 0) reload(true);
}
export function equip(id) {
  if (!player.inv[id]) return;
  player.weapon = id;
  const w = WEAPONS[id];
  player.h?.setProp(w.prop || '');
  if (player.h) player.h.a.twoHand = !!w.twoHand;
}
function reload(instant) {
  const w = WEAPONS[player.weapon], s = player.inv[player.weapon];
  if (!w.mag || w.throw || s.mag >= w.mag || s.ammo <= 0) return;
  if (!instant) {
    player.reloadT = w.id === 'shotgun' ? 1.6 : 1.2;
    sfx.door(player.h.pos.x, player.h.pos.y + 1.2, player.h.pos.z);
    return;
  }
  const n = Math.min(w.mag - s.mag, s.ammo);
  s.mag += n;
  s.ammo -= n;
}
const cycle = (d) => {
  const owned = ORDER.filter((k) => player.inv[k] && (k === 'fists' || player.inv[k].mag + (player.inv[k].ammo || 0) > 0));
  const i = owned.indexOf(player.weapon);
  equip(owned[(i + d + owned.length) % owned.length]);
  player.reloadT = 0;
};

// ---------- camera ----------
const _v = new THREE.Vector3(), _t = new THREE.Vector3();
let camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), camInit = false;
export function snapCamera() {
  camInit = false;
}
function updateCamera(dt) {
  const cam = G.camera, h = player.h, v = player.vehicle;
  let pivot, dist, side = 0, fovT = 65, pitch = player.camPitch, yaw = player.camYaw;
  if (v) {
    h.mesh.visible = true;
    pivot = _t.set(v.pos.x, v.pos.y + 1.35 + (v.key === 'mulo' ? 0.8 : 0), v.pos.z);
    // camera auto dietro l'auto se il mouse è fermo
    player.manualT -= dt;
    const back = C.lookBack ? Math.PI : 0;
    if (player.manualT < 0 && v.speed > 2 && !player.aiming) {
      const vh = v.fwdSpeed < -1 ? v.h + Math.PI : v.h;
      player.camYaw = dampAngle(player.camYaw, vh, 3.2, dt);
      player.camPitch = damp(player.camPitch, -0.14, 2, dt);
    }
    yaw = player.camYaw + back;
    pitch = player.camPitch;
    dist = [5.5 + v.m.L * 0.55, 8 + v.m.L * 0.7, 0][player.carCam] + Math.min(v.speed, 40) * 0.04;
    fovT = 65 + Math.min(v.speed, 50) * 0.22;
    if (player.carCam === 2) {
      // cofano
      const fx_ = Math.sin(v.h), fz = Math.cos(v.h);
      camPos.set(v.pos.x + fx_ * 0.6, v.pos.y + 1.25 + (v.key === 'mulo' ? 0.8 : 0), v.pos.z + fz * 0.6);
      cam.position.copy(camPos);
      const look = new THREE.Vector3(Math.sin(player.camYaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(player.camYaw) * Math.cos(pitch));
      if (player.manualT < 0) player.camYaw = dampAngle(player.camYaw, v.h, 8, dt);
      cam.lookAt(camPos.clone().add(look));
      cam.fov = damp(cam.fov, 72, 4, dt);
      cam.updateProjectionMatrix();
      return;
    }
    if (player.aiming) (dist = 4), (side = 0.9), (fovT = 55);
  } else {
    const crouchY = h.a.crouch * -0.45;
    pivot = _t.set(h.pos.x, h.pos.y + 1.55 + crouchY, h.pos.z);
    dist = [3.6, 5.6][player.camMode] - (h.swim ? -1 : 0);
    if (player.aiming) (dist = 2.1), (side = 0.62), (fovT = WEAPONS[player.weapon].id === 'rifle' ? 46 : 52);
    if (h.dead) dist = 6;
  }
  const cp = Math.cos(pitch), dir = _v.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
  const rx = -Math.cos(yaw), rz = Math.sin(yaw);
  const base = new THREE.Vector3(pivot.x + rx * side, pivot.y + (player.aiming ? 0.05 : 0.25), pivot.z + rz * side);
  // collisione della camera con muri e terreno
  let d = dist;
  const back = new THREE.Vector3(-dir.x, -dir.y, -dir.z);
  const hit = rayWalls(base.x, base.y, base.z, back.x, back.y, back.z, d + 0.4, !v);
  if (hit < d + 0.4) d = Math.max(0.6, hit - 0.4);
  const want = base.clone().addScaledVector(back, d);
  // muro alle spalle: camera un po' più alta e personaggio nascosto se ci finisce dentro
  if (!v && d < 1.6) want.y += (1.6 - d) * 0.45;
  if (!v) h.mesh.visible = d > 1.0 || h.dead;
  const gy = groundAt(want.x, want.z, want.y + 2) + 0.45;
  if (want.y < gy) want.y = gy;
  if (!camInit) {
    camPos.copy(want);
    camInit = true;
  }
  camPos.lerp(want, 1 - Math.exp(-(v ? 14 : 22) * dt));
  if (camPos.distanceTo(want) > 15) camPos.copy(want);
  cam.position.copy(camPos);
  camLook.copy(base).addScaledVector(dir, 20);
  cam.lookAt(camLook);
  if (G.shake > 0) {
    cam.rotation.x += (Math.random() - 0.5) * G.shake * 0.05;
    cam.rotation.y += (Math.random() - 0.5) * G.shake * 0.05;
    G.shake = Math.max(0, G.shake - dt * 1.8);
  }
  player.fov = damp(player.fov, fovT, 8, dt);
  if (Math.abs(cam.fov - player.fov) > 0.05) {
    cam.fov = player.fov;
    cam.updateProjectionMatrix();
  }
}
// direzione di mira dal centro dello schermo
export function aimRay() {
  const cam = G.camera, d = new THREE.Vector3();
  cam.getWorldDirection(d);
  return { o: cam.position.clone(), d };
}

// ---------- veicoli ----------
function nearestEnterable() {
  const p = player.h.pos;
  let best = null, bd = 5.5;
  for (const v of G.vehicles) {
    if (v.dead || v.removed || v.drowned) continue;
    const dd = v.door(1), d = Math.hypot(dd.x - p.x, dd.z - p.z), dc = Math.hypot(v.pos.x - p.x, v.pos.z - p.z);
    const m = Math.min(d, dc - v.m.L / 2 + 1);
    if (m < bd && Math.abs(v.pos.y - p.y) < 2.5) (bd = m), (best = v);
  }
  return best;
}
export function enterVehicle(v, instant = false) {
  const h = player.h;
  player.jump = null;
  if (v.driver && v.driver !== h) {
    const d = v.driver;
    unseat(d, 1);
    if (!d.isHero) {
      d.vel.set(Math.cos(v.h) * 2, 1, -Math.sin(v.h) * 2);
      d.knock?.(1.2);
      if (d.team === 'civ') setTimeout(() => flee(d, h.pos.x, h.pos.z), 1300);
      else if (d.ai) d.ai.state = 'combat';
      crime(d.team === 'police' ? 'copAttack' : 'carjack', v.pos.x, v.pos.z);
      G.onCarjack?.(v, d);
    }
  } else if (!v.owned && !instant && v.mode === 'parked' && !v.isBlock) {
    if (Math.random() < 0.3) {
      v.alarm = 6;
      crime('steal', v.pos.x, v.pos.z);
    }
    sfx.impact('glass', v.pos.x, v.pos.y + 1, v.pos.z);
  }
  if (v.passenger && !v.passenger.isHero && v.passenger.team === 'civ') {
    const p = v.passenger;
    unseat(p, -1);
    setTimeout(() => flee(p, v.pos.x, v.pos.z), 600);
  }
  seat(h, v, 1);
  h.a.aim = 0;
  v.mode = 'player';
  claimCar(v);
  if (v.m.police) v.siren = false;
  v.ai = v.ai || {};
  v.sleep = 0;
  player.vehicle = v;
  player.chars[player.cur].vehicle = v;
  player.camYaw = v.h;
  player.camPitch = -0.14;
  sfx.door(v.pos.x, v.pos.y + 1, v.pos.z);
  if (radio.on < 0 && v.m && !v.m.police) radio.on = Math.floor(Math.random() * STATIONS.length);
  G.onEnterVehicle?.(v);
}
// auto personale: l'ultima guidata da ciascun protagonista resta dove la lasci (le precedenti tornano al traffico)
const CARBLIP = '#9be36d';
function claimCar(v) {
  const c = player.chars[player.cur], old = c.lastCar;
  if (old && old !== v) {
    if (old.blip === CARBLIP) old.blip = null;
    const other = Object.values(player.chars).some((o) => o !== c && (o.lastCar === old || o.h.vehicle === old));
    if (!other && !old.isMission) old.keep = false;
  }
  c.lastCar = v;
  v.keep = true;
}
export { claimCar };
function carBlips() {
  for (const id in player.chars) {
    const c = player.chars[id], lc = c.lastCar;
    if (!lc) continue;
    if (lc.removed || lc.dead) {
      if (lc.blip === CARBLIP) lc.blip = null;
      c.lastCar = null;
      continue;
    }
    const show = id === player.cur && player.vehicle !== lc;
    if (show && !lc.blip) lc.blip = CARBLIP;
    else if (!show && lc.blip === CARBLIP) lc.blip = null;
  }
}
export function exitVehicle(force) {
  const v = player.vehicle, h = player.h;
  if (!v) return;
  const fast = v.speed > 7 && !force;
  unseat(h, 1);
  v.mode = 'parked';
  v.owned = true;
  v.ctrl.accel = 0;
  v.ctrl.brake = 0;
  v.ctrl.handbrake = !fast;
  if (fast) {
    if (v.m.bike) v.fallen = 1.42;
    v.mode = 'physics';
    v.ai = { resume: 1e9 };
    h.vel.set(Math.cos(v.h) * 3 + v.vel.x * 0.5, 2, -Math.sin(v.h) * 3 + v.vel.z * 0.5);
    player.downT = 1.2;
    h.a.fall = 1;
    h.damage(Math.min(25, v.speed), null, 'fall');
  }
  player.vehicle = null;
  player.chars[player.cur].vehicle = null;
  player.camYaw = v.h;
  sfx.door(v.pos.x, v.pos.y + 1, v.pos.z);
  equip(player.weapon);
  G.onExitVehicle?.(v);
}

// ---------- aggiornamento ----------
export function updatePlayer(dt) {
  const h = player.h;
  if (!h) return;
  const ctl = G.state === 'play' && !G.uiOpen && !G.cutscene;
  if (ctl) weaponWheel();
  // look
  if (ctl && !player.wheel) {
    const sens = player.aiming ? 0.6 : 1;
    if (C.lookX || C.lookY) player.manualT = 1.6;
    player.camYaw = wrapAngle(player.camYaw - C.lookX * sens);
    player.camPitch = clamp(player.camPitch - C.lookY * sens, -1.25, 0.95);
    if (C.cam) player.vehicle ? (player.carCam = (player.carCam + 1) % 3) : (player.camMode = (player.camMode + 1) % 2);
  }
  player.fireT -= dt;
  if (player.reloadT > 0) {
    player.reloadT -= dt;
    if (player.reloadT <= 0) reload(true);
  }
  if (h.dead) {
    player.aiming = false;
    h.move(dt, 0, 0, 3);
    h.place();
    h.animate(dt);
    updateCamera(dt);
    return;
  }
  if (player.vehicle) driveUpdate(dt, ctl);
  else footUpdate(dt, ctl);
  // salute: rigenera fino a metà
  if (h.health < 50 && G.time - h.lastHit > 6) h.health = Math.min(50, h.health + dt * 2);
  // personaggio inattivo: fermo, in posa
  for (const id in player.chars) {
    const o = player.chars[id].h;
    if (o === h || o.vehicle || !o.mesh.visible || o.team === 'ally') continue;
    o.move(dt, 0, 0);
    o.place();
    if (o.pos.distanceToSquared(h.pos) < 3600) o.animate(dt);
  }
  updateCamera(dt);
  G.camYaw = player.camYaw;
  carBlips();
  // statistiche
  const st = G.stats, pp = player.vehicle ? player.vehicle.pos : player.h.pos;
  if (G.state === 'play') {
    st.time = (st.time || 0) + dt;
    if (player.lastP) {
      const d = Math.hypot(pp.x - player.lastP.x, pp.z - player.lastP.z);
      if (d < 20) st.distance = (st.distance || 0) + d;
    }
    st.maxWanted = Math.max(st.maxWanted || 0, W.level);
  }
  (player.lastP ||= { x: 0, z: 0 }), (player.lastP.x = pp.x), (player.lastP.z = pp.z);
}
function footUpdate(dt, ctl) {
  const h = player.h, a = h.a, w = WEAPONS[player.weapon], inv = player.inv[player.weapon];
  if (player.downT > 0) {
    player.downT -= dt;
    h.move(dt, 0, 0, 2);
    if (player.downT <= 0) a.fall = 0;
    h.place();
    h.animate(dt);
    return;
  }
  let mx = ctl ? C.moveX : 0, my = ctl ? C.moveY : 0;
  // ingresso in un veicolo: cammina fino alla portiera
  if (player.enterV) {
    const v = player.enterV, d = v.door(1), dx = d.x - h.pos.x, dz = d.z - h.pos.z, L = Math.hypot(dx, dz);
    player.enterT -= dt;
    if (v.dead || v.removed || player.enterT < 0 || (ctl && (C.moveX || C.moveY) && player.enterT < 1.2)) player.enterV = null;
    else if (L < 0.9 || player.enterT < 0.2) {
      player.enterV = null;
      enterVehicle(v);
      return;
    } else {
      h.move(dt, (dx / L) * 4.5, (dz / L) * 4.5);
      h.heading = dampAngle(h.heading, Math.atan2(dx, dz), 12, dt);
      h.place();
      h.animate(dt);
      return;
    }
  }
  if (ctl && C.enter) {
    const v = nearestEnterable();
    if (v) {
      player.enterV = v;
      player.enterT = 2.2;
      return;
    }
  }
  if (ctl) {
    if (C.slot >= 0 && ORDER[C.slot] && player.inv[ORDER[C.slot]]) equip(ORDER[C.slot]);
    if (C.wNext) cycle(1);
    if (C.wPrev) cycle(-1);
    if (C.crouch) player.crouch = !player.crouch;
    if (C.reload) reload(false);
    if (C.cover) takeCover();
  }
  player.aiming = ctl && C.aim && !h.swim;
  const cy = player.camYaw, fx_ = Math.sin(cy), fz = Math.cos(cy), rx = -fz, rz = fx_;
  let wx = fx_ * my + rx * mx, wz = fz * my + rz * mx;
  const L = Math.hypot(wx, wz);
  const sprint = ctl && C.sprint && L > 0.1 && player.stamina > 0.05 && !player.aiming && !h.swim;
  player.stamina = clamp(player.stamina + (sprint ? -dt * 0.12 : dt * 0.2), 0, 1);
  if (sprint && player.crouch) player.crouch = false;
  let speed = h.swim ? 1.8 : player.crouch ? 1.7 : player.aiming ? 2.2 : sprint ? 7.0 : 4.3;
  if (G.player.walkOnly) speed = Math.min(speed, 1.6);
  if (L > 0) (wx /= Math.max(1, L)), (wz /= Math.max(1, L));
  h.move(dt, wx * speed, wz * speed, h.onGround ? 11 : 2);
  if (ctl && C.jump && h.onGround && !player.crouch && !h.swim) {
    h.vel.y = 6.4;
    h.onGround = false;
  }
  // orientamento
  const firing = ctl && C.fire && !w.melee;
  if (player.aiming || firing) h.heading = dampAngle(h.heading, cy, 18, dt);
  else if (L > 0.1) h.heading = dampAngle(h.heading, Math.atan2(wx, wz), 11, dt);
  a.crouch = damp(a.crouch, player.crouch ? 1 : 0, 10, dt);
  a.aim = damp(a.aim, (player.aiming || (firing && player.fireT > -0.6)) && !w.melee && !w.throw ? 1 : 0, 14, dt);
  a.pitch = player.camPitch + 0.1;
  // fuoco
  if (ctl && !h.swim) fireUpdate(dt);
  // mira sui passanti: mani in alto
  if (player.aiming && !w.melee) intimidate();
  // assistenza di mira (gamepad)
  if (player.aiming && G.usingPad) aimAssist(dt);
  else player.lockT = null;
  h.place();
  h.animate(dt);
  if (h.swim && !player.wasSwim) sfx.splash(h.pos.x, h.pos.y + 1, h.pos.z), fx.splash(h.pos.x, h.pos.y + 1.2, h.pos.z);
  player.wasSwim = h.swim;
}
// ruota delle armi: Tab (o LB) tenuto rallenta il tempo, il mouse sceglie; un tocco veloce passa alla successiva
function weaponWheel() {
  const ok = (k) => player.inv[k] && (k === 'fists' || player.inv[k].mag + (player.inv[k].ammo || 0) > 0) && (!player.vehicle || k === 'fists' || WEAPONS[k].driveBy);
  if (C.wheel && !player.h.dead) {
    const w = (player.wheel ||= { x: 0, y: 0, t0: performance.now(), sel: Math.max(0, ORDER.indexOf(player.weapon)) });
    w.x += C.lookX / 0.0022;
    w.y += (C.lookY / 0.0022) * (G.settings.invertY ? -1 : 1);
    const L = Math.hypot(w.x, w.y);
    if (L > 140) (w.x *= 140 / L), (w.y *= 140 / L);
    if (L > 28) {
      const n = ORDER.length, k = ((Math.round(((Math.atan2(w.y, w.x) + Math.PI / 2) / (Math.PI * 2)) * n) % n) + n) % n;
      if (ok(ORDER[k])) w.sel = k;
    }
    const items = ORDER.map((k) => {
      const wp = WEAPONS[k], s = player.inv[k];
      return { name: wp.name, ok: ok(k), info: !s ? '—' : wp.melee ? '' : wp.throw ? `×${s.mag}` : `${s.mag} / ${s.ammo}` };
    });
    hud.wheel(items, w.sel);
    return;
  }
  if (!player.wheel) return;
  const w = player.wheel;
  player.wheel = null;
  hud.wheel(null);
  if (performance.now() - w.t0 < 200 && Math.hypot(w.x, w.y) < 28) return cycle(1);
  if (ORDER[w.sel] !== player.weapon) equip(ORDER[w.sel]), (player.reloadT = 0);
}
function fireUpdate(dt) {
  const h = player.h, w = WEAPONS[player.weapon], s = player.inv[player.weapon];
  if (player.reloadT > 0 || player.fireT > 0 || player.wheel) return;
  const want = w.auto ? C.fire : C.firePressed;
  if (!want) return;
  if (w.melee) {
    player.fireT = w.rate;
    melee(h, w.dmg);
    return;
  }
  if (w.throw) {
    if (s.mag <= 0) return;
    s.mag--;
    player.fireT = w.rate;
    const r = aimRay();
    throwGrenade(h, h.pos.x + r.d.x * 0.5, h.pos.y + 1.6, h.pos.z + r.d.z * 0.5, r.d.x, r.d.y + 0.25, r.d.z);
    h.a.punch = 0.38;
    if (s.mag <= 0) cycle(1);
    return;
  }
  if (s.mag <= 0) {
    if (s.ammo > 0) reload(false);
    else cycle(-1);
    return;
  }
  s.mag--;
  player.fireT = w.rate;
  const r = aimRay(), hit = castRay(r.o.x, r.o.y, r.o.z, r.d.x, r.d.y, r.d.z, w.range + 6, h, player.vehicle);
  const fx_ = Math.sin(h.heading), fz = Math.cos(h.heading), rx = -fz, rz = fx_;
  let mx = h.pos.x + fx_ * 0.55 + rx * 0.18, my = h.pos.y + 1.42 - h.a.crouch * 0.45, mz = h.pos.z + fz * 0.55 + rz * 0.18;
  if (player.vehicle) {
    const v = player.vehicle;
    mx = v.pos.x + Math.cos(v.h) * (v.m.W / 2 + 0.3);
    my = v.pos.y + 1.3;
    mz = v.pos.z - Math.sin(v.h) * (v.m.W / 2 + 0.3);
  }
  const tx = hit.kind ? hit.x : r.o.x + r.d.x * w.range, ty = hit.kind ? hit.y : r.o.y + r.d.y * w.range, tz = hit.kind ? hit.z : r.o.z + r.d.z * w.range;
  const spread = (w.spread || 0) * (player.aiming ? 1 : 2.2) * (player.crouch ? 0.7 : 1) * (player.vehicle ? 1.8 : 1);
  shoot(h, player.weapon, mx, my, mz, tx, ty, tz, { spread });
  h.a.recoil = 1;
  G.shake = Math.max(G.shake || 0, w.id === 'shotgun' ? 0.5 : 0.12);
  player.camPitch += w.id === 'shotgun' ? 0.03 : 0.006;
  player.lastShot = G.time;
  crime('shoot', h.pos.x, h.pos.z);
  if (s.mag <= 0 && s.ammo > 0) reload(false);
}
function intimidate() {
  const r = aimRay(), h = player.h;
  for (const o of G.humans) {
    if (o.team !== 'civ' || o.dead || o.vehicle || !o.ai) continue;
    const dx = o.pos.x - r.o.x, dy = o.pos.y + 1.2 - r.o.y, dz = o.pos.z - r.o.z, d = Math.hypot(dx, dy, dz);
    if (d > 22 || (dx * r.d.x + dy * r.d.y + dz * r.d.z) / d < 0.97) continue;
    if (o.ai.state === 'walk' || o.ai.state === 'idle') {
      o.ai.state = 'hands';
      o.ai.wait = 2.8;
      o.heading = Math.atan2(h.pos.x - o.pos.x, h.pos.z - o.pos.z);
      crime('assault', o.pos.x, o.pos.z);
    }
  }
}
function aimAssist(dt) {
  const r = aimRay();
  if (!player.lockT || player.lockT.dead) {
    player.lockT = null;
    let best = 0.93;
    for (const o of G.humans) {
      if (o === player.h || o.dead || o.vehicle || o.team === 'ally') continue;
      const dx = o.pos.x - r.o.x, dy = o.pos.y + 1.2 - r.o.y, dz = o.pos.z - r.o.z, d = Math.hypot(dx, dy, dz);
      if (d > 55) continue;
      const k = (dx * r.d.x + dy * r.d.y + dz * r.d.z) / d + (o.team === 'goon' || o.team === 'police' ? 0.03 : 0);
      if (k > best) (best = k), (player.lockT = o);
    }
  }
  const t = player.lockT;
  if (!t) return;
  const dx = t.pos.x - player.h.pos.x, dz = t.pos.z - player.h.pos.z, d = Math.hypot(dx, dz);
  player.camYaw = dampAngle(player.camYaw, Math.atan2(dx, dz), 9, dt);
  player.camPitch = damp(player.camPitch, Math.atan2(t.pos.y + 1.1 - (player.h.pos.y + 1.6), d), 9, dt);
}
// riparo: accovacciati dietro all'ostacolo più vicino (auto o muro)
function takeCover() {
  const h = player.h;
  let best = null, bd = 3;
  for (const v of G.vehicles) {
    const d = Math.hypot(v.pos.x - h.pos.x, v.pos.z - h.pos.z) - v.m.L / 2;
    if (d < bd) (bd = d), (best = v);
  }
  if (best) {
    const dx = h.pos.x - best.pos.x, dz = h.pos.z - best.pos.z, L = Math.hypot(dx, dz) || 1;
    h.vel.x = (-dx / L) * 4;
    h.vel.z = (-dz / L) * 4;
  } else if (collideCircle(h.pos.x, h.pos.z, 2.5, h.pos.y + 0.3, h.pos.y + 1.6)) {
    h.vel.x = -PUSH.nx * 5;
    h.vel.z = -PUSH.nz * 5;
  }
  player.crouch = true;
}
function driveUpdate(dt, ctl) {
  const v = player.vehicle, h = player.h;
  if (v.drowned && ctl && C.enter) return exitVehicle(true);
  if (ctl && C.enter) {
    exitVehicle();
    return;
  }
  const c = v.ctrl;
  if (ctl) {
    c.accel = C.accel;
    c.brake = C.brake;
    // sterzo da tastiera ammorbidito
    const k = C.pad ? 30 : C.steer === 0 ? 7 : 4.2;
    c.steer = damp(c.steer, C.steer, k, dt);
    c.handbrake = C.handbrake;
    // volante: E accende e spegne la sirena (il traffico accosta)
    player.horn = C.horn && !v.m.police;
    if (v.m.police && C.action) v.siren = !v.siren;
    if (C.radio) radio.on = radio.on >= STATIONS.length - 1 ? -1 : radio.on + 1;
    if (C.radioPrev) radio.on = radio.on <= -1 ? STATIONS.length - 1 : radio.on - 1;
    if (C.radio || C.radioPrev) G.onRadio?.();
    if (C.slot >= 0 && ORDER[C.slot] && player.inv[ORDER[C.slot]] && WEAPONS[ORDER[C.slot]].driveBy) equip(ORDER[C.slot]);
    if (C.wNext || C.wPrev) {
      const owned = ORDER.filter((k) => player.inv[k] && WEAPONS[k].driveBy && player.inv[k].mag + player.inv[k].ammo > 0);
      if (owned.length) equip(owned[(owned.indexOf(player.weapon) + (C.wNext ? 1 : -1) + owned.length) % owned.length]);
    }
  } else (c.accel = 0), (c.brake = 0), (c.handbrake = true), (player.horn = false);
  if (v.alarm > 0) (v.alarm -= dt), (player.horn = Math.sin(G.time * 12) > 0);
  // drive-by
  const w = WEAPONS[player.weapon];
  player.aiming = ctl && C.aim && w.driveBy && !!player.inv[player.weapon];
  h.a.aim = damp(h.a.aim, player.aiming ? 1 : 0, 10, dt);
  h.a.pitch = player.camPitch;
  if (player.aiming && C.fire) fireUpdate(dt);
  if (player.horn && !player.hornWas) for (const o of G.humans) if (o.team === 'civ' && !o.vehicle && !o.dead && o.ai?.state === 'walk' && o.pos.distanceToSquared(v.pos) < 225) (o.ai.state = 'idle'), (o.ai.wait = 1.2), (o.heading = Math.atan2(v.pos.x - o.pos.x, v.pos.z - o.pos.z));
  player.hornWas = player.horn;
  const n = dt > 0.02 ? 2 : 1;
  for (let i = 0; i < n; i++) v.physics(dt / n);
  v.update(0);
  // gomme che fumano
  if (v.onGround && v.slip > 6 && Math.random() < 0.5) fx.tire(v.pos.x - Math.sin(v.h) * v.m.wb * 0.5, v.pos.y, v.pos.z - Math.cos(v.h) * v.m.wb * 0.5);
  skidMarks(v);
  stuntJump(v, dt);
  h.pos.copy(v.pos);
  h.heading = v.h;
  if (v.dead && !h.dead) {
    exitVehicle(true);
    h.damage(1000, v.lastHitBy, 'explosion');
  }
  h.animate(dt);
}
// salti: un volo lungo atterrato senza distruggersi paga
function stuntJump(v, dt) {
  const j = player.jump;
  if (!v.onGround && !v.drowned) {
    if (j?.v !== v) player.jump = { v, x: v.pos.x, z: v.pos.z, t: 0 };
    else j.t += dt;
  } else if (j) {
    player.jump = null;
    const d = Math.hypot(v.pos.x - j.x, v.pos.z - j.z);
    if (j.t < 0.9 || d < 18 || v.dead) return;
    const pay = Math.round(d * 2.5 + j.t * 20);
    G.money += pay;
    G.stats.jumps = (G.stats.jumps || 0) + 1;
    G.stats.bestJump = Math.max(G.stats.bestJump || 0, Math.round(d));
    sfx.ui('cash');
    hud.big('Salto!', `${Math.round(d)} m · ${j.t.toFixed(1)} s in aria · + ${fmtMoney(pay)}`, 'pass', 2.5);
  }
}
// segni di frenata/derapata dalle ruote posteriori (e anteriori in frenata) sull'asfalto
function skidMarks(v) {
  const c = v.ctrl, fs = v.fwdSpeed;
  const on = v.onGround && !v.offroad && !v.drowned && (v.slip > 4.5 || (c.brake > 0.5 && fs > 9) || (c.handbrake && v.speed > 5) || (c.accel > 0.9 && fs > 0.5 && fs < 5 && v.m.power > 9));
  if (!on) return void (v.skid = null);
  const xw = v.m.W / 2 - 0.2, sh = Math.sin(v.h), ch = Math.cos(v.h);
  const bk = v.m.bike, wheels = bk ? [[0, -v.m.wb / 2]] : [[xw, -v.m.wb / 2], [-xw, -v.m.wb / 2]];
  if (c.brake > 0.5 && !c.handbrake) wheels.push(...(bk ? [[0, v.m.wb / 2]] : [[xw, v.m.wb / 2], [-xw, v.m.wb / 2]]));
  const prev = v.skid || [];
  v.skid = wheels.map(([lx, lz], i) => {
    const x = v.pos.x + ch * lx + sh * lz, z = v.pos.z - sh * lx + ch * lz, p = prev[i];
    if (p && Math.hypot(x - p.x, z - p.z) < 0.35) return p;
    if (p) fx.skid(p.x, p.z, x, z, groundAt(x, z, v.pos.y + 1) + 0.035, bk ? 0.12 : 0.24);
    return { x, z };
  });
}
// urto forte in scooter: il pilota vola via
export function ejectRider() {
  const v = player.vehicle;
  if (!v || !v.m.bike) return;
  player.vehicle = null;
  player.chars[player.cur].vehicle = null;
  v.mode = 'physics';
  v.ai = { resume: 1e9 };
  v.owned = true;
  v.ctrl.accel = v.ctrl.brake = 0;
  throwRider(v);
  player.camYaw = v.h;
  equip(player.weapon);
  G.onExitVehicle?.(v);
}
G.ejectRider = ejectRider;
export function tryBust(dt) {
  if (player.vehicle || player.h.dead || G.cutscene) return;
  player.bustT += dt * 2;
  if (player.bustT > 1.6) {
    player.bustT = 0;
    G.onBusted?.();
  }
}
G.tryBust = tryBust;
export function teleport(x, z, h = 0, inVehicle) {
  const hero = player.h;
  if (player.vehicle && !inVehicle) exitVehicle(true);
  const y = groundAt(x, z);
  if (player.vehicle) {
    const v = player.vehicle;
    v.pos.set(x, y, z);
    v.h = h;
    v.vel.set(0, 0, 0);
    v.yawRate = 0;
    v.gPrev = y;
    v.sync();
  } else {
    hero.pos.set(x, y, z);
    hero.vel.set(0, 0, 0);
    hero.heading = h;
    hero.place();
  }
  player.camYaw = h;
  player.camPitch = -0.15;
  snapCamera();
}
