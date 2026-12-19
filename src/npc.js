// Mondo vivo: traffico sulle corsie, auto parcheggiate, pedoni sui marciapiedi, polizia (ricercato 0-5, ricerca, elicottero,
// posti di blocco), nemici delle missioni, alleati, oggetti da raccogliere.
import * as THREE from 'three';
import { G } from './g.js';
import { M, DRIVABLE } from './data.js';
import { clamp, lerp, damp, dampAngle, wrapAngle, pick, rand, chance, TAU } from './util.js';
import { lanes, lanesFrom, laneAt, nearestEdge, NEAR, signalState, findPath, nearestNode, pathLine, groundAt } from './roads.js';
import { lineOfSight, insideBuilding } from './city.js';
import { heightAt } from './terrain.js';
import { Human, randomLook, LOOKS } from './human.js';
import { Vehicle, TRAFFIC_MODELS, collideVehicles } from './vehicle.js';
import { shoot, melee, WEAPONS } from './weapons.js';
import { fx } from './fx.js';
import { sfx } from './audio.js';

const lanesByEdge = new Map();
for (const l of lanes) {
  if (!lanesByEdge.has(l.e.id)) lanesByEdge.set(l.e.id, []);
  lanesByEdge.get(l.e.id).push(l);
}
const P = () => G.player.h.pos;
const dist2 = (a, x, z) => (a.x - x) ** 2 + (a.z - z) ** 2;
export const W = { level: 0, seen: false, lastX: 0, lastZ: 0, evadeT: 0, flash: 0, zoneR: 0, unseen: 0 };

// ---------- sedere / scendere ----------
export function seat(h, v, side = 1) {
  h.vehicle = v;
  v.fallen = 0;
  const s = v.m.seat;
  v.group.add(h.mesh);
  h.mesh.position.set(s[0] * side, s[1] + (v.m.bike && side < 0 ? 0.04 : 0), s[2] - (v.m.bike && side < 0 ? 0.48 : 0));
  h.mesh.rotation.set(0, 0, 0);
  h.a.sit = 1;
  h.a.speed = 0;
  h.vel.set(0, 0, 0);
  h.animate(0);
  if (side > 0) v.driver = h;
  else v.passenger = h;
}
export function unseat(h, side = 1) {
  const v = h.vehicle;
  if (!v) return;
  v.group.remove(h.mesh);
  G.scene.add(h.mesh);
  const d = v.door(side);
  h.pos.set(d.x, groundAt(d.x, d.z, v.pos.y + 1), d.z);
  h.heading = v.h;
  h.vehicle = null;
  h.a.sit = 0;
  if (v.driver === h) v.driver = null;
  if (v.passenger === h) v.passenger = null;
  h.place();
}
function mkDriver(v, look) {
  const h = new Human(look || randomLook());
  h.team = 'civ';
  h.ai = { state: 'drive' };
  G.humans.push(h);
  seat(h, v);
  return h;
}
export function removeHuman(h) {
  if (h.removed) return;
  h.removed = true;
  if (h.vehicle) h.vehicle.group.remove(h.mesh);
  h.dispose();
  const i = G.humans.indexOf(h);
  if (i >= 0) G.humans.splice(i, 1);
}
export function removeVehicle(v) {
  for (const h of [v.driver, v.passenger]) if (h && h !== G.player.h && !h.isHero) removeHuman(h);
  v.remove();
}

