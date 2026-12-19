// Storia (7 missioni), attività (rapine, armeria, bar, carrozzeria, sfasciacarrozze, rifugi, gettoni, sfida a tempo),
// morte/arresto, salvataggi.
import * as THREE from 'three';
import { G } from './g.js';
import { M, DRIVABLE } from './data.js';
import { clamp, rng, pick, rand, fmtMoney, TAU } from './util.js';
import { nearestEdge, NEAR, groundAt, findPath, nearestNode, pathLine, laneAt } from './roads.js';
import { insideBuilding, buildings } from './city.js';
import { heightAt } from './terrain.js';
import { C } from './input.js';
import { hud, blips, setGps, menu, closeMenu } from './hud.js';
import { player, HEROES, enterVehicle, exitVehicle, giveWeapon, equip, setCurrent, teleport, snapCamera } from './player.js';
import { W, crime, raise, clearWanted, spawnEnemy, spawnChaser, chaseDrive, seat, unseat, removeHuman, removeVehicle, spawnPickup, pickups, cleanupAll, spawnThief, spawnFare } from './npc.js';
import { Vehicle, MODELS, COLORS } from './vehicle.js';
import { WEAPONS, ORDER } from './weapons.js';
import { sfx } from './audio.js';
import { weather, setWeather } from './sky.js';

