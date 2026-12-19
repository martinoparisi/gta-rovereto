// Avvio: qualità, costruzione del mondo, menu del titolo, ciclo di gioco, pausa, impostazioni, culling.
import * as THREE from 'three';
import { G } from './g.js';
import { M } from './data.js';
import { clamp } from './util.js';
import { buildTerrain, updateWater, heightAt, snowU } from './terrain.js';
import { buildCity, flushChunks, setNightWindows, chunkMeshes } from './city.js';
import { buildRoads, updateRoads } from './roads.js';
import { initTrains, updateTrains } from './train.js';
import { buildNature, vegChunks } from './nature.js';
import { buildLandmarks, updateLandmarks } from './landmarks.js';
import { initSky, updateSky, weather, setWeather } from './sky.js';
import { initFx, updateFx } from './fx.js';
import { initInput, pollInput, endFrame, C, lockPointer, isLocked } from './input.js';
import { initAudio, updateAudio, setVolumes, sfx } from './audio.js';
import { updateVehicleLights, Vehicle } from './vehicle.js';
import { updateWeapons } from './weapons.js';
import { updateNPC, W, raise, clearWanted, spawnEnemy } from './npc.js';
import { player, makeHero, updatePlayer, snapCamera, teleport, enterVehicle } from './player.js';
import { initHud, updateHud, hud, menu, closeMenu, menuInput, openMap, mapKeys, openPhone, phoneInput } from './hud.js';
import { startGame, updateMissions, hasSave, load, save, onPlayerDeath, trySwitch, runMission, MISSIONS, refreshStartMarkers, L } from './missions.js';

const PRESETS = [
  { name: 'Bassa', shadows: 0, pixelRatio: 0.8, antialias: false, peds: 16, cars: 12, parked: 6, trees: 0.55, viewDist: 1500, lodDist: 280, landuseRes: 1024, facadeRes: 512 },
  { name: 'Media', shadows: 1024, pixelRatio: 1, antialias: true, peds: 26, cars: 18, parked: 10, trees: 0.8, viewDist: 2000, lodDist: 380, landuseRes: 2048, facadeRes: 1024 },
  { name: 'Alta', shadows: 2048, pixelRatio: 1.5, antialias: true, peds: 36, cars: 24, parked: 14, trees: 1, viewDist: 2700, lodDist: 480, landuseRes: 2048, facadeRes: 1024 },
];
const SKEY = 'malapace-settings';
try {
  Object.assign(G.settings, JSON.parse(localStorage.getItem(SKEY) || '{}'));
} catch {}
const saveSettings = () => {
  try {
    localStorage.setItem(SKEY, JSON.stringify(G.settings));
  } catch {}
};
const $ = (id) => document.getElementById(id);
const step = (msg, k) => {
  $('loading').querySelector('.msg').textContent = msg;
  $('loading').querySelector('.bar div').style.width = k * 100 + '%';
  return new Promise((r) => setTimeout(r, 0));
};