// ---------- traffico ----------
function bez(c, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, cc = 3 * u * t * t, d = t * t * t;
  const x = a * c[0].x + b * c[1].x + cc * c[2].x + d * c[3].x, z = a * c[0].z + b * c[1].z + cc * c[2].z + d * c[3].z;
  const dx = 3 * u * u * (c[1].x - c[0].x) + 6 * u * t * (c[2].x - c[1].x) + 3 * t * t * (c[3].x - c[2].x);
  const dz = 3 * u * u * (c[1].z - c[0].z) + 6 * u * t * (c[2].z - c[1].z) + 3 * t * t * (c[3].z - c[2].z);
  return { x, z, h: Math.atan2(dx, dz) };
}
function nextLane(l) {
  const outs = lanesFrom.get(l.to) || [];
  const c = outs.filter((o) => o.e !== l.e && DRIVABLE(o.e.cls) && o.e.cls <= 8);
  return c.length ? pick(c) : outs.find((o) => o.e === l.e) || null;
}
function connector(a, b) {
  const p0 = a.pts[a.pts.length - 1], p3 = b.pts[0], d = Math.hypot(p3.x - p0.x, p3.z - p0.z), k = d * 0.42;
  const e0 = laneAt(a, a.len), e1 = laneAt(b, 0);
  const c = [p0, { x: p0.x + e0.dx * k, z: p0.z + e0.dz * k }, { x: p3.x - e1.dx * k, z: p3.z - e1.dz * k }, p3];
  const turn = Math.abs(wrapAngle(Math.atan2(e1.dx, e1.dz) - Math.atan2(e0.dx, e0.dz)));
  return { c, len: Math.max(0.5, d * (1 + turn * 0.25)), t: 0, turn };
}
function projLane(l, x, z) {
  let best = 1e9, bs = 0;
  for (let i = 1; i < l.pts.length; i++) {
    const a = l.pts[i - 1], b = l.pts[i], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
    const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / L2, 0, 1), d = Math.hypot(a.x + ex * t - x, a.z + ez * t - z);
    if (d < best) (best = d), (bs = l.cum[i - 1] + t * (l.cum[i] - l.cum[i - 1]));
  }
  return { d: best, s: bs };
}
function trafficSpawnPoint(minD, maxD, filter) {
  const p = P();
  for (let k = 0; k < 8; k++) {
    const a = Math.random() * TAU, d = rand(minD, maxD), x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
    const e = nearestEdge(x, z, 40, filter);
    if (!e) continue;
    const ls = lanesByEdge.get(e.id);
    if (!ls) continue;
    const l = pick(ls), pr = projLane(l, NEAR.x, NEAR.z);
    if (pr.s < 3 || pr.s > l.len - 3) continue;
    const pt = laneAt(l, pr.s);
    if (G.vehicles.some((v) => dist2(v.pos, pt.x, pt.z) < 144)) continue;
    if (Math.hypot(pt.x - p.x, pt.z - p.z) < minD * 0.8) continue;
    return { l, s: pr.s, pt };
  }
  return null;
}
function spawnTraffic() {
  const sp = trafficSpawnPoint(110, 250, (e) => DRIVABLE(e.cls) && e.cls <= 6);
  if (!sp) return;
  const v = new Vehicle(pick(TRAFFIC_MODELS), null, sp.pt.x, sp.pt.z, Math.atan2(sp.pt.dx, sp.pt.dz));
  v.mode = 'ai';
  v.ai = { lane: sp.l, s: sp.s, v: sp.l.speed * 0.7, conn: null, next: null, aggr: rand(0.85, 1.12), honk: 0, block: 0, panic: 0 };
  mkDriver(v);
}
const _loc = { x: 0, z: 0 };
function toLocal(v, x, z) {
  const dx = x - v.pos.x, dz = z - v.pos.z, c = Math.cos(v.h), s = Math.sin(v.h);
  _loc.x = dx * c - dz * s;
  _loc.z = dx * s + dz * c;
  return _loc;
}
const sirenList = [];
function driveTraffic(v, dt) {
  const ai = v.ai;
  if (!v.driver || v.driver.dead || v.driver.vehicle !== v) return toPhysics(v);
  let target = (ai.conn ? Math.min(ai.lane.speed, 6 + 9 * (1 - Math.min(1, ai.conn.turn))) : ai.lane.speed) * ai.aggr * (ai.panic > 0 ? 1.45 : 1);
  // sirena alle spalle: accosta a destra e rallenta
  let pull = 0;
  for (const o of sirenList) {
    if (o === v) continue;
    const l = toLocal(v, o.pos.x, o.pos.z);
    if (l.z < -2 && l.z > -55 && Math.abs(l.x) < 5) pull = 1;
  }
  ai.pull = damp(ai.pull || 0, pull, 1.8, dt);
  if (ai.pull > 0.05) target = Math.min(target, lerp(target, 2.5, ai.pull));
  // semaforo / curva in fondo alla corsia
  if (!ai.conn) {
    const rem = ai.lane.len - ai.s;
    if (!ai.next) ai.next = nextLane(ai.lane);
    if (ai.lane.sig >= 0 && rem < 40 && ai.panic <= 0) {
      const st = signalState(M.nodes[ai.lane.to], ai.lane.sig);
      if (st === 2 || (st === 1 && rem > 6)) target = Math.min(target, Math.sqrt(2 * 4.5 * Math.max(0, rem - 2.5)));
    }
    if (ai.next && rem < 25) {
      const c = connector(ai.lane, ai.next);
      if (c.turn > 0.6) target = Math.min(target, lerp(target, 6, clamp((25 - rem) / 20, 0, 1)));
    }
  }
  // ostacoli davanti: veicoli e persone
  const look = 7 + ai.v * 1.4;
  let gap = 1e9;
  for (const o of G.vehicles) {
    if (o === v || o.removed) continue;
    const dx = o.pos.x - v.pos.x, dz = o.pos.z - v.pos.z;
    if (dx * dx + dz * dz > (look + 6) ** 2) continue;
    const l = toLocal(v, o.pos.x, o.pos.z);
    if (l.z > 0 && l.z < look + o.m.L / 2 && Math.abs(l.x) < 1.6 + (ai.conn ? 1 : 0)) gap = Math.min(gap, l.z - (v.m.L + o.m.L) / 2);
  }
  for (const h of G.humans) {
    if (h.vehicle || h.dead) continue;
    const dx = h.pos.x - v.pos.x, dz = h.pos.z - v.pos.z;
    if (dx * dx + dz * dz > (look + 4) ** 2) continue;
    const l = toLocal(v, h.pos.x, h.pos.z);
    if (l.z > 0 && l.z < look + 2 && Math.abs(l.x) < 1.5) gap = Math.min(gap, l.z - v.m.L / 2 - 1);
  }
  if (gap < 1e8) {
    target = Math.min(target, Math.max(0, (gap - 2) * 0.9));
    if (gap < 4 && ai.v < 0.5) {
      ai.block += dt;
      if (ai.block > 3 && ai.honk <= 0) (ai.honk = 4), sfx.horn?.(v);
    } else ai.block = 0;
  } else ai.block = 0;
  ai.honk -= dt;
  ai.panic -= dt;
  const acc = target > ai.v ? 3.2 : -8.5;
  ai.v = clamp(ai.v + clamp(target - ai.v, -8.5 * dt, 3.2 * dt), 0, 40);
  v.braking = acc < 0 && ai.v > 0.5;
  // avanzamento
  let mv = ai.v * dt, pose;
  if (ai.conn) {
    ai.conn.t += mv / ai.conn.len;
    if (ai.conn.t >= 1) {
      ai.lane = ai.next;
      ai.next = null;
      ai.s = (ai.conn.t - 1) * ai.conn.len;
      ai.conn = null;
    } else pose = bez(ai.conn.c, ai.conn.t);
  } else {
    ai.s += mv;
    if (ai.s >= ai.lane.len) {
      if (!ai.next) ai.next = nextLane(ai.lane);
      if (!ai.next) return toPhysics(v);
      ai.conn = connector(ai.lane, ai.next);
      ai.conn.t = (ai.s - ai.lane.len) / ai.conn.len;
      pose = bez(ai.conn.c, Math.min(ai.conn.t, 1));
    }
  }
  if (!pose) {
    const p = laneAt(ai.lane, Math.min(ai.s, ai.lane.len));
    pose = { x: p.x, z: p.z, h: Math.atan2(p.dx, p.dz) };
  }
  if (ai.pull > 0.01) (pose.x -= Math.cos(pose.h) * 1.7 * ai.pull), (pose.z += Math.sin(pose.h) * 1.7 * ai.pull);
  v.setPose(pose.x, pose.z, dampAngle(v.h, pose.h, 12, dt), ai.v, dt);
}
// scooter urtato: chi lo guida finisce a terra, lo scooter cade su un fianco
export function throwRider(v) {
  if (!v.m.bike) return;
  const sp = v.speed, vx = v.vel.x, vz = v.vel.z;
  for (const h of [v.passenger, v.driver]) {
    if (!h) continue;
    unseat(h, h === v.driver ? 1 : -1);
    h.pos.y += 0.6;
    h.vel.set(vx * 0.75, 2.5 + sp * 0.08, vz * 0.75);
    h.onGround = false;
    h.damage(Math.min(55, sp * 2), null, 'fall');
    if (h === G.player.h) (h.a.fall = 1), (G.player.downT = 1.8);
    else if (!h.dead) {
      if (h.team === 'civ') (h.ai.state = 'walk'), flee(h, h.pos.x - vx, h.pos.z - vz, 0.3);
      knock(h, 2);
    }
  }
  v.fallen = Math.random() < 0.5 ? 1.42 : -1.42;
  if (v.mode === 'ai') toPhysics(v);
}
G.throwRider = throwRider;
export function toPhysics(v) {
  if (v.mode !== 'ai') return;
  v.mode = 'physics';
  v.ctrl.accel = 0;
  v.ctrl.brake = 0.3;
  v.ctrl.steer = 0;
  v.ctrl.handbrake = false;
  v.ai = v.ai || {};
  v.ai.resume = rand(2.5, 5);
  v.gPrev = v.pos.y;
}
G.toPhysics = toPhysics;
function physicsCiv(v, dt) {
  // auto civile urtata: si ferma, poi riprende la corsia o l'autista scappa / reagisce
  const ai = v.ai || (v.ai = {});
  v.ctrl.accel = 0;
  v.ctrl.brake = 0.6;
  if (!v.driver || v.driver.dead || v === G.player.vehicle) return;
  ai.resume = (ai.resume ?? 3) - dt;
  if (ai.resume > 0 || v.speed > 1 || v.dead || v.health < 250) return;
  const e = nearestEdge(v.pos.x, v.pos.z, 8, (e) => DRIVABLE(e.cls));
  const ls = e && lanesByEdge.get(e.id);
  if (ls)
    for (const l of ls) {
      const pr = projLane(l, v.pos.x, v.pos.z), p = laneAt(l, pr.s);
      if (pr.d < 3.5 && Math.cos(Math.atan2(p.dx, p.dz) - v.h) > 0.6 && pr.s < l.len - 1) {
        v.mode = 'ai';
        v.ai = { lane: l, s: pr.s, v: 0, conn: null, next: null, aggr: rand(0.9, 1.2), honk: 0, block: 0, panic: v.ai?.panic || 0 };
        return;
      }
    }
  ai.resume = 6;
}

// ---------- auto parcheggiate ----------
function spawnParked() {
  const p = P();
  for (let k = 0; k < 5; k++) {
    const a = Math.random() * TAU, d = rand(70, 160), x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
    const e = nearestEdge(x, z, 30, (e) => e.cls >= 5 && e.cls <= 8 && e.width >= 5);
    if (!e) continue;
    const pt = { x: NEAR.x, z: NEAR.z };
    const q = laneAt({ pts: e.pts, cum: e.cum }, NEAR.s);
    const side = chance(0.5) ? 1 : -1, off = e.width / 2 - 1.05;
    const cx = pt.x + -q.dz * off * side, cz = pt.z + q.dx * off * side, h = Math.atan2(q.dx * side, q.dz * side);
    if (G.vehicles.some((v) => dist2(v.pos, cx, cz) < 49) || insideBuilding(cx, cz)) continue;
    const v = new Vehicle(pick(TRAFFIC_MODELS), null, cx, cz, h);
    v.mode = 'parked';
    v.parkedSpawn = true;
    return;
  }
}