// ---------- luoghi ----------
const LM = M.landmarks;
const place = (name) => M.places.find((p) => p.name === name) || { x: 0, z: 0 };
// punto su strada vicino a (x,z) con direzione della strada
export function roadPoint(x, z, maxD = 120, side = 0, extra = 0) {
  const e = nearestEdge(x, z, maxD, (e) => DRIVABLE(e.cls) && e.cls <= 8);
  if (!e) return { x, z, h: 0 };
  const p = laneAt({ pts: e.pts, cum: e.cum }, NEAR.s), off = side * (e.width / 2 - 1.1 + extra);
  return { x: p.x - p.dz * off, z: p.z + p.dx * off, h: Math.atan2(p.dx, p.dz), e };
}
// punto a piedi libero (fuori dagli edifici), sul marciapiede se c'è
export function walkPoint(x, z) {
  for (let r = 0; r < 60; r += 2)
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (!insideBuilding(px, pz)) return { x: px, z: pz };
    }
  return { x, z };
}
const nearPoi = (kind, x, z, filter = () => true) => M.pois.filter((p) => p.kind === kind && filter(p)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
let L = null;
function initPlaces() {
  const wp = (p) => walkPoint(p.x, p.z);
  L = {
    stazione: wp(LM.stazione),
    mart: LM.mart,
    rosmini: LM.rosmini,
    ospedale: wp(LM.ospedale),
    polizia: wp(nearPoi('police', -100, -621) || { x: -100, z: -621 }),
    safeNico: wp(roadPoint(place('Lizzana').x + 40, place('Lizzana').z - 60, 200, 1, 3)),
    safeGiada: wp(roadPoint(place('Borgo Sacco').x, place('Borgo Sacco').z, 200, 1, 3)),
    bepi: roadPoint(place('Zona industriale Rovereto Sud').x, place('Zona industriale Rovereto Sud').z, 250, 0),
    porte: roadPoint(place('Porte').x, place('Porte').z, 250, 0),
    lizzanella: roadPoint(place('Lizzanella').x, place('Lizzanella').z, 200, 1),
    pradaglia: walkPoint(-1740, 751),
    armeria: nearPoi('shop', 330, -400, (p) => !p.name) || { x: 324, z: -404 },
    tabacchi: nearPoi('store', 526, -562) || LM.rosmini,
    officina: nearPoi('garage', -470, -90) || { x: -470, z: -90 },
  };
  // pizzeria (nome inventato) nel posto della pizzeria vera più vicina al centro
  const pz = nearPoi('food', LM.rosmini.x, LM.rosmini.z, (p) => /pizz/i.test(p.name || '')) || nearPoi('food', LM.rosmini.x, LM.rosmini.z);
  L.pizzeria = pz ? walkPoint(pz.x, pz.z) : walkPoint(LM.rosmini.x, LM.rosmini.z);
  L.carrozzerie = M.pois.filter((p) => p.kind === 'garage').filter((p, i, a) => a.findIndex((q) => Math.hypot(q.x - p.x, q.z - p.z) < 300) === i).slice(0, 4);
}

// ---------- marcatori nel mondo ----------
const markers = new Set();
let mkGeo, mkMat = {};
export function marker(x, z, color = '#ffd54a', r = 1.6) {
  mkGeo ||= new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
  mkMat[color] ||= new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const m = new THREE.Mesh(mkGeo, mkMat[color]);
  const y = groundAt(x, z);
  m.position.set(x, y + 0.6, z);
  m.scale.set(r, 1.2, r);
  G.scene.add(m);
  const o = { x, z, y, r, m, remove: () => (G.scene.remove(m), markers.delete(o)) };
  markers.add(o);
  return o;
}
function updateMarkers() {
  for (const o of markers) o.m.scale.y = 1.2 + Math.sin(G.time * 3) * 0.15;
}
const blip = (x, z, icon, color, extra = {}) => {
  const b = { x, z, icon, color, ...extra };
  blips.add(b);
  return b;
};

// ---------- dialoghi ----------
const WHO = { nico: 'Nico', giada: 'Giada', bepi: 'Bepi', mara: 'Mara', ragno: 'Il Ragno', conte: 'Il Conte', radio: 'Radio' };

// ---------- motore delle missioni ----------
class Fail extends Error {}
const waiters = new Set();
function makeCtx(def) {
  const own = { cars: [], humans: [], markers: [], blips: [] };
  const ctx = {
    def,
    own,
    until(fn) {
      return new Promise((resolve, reject) => waiters.add({ fn, resolve, reject }));
    },
    wait(s) {
      const t = G.time + s;
      return ctx.until(() => G.time >= t);
    },
    async say(who, text, extra = 0) {
      hud.sub(WHO[who] || who, text);
      await ctx.wait(1.6 + text.length * 0.05 + extra);
    },
    objective(t) {
      hud.objective(t);
    },
    fail(reason) {
      throw new Fail(reason);
    },
    car(model, x, z, h, color) {
      const v = new Vehicle(model, color, x, z, h);
      v.mode = 'parked';
      v.isMission = true;
      v.keep = true;
      own.cars.push(v);
      return v;
    },
    enemy(x, z, w, opts) {
      const h = spawnEnemy(x, z, w, opts);
      own.humans.push(h);
      h.blip = opts?.blip;
      return h;
    },
    chaser(model, x, z, h, crew, team, w) {
      const v = spawnChaser(model, x, z, h, crew, team, w);
      own.cars.push(v);
      for (const p of [v.driver, v.passenger]) if (p) own.humans.push(p);
      return v;
    },
    target(x, z, color = '#ffd54a', r = 3, blipIcon = '●') {
      ctx.clearTarget();
      ctx.mk = marker(x, z, color, r);
      ctx.bl = blip(x, z, blipIcon, color, { always: true });
      G.mission.target = { x, z };
      setGps(x, z);
      return ctx.mk;
    },
    clearTarget() {
      ctx.mk?.remove();
      if (ctx.bl) blips.delete(ctx.bl);
      ctx.mk = ctx.bl = null;
      if (G.mission) G.mission.target = null;
      setGps(null);
    },
    // vai a un punto (opzionale: con un certo veicolo)
    async goTo(x, z, text, opts = {}) {
      ctx.objective(text);
      ctx.target(x, z, opts.color, opts.r || 3);
      await ctx.until(() => {
        const p = player.vehicle ? player.vehicle.pos : player.h.pos;
        if (opts.vehicle && player.vehicle !== opts.vehicle) return false;
        if (opts.onFoot && player.vehicle) return false;
        if (opts.noWanted && W.level > 0) return false;
        return Math.hypot(p.x - x, p.z - z) < (opts.r || 3) + (player.vehicle ? 2 : 0.5);
      });
      ctx.clearTarget();
      sfx.ui('check');
    },
    async loseCops() {
      if (!W.level) return;
      ctx.objective('Semina la polizia');
      await ctx.until(() => W.level === 0);
    },
    cleanup() {
      ctx.clearTarget();
      for (const v of own.cars) if (!v.removed && v !== player.vehicle) removeVehicle(v);
      for (const v of own.cars) v.isMission = false;
      for (const h of own.humans) if (!h.removed && !h.isHero) removeHuman(h);
      for (const m of own.markers) m.remove();
      for (const b of own.blips) blips.delete(b);
      hud.objective('');
      hud.progress(null);
      hud.timer(null);
    },
  };
  return ctx;
}
export function updateMissions(dt) {
  for (const w of [...waiters]) {
    if (G.mission?.failed) {
      waiters.delete(w);
      w.reject(new Fail(G.mission.failed));
      continue;
    }
    let ok = false;
    try {
      ok = w.fn(dt);
    } catch (e) {
      waiters.delete(w);
      w.reject(e);
      continue;
    }
    if (ok) {
      waiters.delete(w);
      w.resolve();
    }
  }
  updateMarkers();
  activities(dt);
}
export async function runMission(def) {
  if (G.mission) return;
  const ctx = makeCtx(def);
  G.mission = { def, ctx, target: null, failed: null };
  hideStartMarkers();
  hud.big(def.name, def.sub || '', 'pass', 3);
  try {
    await def.run(ctx);
    ctx.cleanup();
    G.mission = null;
    if (!def.side) G.flags.done = [...new Set([...(G.flags.done || []), def.id])];
    G.money += def.reward || 0;
    sfx.ui('pass');
    hud.big('Missione compiuta', def.reward ? '+ ' + fmtMoney(def.reward) : '', 'pass', 5);
    def.after?.();
    save(true);
  } catch (e) {
    ctx.cleanup();
    G.mission = null;
    if (!(e instanceof Fail)) console.error(e);
    sfx.ui('fail');
    hud.big('Missione fallita', e instanceof Fail ? e.message : 'Errore', 'fail', 5);
    G.cutscene = false;
  }
  refreshStartMarkers();
}
function missionFail(reason) {
  if (G.mission && !G.mission.failed) G.mission.failed = reason;
}

// ---------- storia ----------
const giadaHero = () => player.chars.giada.h, nicoHero = () => player.chars.nico.h;
const MISSIONS = [
  {
    id: 'm1', name: 'Binario 1', sub: 'Nico torna a casa', giver: 'G', reward: 500, where: () => L.stazione, auto: true,
    async run(c) {
      const g = giadaHero(), car0 = roadPoint(L.stazione.x + 14, L.stazione.z + 8, 80, 1);
      g.mesh.visible = true;
      const car = c.car('brezza', car0.x, car0.z, car0.h, '#9d2b2b');
      car.owned = true;
      const gp = car.door(-1);
      g.pos.set(gp.x, groundAt(gp.x, gp.z), gp.z);
      g.heading = car.h - Math.PI / 2;
      g.place();
      hud.help('Muoviti con <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd>, guarda col mouse, <kbd>Shift</kbd> per correre.', 8);
      await c.goTo(gp.x, gp.z, 'Raggiungi Giada', { r: 4, color: '#4fc3ff' });
      G.cutscene = true;
      g.a.talk = 4;
      await c.say('giada', 'Nico! Tre anni a Spini e hai ancora quella faccia da santo.');
      await c.say('nico', 'Giada. Dimmi che hai una macchina e un piano.');
      await c.say('giada', 'Ho una macchina. Il piano lo scopriamo per strada. Guidi tu.');
      G.cutscene = false;
      seat(g, car, -1);
      c.objective('Sali in macchina');
      hud.help('Avvicinati all\'auto e premi <kbd>F</kbd> per salire.', 8);
      await c.until(() => player.vehicle === car);
      hud.help('<kbd>W</kbd> gas, <kbd>S</kbd> freno/retro, <kbd>Spazio</kbd> freno a mano, <kbd>Q</kbd> radio, <kbd>M</kbd> mappa.', 10);
      const sh = L.safeNico;
      c.objective('Vai al rifugio a Lizzana');
      c.target(sh.x, sh.z, '#ffd54a', 4);
      const lines = [
        ['giada', 'Mentre eri dentro, il Conte si è preso mezza Vallagarina. Locali, cantieri, perfino le vigne.'],
        ['nico', 'E Bepi? Il mio vecchio capo?'],
        ['giada', 'Bepi fa lo sfasciacarrozze in zona industriale. Dice di non lavorare per il Conte. Dice.'],
        ['nico', 'E tu per chi lavori?'],
        ['giada', 'Per me. E da oggi, per noi. Rovereto è la città della pace... ma qualcuno deve pur fare la guerra.'],
      ];
      let li = 0, lt = G.time + 6;
      await c.until(() => {
        if (car.dead) missionFail('L\'auto di Giada è distrutta');
        if (li < lines.length && G.time > lt && player.vehicle === car) (hud.sub(WHO[lines[li][0]], lines[li][1]), (lt = G.time + 4 + lines[li][1].length * 0.05), li++);
        const p = car.pos;
        return Math.hypot(p.x - sh.x, p.z - sh.z) < 8 && car.speed < 3;
      });
      c.clearTarget();
      G.cutscene = true;
      await c.say('giada', 'Casa dolce casa. Io sto a Borgo Sacco: quando hai bisogno di me, chiamami.');
      await c.say('giada', 'E Nico... il Conte sa già che sei uscito.');
      unseat(g, -1);
      G.cutscene = false;
      const gs = L.safeGiada;
      g.pos.set(gs.x, groundAt(gs.x, gs.z), gs.z);
      g.place();
      hud.help('Ora puoi passare da Nico a Giada con <kbd>Z</kbd>. Telefono: <kbd>T</kbd>. Lettere gialle sulla mappa = missioni.', 10);
    },
    after() {
      player.chars.giada.unlocked = true;
    },
  },
  {
    id: 'm2', name: 'Rosso Mart', sub: 'Un regalo per Bepi', giver: 'G', reward: 3000, needs: ['m1'], where: () => roadPoint(L.mart.x, L.mart.z + 60, 150, 0),
    async run(c) {
      await c.say('giada', 'Davanti al Mart c\'è una Furia GT rossa. È di un collezionista del Conte.');
      await c.say('giada', 'Bepi la vuole intera. Niente graffi, niente sbirri sotto casa sua.');
      const sp = roadPoint(L.mart.x - 30, L.mart.z + 40, 150, 1);
      const furia = c.car('furia', sp.x, sp.z, sp.h, '#c4161c');
      furia.blip = '#4fc3ff';
      c.objective('Ruba la Furia GT rossa');
      await c.until(() => {
        if (furia.dead) missionFail('La Furia è distrutta');
        return player.vehicle === furia;
      });
      furia.blip = null;
      raise(2, furia.pos.x, furia.pos.z);
      hud.sub('Giada', 'Antifurto satellitare! Seminali prima di andare da Bepi.');
      c.objective('Semina la polizia');
      await c.until(() => {
        if (furia.dead) missionFail('La Furia è distrutta');
        return W.level === 0;
      });
      const b = L.bepi;
      c.objective('Porta la Furia allo sfasciacarrozze di Bepi');
      c.target(b.x, b.z, '#ffd54a', 5);
      await c.until(() => {
        if (furia.dead) missionFail('La Furia è distrutta');
        if (player.vehicle === furia && W.level > 0) c.objective('Semina la polizia');
        else c.objective('Porta la Furia allo sfasciacarrozze di Bepi');
        return player.vehicle === furia && W.level === 0 && Math.hypot(furia.pos.x - b.x, furia.pos.z - b.z) < 8 && furia.speed < 3;
      });
      if (furia.health < 400) await c.say('bepi', 'L\'hai presa a martellate? Te la pago meno, ragazzo.');
      else await c.say('bepi', 'Nico Valduga, in carne e ossa! Bella bestia. Il Conte la cercherà, ma non qui.');
      await c.say('bepi', 'Se ti servono soldi facili, portami altre auto. Pago in contanti, non faccio domande.');
      exitVehicle(true);
      removeVehicle(furia);
    },
  },
  {
    id: 'm3', name: 'Tabaccheria', sub: 'Capitale iniziale', giver: 'N', reward: 1000, needs: ['m1'], where: () => walkPoint(L.rosmini.x - 25, L.rosmini.z + 10),
    async run(c) {
      await c.say('nico', 'Serve capitale. La tabaccheria qui in corso incassa bene il venerdì.');
      if (!player.inv.pistol) {
        giveWeapon('pistol', 48);
        hud.help('Hai una <b>pistola</b>. Tieni premuto il tasto destro per mirare, sinistro per sparare. Rotella/1-6 per cambiare arma.', 10);
      }
      equip('pistol');
      const t = walkPoint(L.tabacchi.x, L.tabacchi.z);
      await c.goTo(t.x, t.z, 'Entra nella tabaccheria', { onFoot: true, r: 2.5 });
      c.objective('Punta la pistola e tieni premuto E per farti dare l\'incasso');
      let k = 0;
      await c.until((dt) => {
        const d = Math.hypot(player.h.pos.x - t.x, player.h.pos.z - t.z);
        if (d > 9) missionFail('Sei scappato a mani vuote');
        if (player.aiming && C.action) k = 0.0001;
        if (k > 0 && player.aiming) k += dt / 7;
        hud.progress(k > 0 ? k : null);
        return k >= 1;
      });
      hud.progress(null);
      const cash = 1500;
      G.money += cash;
      G.stats.robberies++;
      sfx.ui('cash');
      hud.help(`Incasso: ${fmtMoney(cash)}`, 4);
      raise(2, t.x, t.z);
      hud.post('rovereto_live', 'Rapina in centro! Uno col cappuccio grigio è scappato verso il Leno 😳 #rovereto');
      await c.loseCops();
    },
  },
  {
    id: 'm4', name: 'Il pacco', sub: 'Consegna a Porte', giver: 'G', reward: 2500, needs: ['m2', 'm3'], where: () => roadPoint(L.officina.x, L.officina.z, 120, 0),
    async run(c) {
      await c.say('giada', 'Un amico deve far arrivare un pacco a Porte. Furgone, consegna, soldi. Facile.');
      await c.say('nico', 'Quando dici "facile" mi preoccupo.');
      const sp = roadPoint(L.officina.x + 10, L.officina.z, 120, 1), van = c.car('mulo', sp.x, sp.z, sp.h, '#e8e8e6');
      van.owned = true;
      van.blip = '#4fc3ff';
      c.objective('Sali sul furgone');
      await c.until(() => (van.dead && missionFail('Il furgone è distrutto'), player.vehicle === van));
      van.blip = null;
      if (!player.inv.smg) giveWeapon('smg', 128);
      const d = L.porte;
      c.objective('Porta il furgone a Porte senza distruggere il carico');
      c.target(d.x, d.z, '#ffd54a', 5);
      await c.until(() => {
        if (van.dead || van.health < 250) missionFail('Il carico è andato distrutto');
        return Math.hypot(van.pos.x - d.x, van.pos.z - d.z) < 8 && van.speed < 3;
      });
      c.clearTarget();
      await c.say('nico', 'Nessuno ad aspettarci. Non mi piace.');
      await c.say('giada', 'Nico! Macchine nere in arrivo: è una trappola del Conte!');
      hud.help('Scendi (<kbd>F</kbd>), riparati dietro le auto (<kbd>Q</kbd> / <kbd>C</kbd>) e rispondi al fuoco.', 8);
      const enemies = [];
      for (let i = 0; i < 2; i++) {
        const p = roadPoint(d.x + (i ? 160 : -170), d.z + (i ? 40 : -30), 120, 1);
        const v = c.chaser('stella', p.x, p.z, p.h, 2, 'goon', 'smg');
        v.paint('#16161a');
        enemies.push(v.driver, v.passenger);
      }
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU, p = walkPoint(d.x + Math.cos(a) * 30, d.z + Math.sin(a) * 30);
        enemies.push(c.enemy(p.x, p.z, i === 0 ? 'shotgun' : 'pistol', { blip: null }));
      }
      c.objective('Elimina gli uomini del Conte');
      await c.until(() => enemies.every((e) => !e || e.dead));
      await c.say('giada', 'Il Conte sapeva della consegna. C\'è una talpa, Nico.');
    },
  },
  {
    id: 'm5', name: 'Il Ragno', sub: 'Trova la talpa', giver: 'N', reward: 4000, needs: ['m4'], where: () => L.lizzanella,
    async run(c) {
      await c.say('nico', 'Dario "il Ragno" Fedrizzi. Vende informazioni a chi paga di più. E ha parlato col Conte.');
      const sp = roadPoint(L.lizzanella.x + 60, L.lizzanella.z + 30, 150, 1);
      const rv = c.car('toro', sp.x, sp.z, sp.h, '#3a3f45');
      const ragno = new (player.h.constructor)({ female: false, skin: '#e0ad86', hair: '#151515', shirt: '#6b4e8a', sleeve: '#6b4e8a', pants: '#20262e', shoes: '#111', scale: 0.95 }, { health: 80 });
      ragno.team = 'goon';
      ragno.ai = { state: 'incar' };
      G.humans.push(ragno);
      c.own.humans.push(ragno);
      seat(ragno, rv, 1);
      rv.blip = '#ff4b4b';
      c.objective('Raggiungi il Ragno');
      await c.until(() => {
        const p = player.vehicle ? player.vehicle.pos : player.h.pos;
        return Math.hypot(p.x - rv.pos.x, p.z - rv.pos.z) < 60;
      });
      hud.sub('Il Ragno', 'Valduga?! No no no...');
      rv.mode = 'chase';
      rv.ai = { route: null, ri: 0, routeT: 0, stuck: 0, rev: 0 };
      const way = [place('Zona industriale Rovereto Sud'), place('Borgo Sacco'), place('San Giorgio'), place('Brione'), place('Santa Maria'), place('Lizzana')];
      let wi = 0, farT = 0;
      c.objective('Ferma il Ragno');
      await c.until((dt) => {
        if (ragno.dead || rv.dead) return true;
        if (ragno.vehicle !== rv) return true;
        const w = way[wi % way.length];
        if (chaseDrive(rv, w.x, w.z, dt, { aggr: 0.95 }) < 60) wi++;
        const p = player.vehicle ? player.vehicle.pos : player.h.pos, d = Math.hypot(p.x - rv.pos.x, p.z - rv.pos.z);
        farT = d > 320 ? farT + dt : 0;
        if (farT > 12) missionFail('Il Ragno è scappato');
        return false;
      });
      rv.blip = null;
      rv.mode = 'physics';
      rv.ai = { resume: 1e9 };
      if (!ragno.dead && ragno.vehicle) {
        unseat(ragno, 1);
        ragno.ai = { state: 'flee', fx: player.h.pos.x, fz: player.h.pos.z, wait: 1e9 };
        ragno.team = 'civ';
        ragno.blip = '#ff4b4b';
        ragno.knock = () => {};
        c.objective('Il Ragno scappa a piedi: prendilo');
        await c.until(() => ragno.dead || Math.hypot(player.h.pos.x - ragno.pos.x, player.h.pos.z - ragno.pos.z) < 2);
        if (!ragno.dead) {
          G.cutscene = true;
          await c.say('ragno', 'Va bene, va bene! Il Conte vuole il quadro del Mart. Lo porta via domani notte!');
          await c.say('nico', 'Allora ce lo prendiamo prima noi. Sparisci, Dario.');
          G.cutscene = false;
          ragno.ai.wait = 0;
        }
      }
      const ph = spawnPickup('cash', (ragno.pos.x || rv.pos.x) + 1, ragno.pos.z || rv.pos.z, 0, { persist: true });
      ph.kind2 = 'phone';
      c.objective('Prendi il telefono del Ragno');
      c.target(ph.x, ph.z, '#4fc3ff', 1.5);
      await c.until(() => !pickups.includes(ph));
      c.clearTarget();
      await c.say('nico', 'Messaggi col Conte... "Mart, sala 3, il Depero. Domani notte." Bingo.');
    },
  },
  {
    id: 'm6', name: 'Colpo al Mart', sub: 'Il quadro del Conte', giver: 'G', reward: 25000, needs: ['m5'], where: () => walkPoint(L.safeGiada.x + 10, L.safeGiada.z + 6),
    async run(c) {
      const n = nicoHero(), g = giadaHero();
      await c.say('giada', 'Io apro la porta di servizio, tu mi copri. Poi prendiamo il quadro e via.');
      if (player.cur !== 'giada') switchTo('giada', true);
      // Nico ci accompagna come alleato
      n.mesh.visible = true;
      n.team = 'ally';
      n.weapon = player.inv.rifle ? 'rifle' : 'smg';
      n.ai = { state: 'combat', shootT: 1, losT: 0, los: false, follow: true, acc: 1.4 };
      n.god = false;
      n.isHero = true;
      c.ally = n;
      const back = walkPoint(L.mart.x, L.mart.z);
      const vp = roadPoint(L.safeGiada.x + 8, L.safeGiada.z, 80, 1), car = c.car('ventura', vp.x, vp.z, vp.h, '#1d1f22');
      car.owned = true;
      seat(n, car, -1);
      c.objective('Sali in auto: Nico viene con te');
      await c.until(() => player.vehicle === car);
      await c.goTo(back.x, back.z, 'Vai all\'ingresso di servizio del Mart', { r: 6 });
      if (player.vehicle) exitVehicle(true);
      if (n.vehicle) unseat(n, -1);
      G.noCrime = false;
      c.objective('Tieni premuto E vicino alla porta per forzarla');
      const guards = [];
      let k = 0, spawned = false;
      await c.until((dt) => {
        const me = player.h, d = Math.hypot(me.pos.x - back.x, me.pos.z - back.z);
        allyFollow(n, dt);
        if (d < 4 && C.action) k = Math.max(k, 0.0001);
        if (k > 0 && d < 4 && player.cur === 'giada') k += dt / 14;
        if (k > 0.15 && !spawned) {
          spawned = true;
          hud.sub('Nico', 'Guardie in arrivo! Continua, ti copro io!');
          hud.help('Premi <kbd>Z</kbd> per passare a Nico e coprire Giada, poi torna da lei.', 8);
          for (let i = 0; i < 6; i++) {
            const a = rand(0, TAU), p = walkPoint(back.x + Math.cos(a) * 35, back.z + Math.sin(a) * 35);
            guards.push(c.enemy(p.x, p.z, i % 3 === 0 ? 'smg' : 'pistol', { look: { female: false, skin: '#e6b58f', hair: '#3a271a', shirt: '#7d8794', sleeve: '#7d8794', pants: '#2d333b', shoes: '#111', scale: 1, hat: '#2d333b' } }));
          }
        }
        hud.progress(k > 0 ? k : null);
        if (g.dead || n.dead) missionFail(g.dead ? 'Giada è morta' : 'Nico è morto');
        return k >= 1;
      });
      hud.progress(null);
      if (player.cur !== 'giada') switchTo('giada', true);
      sfx.ui('check');
      const q = walkPoint(L.mart.x + 6, L.mart.z + 6);
      const pk = spawnPickup('cash', q.x, q.z, 0, { persist: true });
      pk.kind2 = 'painting';
      c.objective('Prendi il quadro');
      c.target(q.x, q.z, '#4fc3ff', 1.5);
      await c.until((dt) => (allyFollow(n, dt), !pickups.includes(pk)));
      c.clearTarget();
      raise(4, q.x, q.z);
      hud.post('mart_fan', 'Allarme al Mart nel cuore della notte, sirene ovunque. Ditemi che non è sparito il Depero 😭');
      await c.say('giada', 'Ce l\'abbiamo! Ora via di qui, e senza sirene dietro.');
      c.objective('Semina la polizia (4 distintivi!)');
      await c.until((dt) => (allyFollow(n, dt), g.dead && missionFail('Giada è morta'), W.level === 0));
      const sg = L.safeGiada;
      await c.goTo(sg.x, sg.z, 'Porta il quadro al rifugio di Borgo Sacco', { r: 5, noWanted: true });
      n.team = 'player';
      n.ai = null;
      n.god = true;
    },
  },
  {
    id: 'm7', name: 'Castel Pradaglia', sub: 'Il Conte', giver: 'N', reward: 50000, needs: ['m6'], where: () => roadPoint(-1600, 700, 300, 0),
    async run(c) {
      await c.say('nico', 'Il Conte vuole il suo quadro. Ci aspetta stanotte ai ruderi di Castel Pradaglia.');
      await c.say('giada', 'Allora ci andiamo. Ma il quadro resta con noi.');
      if (G.clock < 20 * 3600 && G.clock > 6 * 3600) {
        G.clock = 21 * 3600;
        hud.help('È calata la notte.', 3);
      }
      if (!player.inv.rifle) giveWeapon('rifle', 120);
      player.h.armor = 100;
      const t = L.pradaglia;
      await c.goTo(t.x, t.z, 'Raggiungi i ruderi di Castel Pradaglia', { r: 25 });
      const conte = c.enemy(t.x + 6, t.z + 4, 'shotgun', { look: { female: false, skin: '#f1c9a5', hair: '#d8d2c8', shirt: '#3b2a4a', sleeve: '#3b2a4a', pants: '#20192a', shoes: '#3a2215', scale: 1.0 }, health: 260 });
      conte.blip = '#ff9f1c';
      const men = [conte];
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU, p = walkPoint(t.x + Math.cos(a) * rand(15, 40), t.z + Math.sin(a) * rand(15, 40));
        men.push(c.enemy(p.x, p.z, i % 3 === 0 ? 'rifle' : i % 3 === 1 ? 'smg' : 'pistol', { health: 120 }));
      }
      G.cutscene = true;
      await c.say('conte', 'Valduga. Ti ho dato Rovereto in prestito, e tu mi rubi i quadri.');
      await c.say('nico', 'Rovereto non è tua, Conte. Non lo è mai stata.');
      G.cutscene = false;
      c.objective('Elimina il Conte e i suoi uomini');
      await c.until(() => men.every((m) => m.dead));
      G.cutscene = true;
      await c.say('giada', 'È finita. Senti? La campana.');
      await c.say('nico', 'Cento rintocchi. Rovereto, città della pace... quasi.');
      G.cutscene = false;
    },
    after() {
      setTimeout(() => hud.onCredits?.(), 4000);
    },
  },
];
export const missionList = () =>
  MISSIONS.filter((m) => !(G.flags.done || []).includes(m.id) && (m.needs || []).every((n) => (G.flags.done || []).includes(n))).map((m) => {
    const w = m.where();
    return { name: `${m.giver} · ${m.name}`, info: m.sub, x: w.x, z: w.z };
  });