async function boot() {
  const q = { ...PRESETS[clamp(G.settings.quality, 0, 2)] };
  G.quality = q;
  const renderer = new THREE.WebGLRenderer({ antialias: q.antialias, powerPreference: 'high-performance' });
  renderer.domElement.id = 'game';
  document.body.prepend(renderer.domElement);
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = q.shadows > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.25, 9000);
  Object.assign(G, { renderer, scene, camera });
  await step('Terreno e fiumi', 0.08);
  buildTerrain(scene, q);
  await step('Edifici', 0.28);
  buildCity(scene, q);
  await step('Strade, ponti e ferrovia', 0.5);
  buildRoads(scene, q);
  initTrains(scene);
  await step('Monumenti', 0.62);
  buildLandmarks(scene);
  flushChunks(scene, q.shadows > 0);
  await step('Alberi e vigneti', 0.75);
  buildNature(scene, q);
  await step('Cielo e luci', 0.9);
  initSky(scene, renderer, q);
  initFx();
  initHud();
  initInput(renderer.domElement);
  // i due protagonisti
  const st = M.landmarks.stazione;
  makeHero('nico', st.x, st.z);
  makeHero('giada', st.x + 3, st.z);
  player.chars.nico.h.mesh.visible = player.chars.giada.h.mesh.visible = false;
  player.h = player.chars.nico.h;
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  });
  renderer.domElement.addEventListener('click', () => {
    if (G.state === 'play' && !G.uiOpen) lockPointer();
  });
  document.addEventListener('pointerlockchange', () => {
    if (!isLocked() && G.state === 'play' && !G.uiOpen && !window.__test) pauseMenu();
  });
  await step('Preparazione', 0.97);
  renderer.compile(scene, camera);
  $('loading').remove();
  hooks();
  titleMenu();
  requestAnimationFrame(loop);
  window.__ready = true;
  window.G = G;
  // maniglia per i test automatici e il debug da console
  window.__dbg = { W, raise, clearWanted, spawnEnemy, player, runMission, MISSIONS, refreshStartMarkers, teleport, setWeather, weather, snowU, Vehicle, enterVehicle, M, get L() { return L; } };
}

// ---------- eventi di gioco → HUD/audio ----------
const HANDLES = ['rovereto_live', 'vallagarina_news', 'lizzana_crew', 'zandonai_fan', 'leno_vibes', 'borgosacco_92', 'mart_fan', 'pedalando_rov', 'nonna_marisa', 'sentinella_rov', 'treni_tn', 'campana_lover'];
const POSTS = {
  shoot: ['Spari in pieno centro?!? Ma siamo matti', 'Ho sentito dei colpi di pistola, qualcuno sa cosa succede?', 'Sparatoria. A Rovereto. Zona {d}. Non ci credo'],
  murder: ['C\'è un uomo a terra, chiamate un\'ambulanza!!', 'Scena terribile a {d}, polizia ovunque'],
  hitPed: ['Uno ha appena investito un pedone e se n\'è andato 😡', 'Pirata della strada a {d}! Ho la targa... quasi'],
  carjack: ['Hanno tirato giù uno dalla macchina sotto i miei occhi', 'Furto d\'auto in diretta, che città'],
  steal: ['Antifurto che suona da mezz\'ora, qualcuno lo spenga'],
  robbery: ['Rapina! Rapina! Ho filmato tutto'],
  explosion: ['BOOM. Una macchina è esplosa a {d} 😱🔥', 'Colonna di fumo nero da {d}, che è successo?'],
  assault: ['Rissa per strada a {d}, roba da matti', 'Ma perché la gente mena così 😅'],
  copAttack: ['Stanno sparando alla polizia!!! state a casa', 'Inseguimento con la polizia a {d}'],
  copKill: ['Agente ferito a {d}. Tutti in casa.'],
  crime: ['Ma cosa succede oggi a Rovereto?'],
};
function hooks() {
  G.diffMul = 0.4; // i colpi dei nemici sul giocatore: si sopravvive a qualche raffica, come nei giochi del genere
  const pk = (a) => a[Math.floor(Math.random() * a.length)];
  G.onFilmed = (h, what) => hud.post(pk(HANDLES), pk(POSTS[what] || POSTS.crime).replace('{d}', hud.district || 'centro'));
  G.onWitness = () => hud.help('<b>Testimone!</b> Qualcuno sta chiamando la polizia: fermalo prima che finisca la chiamata.', 3.5);
  G.onReported = () => hud.help('Un testimone ha chiamato la polizia.', 3);
  G.onEvaded = () => hud.help('Hai seminato la polizia.', 3);
  G.onCrash = (v, k) => {
    if (v.m.bike && v.driver && k > 6.5) v === player.vehicle ? G.ejectRider() : G.throwRider(v);
    if (v === player.vehicle || v.fallen) sfx.crash(v.pos.x, v.pos.y + 0.5, v.pos.z, k / 12);
  };
  G.onLand = (v, k) => {
    if (v === player.vehicle) sfx.crash(v.pos.x, v.pos.y, v.pos.z, k / 20);
    if (v === player.vehicle && v.m.bike && k > 13) G.ejectRider();
  };
  G.onDrown = (v) => v === player.vehicle && hud.help('L\'auto sta affondando! Premi <kbd>F</kbd> per uscire.', 4);
  G.onThunder = () => sfx.thunder();
  G.onCarjack = () => (G.stats.cars = (G.stats.cars || 0) + 1);
  hud.onSettings = () => settingsMenu(() => (closeMenu(), (G.uiOpen = null), lockPointer()));
  hud.onCredits = () => creditsMenu(true);
}