// ---------- pedoni ----------
const sideOff = (e) => e.width / 2 + 1.1;
function pedPoint(ai) {
  const e = ai.e, p = laneAt({ pts: e.pts, cum: e.cum }, clamp(ai.s, 0, e.len)), o = sideOff(e) * ai.side;
  return { x: p.x - p.dz * o, z: p.z + p.dx * o };
}
function spawnPed(atPoi) {
  const p = P();
  if (atPoi) {
    const pois = M.pois.filter((q) => (q.kind === 'bar' || q.kind === 'food' || q.kind === 'store' || q.kind === 'sight') && dist2(q, p.x, p.z) < 130 * 130 && dist2(q, p.x, p.z) > 45 * 45);
    if (!pois.length) return;
    const q = pick(pois), n = 1 + Math.floor(Math.random() * 2), a0 = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      const x = q.x + Math.sin(a0 + i * 2.4) * 1.3 + rand(-1, 1), z = q.z + Math.cos(a0 + i * 2.4) * 1.3 + rand(-1, 1);
      if (insideBuilding(x, z)) continue;
      const h = makePed(x, z);
      h.ai.state = 'idle';
      h.ai.wait = rand(20, 60);
      h.heading = Math.atan2(q.x - x, q.z - z);
      h.ai.home = { x, z };
    }
    return;
  }
  for (let k = 0; k < 6; k++) {
    const a = Math.random() * TAU, d = rand(45, 115), x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
    const e = nearestEdge(x, z, 30, (e) => e.urban);
    if (!e) continue;
    const ai = { state: 'walk', e, s: NEAR.s, side: chance(0.5) ? 1 : -1, dir: chance(0.5) ? 1 : -1 };
    const q = pedPoint(ai);
    if (insideBuilding(q.x, q.z)) continue;
    const h = makePed(q.x, q.z);
    Object.assign(h.ai, ai);
    return;
  }
}
function makePed(x, z) {
  const h = new Human(randomLook());
  h.team = 'civ';
  h.pos.set(x, groundAt(x, z), z);
  h.ai = { state: 'walk', speed: rand(1.15, 1.6), wait: 0, fear: 0, t: Math.random() };
  if (chance(0.14)) h.setProp('bag'); // regali di dicembre
  h.knock = (t) => knock(h, t);
  h.onDamage = (n, from) => onPedDamage(h, from);
  h.onDeath = (from, kind) => onDeath(h, from, kind);
  G.humans.push(h);
  h.place();
  return h;
}
// cliente del taxi: aspetta fermo dove è stato messo (nessuna IA)
export function spawnFare(x, z) {
  const h = new Human(randomLook());
  h.team = 'fare';
  h.ai = {};
  h.isMission = true;
  h.pos.set(x, groundAt(x, z), z);
  G.humans.push(h);
  h.place();
  return h;
}
// scippatore: scappa dal giocatore con la borsa; se lo atterri la lascia cadere
export function spawnThief(x, z) {
  const h = makePed(x, z);
  h.ai.state = 'flee';
  h.ai.wait = 999;
  h.ai.thief = true;
  h.ai.umb = false;
  h.setProp('bag');
  h.blip = '#ff4b4b';
  return h;
}
function knock(h, t) {
  if (h.dead || h === G.player.h) return;
  h.a.fall = 1;
  h.ai.downT = t;
}
function onPedDamage(h, from) {
  if (h.dead) return;
  if (h.ai.thief && from === G.player.h) return knock(h, 3);
  if (from === G.player.h || from?.team === 'goon' || from?.team === 'police') {
    if (from === G.player.h && h.team === 'civ' && chance(0.18) && G.player.weapon === 'fists' && h.ai.state !== 'fight') {
      h.ai.state = 'fight';
      h.ai.target = from;
      return;
    }
    if (h.ai.state !== 'fight') flee(h, from.pos.x, from.pos.z, 1);
  }
  if (from === G.player.h) crime(h.team === 'police' ? 'copAttack' : 'assault', h.pos.x, h.pos.z);
}
function onDeath(h, from, kind) {
  const byPlayer = from === G.player.h || (from && from === G.player.vehicle?.driver);
  if (byPlayer) {
    G.stats.kills = (G.stats.kills || 0) + 1;
    crime(h.team === 'police' ? 'copKill' : 'murder', h.pos.x, h.pos.z);
  }
  if (h.team !== 'ally' && chance(h.team === 'civ' ? 0.35 : 0.9)) {
    if (h.team === 'police' || h.team === 'goon') spawnPickup('ammo', h.pos.x + 0.4, h.pos.z, h.weapon || 'pistol');
    else spawnPickup('cash', h.pos.x + 0.4, h.pos.z, Math.floor(rand(8, 55)));
  }
  for (const o of G.humans) if (o.team === 'civ' && !o.dead && dist2(o.pos, h.pos.x, h.pos.z) < 400 && o !== h) flee(o, h.pos.x, h.pos.z, 1);
  G.onKill?.(h, from);
}
export function flee(h, x, z, k = 1) {
  if (h.dead || h.team !== 'civ' || h.vehicle) return;
  h.ai.state = chance(0.15 * k) && Math.hypot(h.pos.x - x, h.pos.z - z) < 12 ? 'cower' : 'flee';
  h.ai.fx = x;
  h.ai.fz = z;
  h.ai.wait = rand(8, 16);
}
function walkPed(h, dt) {
  const ai = h.ai;
  if (!ai.e) {
    const e = nearestEdge(h.pos.x, h.pos.z, 40, (e) => e.urban);
    if (!e) return h.move(dt, 0, 0);
    ai.e = e;
    ai.s = NEAR.s;
    ai.side = chance(0.5) ? 1 : -1;
    ai.dir = chance(0.5) ? 1 : -1;
  }
  const q = pedPoint(ai), dx = q.x - h.pos.x, dz = q.z - h.pos.z, d = Math.hypot(dx, dz);
  if (d < 2.5) {
    ai.s += ai.dir * (ai.speed || 1.4) * dt * 1.15;
    if (ai.s < 0 || ai.s > ai.e.len) {
      const node = M.nodes[ai.s < 0 ? ai.e.a : ai.e.b];
      const opts = node.edges.map((i) => M.edges[i]).filter((e) => e.urban && e !== ai.e);
      if (opts.length) {
        const ne = pick(opts);
        ai.e = ne;
        ai.dir = ne.a === node.id ? 1 : -1;
        ai.s = ai.dir > 0 ? 0 : ne.len;
      } else {
        ai.dir = -ai.dir;
        ai.s = clamp(ai.s, 0, ai.e.len);
      }
    }
  }
  const sp = d > 0.3 ? ai.speed || 1.4 : 0;
  h.move(dt, (dx / (d || 1)) * sp, (dz / (d || 1)) * sp);
  if (sp) h.heading = dampAngle(h.heading, Math.atan2(dx, dz), 6, dt);
  if (h.hitWall && d > 6) ai.e = null;
  if (chance(dt * 0.01)) (ai.state = 'idle'), (ai.wait = rand(4, 12)), (h.a.talk = chance(0.4) ? ai.wait : 0);
}
function updatePed(h, dt, near) {
  const ai = h.ai, a = h.a;
  // ombrello quando piove (solo chi passeggia)
  if (ai.umb === undefined) ai.umb = chance(0.7);
  const wantU = ai.umb && (G.rainAmt || 0) > 0.45 && (ai.state === 'walk' || ai.state === 'idle') && !a.fall;
  if (wantU && !h.propName) h.setProp('umbrella');
  else if (!wantU && h.propName === 'umbrella') h.setProp('');
  a.hands = damp(a.hands, ai.state === 'hands' ? 1 : 0, 8, dt);
  a.cower = damp(a.cower, ai.state === 'cower' ? 1 : 0, 6, dt);
  a.film = damp(a.film, ai.state === 'film' || ai.state === 'report' ? 1 : 0, 6, dt);
  if (a.fall > 0) {
    ai.downT -= dt;
    h.move(dt, 0, 0, 2);
    if (ai.downT < 0) {
      a.fall = Math.max(0, a.fall - dt * 2);
      if (!a.fall) flee(h, P().x, P().z);
    }
    return;
  }
  switch (ai.state) {
    case 'walk':
      walkPed(h, dt);
      break;
    case 'idle':
      h.move(dt, 0, 0);
      ai.wait -= dt;
      if (ai.wait < 0) ai.state = 'walk';
      break;
    case 'flee': {
      ai.wait -= dt;
      if (ai.thief && !h.hitWall) (ai.fx = P().x), (ai.fz = P().z);
      let dx = h.pos.x - ai.fx, dz = h.pos.z - ai.fz;
      const d = Math.hypot(dx, dz) || 1;
      dx /= d;
      dz /= d;
      if (h.hitWall) (ai.turn = (ai.turn || 1) * -1), (ai.fx = h.pos.x - dz * ai.turn * 10), (ai.fz = h.pos.z + dx * ai.turn * 10);
      h.move(dt, dx * 5.6, dz * 5.6);
      h.heading = dampAngle(h.heading, Math.atan2(dx, dz), 8, dt);
      if (ai.wait < 0) (ai.state = 'walk'), (ai.e = null);
      break;
    }
    case 'cower':
    case 'hands':
      h.move(dt, 0, 0);
      ai.wait -= dt;
      if (ai.state === 'hands' && ai.wait < 0) {
        if (!ai.paid) (ai.paid = 1), spawnPickup('cash', h.pos.x + Math.sin(h.heading) * 0.8, h.pos.z + Math.cos(h.heading) * 0.8, Math.floor(rand(15, 80)));
        flee(h, P().x, P().z);
      } else if (ai.wait < 0) flee(h, P().x, P().z);
      break;
    case 'film':
    case 'report': {
      h.setProp('phone');
      h.move(dt, 0, 0);
      const p = P();
      h.heading = dampAngle(h.heading, Math.atan2(p.x - h.pos.x, p.z - h.pos.z), 5, dt);
      ai.wait -= dt;
      if (ai.wait < 0) {
        if (ai.state === 'report' && ai.crime) reportCrime(ai.crime, ai.cx, ai.cz, h);
        if (ai.state === 'film') G.onFilmed?.(h, ai.what || 'crime');
        h.setProp('');
        ai.crime = null;
        flee(h, p.x, p.z, 0.3);
      }
      break;
    }
    case 'fight': {
      const t = ai.target;
      if (!t || t.dead || t.vehicle) {
        ai.state = 'walk';
        break;
      }
      const dx = t.pos.x - h.pos.x, dz = t.pos.z - h.pos.z, d = Math.hypot(dx, dz);
      h.heading = dampAngle(h.heading, Math.atan2(dx, dz), 10, dt);
      if (d > 1.3) h.move(dt, (dx / d) * 4.5, (dz / d) * 4.5);
      else {
        h.move(dt, 0, 0);
        ai.hit = (ai.hit || 0) - dt;
        if (ai.hit < 0) (ai.hit = rand(0.6, 1.1)), melee(h, 9);
      }
      if (d > 30) ai.state = 'walk';
      break;
    }
  }
}