hud.missionList = missionList;
let startMarkers = [];
function hideStartMarkers() {
  for (const s of startMarkers) s.m.remove(), blips.delete(s.b);
  startMarkers = [];
}
export function refreshStartMarkers() {
  hideStartMarkers();
  if (G.mission) return;
  for (const m of MISSIONS) {
    if ((G.flags.done || []).includes(m.id) || !(m.needs || []).every((n) => (G.flags.done || []).includes(n))) continue;
    if (m.auto && (G.flags.done || []).length === 0 && !G.flags.started) continue;
    const w = m.where();
    startMarkers.push({ def: m, m: marker(w.x, w.z, '#ffd54a', 1.6), b: blip(w.x, w.z, m.giver, '#ffd54a', { always: true }), x: w.x, z: w.z });
  }
  // consegne a domicilio
  if ((G.flags.done || []).includes('m1')) startMarkers.push({ pizza: true, m: marker(L.pizzeria.x, L.pizzeria.z, '#ff8c5a', 1.6), b: blip(L.pizzeria.x, L.pizzeria.z, 'P', '#ff8c5a', { near: 900 }), x: L.pizzeria.x, z: L.pizzeria.z });
  // sfida a tempo
  if ((G.flags.done || []).includes('m1')) {
    const s = raceStart();
    startMarkers.push({ race: true, m: marker(s.x, s.z, '#4fc3ff', 2.5), b: blip(s.x, s.z, '⚑', '#4fc3ff'), x: s.x, z: s.z });
  }
}
function switchTo(id, instant) {
  if (player.cur === id) return;
  const old = player.h;
  setCurrent(id);
  player.h.mesh.visible = old.mesh.visible = true;
  snapCamera();
  if (!instant) hud.big(HEROES[id].name, '', 'pass', 2);
}
function allyFollow(n, dt) {
  // l'alleato combatte da solo (npc.js); qui solo: se lontano dal giocatore, si avvicina
  if (n === player.h || n.dead || n.vehicle) return;
  const p = player.h.pos, d = Math.hypot(p.x - n.pos.x, p.z - n.pos.z);
  if (d > 14 && n.ai) n.ai.state = 'custom-follow';
  if (n.ai?.state === 'custom-follow') {
    if (d < 6) return (n.ai.state = 'combat');
    const k = 5.5 / d;
    n.move(dt, (p.x - n.pos.x) * k, (p.z - n.pos.z) * k);
    n.heading = Math.atan2(p.x - n.pos.x, p.z - n.pos.z);
  }
}