// ---------- menu ----------
function titleMenu() {
  G.state = 'title';
  hud.show(false);
  menu('MALAPACE', [
    { label: 'Nuova partita', action: () => begin(null) },
    { label: 'Continua', disabled: !hasSave(), action: () => begin(load()) },
    { label: 'Impostazioni', action: () => settingsMenu(titleMenu) },
    { label: 'Comandi', action: () => controlsMenu(titleMenu) },
    { label: 'Crediti', action: () => creditsMenu() },
  ], { logo: true, hint: 'Open world originale ambientato a Rovereto · mouse e tastiera o gamepad' });
}
function begin(data) {
  initAudio();
  closeMenu();
  G.uiOpen = null;
  G.state = 'play';
  hud.show(true);
  startGame(data);
  snapCamera();
  lockPointer();
  if (!data) hud.big('Rovereto', 'Dicembre. Nico Valduga esce di prigione.', 'pass', 5);
}
function pauseMenu() {
  if (G.state !== 'play') return;
  G.state = 'pause';
  document.exitPointerLock?.();
  const resume = () => {
    closeMenu();
    G.uiOpen = null;
    G.state = 'play';
    lockPointer();
  };
  menu('Pausa', [
    { label: 'Riprendi', action: resume },
    { label: 'Mappa', action: () => (closeMenu(), (G.state = 'play'), openMap(true)) },
    { label: 'Salva partita', action: () => (save(), resume()) },
    { label: 'Statistiche', action: () => statsMenu(pauseAgain) },
    { label: 'Impostazioni', action: () => settingsMenu(pauseAgain) },
    { label: 'Comandi', action: () => controlsMenu(pauseAgain) },
    { label: 'Esci al titolo', action: () => location.reload() },
  ], { back: resume });
}
const pauseAgain = () => ((G.state = 'play'), (G.uiOpen = null), pauseMenu());
function settingsMenu(back) {
  const s = G.settings, q0 = s.quality;
  const set = (k) => (v) => ((s[k] = v), saveSettings(), setVolumes());
  const done = () => (s.quality !== q0 ? confirmReload(back) : back());
  menu('Impostazioni', [
    { label: 'Qualità grafica', options: PRESETS.map((p) => p.name), get: () => s.quality, set: (v) => ((s.quality = v), saveSettings()) },
    { label: 'Sensibilità', range: [0.3, 2.5, 0.1], get: () => s.sens, set: set('sens') },
    { label: 'Volume', range: [0, 1, 0.05], get: () => s.volume, set: set('volume') },
    { label: 'Radio', range: [0, 1, 0.05], get: () => s.music, set: set('music') },
    { label: 'Voci (sintesi vocale)', options: ['No', 'Sì'], get: () => +s.voices, set: (v) => ((s.voices = !!v), saveSettings()) },
    { label: 'Inverti asse Y', options: ['No', 'Sì'], get: () => +s.invertY, set: (v) => ((s.invertY = !!v), saveSettings()) },
    { label: 'Indietro', action: done },
  ], { back: done });
}
function confirmReload(back) {
  menu('Qualità', [
    { html: 'La nuova qualità grafica si applica riavviando il gioco. I progressi salvati restano.' },
    { label: 'Riavvia ora', action: () => location.reload() },
    { label: 'Più tardi', action: back },
  ], { back });
}
function statsMenu(back) {
  const st = G.stats, h = Math.floor((st.time || 0) / 3600), m = Math.floor(((st.time || 0) % 3600) / 60);
  const rows = [
    ['Tempo di gioco', `${h} h ${m} min`],
    ['Missioni completate', `${(G.flags.done || []).filter((d) => /^m\d/.test(d)).length}`],
    ['Distanza percorsa', `${((st.distance || 0) / 1000).toFixed(1)} km`],
    ['Veicoli rubati', st.cars || 0],
    ['Colpi messi a segno', st.robberies || 0],
    ['Avversari eliminati', st.kills || 0],
    ['Pizze consegnate', st.pizzas || 0],
    ['Corse in taxi', st.fares || 0],
    ['Auto vendute a Bepi', st.chop || 0],
    ['Salti (record)', `${st.jumps || 0} (${st.bestJump || 0} m)`],
    ['Gettoni trovati', `${G.flags.tokens?.length || 0} / 20`],
    ['Massimo livello ricercato', `${st.maxWanted || 0} / 5`],
  ];
  menu('Statistiche', [
    { html: `<table>${rows.map(([k, v]) => `<tr><td>${k}</td><td style="text-align:right;color:var(--acc)">${v}</td></tr>`).join('')}</table>` },
    { label: 'Indietro', action: back },
  ], { back });
}
function controlsMenu(back) {
  const rows = [
    ['W A S D', 'Muoviti / guida'], ['Mouse', 'Camera'], ['Shift', 'Corri'], ['Spazio', 'Salta / freno a mano'], ['C', 'Accovacciati'], ['Q', 'Riparo (a piedi) / radio (in auto)'],
    ['F', 'Sali / scendi / ruba veicolo'], ['Tasto destro', 'Mira'], ['Tasto sinistro', 'Spara / pugno'], ['R', 'Ricarica'], ['1-6, rotella', 'Armi'], ['Tab (tieni)', 'Ruota delle armi'], ['E', 'Azione / clacson / sirena'],
    ['V', 'Visuale'], ['X', 'Guarda indietro'], ['M', 'Mappa'], ['T', 'Telefono'], ['Z', 'Cambia personaggio'], ['Esc', 'Pausa'],
  ];
  menu('Comandi', [
    { html: `<table>${rows.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('')}</table><p style="opacity:.75">Gamepad: levette; RT/LT gas e freno, oppure spara e mira; A corri / freno a mano; X salto; Y sali/scendi; B ricarica / riparo; LB tenuto: ruota delle armi; croce: telefono, cambio personaggio, radio.</p>` },
    { label: 'Indietro', action: back },
  ], { back });
}
function creditsMenu(ending) {
  const back = ending ? () => (closeMenu(), (G.uiOpen = null), (G.state = 'play'), lockPointer()) : titleMenu;
  if (ending) (G.state = 'pause'), document.exitPointerLock?.();
  menu('Crediti', [
    { html: `${ending ? '<p style="font-size:26px;color:var(--acc)">Fine della storia. Rovereto è vostra: il mondo resta aperto.</p>' : ''}<p><b>MALAPACE</b> — open world originale ambientato a Rovereto (TN). Personaggi, nomi e vicende sono inventati.</p><p>Mappa: ${M.attribution.replace(/&/g, '&amp;')}.<br>Motore: three.js (MIT). Musica, suoni, modelli e texture generati proceduralmente.</p>` },
    { label: ending ? 'Continua a giocare' : 'Indietro', action: back },
  ], { back });
}