// ---------- polizia e nemici ----------
const units = [];
let heli = null;
export function crimeLevel(type) {
  return { shoot: 1, assault: 1, hitPed: 1, carjack: 1, steal: 1, murder: 2, robbery: 2, explosion: 2, copAttack: 2, copKill: 3, heli: 4 }[type] || 1;
}
// un crimine: la polizia vede subito, i passanti telefonano
export function crime(type, x, z) {
  if (G.noCrime) return;
  const lvl = crimeLevel(type), p = P();
  if (W.level >= 1 && (type === 'copAttack' || type === 'copKill')) return raise(Math.min(5, Math.max(W.level + (type === 'copKill' ? 1 : 0), lvl)), x, z);
  if (type === 'robbery' || type === 'explosion' && W.level) return raise(Math.max(W.level, lvl), x, z);
  for (const u of G.humans)
    if (u.team === 'police' && !u.dead && dist2(u.pos, x, z) < 70 * 70 && lineOfSight(u.pos.x, u.pos.y + 1.6, u.pos.z, p.x, p.y + 1.2, p.z)) return raise(Math.max(W.level, lvl), x, z);
  for (const v of G.vehicles)
    if (v.m.police && !v.dead && v.driver && dist2(v.pos, x, z) < 60 * 60 && lineOfSight(v.pos.x, v.pos.y + 1.4, v.pos.z, p.x, p.y + 1.2, p.z)) return raise(Math.max(W.level, lvl), x, z);
  // testimoni: il più vicino chiama (gli spari si sentono anche senza vedere)
  const loud = type === 'shoot' || type === 'explosion';
  let best = null, bd = (loud ? 65 : 40) ** 2;
  for (const h of G.humans) {
    if (h.team !== 'civ' || h.dead || h.vehicle || h.ai?.state === 'report') continue;
    const d = dist2(h.pos, x, z);
    if (d < bd && (loud || lineOfSight(h.pos.x, h.pos.y + 1.6, h.pos.z, x, p.y + 1.2, z))) (bd = d), (best = h);
  }
  if (best) {
    best.ai.state = 'report';
    best.ai.wait = rand(3.5, 6);
    best.ai.crime = type;
    best.ai.cx = x;
    best.ai.cz = z;
    G.onWitness?.(best);
  } else if (type === 'murder' || type === 'explosion') setTimeout(() => !G.noCrime && W.level === 0 && raise(1, x, z), 9000);
  // altri passanti filmano
  for (const h of G.humans) if (h !== best && h.team === 'civ' && !h.dead && !h.vehicle && dist2(h.pos, x, z) < 45 * 45 && dist2(h.pos, x, z) > 12 * 12 && chance(0.12)) (h.ai.state = 'film'), (h.ai.wait = rand(4, 7)), (h.ai.what = type);
}
// spari: i passanti scappano, gli automobilisti accelerano
G.onShot = (shooter, x, z) => {
  for (const h of G.humans)
    if (h.team === 'civ' && !h.dead && !h.vehicle && h !== shooter && h.ai && h.ai.state !== 'report' && h.ai.state !== 'film' && h.ai.state !== 'fight' && dist2(h.pos, x, z) < 55 * 55) flee(h, x, z);
  for (const v of G.vehicles) if (v.mode === 'ai' && v.ai && dist2(v.pos, x, z) < 70 * 70) v.ai.panic = 12;
};
function reportCrime(type, x, z, by) {
  if (by.dead || G.noCrime) return;
  raise(Math.max(W.level, crimeLevel(type)), x, z);
  G.onReported?.(type, by);
}
export function raise(lvl, x, z) {
  lvl = Math.min(5, lvl);
  if (lvl > W.level) {
    W.flash = 2;
    sfx.ui('wanted');
  }
  W.level = Math.max(W.level, lvl);
  W.lastX = x ?? P().x;
  W.lastZ = z ?? P().z;
  W.evadeT = 0;
}
export function clearWanted() {
  W.level = 0;
  W.evadeT = 0;
  for (const u of units) u.leave = true;
}
function spawnPoliceCar(nearX, nearZ, minD = 140, maxD = 260) {
  const sp = trafficSpawnPoint(minD, maxD, (e) => DRIVABLE(e.cls) && e.cls <= 7);
  if (!sp) return null;
  const v = new Vehicle('polizia', null, sp.pt.x, sp.pt.z, Math.atan2(sp.pt.dx, sp.pt.dz));
  v.mode = 'police';
  v.siren = true;
  v.ai = { route: null, ri: 0, routeT: 0, stuck: 0, rev: 0 };
  const crew = W.level >= 2 ? 2 : 1;
  for (let i = 0; i < crew; i++) {
    const h = makeCop(i === 0 ? 'pistol' : W.level >= 4 ? 'rifle' : W.level >= 3 ? 'smg' : 'pistol');
    seat(h, v, i === 0 ? 1 : -1);
  }
  units.push(v);
  return v;
}
function makeCop(weapon) {
  const h = new Human(LOOKS.police, { health: 110 });
  h.team = 'police';
  h.weapon = weapon;
  h.ai = { state: 'incar', shootT: rand(0.5, 1.5), losT: 0, los: false };
  h.knock = (t) => knock(h, t);
  h.onDamage = (n, from) => {
    if (from === G.player.h) crime('copAttack', h.pos.x, h.pos.z);
  };
  h.onDeath = (from, kind) => onDeath(h, from, kind);
  G.humans.push(h);
  return h;
}
export function spawnEnemy(x, z, weapon = 'pistol', opts = {}) {
  const h = new Human(opts.look || LOOKS.goon, { health: opts.health || 100 });
  h.team = opts.team || 'goon';
  h.weapon = weapon;
  h.pos.set(x, groundAt(x, z), z);
  h.ai = { state: opts.state || 'combat', shootT: rand(0.8, 2), losT: 0, los: false, hold: opts.hold, guard: opts.guard ? { x, z } : null, acc: opts.acc ?? 1 };
  h.knock = (t) => knock(h, t);
  h.onDeath = (from, kind) => onDeath(h, from, kind);
  h.setProp(WEAPONS[weapon]?.prop || '');
  h.a.twoHand = !!WEAPONS[weapon]?.twoHand;
  h.isMission = true;
  G.humans.push(h);
  h.place();
  return h;
}
export function spawnChaser(model, x, z, h, crew = 2, team = 'goon', weapon = 'smg') {
  const v = new Vehicle(model, team === 'goon' ? '#1a1a1d' : null, x, z, h);
  v.mode = 'chase';
  v.ai = { route: null, ri: 0, routeT: 0, stuck: 0, rev: 0, team };
  for (let i = 0; i < crew; i++) {
    const m = spawnEnemy(x, z, weapon, { team });
    seat(m, v, i === 0 ? 1 : -1);
    m.ai.state = 'incar';
  }
  v.isMission = true;
  units.push(v);
  return v;
}
// guida verso un bersaglio seguendo le strade (A*) e, vicino, puntando dritto
export function chaseDrive(v, tx, tz, dt, opts = {}) {
  const ai = v.ai;
  ai.routeT -= dt;
  const d = Math.hypot(tx - v.pos.x, tz - v.pos.z);
  if ((ai.routeT < 0 || !ai.route) && d > 50) {
    ai.routeT = 2;
    // nodo di partenza: l'estremo della strada che sta davanti all'auto (evita inversioni continue)
    const e = nearestEdge(v.pos.x, v.pos.z, 150, (e) => DRIVABLE(e.cls)), fx = Math.sin(v.h), fz = Math.cos(v.h);
    const ahead = (n) => (M.nodes[n].x - v.pos.x) * fx + (M.nodes[n].z - v.pos.z) * fz;
    const a = e ? (ahead(e.a) > ahead(e.b) ? e.a : e.b) : -1, b = nearestNode(tx, tz), path = a >= 0 && b >= 0 ? findPath(a, b, true) : null;
    ai.route = path && path.length ? pathLine(path) : null;
    ai.ri = 0;
  }
  let ax = tx, az = tz;
  if (ai.route && d > 50) {
    while (ai.ri < ai.route.length - 1 && dist2(ai.route[ai.ri], v.pos.x, v.pos.z) < 14 * 14) ai.ri++;
    ax = ai.route[ai.ri].x;
    az = ai.route[ai.ri].z;
  }
  // fine della strada percorribile (bersaglio fuori strada)
  ai.atEnd = ai.route ? ai.ri >= ai.route.length - 1 && dist2(ai.route[ai.route.length - 1], v.pos.x, v.pos.z) < 400 : true;
  const want = Math.atan2(ax - v.pos.x, az - v.pos.z), diff = wrapAngle(want - v.h);
  let accel = Math.abs(diff) < 1.3 ? 1 : 0.45, brake = 0;
  if (Math.abs(diff) > 1.6 && v.speed > 9) (accel = 0), (brake = 0.6);
  const stop = opts.stopAt && d < opts.stopAt;
  if (stop) (accel = 0), (brake = v.fwdSpeed > 0.5 ? 1 : 0);
  if (opts.maxSpeed && v.speed > opts.maxSpeed) (accel = 0), (brake = v.speed > opts.maxSpeed + 3 ? 0.7 : brake);
  // incastrata: retromarcia
  if (ai.rev > 0) {
    ai.rev -= dt;
    v.ctrl.accel = 0;
    v.ctrl.brake = 1;
    v.ctrl.steer = clamp(diff * 2, -1, 1);
    v.ctrl.handbrake = false;
    return d;
  }
  if (accel > 0 && !brake && v.speed < 1.2) {
    ai.stuck += dt;
    if (ai.stuck > 1.6) (ai.stuck = 0), (ai.rev = 1.3);
  } else ai.stuck = 0;
  v.ctrl.accel = accel * (opts.aggr || 1);
  v.ctrl.brake = brake;
  v.ctrl.steer = clamp(-diff * 2.2, -1, 1);
  v.ctrl.handbrake = stop ? v.speed < 2 : Math.abs(diff) > 1.2 && v.speed > 12 && opts.drift !== false;
  return d;
}
function enemyTargetFor(u) {
  // poliziotti e nemici puntano al giocatore (o agli alleati)
  const pl = G.player.h;
  if (u.team === 'police' && W.level === 0) return null;
  if (u.team === 'ally') {
    let best = null, bd = 60 * 60;
    for (const h of G.humans) if ((h.team === 'goon' || (h.team === 'police' && W.level)) && !h.dead && !h.vehicle && dist2(h.pos, u.pos.x, u.pos.z) < bd) (bd = dist2(h.pos, u.pos.x, u.pos.z)), (best = h);
    return best;
  }
  return pl.dead ? null : pl;
}
function combatHuman(u, dt) {
  const ai = u.ai, a = u.a;
  if (a.fall > 0) {
    ai.downT -= dt;
    u.move(dt, 0, 0, 2);
    if (ai.downT < 0) a.fall = Math.max(0, a.fall - dt * 2);
    return;
  }
  const t = enemyTargetFor(u);
  if (!t) {
    a.aim = damp(a.aim, 0, 6, dt);
    if (u.team === 'police') return returnToCar(u, dt);
    if (ai.guard) return u.move(dt, 0, 0);
    return u.move(dt, 0, 0);
  }
  const tv = t.vehicle, tp = tv ? tv.pos : t.pos, dx = tp.x - u.pos.x, dz = tp.z - u.pos.z, d = Math.hypot(dx, dz);
  ai.losT -= dt;
  if (ai.losT < 0) {
    ai.losT = 0.3 + Math.random() * 0.2;
    ai.los = d < 90 && lineOfSight(u.pos.x, u.pos.y + 1.55, u.pos.z, tp.x, tp.y + 1.2, tp.z);
    if (ai.los && u.team === 'police' && t === G.player.h) W.seenNow = true;
  }
  // polizia senza contatto visivo: cerca nella zona dell'ultimo avvistamento
  if (u.team === 'police' && !W.seen && !ai.los) {
    if (tv && u.car && !u.car.dead && !u.car.removed && d > 40) return returnToCar(u, dt);
    ai.srT = (ai.srT || 0) - dt;
    if (ai.srT < 0) {
      const r = W.zoneR * 0.45;
      ai.srT = rand(5, 9);
      ai.sx = W.lastX + rand(-r, r);
      ai.sz = W.lastZ + rand(-r, r);
    }
    const sx = ai.sx - u.pos.x, sz = ai.sz - u.pos.z, sd = Math.hypot(sx, sz);
    a.aim = damp(a.aim, 0.5, 4, dt);
    if (sd > 2) {
      u.move(dt, (sx / sd) * 3.4, (sz / sd) * 3.4);
      u.heading = dampAngle(u.heading, Math.atan2(sx, sz), 6, dt);
    } else u.move(dt, 0, 0);
    return;
  }
  // il giocatore scappa in auto: si torna alla volante
  if (u.team === 'police' && tv && d > 45 && u.car && !u.car.dead && !u.car.removed) return returnToCar(u, dt);
  const armed = G.player.weapon !== 'fists' || W.level >= 2;
  // poliziotto a livello 1: arresto
  if (u.team === 'police' && W.level === 1 && !armed && t === G.player.h) {
    a.aim = damp(a.aim, 0, 6, dt);
    u.setProp('');
    if (d > 1.4 && !tv) {
      u.move(dt, (dx / d) * 5.2, (dz / d) * 5.2);
      u.heading = dampAngle(u.heading, Math.atan2(dx, dz), 8, dt);
    } else {
      u.move(dt, 0, 0);
      if (d < 2 && G.player.h.a.speed < 2 && !tv) G.tryBust?.(dt);
    }
    return;
  }
  u.setProp(WEAPONS[u.weapon]?.prop || 'pistol');
  a.twoHand = !!WEAPONS[u.weapon]?.twoHand;
  const want = u.team === 'ally' ? 10 : u.weapon === 'shotgun' ? 8 : 16;
  let mx = 0, mz = 0, spd = 0;
  if (!ai.los || d > want + 14) (mx = dx / d), (mz = dz / d), (spd = d > 25 ? 5.5 : 3.2);
  else if (d < want * 0.5 && u.team !== 'ally') (mx = -dx / d), (mz = -dz / d), (spd = 2.5);
  else if (ai.strafe > 0) (mx = -dz / d * ai.sdir), (mz = (dx / d) * ai.sdir), (spd = 2.2);
  ai.strafe = (ai.strafe ?? 0) - dt;
  if (ai.strafe < -2) (ai.strafe = rand(0.6, 1.4)), (ai.sdir = chance(0.5) ? 1 : -1);
  if (ai.hold) (spd = 0), (mx = mz = 0);
  u.move(dt, mx * spd, mz * spd);
  u.heading = dampAngle(u.heading, Math.atan2(dx, dz), 10, dt);
  a.crouch = damp(a.crouch, ai.los && spd === 0 && ai.crouchy ? 1 : 0, 6, dt);
  a.aim = damp(a.aim, ai.los && d < 70 ? 1 : 0, 8, dt);
  a.pitch = Math.atan2(tp.y + 1 - (u.pos.y + 1.4), d);
  // fuoco a raffiche
  ai.shootT -= dt;
  if (ai.los && d < 75 && a.aim > 0.8 && ai.shootT < 0 && !G.cutscene) {
    const w = WEAPONS[u.weapon] || WEAPONS.pistol;
    ai.burst = ai.burst > 0 ? ai.burst - 1 : w.auto ? 3 + Math.floor(Math.random() * 4) : 1;
    ai.shootT = ai.burst > 0 ? w.rate * 1.3 : rand(0.8, 1.8) / (u.team === 'ally' ? 1.4 : 1);
    const ts = tv ? tv.speed : t.a.speed, inacc = (0.025 + d * 0.0011 + ts * 0.004) * (t.a.crouch > 0.5 ? 1.6 : 1) / (ai.acc || 1);
    const hx = Math.sin(u.heading), hz = Math.cos(u.heading);
    shoot(u, u.weapon || 'pistol', u.pos.x + hx * 0.5, u.pos.y + 1.42, u.pos.z + hz * 0.5, tp.x + rand(-0.3, 0.3), tp.y + (tv ? 1 : 1.15), tp.z + rand(-0.3, 0.3), { spread: inacc, dmgMul: u.team === 'ally' ? 1.2 : 1 });
    a.recoil = 1;
  }
}
function returnToCar(u, dt) {
  const car = u.car;
  if (!car || car.dead || car.removed) {
    u.ai.leaveT = (u.ai.leaveT || 0) + dt;
    return walkPed(u, dt);
  }
  const d = car.door(u.ai.side || 1), dx = d.x - u.pos.x, dz = d.z - u.pos.z, L = Math.hypot(dx, dz);
  if (L < 1.2) {
    seat(u, car, u.ai.side || 1);
    u.ai.state = 'incar';
    u.setProp('');
    return;
  }
  u.move(dt, (dx / L) * 4, (dz / L) * 4);
  u.heading = dampAngle(u.heading, Math.atan2(dx, dz), 8, dt);
}
function updateUnitCar(v, dt) {
  const ai = v.ai, pl = G.player.h, team = ai.team || 'police';
  const occupants = [v.driver, v.passenger].filter((h) => h && !h.dead);
  if (v.dead || !v.driver || v.driver.dead) {
    v.ctrl.accel = 0;
    v.ctrl.brake = v.fwdSpeed > 0.5 ? 1 : 0;
    v.ctrl.handbrake = true;
    v.siren = false;
    for (const h of occupants) bail(h, v);
    return;
  }
  // sospetto in fuga (pattuglia): scappa lontano dal giocatore; se resta bloccato scende e combatte
  if (ai.flee) {
    const p = pl.vehicle ? pl.vehicle.pos : pl.pos;
    ai.fwT = (ai.fwT || 0) - dt;
    if (!ai.fw || ai.fwT < 0 || Math.hypot(ai.fw.x - v.pos.x, ai.fw.z - v.pos.z) < 60) {
      const a = Math.atan2(v.pos.x - p.x, v.pos.z - p.z) + rand(-0.8, 0.8);
      ai.fw = { x: v.pos.x + Math.sin(a) * 450, z: v.pos.z + Math.cos(a) * 450 };
      ai.fwT = 12;
    }
    chaseDrive(v, ai.fw.x, ai.fw.z, dt, { aggr: 0.9 });
    ai.stopT = v.speed < 1 ? (ai.stopT || 0) + dt : 0;
    if (ai.stopT > 4 || v.health < 300) {
      ai.flee = false;
      v.ctrl.accel = 0;
      v.ctrl.brake = 1;
      for (const h of occupants) bail(h, v);
      v.mode = 'physics';
      v.ai.resume = 1e9;
    }
    return;
  }
  if (team === 'police') v.siren = W.level > 0 && !v.leave;
  const hunting = team === 'police' ? W.level > 0 && !v.leave : !pl.dead;
  if (!hunting) {
    // fine inseguimento: si allontana
    const far = { x: v.pos.x + Math.sin(v.h) * 300, z: v.pos.z + Math.cos(v.h) * 300 };
    chaseDrive(v, far.x, far.z, dt, { maxSpeed: 12, drift: false });
    return;
  }
  const tgt = team === 'police' && !W.seen ? { x: W.lastX, z: W.lastZ } : pl.vehicle ? pl.vehicle.pos : pl.pos;
  const d = Math.hypot(tgt.x - v.pos.x, tgt.z - v.pos.z);
  const onFoot = !pl.vehicle;
  // nessun contatto visivo, arrivati nella zona: a piedi si scende a cercare, in auto si pattuglia
  if (team === 'police' && !W.seen && (d < 45 || (onFoot && ai.atEnd))) {
    if (onFoot) {
      chaseDrive(v, tgt.x, tgt.z, dt, { stopAt: 60 });
      if (v.speed < 3) for (const h of occupants) bail(h, v);
      return;
    }
    ai.ptT = (ai.ptT || 0) - dt;
    if (ai.ptT < 0 || Math.hypot(ai.px - v.pos.x, ai.pz - v.pos.z) < 15) {
      const r = W.zoneR * 0.8, rp = nearestEdge(W.lastX + rand(-r, r), W.lastZ + rand(-r, r), 150, (e) => DRIVABLE(e.cls));
      ai.ptT = 12;
      ai.px = rp ? NEAR.x : W.lastX;
      ai.pz = rp ? NEAR.z : W.lastZ;
    }
    chaseDrive(v, ai.px, ai.pz, dt, { maxSpeed: 13 });
    return;
  }
  if (onFoot && (d < 24 || (ai.atEnd && d < 160)) && team === 'police' && W.seen) {
    chaseDrive(v, tgt.x, tgt.z, dt, { stopAt: 30 });
    if (v.speed < 3) for (const h of occupants) bail(h, v);
    return;
  }
  if (team === 'goon' && (d < 30 || (ai.atEnd && d < 160)) && onFoot) {
    chaseDrive(v, tgt.x, tgt.z, dt, { stopAt: 30 });
    if (v.speed < 3) for (const h of occupants) bail(h, v);
    return;
  }
  // inseguimento in auto: punta un po' avanti al bersaglio
  const tv = pl.vehicle;
  const lead = tv ? 0.6 : 0;
  // a piedi: rallenta avvicinandosi, per non travolgere il bersaglio
  chaseDrive(v, tgt.x + (tv ? tv.vel.x * lead : 0), tgt.z + (tv ? tv.vel.z * lead : 0), dt, { aggr: team === 'police' ? 1 : 0.95, maxSpeed: tv ? 0 : Math.max(7, (d - 15) * 0.7) });
  // passeggero che spara dal finestrino
  const gun = v.passenger || (team === 'goon' ? v.driver : null);
  if (gun && !gun.dead && (team === 'goon' || W.level >= 3) && d < 35) {
    gun.ai.shootT -= dt;
    if (gun.ai.shootT < 0 && lineOfSight(v.pos.x, v.pos.y + 1.4, v.pos.z, tgt.x, (tv ? tv.pos.y : pl.pos.y) + 1.2, tgt.z)) {
      gun.ai.shootT = rand(0.25, 0.6);
      shoot(gun, gun.weapon === 'pistol' ? 'pistol' : 'smg', v.pos.x, v.pos.y + 1.45, v.pos.z, tgt.x, (tv ? tv.pos.y : pl.pos.y) + 1.1, tgt.z, { spread: 0.05 + d * 0.002, ignoreVeh: v });
    }
  }
}
function bail(h, v) {
  if (h.vehicle !== v) return;
  const side = v.passenger === h ? -1 : 1;
  unseat(h, side);
  h.car = v;
  h.ai.side = side;
  h.ai.state = 'combat';
}
// elicottero
function makeHeli() {
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: '#1e3566', metalness: 0.4, roughness: 0.5 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1.4, 12, 8).scale(1, 0.9, 1.7), m);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 4.2), m);
  tail.position.set(0, 0.25, -3.5);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(1.0, 10, 6, 0, TAU, 0, Math.PI / 2).rotateX(Math.PI / 2.4), new THREE.MeshStandardMaterial({ color: '#223', metalness: 0.9, roughness: 0.1 }));
  glass.position.set(0, 0.25, 1.4);
  const rotor = new THREE.Mesh(new THREE.BoxGeometry(9, 0.06, 0.3), new THREE.MeshLambertMaterial({ color: '#222' }));
  rotor.position.y = 1.35;
  const rotor2 = rotor.clone();
  rotor2.rotation.y = Math.PI / 2;
  const skid = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 2.6), new THREE.MeshLambertMaterial({ color: '#333' }));
  skid.position.y = -1.3;
  g.add(body, tail, glass, rotor, rotor2, skid);
  const spot = new THREE.SpotLight('#eef4ff', 0, 140, 0.2, 0.5, 1);
  spot.position.set(0, -1.3, 1);
  g.add(spot, spot.target);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(9, 60, 16, 1, true).translate(0, -30, 0), new THREE.MeshBasicMaterial({ color: '#dfe8ff', transparent: true, opacity: 0.06, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  g.add(cone);
  const p = P();
  g.position.set(p.x + 250, heightAt(p.x, p.z) + 90, p.z + 200);
  G.scene.add(g);
  return { g, rotor, rotor2, spot, cone, hp: 700, vel: new THREE.Vector3(), shootT: 2, angle: 0, dead: false, fall: 0, isHeli: true,
    hitTest(ox, oy, oz, dx, dy, dz, maxT) {
      const cx = g.position.x - ox, cy = g.position.y - oy, cz = g.position.z - oz, t = cx * dx + cy * dy + cz * dz;
      if (t < 0 || t > maxT) return Infinity;
      return cx * cx + cy * cy + cz * cz - t * t < 4 ? t : Infinity;
    } };
}
function updateHeli(dt) {
  const want = W.level >= 3 && !G.player.h.dead;
  if (want && !heli) heli = makeHeli();
  if (!heli) return;
  const g = heli.g, p = G.player.vehicle ? G.player.vehicle.pos : P();
  heli.rotor.rotation.y += dt * 30;
  heli.rotor2.rotation.y += dt * 30;
  if (heli.dead) {
    heli.fall += dt;
    g.position.y -= heli.fall * 9 * dt;
    g.rotation.y += dt * 4;
    fx.smoke(g.position.x, g.position.y, g.position.z, 0.1, 1.5);
    fx.fire(g.position.x, g.position.y, g.position.z, 1.4);
    if (g.position.y < heightAt(g.position.x, g.position.z) + 1) {
      G.explode(g.position.x, g.position.y, g.position.z, 10, null);
      G.scene.remove(g);
      heli = null;
    }
    return;
  }
  if (!want) {
    g.position.y += dt * 12;
    g.position.x += dt * 25;
    if (g.position.y > 400) G.scene.remove(g), (heli = null);
    return;
  }
  heli.angle += dt * 0.25;
  const tx = (W.seen ? p.x : W.lastX) + Math.cos(heli.angle) * 35, tz = (W.seen ? p.z : W.lastZ) + Math.sin(heli.angle) * 35;
  const ty = Math.max(heightAt(tx, tz), heightAt(g.position.x, g.position.z)) + 48;
  heli.vel.x = damp(heli.vel.x, clamp(tx - g.position.x, -40, 40) * 0.8, 1.2, dt);
  heli.vel.z = damp(heli.vel.z, clamp(tz - g.position.z, -40, 40) * 0.8, 1.2, dt);
  g.position.x += heli.vel.x * dt;
  g.position.z += heli.vel.z * dt;
  g.position.y = damp(g.position.y, ty, 1, dt);
  g.rotation.y = dampAngle(g.rotation.y, Math.atan2(p.x - g.position.x, p.z - g.position.z), 2, dt);
  g.rotation.x = clamp(heli.vel.length() * 0.01, 0, 0.25);
  heli.spot.intensity = G.night * 900;
  heli.cone.visible = G.night > 0.3;
  heli.spot.target.position.set(0, -60, 18);
  const look = new THREE.Vector3(p.x - g.position.x, p.y - g.position.y, p.z - g.position.z);
  heli.cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), look.clone().normalize().applyQuaternion(g.quaternion.clone().invert()));
  // vede il giocatore?
  heli.losT = (heli.losT || 0) - dt;
  if (heli.losT < 0) {
    heli.losT = 0.4;
    heli.los = lineOfSight(g.position.x, g.position.y - 1.5, g.position.z, p.x, p.y + 1.2, p.z) && !insideBuilding(p.x, p.z);
  }
  if (heli.los) W.seenNow = true;
  if (W.level >= 4 && heli.los) {
    heli.shootT -= dt;
    if (heli.shootT < 0) {
      heli.shootT = rand(0.12, 0.2);
      heli.burst = (heli.burst || 0) + 1;
      if (heli.burst > 8) (heli.burst = 0), (heli.shootT = rand(2, 3.5));
      shoot(null, 'smg', g.position.x, g.position.y - 1.5, g.position.z, p.x, p.y + 1, p.z, { spread: 0.04 });
    }
  }
}
export const getHeli = () => heli;
G.getHeli = getHeli;
export function damageHeli(n) {
  if (!heli || heli.dead) return;
  heli.hp -= n;
  if (heli.hp <= 0) {
    heli.dead = true;
    crime('heli', heli.g.position.x, heli.g.position.z);
  }
}
G.damageHeli = damageHeli;
// posti di blocco davanti al giocatore
let blockT = 10;
function roadblocks(dt) {
  blockT -= dt;
  const v = G.player.vehicle;
  if (W.level < 4 || !v || v.speed < 14 || blockT > 0) return;
  blockT = 30;
  const ax = v.pos.x + (v.vel.x / v.speed) * 170, az = v.pos.z + (v.vel.z / v.speed) * 170;
  const e = nearestEdge(ax, az, 40, (e) => DRIVABLE(e.cls) && e.cls <= 6);
  if (!e) return;
  const pt = laneAt({ pts: e.pts, cum: e.cum }, NEAR.s), h = Math.atan2(pt.dx, pt.dz) + Math.PI / 2;
  for (const s of [-1, 1]) {
    const x = pt.x - pt.dz * s * 2.4, z = pt.z + pt.dx * s * 2.4;
    const c = new Vehicle('polizia', null, x, z, h + (s > 0 ? 0 : Math.PI));
    c.mode = 'parked';
    c.siren = true;
    c.isBlock = true;
    const cop = makeCop(W.level >= 5 ? 'rifle' : 'smg');
    cop.pos.set(x - Math.sin(h) * 3 * s, groundAt(x, z), z - Math.cos(h) * 3 * s);
    cop.ai.state = 'combat';
    cop.ai.crouchy = true;
    cop.car = c;
    cop.place();
    c.blockCop = cop;
    units.push(c);
  }
}
function updatePolice(dt) {
  W.seenNow = false;
  W.flash = Math.max(0, W.flash - dt);
  const pl = G.player.h, p = pl.vehicle ? pl.vehicle.pos : pl.pos;
  // unità necessarie
  const want = W.level === 0 ? 0 : Math.min(5, W.level + (W.level >= 3 ? 1 : 0));
  const active = units.filter((u) => !u.removed && u.m.police && !u.isBlock && !u.leave && !u.dead);
  if (active.length < want && chance(dt * 0.6)) spawnPoliceCar(p.x, p.z);
  for (let i = units.length - 1; i >= 0; i--) {
    const v = units[i];
    if (v.removed) {
      units.splice(i, 1);
      continue;
    }
    if (v.mode === 'police' || v.mode === 'chase') updateUnitCar(v, dt);
    const far = dist2(v.pos, p.x, p.z) > 330 * 330;
    if ((v.leave || (v.m.police && W.level === 0) || v.dead) && far) {
      for (const h of G.humans) if (h.car === v && !h.vehicle && !h.isMission) removeHuman(h);
      if (v.blockCop && !v.blockCop.removed) removeHuman(v.blockCop);
      if (!v.isMission) removeVehicle(v);
      units.splice(i, 1);
    }
  }
  updateHeli(dt);
  roadblocks(dt);
  if (W.level > 0) {
    // auto della polizia vedono anche loro
    for (const v of units)
      if (v.m.police && !v.dead && v.driver && !v.driver.dead && dist2(v.pos, p.x, p.z) < 80 * 80) {
        v.losT = (v.losT || 0) - dt;
        if (v.losT < 0) (v.losT = 0.5), (v.los = lineOfSight(v.pos.x, v.pos.y + 1.4, v.pos.z, p.x, p.y + 1.2, p.z));
        if (v.los) W.seenNow = true;
      }
    W.seen = W.seenNow;
    W.zoneR = 70 + W.level * 40;
    if (W.seen) {
      W.lastX = p.x;
      W.lastZ = p.z;
      W.evadeT = 0;
    } else {
      const out = Math.hypot(p.x - W.lastX, p.z - W.lastZ) > W.zoneR;
      W.evadeT += dt * (out ? 1 : 0.3);
      if (W.evadeT > 6 + W.level * 4) {
        clearWanted();
        G.onEvaded?.();
      }
    }
  } else W.seen = false;
}