// ---------- cambio personaggio ----------
export function trySwitch() {
  if (!player.chars.giada?.unlocked || G.cutscene) return hud.help('Non puoi cambiare personaggio adesso.', 3);
  if (W.level > 0 && !G.mission) return hud.help('Non puoi cambiare personaggio mentre sei ricercato.', 3);
  const id = player.cur === 'nico' ? 'giada' : 'nico';
  const o = player.chars[id].h;
  if (G.mission && G.mission.ctx.ally !== o) return hud.help('Non puoi cambiare personaggio durante questa missione.', 3);
  const cur = player.h;
  // l'altro personaggio diventa alleato se siamo in missione
  if (G.mission?.ctx.ally === o) {
    G.mission.ctx.ally = cur;
    cur.team = 'ally';
    cur.weapon = player.weapon === 'fists' ? 'pistol' : player.weapon;
    cur.ai = { state: 'combat', shootT: 1, losT: 0, los: false, acc: 1.4 };
    o.team = 'player';
    o.ai = null;
  }
  player.h.a.aim = 0;
  setCurrent(id);
  o.mesh.visible = cur.mesh.visible = true;
  o.god = false;
  player.vehicle = o.vehicle;
  snapCamera();
  hud.big(HEROES[id].name, '', 'pass', 1.5);
  sfx.ui('blip');
}