// ---------- culling per distanza ----------
let cullT = 0;
function cull() {
  const cx = G.camera.position.x, cz = G.camera.position.z, q = G.quality;
  for (const m of chunkMeshes) m.visible = Math.hypot(m.userData.cx - cx, m.userData.cz - cz) < q.viewDist;
  for (const m of vegChunks) {
    const d = Math.hypot(m.userData.cx - cx, m.userData.cz - cz), l = m.userData.lod;
    m.visible = l === 0 ? d < q.lodDist : l === 1 ? d >= q.lodDist && d < q.viewDist : d < 1200;
  }
}

// ---------- ciclo ----------
let last = performance.now(), titleA = 0, deadHandled = false;
const center = { x: 470, z: -420 };
function loop(now) {
  requestAnimationFrame(loop);
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;
  pollInput(real);
  let dt = real;
  if (G.slowmo > 0) (G.slowmo -= real), (dt *= 0.35);
  if (player.wheel) dt *= 0.3;
  const cam = G.camera;
  const frozen = G.state === 'pause' || G.uiOpen === 'menu' || G.uiOpen === 'map';
  if (G.state === 'title') {
    titleA += real * 0.03;
    G.time += real;
    const r = 620, x = center.x + Math.cos(titleA) * r, z = center.z + Math.sin(titleA) * r;
    cam.position.set(x, heightAt(x, z) + 150, z);
    cam.lookAt(center.x, heightAt(center.x, center.z) + 30, center.z);
    G.clock = (G.clock + real * 60) % 86400;
    menuInput();
  } else if (G.state === 'pause') menuInput();
  else if (G.state === 'play') {
    const ui0 = G.uiOpen;
    globalKeys();
    // l'interfaccia appena aperta riceve i tasti dal frame successivo
    if (ui0 && ui0 === G.uiOpen) {
      if (G.uiOpen === 'menu') menuInput();
      if (G.uiOpen === 'map') mapKeys(real);
      if (G.uiOpen === 'phone') phoneInput();
    }
    if (!frozen) {
      G.time += dt;
      updatePlayer(dt);
      updateNPC(dt);
      updateWeapons(dt);
      updateMissions(dt);
      if (player.h.dead && !deadHandled) (deadHandled = true), onPlayerDeath();
      if (!player.h.dead) deadHandled = false;
      updateHud(real);
      if (G.drunk > 0) cam.rotation.z += Math.sin(G.time * 1.3) * 0.04 * Math.min(1, G.drunk / 5);
    }
  }
  if (!frozen || G.state === 'title') {
    const focus = G.state === 'play' ? (player.vehicle ? player.vehicle.pos : player.h.pos) : cam.position;
    updateSky(G.state === 'play' ? dt : real, cam, focus);
    G.rainAmt = weather.cur.rain;
    G.wet = weather.cur.rain > 0.3;
    setNightWindows(G.night);
    updateRoads();
    updateTrains(G.state === 'play' ? dt : real);
    updateWater(dt);
    updateLandmarks();
    updateVehicleLights(G.night);
    updateFx(dt);
  }
  updateAudio(real);
  cullT -= real;
  if (cullT < 0) (cullT = 0.25), cull();
  G.renderer.render(G.scene, cam);
  endFrame();
}
function globalKeys() {
  if (C.pause) {
    if (G.uiOpen === 'map') return openMap(false), lockPointer();
    if (G.uiOpen === 'phone') return openPhone(false);
    if (G.uiOpen === 'menu') return;
    return pauseMenu();
  }
  if (G.uiOpen === 'menu') return;
  if (C.map) {
    if (G.uiOpen === 'map') return openMap(false), lockPointer();
    if (!G.uiOpen) return document.exitPointerLock?.(), openMap(true);
  }
  if (G.uiOpen) return;
  if (C.phone && !player.h.dead) return openPhone(true);
  if (C.switchChar && !player.h.dead) trySwitch();
}

boot().catch((e) => {
  console.error(e);
  const m = document.querySelector('#loading .msg');
  if (m) m.textContent = 'Errore: ' + e.message;
});