// ---------- oggetti da raccogliere ----------
export const pickups = [];
const PK = {};
function pkMesh(kind) {
  if (!PK.cash) {
    PK.cash = new THREE.MeshLambertMaterial({ color: '#4fb04a', emissive: '#1a4a18' });
    PK.health = new THREE.MeshLambertMaterial({ color: '#f2f2f2', emissive: '#5a1010' });
    PK.armor = new THREE.MeshLambertMaterial({ color: '#2f5fd0', emissive: '#0a1a50' });
    PK.ammo = new THREE.MeshLambertMaterial({ color: '#c9a33a', emissive: '#3a2a08' });
    PK.token = new THREE.MeshStandardMaterial({ color: '#e8c24a', metalness: 0.9, roughness: 0.25, emissive: '#3a2a00' });
    PK.g = { cash: new THREE.BoxGeometry(0.34, 0.08, 0.18), health: new THREE.BoxGeometry(0.4, 0.4, 0.12), armor: new THREE.CylinderGeometry(0.22, 0.22, 0.12, 6).rotateX(Math.PI / 2), ammo: new THREE.BoxGeometry(0.3, 0.2, 0.2), token: new THREE.CylinderGeometry(0.28, 0.28, 0.05, 16).rotateX(Math.PI / 2) };
  }
  return new THREE.Mesh(PK.g[kind], PK[kind]);
}
export function spawnPickup(kind, x, z, value, opts = {}) {
  const m = pkMesh(kind), y = opts.y ?? groundAt(x, z);
  m.position.set(x, y + 0.5, z);
  G.scene.add(m);
  const p = { kind, x, y, z, value, m, t: opts.persist ? Infinity : 60, id: opts.id };
  pickups.push(p);
  return p;
}
function updatePickups(dt) {
  const pl = G.player.h;
  for (let i = pickups.length - 1; i >= 0; i--) {
    const k = pickups[i];
    k.m.rotation.y += dt * 2;
    k.m.position.y = k.y + 0.55 + Math.sin(G.time * 3 + i) * 0.08;
    k.t -= dt;
    const d2 = dist2(pl.pos, k.x, k.z), reach = pl.vehicle ? 3.2 : 1.4;
    if (!pl.dead && d2 < reach * reach && Math.abs(pl.pos.y - k.y) < 2.5 && G.onPickup?.(k) !== false) {
      G.scene.remove(k.m);
      pickups.splice(i, 1);
    } else if (k.t < 0) {
      G.scene.remove(k.m);
      pickups.splice(i, 1);
    }
  }
}