// ---------- attività ----------
const robbed = new Map();
let robbery = null, nearPrompt = null, chopT = 0;
const tokens = [];
function initTokens() {
  const cand = M.pois.filter((p) => p.kind === 'sight' || p.kind === 'fountain' || p.kind === 'church');
  const r = rng(77);
  const picked = [];
  for (const p of cand.sort(() => r() - 0.5)) {
    if (picked.length >= 20) break;
    if (picked.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 180)) continue;
    picked.push(p);
  }
  picked.forEach((p, i) => {
    const w = walkPoint(p.x + 2.5, p.z + 2.5);
    tokens.push({ id: i, x: w.x, z: w.z });
  });
}
export function spawnTokens() {
  for (const t of tokens) if (!(G.flags.tokens || []).includes(t.id) && !pickups.some((k) => k.id === 't' + t.id)) spawnPickup('token', t.x, t.z, 100, { persist: true, id: 't' + t.id });
}
function shopMenu(title, items) {
  G.uiOpen = 'menu';
  document.exitPointerLock?.();
  const render = () =>
    menu(title, [...items.map((it) => ({ label: it.label, right: it.price ? fmtMoney(it.price) : '', disabled: it.disabled?.(), action: () => buy(it) })), { label: 'Esci', action: close }], { shop: true, back: close });
  const buy = (it) => {
    if (it.price > G.money) return hud.help('Non hai abbastanza soldi.', 2.5), sfx.ui('fail');
    G.money -= it.price || 0;
    it.buy();
    sfx.ui('cash');
    if (G.uiOpen) render();
  };
  const close = () => {
    closeMenu();
    G.uiOpen = null;
  };
  render();
}
function armeria() {
  const items = [];
  for (const id of ORDER) {
    const w = WEAPONS[id];
    if (!w.price) continue;
    if (!player.inv[id] && !w.throw) items.push({ label: w.name, price: w.price, buy: () => giveWeapon(id, w.mag * 3) });
    else items.push({ label: w.throw ? `${w.name} ×${w.ammoPack}` : `${w.name}: munizioni ×${w.ammoPack}`, price: w.ammoPrice, buy: () => giveWeapon(id, w.ammoPack) });
  }
  items.push({ label: 'Giubbotto antiproiettile', price: 750, disabled: () => player.h.armor >= 100, buy: () => (player.h.armor = 100) });
  shopMenu('Armeria Lagarina', items);
}
function bar() {
  const heal = (n) => () => (player.h.health = Math.min(100, player.h.health + n));
  shopMenu('Bar', [
    { label: 'Caffè', price: 2, buy: heal(10) },
    { label: 'Panino speck e formaggio', price: 6, buy: heal(35) },
    { label: 'Strudel di mele', price: 5, buy: heal(25) },
    { label: 'Spritz', price: 4, buy: () => ((G.drunk = 25), heal(5)()) },
  ]);
}
function pharmacy() {
  const full = () => player.h.health >= 100;
  shopMenu('Farmacia', [
    { label: 'Bende e disinfettante', price: 15, disabled: full, buy: () => (player.h.health = Math.min(100, player.h.health + 40)) },
    { label: 'Kit di pronto soccorso', price: 45, disabled: full, buy: () => (player.h.health = 100) },
    { label: 'Caramelle alla menta (passa la sbornia)', price: 3, disabled: () => !(G.drunk > 0), buy: () => (G.drunk = 0) },
  ]);
}
function carrozzeria(v) {
  shopMenu('Carrozzeria', [
    { label: 'Riparazione completa', price: 250, disabled: () => v.health >= 1000 && !v.orig, buy: () => ((v.health = 1000), (v.fire = 0), v.fix()) },
    {
      label: 'Riverniciatura (cambia colore)',
      price: 350,
      buy: () => {
        v.paint(pick(COLORS.filter((c) => c !== v.color)));
        if (W.level && !W.seen) clearWanted(), hud.help('Nuovo colore: la polizia ha perso le tue tracce.', 4);
      },
    },
    { label: 'Motore elaborato (+22% potenza)', price: 1500, disabled: () => !!v.tune?.engine || v.m.police, buy: () => (v.tune = { ...v.tune, engine: 1 }) },
    { label: 'Blindatura (danni quasi dimezzati)', price: 2500, disabled: () => !!v.tune?.armor || v.m.police, buy: () => (v.tune = { ...v.tune, armor: 1 }) },
  ]);
}
function chopShop(v) {
  if (G.time < chopT) return hud.help('Bepi: "Calma, una alla volta. Torna tra un po\'."', 3);
  const list = bepiList() || [], wanted = list.find((x) => x.k === v.key && !x.done);
  const val = Math.round(((v.m.price || 500) * clamp(v.health / 1000, 0.2, 1) * (wanted ? 2.5 : 1)) / 10) * 10;
  shopMenu('Sfasciacarrozze di Bepi', [
    {
      label: `Vendi ${v.m.name}${wanted ? ' (sulla lista!)' : ''}`,
      price: 0,
      buy: () => {
        G.money += val;
        G.stats.chop = (G.stats.chop || 0) + 1;
        hud.help(`Bepi ti dà ${fmtMoney(val)}.`, 3);
        if (wanted) {
          wanted.done = true;
          if (list.every((x) => x.done)) (G.money += 2000), hud.big('Lista completa', 'Bepi aggiunge € 2.000 e prepara una lista nuova', 'pass', 5);
        }
        exitVehicle(true);
        removeVehicle(v);
        chopT = G.time + 90;
        closeMenu();
        G.uiOpen = null;
      },
    },
  ]);
  hud.help(`Bepi offre ${fmtMoney(val)} per questa auto.${wanted ? ' È sulla sua lista: paga il doppio e mezzo.' : ''} La lista è nel telefono.`, 4);
}
// negozio di vestiti: cambiare abito fa perdere le tracce se la polizia non ti vede
const OUTFITS = {
  nico: [
    ['Felpa grigia', { shirt: '#4a5058', sleeve: '#4a5058', pants: '#27344d', shoes: '#e8e8e8' }],
    ['Giacca di pelle', { shirt: '#2a1f1a', sleeve: '#2a1f1a', pants: '#1d2433', shoes: '#1b1b1b' }],
    ['Tuta verde', { shirt: '#2f5d50', sleeve: '#2f5d50', pants: '#2f5d50', shoes: '#ececec' }],
    ['Camicia bianca', { shirt: '#e9e5dd', sleeve: '#e9e5dd', pants: '#3a3a3a', shoes: '#5a3a24' }],
    ['Maglietta e jeans', { shirt: '#b9533a', sleeve: '#e0ad86', pants: '#2b3a55', shoes: '#ececec' }],
  ],
  giada: [
    ['Rosso', { shirt: '#9d2b2b', sleeve: '#9d2b2b', pants: '#1c1c22', shoes: '#1b1b1b' }],
    ['Tutto nero', { shirt: '#151515', sleeve: '#151515', pants: '#151515', shoes: '#151515' }],
    ['Giacca di jeans', { shirt: '#5a7fa8', sleeve: '#5a7fa8', pants: '#2b3a55', shoes: '#ececec' }],
    ['Verde oliva', { shirt: '#6b7a3a', sleeve: '#6b7a3a', pants: '#3a3a3a', shoes: '#5a3a24' }],
    ['Top giallo', { shirt: '#d9a13b', sleeve: '#eec09c', pants: '#20262e', shoes: '#9b2d2d' }],
  ],
};
function wear(id, k) {
  const o = OUTFITS[id][k], h = player.chars[id]?.h;
  if (!o || !h) return;
  h.recolor({ ...HEROES[id].look, ...o[1] });
  G.flags.outfit = { ...(G.flags.outfit || {}), [id]: k };
}
function clothes() {
  const id = player.cur;
  shopMenu('Negozio di vestiti', OUTFITS[id].map(([name], k) => ({
    label: name + ((G.flags.outfit?.[id] || 0) === k ? ' (indossato)' : ''),
    price: 120,
    disabled: () => (G.flags.outfit?.[id] || 0) === k,
    buy: () => {
      wear(id, k);
      if (W.level && !W.seen) clearWanted(), hud.help('Abito nuovo: la polizia non ti riconosce più.', 4);
    },
  })));
}
// evento casuale: scippo per strada
let thief = null, thiefT = 150;
function thiefEvent(dt) {
  if (thief) {
    const t = thief, p = player.h.pos, d = Math.hypot(t.pos.x - p.x, t.pos.z - p.z);
    if (t.removed || d > 170) {
      if (!t.removed) t.blip = null;
      thief = null;
      return hud.help('Lo scippatore è sparito.', 3);
    }
    if (t.dead || t.a.fall > 0.5) {
      t.setProp('');
      t.blip = null;
      t.ai.thief = false;
      spawnPickup('cash', t.pos.x + 0.6, t.pos.z, Math.round(rand(150, 420) / 10) * 10);
      hud.help('Hai fermato lo scippatore: prendi la borsa!', 4);
      thief = null;
    }
    return;
  }
  thiefT -= dt;
  if (thiefT > 0 || G.mission || W.level || player.vehicle || player.h.dead) return;
  thiefT = rand(160, 320);
  // una vittima a portata di vista
  const p = player.h.pos, v = G.humans.find((h) => h.team === 'civ' && !h.vehicle && !h.dead && h.ai?.state === 'walk' && Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < 45 && Math.hypot(h.pos.x - p.x, h.pos.z - p.z) > 15);
  if (!v) return;
  thief = spawnThief(v.pos.x + 1, v.pos.z + 1);
  v.ai.state = 'cower';
  v.ai.wait = 4;
  hud.sub('Passante', pick(['Al ladro! Al ladro! La mia borsa!', 'Fermatelo! Mi ha preso la borsa!', 'Aiuto! Uno scippatore!']));
  hud.help('<b>Scippo!</b> Insegui il ladro (puntino rosso) e mettilo a terra.', 5);
}
function safehouse(id) {
  shopMenu('Rifugio', [
    {
      label: 'Dormi (6 ore) e salva',
      price: 0,
      buy: () => {
        G.clock = (G.clock + 6 * 3600) % 86400;
        player.h.health = 100;
        save();
        closeMenu();
        G.uiOpen = null;
      },
    },
    { label: 'Salva', price: 0, buy: () => save() },
  ]);
}
function activities(dt) {
  if (G.state !== 'play' || !L) return;
  const p = player.vehicle ? player.vehicle.pos : player.h.pos;
  nearPrompt = null;
  // inizio missioni / sfida
  if (!G.mission && !player.h.dead) {
    for (const s of startMarkers) {
      if (Math.hypot(p.x - s.x, p.z - s.z) < (player.vehicle ? 4.5 : 2.2)) {
        if (s.race) {
          nearPrompt = { text: 'Premi <kbd>E</kbd> per la sfida a tempo <b>Giro del Leno</b>', act: () => race() };
          break;
        }
        if (s.pizza) {
          nearPrompt = W.level ? { text: 'Semina la polizia prima di lavorare.' } : { text: 'Premi <kbd>E</kbd> per le <b>consegne a domicilio</b> della Pizzeria Leno', act: () => delivery() };
          break;
        }
        if (W.level > 0) {
          nearPrompt = { text: 'Semina la polizia prima di iniziare una missione.' };
          break;
        }
        runMission(s.def);
        return;
      }
    }
  }
  // rapina in corso
  if (robbery) {
    const d = Math.hypot(player.h.pos.x - robbery.x, player.h.pos.z - robbery.z);
    if (d > 8 || player.vehicle || player.h.dead) {
      hud.progress(null);
      hud.help('Rapina interrotta.', 2);
      robbery = null;
    } else {
      if (player.aiming) robbery.k += dt / 8;
      hud.progress(robbery.k);
      if (robbery.k >= 1) {
        const cash = Math.round(rand(250, 900) / 10) * 10;
        G.money += cash;
        G.stats.robberies++;
        robbed.set(robbery.key, G.time + 600);
        sfx.ui('cash');
        hud.help(`Incasso: ${fmtMoney(cash)}. Ora sparisci!`, 4);
        raise(2, robbery.x, robbery.z);
        hud.post(pick(['vallagarina_news', 'rovereto_live', 'sentinella_rov']), pick(['Ennesima rapina in un negozio, la polizia cerca un individuo armato.', 'Hanno appena rapinato il negozio sotto casa?!', 'Sirene in centro, pare una rapina. State attenti.']));
        hud.progress(null);
        robbery = null;
      }
    }
    return;
  }
  if (!G.uiOpen) thiefEvent(dt);
  if (player.h.dead || G.uiOpen || G.mission) return;
  const near = (x, z, r) => Math.hypot(p.x - x, p.z - z) < r;
  if (!player.vehicle) {
    for (const s of M.pois) {
      if (Math.abs(s.x - p.x) > 4 || Math.abs(s.z - p.z) > 4) continue;
      if (s.kind === 'store' && near(s.x, s.z, 3.5)) {
        const key = s.x + ',' + s.z;
        if ((robbed.get(key) || 0) > G.time) nearPrompt = { text: 'Il negozio è chiuso dopo la rapina.' };
        else if (player.weapon === 'fists' || WEAPONS[player.weapon].throw) nearPrompt = { text: 'Negozio. Con un\'arma in mano potresti... <b>rapinarlo</b>.' };
        else nearPrompt = { text: 'Premi <kbd>E</kbd> per rapinare il negozio (poi tieni la mira)', act: () => ((robbery = { x: s.x, z: s.z, k: 0, key }), hud.help('Tieni la mira sul cassiere (tasto destro)!', 3)) };
      } else if (s.kind === 'bar' && near(s.x, s.z, 3)) nearPrompt = { text: 'Premi <kbd>E</kbd> per entrare al bar', act: bar };
      else if (s.kind === 'fashion' && near(s.x, s.z, 3)) nearPrompt = { text: 'Premi <kbd>E</kbd> per il negozio di vestiti', act: clothes };
      else if (s.kind === 'pharmacy' && near(s.x, s.z, 3)) nearPrompt = { text: 'Premi <kbd>E</kbd> per entrare in farmacia', act: pharmacy };
    }
    if (near(L.armeria.x, L.armeria.z, 3)) nearPrompt = { text: 'Premi <kbd>E</kbd> per entrare all\'Armeria Lagarina', act: armeria };
    for (const [id, sh] of [['nico', L.safeNico], ['giada', L.safeGiada]]) if (near(sh.x, sh.z, 3) && player.cur === id) nearPrompt = { text: 'Premi <kbd>E</kbd> per usare il rifugio (dormi/salva)', act: () => safehouse(id) };
  } else {
    const v = player.vehicle;
    for (const g of L.carrozzerie) if (near(g.x, g.z, 9)) nearPrompt = { text: 'Premi <kbd>E</kbd> per la carrozzeria (riparare / riverniciare)', act: () => carrozzeria(v) };
    if (near(L.bepi.x, L.bepi.z, 10) && (G.flags.done || []).includes('m2') && !v.isMission) nearPrompt = { text: 'Premi <kbd>E</kbd> per vendere l\'auto a Bepi', act: () => chopShop(v) };
    if (v.m.taxi && !W.level && v.speed < 2) nearPrompt ||= { text: 'Premi <kbd>E</kbd> per lavorare come <b>tassista</b>', act: taxiJob };
    if (v.m.police && !W.level && !v.isMission) {
      if (v.siren) return vigilante();
      if (v.speed < 2) nearPrompt ||= { text: 'Accendi la sirena (<kbd>E</kbd>) per iniziare la <b>pattuglia</b>' };
    }
  }
  if (nearPrompt) {
    hud.help(nearPrompt.text, 0.3);
    if (nearPrompt.act && C.action) nearPrompt.act();
  }
  if (G.drunk > 0) G.drunk -= dt;
}
// ---------- sfida a tempo ----------
function raceStart() {
  return roadPoint(LM.rosmini.x + 40, LM.rosmini.z + 120, 200, 0);
}
async function race() {
  if (!player.vehicle) return hud.help('Ti serve un veicolo per la sfida.', 3);
  const def = {
    id: 'race', name: 'Giro del Leno', sub: 'Sfida a tempo', side: true,
    async run(c) {
      const s = raceStart(), way = [s, place('Santa Maria'), place('Lizzanella'), place('Borgo Sacco'), L.stazione, s];
      const cps = [];
      for (let i = 1; i < way.length; i++) {
        const a = nearestNode(way[i - 1].x, way[i - 1].z), b = nearestNode(way[i].x, way[i].z), path = findPath(a, b);
        if (!path) continue;
        const line = pathLine(path);
        let acc = 0;
        for (let k = 1; k < line.length; k++) {
          acc += Math.hypot(line[k].x - line[k - 1].x, line[k].z - line[k - 1].z);
          if (acc > 260) (cps.push(line[k]), (acc = 0));
        }
      }
      cps.push(s);
      let left = Math.round(cps.length * 15);
      const best = G.flags.raceBest;
      hud.help(`Passa tutti i ${cps.length} checkpoint. ${best ? 'Record: ' + best.toFixed(1) + ' s' : ''}`, 5);
      const t0 = G.time;
      for (let i = 0; i < cps.length; i++) {
        const cp = cps[i];
        c.objective(`Checkpoint ${i + 1} / ${cps.length}`);
        c.target(cp.x, cp.z, '#4fc3ff', 6, '⚑');
        await c.until((dt) => {
          left -= dt;
          hud.timer(Math.max(0, left));
          if (left <= 0) missionFail('Tempo scaduto');
          if (!player.vehicle) missionFail('Sei sceso dal veicolo');
          const p = player.vehicle.pos;
          return Math.hypot(p.x - cp.x, p.z - cp.z) < 10;
        });
        sfx.ui('check');
      }
      const t = G.time - t0;
      if (!best || t < best) G.flags.raceBest = t;
      def.reward = !best || t < best ? 800 : 300;
      hud.help(`Tempo: ${t.toFixed(1)} s ${!best || t < best ? '— nuovo record!' : ''}`, 6);
    },
  };
  runMission(def);
}

// ---------- consegne a domicilio (scooter) ----------
function deliveryPoint(fx, fz, used, dMin = 250, dMax = 850) {
  const cand = buildings.filter((b) => b.type <= 3 && b.area > 60 && b.area < 1500);
  for (let k = 0; k < 40; k++) {
    const b = pick(cand), d = Math.hypot(b.cx - fx, b.cz - fz);
    if (d < dMin || d > dMax || used.some((u) => Math.hypot(u.x - b.cx, u.z - b.cz) < 150)) continue;
    const rp = roadPoint(b.cx, b.cz, 60, 1, 0.8);
    if (!rp.e || Math.hypot(rp.x - b.cx, rp.z - b.cz) > 60) continue;
    return { x: rp.x, z: rp.z };
  }
  return roadPoint(fx + rand(-500, 500), fz + rand(-500, 500), 200, 1);
}
function delivery() {
  const N = 5;
  const def = {
    id: 'pizza', name: 'Consegne a domicilio', sub: 'Pizzeria Leno', side: true,
    async run(c) {
      let bike = player.vehicle?.m.bike ? player.vehicle : null;
      if (!bike) {
        const rp = roadPoint(L.pizzeria.x, L.pizzeria.z, 80, 1);
        bike = c.car('lampo', rp.x, rp.z, rp.h, '#c8102e');
        bike.owned = true;
        bike.blip = '#4fc3ff';
        c.objective('Sali sullo scooter della pizzeria');
        await c.until(() => (bike.dead && missionFail('Lo scooter è distrutto'), player.vehicle === bike));
        bike.blip = null;
      }
      hud.help(`${N} pizze da consegnare. Più arrivi in fretta, più è alta la mancia. Non scendere dallo scooter.`, 6);
      const used = [];
      let off = 0;
      for (let i = 0; i < N; i++) {
        const p0 = bike.pos, d = deliveryPoint(p0.x, p0.z, used);
        used.push(d);
        let left = Math.round(22 + Math.hypot(d.x - p0.x, d.z - p0.z) / 7.5);
        c.objective(`Consegna ${i + 1} di ${N}`);
        c.target(d.x, d.z, '#ff8c5a', 3, 'P');
        await c.until((dt) => {
          left -= dt;
          hud.timer(Math.max(0, left));
          if (left <= 0) missionFail('La pizza è arrivata fredda');
          if (bike.dead) missionFail('Lo scooter è distrutto');
          off = player.vehicle === bike ? 0 : off + dt;
          if (off > 25) missionFail('Hai abbandonato lo scooter');
          if (off > 0.5) c.objective('Torna sullo scooter');
          else c.objective(`Consegna ${i + 1} di ${N}`);
          return player.vehicle === bike && Math.hypot(bike.pos.x - d.x, bike.pos.z - d.z) < 6 && bike.speed < 6;
        });
        const tip = Math.round(Math.max(0, left) * 1.2);
        G.stats.pizzas = (G.stats.pizzas || 0) + 1;
        G.money += 35 + tip;
        sfx.ui('cash');
        hud.help(`Consegnata! ${fmtMoney(35)} + mancia ${fmtMoney(tip)}`, 3);
      }
      hud.timer(null);
      def.reward = 250;
      hud.post('pizzeria_leno', `Grazie a tutti per gli ordini di stasera! Il nostro fattorino è un fulmine ⚡🍕`);
    },
  };
  runMission(def);
}