// ---------- ciclo principale del mondo vivo ----------
let spawnT = 0;
export function updateNPC(dt) {
  const q = G.quality, p = P(), cam = G.camera.position;
  spawnT -= dt;
  const civPeds = G.humans.filter((h) => h.team === 'civ' && !h.vehicle && !h.dead).length;
  const traffic = G.vehicles.filter((v) => v.mode === 'ai').length;
  const parked = G.vehicles.filter((v) => v.parkedSpawn).length;
  const pedBudget = Math.round(q.peds * (G.night > 0.5 ? 0.5 : 1) * (G.rainAmt > 0.5 ? 0.6 : 1) * (G.noPeds ? 0 : 1));
  if (spawnT < 0) {
    spawnT = 0.25;
    if (civPeds < pedBudget) chance(0.25) ? spawnPed(true) : spawnPed(false);
    if (traffic < q.cars * (G.night > 0.6 ? 0.6 : 1) && !G.noTraffic) spawnTraffic();
    if (parked < q.parked) spawnParked();
  }
  // persone
  for (let i = G.humans.length - 1; i >= 0; i--) {
    const h = G.humans[i];
    if (h.removed) continue;
    if (h.isHero) {
      // l'altro protagonista in missione combatte al nostro fianco
      if (h !== G.player.h && h.team === 'ally' && h.ai && !h.vehicle && !h.dead) {
        if (h.ai.state === 'combat') combatHuman(h, dt);
        h.place();
        h.animate(dt);
      }
      continue;
    }
    if (h.vehicle) h.pos.copy(h.vehicle.pos);
    const d2 = dist2(h.pos, p.x, p.z);
    const keep = h.isMission || (h.car && !h.car.removed && units.includes(h.car));
    if (!keep && ((h.dead && (G.time - h.deathTime > 45 || d2 > 120 * 120)) || (!h.vehicle && d2 > 150 * 150 && h.team !== 'police'))) {
      removeHuman(h);
      continue;
    }
    if (h.vehicle) {
      if (h.vehicle.removed) removeHuman(h);
      continue;
    }
    if (h.dead) {
      h.move(dt, 0, 0, 3);
    } else if (h.team === 'civ') updatePed(h, dt, d2 < 3600);
    else if (h.team === 'police' || h.team === 'goon' || h.team === 'ally') {
      if (h.ai.state === 'combat' || h.ai.state === 'incar') combatHuman(h, dt);
      else if (h.ai.custom) h.ai.custom(h, dt);
    }
    h.place();
    // animazione: lontano o fuori vista, meno spesso
    h.animSkip = (h.animSkip || 0) + 1;
    if (d2 < 60 * 60 || h.animSkip > 3) {
      h.animate(dt * (d2 < 3600 ? 1 : h.animSkip));
      h.animSkip = 0;
    }
  }
  // veicoli
  sirenList.length = 0;
  for (const o of G.vehicles) if (o.siren && !o.dead && o.speed > 4) sirenList.push(o);
  for (let i = G.vehicles.length - 1; i >= 0; i--) {
    const v = G.vehicles[i];
    if (v === G.player.vehicle) continue;
    const d2 = dist2(v.pos, p.x, p.z);
    if (!v.isMission && !units.includes(v) && d2 > 280 * 280 && !v.keep) {
      removeVehicle(v);
      continue;
    }
    if (v.mode === 'ai') driveTraffic(v, dt);
    else if (v.mode === 'physics') physicsCiv(v, dt);
    v.update(dt);
    if (v.driver && v.driver.animate && d2 < 2500) v.driver.animate(0);
  }
  // urti: auto contro auto, auto contro persone
  collideVehicles((a, b, rv, hit) => {
    for (const [x, y] of [[a, b], [b, a]]) if (x.mode === 'ai' && rv > 1.5) toPhysics(x);
    const pv = G.player.vehicle;
    for (const x of [a, b]) if (x.m.bike && x.driver && rv > (x === pv ? 6.5 : 3.5)) x === pv ? G.ejectRider?.() : throwRider(x);
    if ((a === pv || b === pv) && rv > 3) {
      const o = a === pv ? b : a;
      sfx.crash(hit.x, a.pos.y, hit.z, rv / 12);
      if (o.driver && o.driver.team === 'civ' && !o.driver.dead && chance(0.25) && o.ai) o.ai.rage = true;
      if (o.m.police) crime('copAttack', o.pos.x, o.pos.z);
    }
  });
  carVsHumans(dt);
  updatePolice(dt);
  updatePickups(dt);
  // rabbia stradale: l'autista urtato scende e mena
  for (const v of G.vehicles) if (v.ai?.rage && v.speed < 1 && v.driver && !v.driver.dead && v.driver.team === 'civ' && v !== G.player.vehicle) {
    const d = v.driver;
    v.ai.rage = false;
    unseat(d);
    d.ai = { state: 'fight', target: G.player.h, speed: 1.4 };
    d.knock = (t) => knock(d, t);
    d.onDamage = (n, from) => onPedDamage(d, from);
    d.onDeath = (from, kind) => onDeath(d, from, kind);
  }
}
function carVsHumans(dt) {
  for (const v of G.vehicles) {
    if (v.removed) continue;
    const sp = v.speed, moving = sp > 2.5 && v.mode !== 'ai';
    const cs = Math.cos(v.h), sn = Math.sin(v.h), hl = v.m.L / 2 + 0.35, hw = v.m.W / 2 + 0.35;
    for (const h of G.humans) {
      if (h.vehicle || h.removed) continue;
      const dx = h.pos.x - v.pos.x, dz = h.pos.z - v.pos.z;
      if (dx * dx + dz * dz > (hl + 1) * (hl + 1) || Math.abs(h.pos.y - v.pos.y) > 1.8) continue;
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      if (Math.abs(lx) > hw || Math.abs(lz) > hl) {
        // schivata: un'auto veloce punta verso di me
        if (moving && sp > 7 && lz > 0 && lz < 12 && Math.abs(lx) < hw + 1.2 && h.team === 'civ' && !h.dead && !h.ai?.dodged && h.a.fall === 0) {
          h.ai.dodged = 1;
          if (chance(0.55)) {
            const s = lx > 0 ? 1 : -1;
            h.vel.x += cs * 5 * s;
            h.vel.z += -sn * 5 * s;
            h.vel.y = 3;
          }
        }
        continue;
      }
      // dentro il rettangolo dell'auto
      const v_l = v.fwdSpeed;
      if (moving && !h.dead) {
        const k = clamp(sp / 12, 0.3, 2.2);
        h.vel.set(v.vel.x * 0.7 + Math.sign(lx) * cs * 2, 2.5 + sp * 0.15, v.vel.z * 0.7 - Math.sign(lx) * sn * 2);
        h.onGround = false;
        h.damage(sp * sp * 0.55 + 6, v.driver || G.player.h, 'car');
        h.knock?.(2 + k);
        if (h === G.player.h) h.a.fall = 1, (G.player.downT = 1.6);
        fx.blood(h.pos.x, h.pos.y + 1, h.pos.z, 6);
        sfx.punch(h.pos.x, h.pos.y + 1, h.pos.z);
        if (v === G.player.vehicle && h.team !== 'ally') crime(h.team === 'police' ? 'copAttack' : 'hitPed', h.pos.x, h.pos.z);
        v.vel.multiplyScalar(0.93);
      }
      // spingi fuori dal lato più vicino
      const px = hw - Math.abs(lx), pz = hl - Math.abs(lz);
      if (px < pz) {
        const s = Math.sign(lx) * px;
        h.pos.x += cs * s;
        h.pos.z += -sn * s;
      } else {
        const s = Math.sign(lz) * pz;
        h.pos.x += sn * s;
        h.pos.z += cs * s;
      }
      if (!h.dead && h.ai?.state === 'walk' && sp < 1) h.ai.e = null;
      void v_l;
    }
  }
}
export function cleanupAll(keepHeroes = true) {
  for (const v of [...G.vehicles]) if (v !== G.player.vehicle && !v.keep) removeVehicle(v);
  for (const h of [...G.humans]) if (!h.isHero) removeHuman(h);
  for (const k of pickups) G.scene.remove(k.m);
  pickups.length = 0;
  units.length = 0;
  if (heli) G.scene.remove(heli.g), (heli = null);
}
export const policeUnits = units;