// ---------- taxi: corse a pagamento finché si resta al volante ----------
function taxiJob() {
  const def = {
    id: 'taxi', name: 'Taxi', sub: 'Porta i clienti a destinazione', side: true,
    async run(c) {
      const car = player.vehicle;
      let total = 0, n = 0;
      hud.help('Accosta vicino al cliente (puntino giallo) e fermati. Scendi dal taxi per smettere.', 6);
      const off = () => player.vehicle !== car;
      for (;;) {
        // cliente sul marciapiede, a qualche isolato
        const p = car.pos, a = rand(0, TAU), rp = roadPoint(p.x + Math.sin(a) * 170, p.z + Math.cos(a) * 170, 150, 1, 1.6);
        const w = walkPoint(rp.x, rp.z), fare = spawnFare(w.x, w.z);
        c.own.humans.push(fare);
        fare.blip = '#ffd54a';
        c.objective('Raggiungi il cliente');
        c.target(w.x, w.z, '#ffd54a', 2.5);
        let quit = false;
        await c.until(() => {
          if (car.dead) missionFail('Il taxi è distrutto');
          if (off()) return (quit = true);
          fare.heading = Math.atan2(car.pos.x - fare.pos.x, car.pos.z - fare.pos.z);
          return fare.dead || (Math.hypot(car.pos.x - fare.pos.x, car.pos.z - fare.pos.z) < 7 && car.speed < 1.5);
        });
        fare.blip = null;
        c.clearTarget();
        if (quit) break;
        if (fare.dead) continue;
        if (car.passenger) unseat(car.passenger, -1);
        seat(fare, car, -1);
        sfx.door(car.pos.x, car.pos.y + 1, car.pos.z);
        const d = deliveryPoint(car.pos.x, car.pos.z, [], 350, 1300), dist = Math.hypot(d.x - car.pos.x, d.z - car.pos.z);
        hud.sub('Cliente', pick(['Buonasera! Mi porta qui vicino?', 'Ho fretta, vada pure.', 'Salve, le do l\'indirizzo.', 'Piano con le curve, per favore.']));
        let left = Math.round(30 + dist / 8), h0 = car.health;
        c.objective('Porta il cliente a destinazione');
        c.target(d.x, d.z, '#ffd54a', 4);
        let late = false;
        await c.until((dt) => {
          if (car.dead) missionFail('Il taxi è distrutto');
          if (off()) return (quit = true);
          left -= dt;
          hud.timer(Math.max(0, left));
          if (left <= 0) return (late = true);
          return Math.hypot(car.pos.x - d.x, car.pos.z - d.z) < 8 && car.speed < 1.5;
        });
        hud.timer(null);
        c.clearTarget();
        if (fare.vehicle === car) unseat(fare, -1);
        // il cliente se ne va a piedi come un passante qualsiasi
        fare.isMission = false;
        fare.team = 'civ';
        fare.ai = { state: 'walk', speed: 1.3, wait: 0, fear: 0, t: Math.random() };
        c.own.humans.splice(c.own.humans.indexOf(fare), 1);
        if (quit) break;
        if (late) {
          hud.help('Il cliente è sceso: troppo tardi, niente corsa.', 3);
          continue;
        }
        const pay = Math.round(8 + dist / 25 + Math.max(0, left) * 0.4 - (h0 - car.health) / 20);
        total += Math.max(5, pay);
        G.money += Math.max(5, pay);
        G.stats.fares = (G.stats.fares || 0) + 1;
        n++;
        sfx.ui('cash');
        hud.help(`Corsa: ${fmtMoney(Math.max(5, pay))}`, 3);
        if (n % 5 === 0) (G.money += 300), hud.help(`${n} corse di fila: bonus ${fmtMoney(300)}`, 4);
      }
      hud.help(`Turno finito: ${n} corse, ${fmtMoney(total)}.`, 4);
    },
  };
  runMission(def);
}

// ---------- pattuglia: in volante con la sirena accesa si fermano i sospetti, livello dopo livello ----------
function vigilante() {
  const def = {
    id: 'vigil', name: 'Pattuglia', sub: 'Ferma i sospetti in fuga', side: true,
    async run(c) {
      const car = player.vehicle;
      let lvl = 1, total = 0;
      hud.help('Spegni la sirena (<kbd>E</kbd>) per chiudere la pattuglia.', 5);
      for (;;) {
        const p = car.pos, a = rand(0, TAU), sp = roadPoint(p.x + Math.sin(a) * 260, p.z + Math.cos(a) * 260, 200, 1);
        const v = c.chaser(pick(['stella', 'pantera', 'brezza', 'furia', 'ventura']), sp.x, sp.z, sp.h, lvl >= 3 ? 2 : 1, 'goon', lvl >= 4 ? 'smg' : 'pistol');
        v.paint(pick(COLORS));
        v.ai.flee = true;
        v.blip = '#ff4b4b';
        const crew = [v.driver, v.passenger].filter(Boolean);
        hud.sub('Centrale', pick(['Auto sospetta in fuga nella tua zona, intercettala.', 'Segnalato un furto, il veicolo è in fuga. Fermalo.', 'Pattuglia, abbiamo un fuggitivo armato. Procedi.']));
        c.objective(`Ferma il sospetto (livello ${lvl})`);
        let farT = 0, off = 0, quit = false;
        await c.until((dt) => {
          if (!car.siren && player.vehicle === car) return (quit = true);
          off = player.vehicle === car ? 0 : off + dt;
          if (off > 60 || car.dead) missionFail('Hai abbandonato la volante');
          const pp = player.vehicle ? player.vehicle.pos : player.h.pos, d = Math.hypot(pp.x - v.pos.x, pp.z - v.pos.z);
          farT = d > 380 && !v.dead ? farT + dt : 0;
          if (farT > 15) missionFail('Il sospetto è scappato');
          if (!v.ai.flee) v.blip = null;
          return crew.every((h) => h.dead) || v.dead;
        });
        v.blip = null;
        if (quit) break;
        const pay = 100 * lvl;
        total += pay;
        G.money += pay;
        sfx.ui('cash');
        hud.help(`Sospetto fermato: ${fmtMoney(pay)}`, 3);
        if (lvl === 10) G.money += 2500, hud.big('Pattuglia', 'Livello 10: premio di € 2.500', 'pass', 5);
        lvl++;
        await c.wait(2);
      }
      hud.help(`Pattuglia chiusa: hai guadagnato ${fmtMoney(total)}.`, 4);
    },
  };
  runMission(def);
}

// ---------- lista di Bepi: modelli su ordinazione, pagati il doppio e mezzo ----------
const BEPI_POOL = ['pantera', 'brezza', 'stella', 'ventura', 'furia', 'toro', 'mulo', 'lampo'];
function bepiList() {
  if (!(G.flags.done || []).includes('m2')) return null;
  if (!G.flags.bepi || G.flags.bepi.every((x) => x.done)) {
    const pool = BEPI_POOL.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    G.flags.bepi = pool.map((k) => ({ k, done: false }));
  }
  return G.flags.bepi;
}
hud.bepiList = () => (bepiList() || []).map((x) => ({ name: MODELS[x.k].name, done: x.done }));

// ---------- morte e arresto ----------
export function onPlayerDeath() {
  missionFail('Sei morto');
  sfx.ui('death');
  hud.big('Sei morto', 'Rovereto non perdona', 'dead', 4);
  G.slowmo = 2.5;
  setTimeout(() => respawn('hospital'), 4200);
}
export function onBusted() {
  missionFail('Sei stato arrestato');
  sfx.ui('fail');
  hud.big('Arrestato', 'Tutti i colpi in canna, sequestrati', 'busted', 4);
  G.cutscene = true;
  setTimeout(() => respawn('police'), 3500);
}
function respawn(kind) {
  hud.fade(true);
  setTimeout(() => {
    clearWanted();
    cleanupAll();
    const h = player.h;
    if (player.vehicle) exitVehicle(true);
    h.dead = false;
    h.health = 100;
    h.a.fall = 0;
    h.fallT = 0;
    h.vel.set(0, 0, 0);
    const fee = Math.min(Math.round(G.money * 0.1), kind === 'hospital' ? 1500 : 2000);
    G.money -= fee;
    if (kind === 'police') for (const id of ORDER) if (player.inv[id] && id !== 'fists') player.inv[id].ammo = Math.floor(player.inv[id].ammo / 2);
    const p = kind === 'hospital' ? L.ospedale : L.polizia;
    teleport(p.x, p.z, 0);
    equip(player.weapon);
    G.cutscene = false;
    G.clock = (G.clock + 3 * 3600) % 86400;
    hud.help(kind === 'hospital' ? `Spese ospedaliere: ${fmtMoney(fee)}` : `Spese legali: ${fmtMoney(fee)}. Metà delle munizioni sequestrate.`, 5);
    spawnTokens();
    hud.fade(false);
    refreshStartMarkers();
  }, 700);
}

// ---------- salvataggio ----------
const KEY = 'malapace-save-v1';
export const hasSave = () => {
  try {
    return !!localStorage.getItem(KEY);
  } catch {
    return false;
  }
};
export function save(silent) {
  if (G.mission && G.mission.def.id !== 'race') return hud.help('Non puoi salvare durante una missione.', 3);
  const pos = (id) => {
    const c = player.chars[id], h = c.h, v = h.vehicle;
    return { x: (v || h).pos.x, z: (v || h).pos.z, h: v ? v.h : h.heading };
  };
  const lc = player.chars[player.cur].lastCar;
  const car = lc && !lc.dead && !lc.removed && !lc.m.police ? { key: lc.key, color: lc.color, x: lc.pos.x, z: lc.pos.z, h: lc.h, cur: player.cur, inside: player.vehicle === lc, tune: lc.tune || null } : null;
  const data = { v: 1, money: G.money, flags: G.flags, stats: G.stats, inv: player.inv, cur: player.cur, clock: G.clock, weather: weather.name, nico: pos('nico'), giada: pos('giada'), armor: player.h.armor, car };
  try {
    localStorage.setItem(KEY, JSON.stringify(data, (k, v) => (v === Infinity ? 'INF' : v)));
    if (!silent) hud.help('Partita salvata.', 2.5);
  } catch {
    hud.help('Impossibile salvare (memoria del browser piena o disattivata).', 4);
  }
}
export function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY), (k, v) => (v === 'INF' ? Infinity : v));
  } catch {
    return null;
  }
}
hud.onSave = () => save();
hud.weatherName = () => ({ sereno: 'Sereno', nuvoloso: 'Nuvoloso', pioggia: 'Pioggia', nebbia: 'Nebbia', temporale: 'Temporale', neve: 'Neve' })[weather.name];

// ---------- avvio partita ----------
export function startGame(data) {
  initPlaces();
  initTokens();
  G.flags = data?.flags || {};
  G.stats = data?.stats || { kills: 0, robberies: 0, cars: 0, distance: 0 };
  G.money = data?.money ?? 350;
  G.clock = data?.clock ?? 9.5 * 3600;
  if (data?.weather) setWeather(data.weather);
  if (data?.inv) Object.assign(player.inv, data.inv);
  const ns = data?.nico || { x: L.stazione.x, z: L.stazione.z, h: 0 }, gs = data?.giada || { x: L.safeGiada.x, z: L.safeGiada.z, h: 0 };
  const n = player.chars.nico?.h, g = player.chars.giada?.h;
  for (const [h, s] of [[n, ns], [g, gs]]) {
    const w = walkPoint(s.x, s.z);
    h.pos.set(w.x, groundAt(w.x, w.z), w.z);
    h.heading = s.h;
    h.place();
  }
  player.chars.giada.unlocked = (G.flags.done || []).includes('m1');
  n.mesh.visible = true;
  g.mesh.visible = player.chars.giada.unlocked || !data;
  setCurrent(data?.cur || 'nico');
  if (data?.armor) player.h.armor = data.armor;
  teleport(player.h.pos.x, player.h.pos.z, player.h.heading);
  // auto personale salvata
  const sc = data?.car;
  if (sc && MODELS[sc.key] && player.chars[sc.cur]) {
    const v = new Vehicle(sc.key, sc.color, sc.x, sc.z, sc.h);
    v.mode = 'parked';
    v.owned = v.keep = true;
    v.tune = sc.tune || undefined;
    player.chars[sc.cur].lastCar = v;
    if (sc.inside && sc.cur === player.cur) enterVehicle(v, true);
  }
  // icone fisse sulla mappa
  blip(L.armeria.x, L.armeria.z, '⌖', '#ff8c5a', { near: 900 });
  blip(L.ospedale.x, L.ospedale.z, '✚', '#9be36d', { near: 700 });
  blip(L.polizia.x, L.polizia.z, '★', '#6fa8ff', { near: 600 });
  blip(L.safeNico.x, L.safeNico.z, '⌂', '#c9a0ff', { always: true });
  blip(L.safeGiada.x, L.safeGiada.z, '⌂', '#ff8fb0', { always: true });
  for (const c of L.carrozzerie) blip(c.x, c.z, '✎', '#e6e6e6', { near: 700 });
  blip(L.bepi.x, L.bepi.z, 'B', '#c9b27a', { always: true });
  for (const s of M.pois) if (s.kind === 'store') blip(s.x, s.z, '$', '#7fd4ff', { near: 220 });
  for (const s of M.pois) if (s.kind === 'bar') blip(s.x, s.z, '☕', '#d9b38c', { near: 120 });
  for (const s of M.pois) if (s.kind === 'fashion') blip(s.x, s.z, 'V', '#f0a6d8', { near: 120 });
  for (const s of M.pois) if (s.kind === 'pharmacy') blip(s.x, s.z, '+', '#5fd39a', { near: 250 });
  for (const id of ['nico', 'giada']) if (G.flags.outfit?.[id]) wear(id, G.flags.outfit[id]);
  spawnTokens();
  refreshStartMarkers();
  if (!data) {
    G.flags.started = true;
    runMission(MISSIONS[0]);
  }
}
// pickup speciali (gettoni, telefono, quadro)
G.onPickup = (k) => {
  const h = player.h;
  if (k.kind === 'cash') {
    if (k.kind2) return true;
    G.money += k.value;
    sfx.ui('cash');
  } else if (k.kind === 'token') {
    G.flags.tokens = [...(G.flags.tokens || []), +k.id.slice(1)];
    G.money += 100;
    sfx.ui('pass');
    const n = G.flags.tokens.length;
    hud.help(`Gettone telefonico ${n}/20 trovato! (+ € 100)`, 4);
    if (n === 20) (G.money += 5000), giveWeapon('rifle', 90), hud.big('Collezione completa', 'Tutti i 20 gettoni: + € 5.000 e un regalo', 'pass', 5);
  } else if (k.kind === 'ammo') {
    const w = WEAPONS[k.value] ? k.value : 'pistol';
    if (!player.inv[w]) giveWeapon(w, WEAPONS[w].mag);
    else giveWeapon(w, Math.ceil(WEAPONS[w].mag / 2));
    sfx.ui('blip');
  } else if (k.kind === 'health') {
    if (h.health >= 100) return false;
    h.health = Math.min(100, h.health + 50);
  } else if (k.kind === 'armor') h.armor = 100;
  return true;
};
G.onBusted = onBusted;
export { MISSIONS, L };
