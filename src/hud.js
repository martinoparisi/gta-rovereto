// Interfaccia: HUD, minimappa vettoriale con GPS, mappa grande, telefono con il social "Piazza", menu, negozi.
import { G } from './g.js';
import { M, DRIVABLE } from './data.js';
import { clamp, fmtMoney, Grid, pointInPoly } from './util.js';
import { bGrid } from './city.js';
import { edgeGrid, findPath, nearestNode, pathLine } from './roads.js';
import { DENSE } from './terrain.js';
import { W, getHeli, policeUnits } from './npc.js';
import { WEAPONS } from './weapons.js';
import { radio, STATIONS, sfx, speak } from './audio.js';
import { C } from './input.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const blips = new Set();
export const hud = {};
let mini, mctx, areaGrid, mapCanvas = null, gps = { target: null, path: null, t: 0 };

// ---------- messaggi ----------
let helpT = 0, bigT = 0, subT = 0, radioT = 0, areaT = 0;
hud.help = (html, t = 6) => {
  $('help').innerHTML = html;
  $('help').classList.remove('hidden');
  helpT = t;
};
hud.big = (title, sub = '', cls = '', t = 4) => {
  $('big').className = 'sh ' + cls;
  $('big').innerHTML = `<div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div>`;
  bigT = t;
};
hud.sub = (who, text, t) => {
  $('subs').innerHTML = (who ? `<b>${esc(who)}:</b> ` : '') + esc(text);
  subT = t ?? 2 + text.length * 0.055;
  if (who) speak(text, who);
};
hud.objective = (text) => {
  $('objective').textContent = text || '';
  $('objective').classList.toggle('hidden', !text);
};
const feedItems = [];
hud.post = (user, text, app = 'Piazza') => {
  feedItems.unshift({ user, text, t: G.clock });
  if (feedItems.length > 40) feedItems.pop();
  const el = document.createElement('div');
  el.className = 'post';
  el.innerHTML = `<span class="app">${esc(app)}</span><b>@${esc(user)}</b>${esc(text)}`;
  $('feed').prepend(el);
  while ($('feed').children.length > 3) $('feed').lastChild.remove();
  setTimeout(() => el.remove(), 7000);
  sfx.ui('phone');
};
hud.progress = (k) => {
  $('progress').classList.toggle('hidden', k === null);
  if (k !== null) $('progress').firstChild.style.width = clamp(k, 0, 1) * 100 + '%';
};
hud.timer = (s) => {
  $('timer').classList.toggle('hidden', s === null);
  if (s !== null) $('timer').textContent = `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
hud.radio = () => {
  const r = radio.on;
  $('radio').innerHTML = r < 0 ? 'Radio spenta' : `${esc(STATIONS[r].name)}<small>${esc(STATIONS[r].genre)}</small>`;
  $('radio').style.opacity = 1;
  radioT = 3;
};
hud.hit = (kill) => {
  $('hitmark').style.opacity = 1;
  $('hitmark').style.borderColor = kill ? '#ff4b4b' : '#ffffff';
  setTimeout(() => ($('hitmark').style.opacity = 0), 120);
};
G.onHitMarker = hud.hit;
G.onRadio = hud.radio;
hud.fade = (on) => ($('fade').style.opacity = on ? 1 : 0);
hud.show = (on) => $('hud').classList.toggle('hidden', !on);

// ---------- ruota delle armi ----------
hud.wheel = (items, sel) => {
  const el = $('wheel');
  if (!items) return el.classList.add('hidden');
  el.classList.remove('hidden');
  const n = items.length;
  el.innerHTML =
    items
      .map((it, k) => {
        const a = -Math.PI / 2 + (k * Math.PI * 2) / n, x = 50 + Math.cos(a) * 36, y = 50 + Math.sin(a) * 36;
        return `<div class="w ${k === sel ? 'on' : ''} ${it.ok ? '' : 'off'}" style="left:${x}%;top:${y}%">${esc(it.name)}<small>${esc(it.info)}</small></div>`;
      })
      .join('') + `<div class="c">${esc(items[sel]?.name || '')}</div>`;
};

// ---------- GPS ----------
export function setGps(x, z) {
  gps.target = x === null ? null : { x, z };
  gps.path = null;
  gps.t = 0;
}
function updateGps(dt) {
  if (!gps.target) return;
  gps.t -= dt;
  if (gps.t > 0) return;
  gps.t = 1.5;
  const p = G.player.vehicle ? G.player.vehicle.pos : G.player.h.pos;
  if (Math.hypot(p.x - gps.target.x, p.z - gps.target.z) < 25) return (gps.path = null);
  const a = nearestNode(p.x, p.z), b = nearestNode(gps.target.x, gps.target.z);
  const path = a >= 0 && b >= 0 ? findPath(a, b, !G.player.vehicle) : null;
  gps.path = path ? [{ x: p.x, z: p.z }, ...pathLine(path), gps.target] : null;
}

// ---------- minimappa vettoriale ----------
const ROADW = [9, 8, 7, 6.5, 6, 5, 4.5, 3.5, 3, 2.5, 2, 1.2];
const AREAC = { water: '#2e5770', forest: '#24402a', park: '#2f5534', grass: '#2f4a30', vineyard: '#3c4a28', orchard: '#33482a', pitch: '#2f5534', cemetery: '#36413a', farm: '#3a4630', scrub: '#2f4030' };
function buildAreaGrid() {
  areaGrid = new Grid(100, -2500, -2800, 2500, 2800);
  for (const a of M.areas) {
    if (!AREAC[a.kind]) continue;
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const p of a.pts) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (z0 = Math.min(z0, p.z)), (z1 = Math.max(z1, p.z));
    areaGrid.add(a, x0, z0, x1, z1);
  }
  for (const w of M.water) {
    if (w.width < 8) continue;
    for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1], b = w.pts[i];
      areaGrid.add({ kind: 'river', w: w.width, a, b }, Math.min(a.x, b.x) - w.width, Math.min(a.z, b.z) - w.width, Math.max(a.x, b.x) + w.width, Math.max(a.z, b.z) + w.width);
    }
  }
}
function drawMini() {
  const ctx = mctx, S = mini.width, R = S / 2, p = G.player.vehicle ? G.player.vehicle.pos : G.player.h.pos;
  const spd = G.player.vehicle ? G.player.vehicle.speed : 0;
  const range = 95 + Math.min(spd, 35) * 3.2, k = R / range, yaw = G.camYaw ?? 0;
  ctx.save();
  ctx.clearRect(0, 0, S, S);
  ctx.beginPath();
  ctx.arc(R, R, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#20262c';
  ctx.fillRect(0, 0, S, S);
  ctx.translate(R, R);
  // in alto la direzione della camera
  ctx.rotate(yaw + Math.PI);
  ctx.scale(k, k);
  ctx.translate(-p.x, -p.z);
  const x0 = p.x - range * 1.5, x1 = p.x + range * 1.5, z0 = p.z - range * 1.5, z1 = p.z + range * 1.5;
  const poly = (pts) => {
    ctx.beginPath();
    pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.z) : ctx.moveTo(q.x, q.z)));
    ctx.closePath();
  };
  areaGrid.query(x0, z0, x1, z1, (a) => {
    if (a.kind === 'river') {
      ctx.strokeStyle = AREAC.water;
      ctx.lineWidth = a.w;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.a.x, a.a.z);
      ctx.lineTo(a.b.x, a.b.z);
      ctx.stroke();
      return;
    }
    ctx.fillStyle = AREAC[a.kind];
    poly(a.pts);
    ctx.fill();
  });
  ctx.fillStyle = '#3a434d';
  bGrid.query(x0, z0, x1, z1, (b) => {
    poly(b.pts);
    ctx.fill();
  });
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const segs = [];
  edgeGrid.query(x0, z0, x1, z1, (s) => void segs.push(s));
  for (const pass of [0, 1]) {
    for (const s of segs) {
      const c = s.e.cls;
      ctx.strokeStyle = pass === 0 ? '#12161a' : c <= 1 ? '#e2b25a' : c <= 4 ? '#d9d4c9' : c <= 8 ? '#a9a59c' : '#7d7a73';
      ctx.lineWidth = Math.max(ROADW[c] + (pass === 0 ? 3 : 0), 2.2 / k);
      ctx.beginPath();
      ctx.moveTo(s.ax, s.az);
      ctx.lineTo(s.bx, s.bz);
      ctx.stroke();
    }
  }
  // percorso GPS
  if (gps.path) {
    ctx.strokeStyle = G.mission?.gpsColor || '#b78cff';
    ctx.lineWidth = 6 / k + 3;
    ctx.beginPath();
    gps.path.forEach((q, i) => (i ? ctx.lineTo(q.x, q.z) : ctx.moveTo(q.x, q.z)));
    ctx.stroke();
  }
  // zona di ricerca della polizia
  if (W.level > 0 && !W.seen) {
    ctx.fillStyle = `rgba(${Math.sin(G.time * 6) > 0 ? '255,60,60' : '60,110,255'},0.18)`;
    ctx.beginPath();
    ctx.arc(W.lastX, W.lastZ, W.zoneR, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  // icone (non ruotate)
  const toMini = (x, z) => {
    const dx = (x - p.x) * k, dz = (z - p.z) * k, c = Math.cos(yaw + Math.PI), s = Math.sin(yaw + Math.PI);
    return [R + dx * c - dz * s, R + dx * s + dz * c];
  };
  const edge = (x, y, m = 14) => {
    const dx = x - R, dy = y - R, d = Math.hypot(dx, dy), lim = R - m;
    return d > lim ? [R + (dx / d) * lim, R + (dy / d) * lim, true] : [x, y, false];
  };
  for (const h of G.humans) {
    if (h.dead || h.vehicle || h.isHero) continue;
    const hostile = h.team === 'goon' || (h.team === 'police' && W.level > 0);
    if (!hostile && !h.blip) continue;
    const [x, y] = toMini(h.pos.x, h.pos.z);
    if (Math.hypot(x - R, y - R) > R) continue;
    ctx.fillStyle = h.blip || (h.team === 'police' ? (Math.sin(G.time * 8) > 0 ? '#ff4040' : '#4070ff') : '#ff4b4b');
    ctx.beginPath();
    ctx.arc(x, y, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const v of policeUnits) {
    if (v.removed || v.dead || !v.m.police) continue;
    const [x, y] = toMini(v.pos.x, v.pos.z);
    if (Math.hypot(x - R, y - R) > R) continue;
    ctx.fillStyle = Math.sin(G.time * 8) > 0 ? '#ff4040' : '#4070ff';
    ctx.fillRect(x - 6, y - 6, 12, 12);
  }
  for (const v of G.vehicles) {
    if (!v.blip || v.removed) continue;
    const [x0, y0] = toMini(v.pos.x, v.pos.z), [x, y] = edge(x0, y0);
    ctx.fillStyle = v.blip;
    ctx.beginPath();
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x + 8, y + 7);
    ctx.lineTo(x - 8, y + 7);
    ctx.closePath();
    ctx.fill();
  }
  const heli = getHeli();
  if (heli) {
    const [x, y] = toMini(heli.g.position.x, heli.g.position.z);
    ctx.fillStyle = '#ff4040';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✣', x, y);
  }
  for (const b of blips) {
    if (b.hidden || (b.near && Math.hypot(b.x - p.x, b.z - p.z) > b.near)) continue;
    const [x0, y0] = toMini(b.x, b.z), [x, y, clipped] = edge(x0, y0);
    if (clipped && !b.always) continue;
    drawIcon(ctx, b, x, y, 1);
  }
  if (gps.target && !G.mission?.target) {
    const [x0, y0] = toMini(gps.target.x, gps.target.z), [x, y] = edge(x0, y0);
    drawIcon(ctx, { icon: '◆', color: '#b78cff' }, x, y, 1);
  }
  // giocatore: freccia
  const ph = G.player.vehicle ? G.player.vehicle.h : G.player.h.heading;
  ctx.save();
  ctx.translate(R, R);
  ctx.rotate(-(ph - yaw));
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(10, 11);
  ctx.lineTo(0, 6);
  ctx.lineTo(-10, 11);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  // nord
  const [nx, ny] = edge(...toMini(p.x, p.z - 1e5), 16);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', nx, ny);
}
function drawIcon(ctx, b, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = '#111a';
  ctx.beginPath();
  ctx.arc(0, 0, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = b.color || '#fff';
  ctx.font = `bold ${b.icon.length > 1 ? 15 : 20}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(b.icon, 0, 1);
  ctx.restore();
}
// anello salute/armatura e distintivi ricercato
function ring() {
  const h = G.player.h, hp = clamp(h.health / 100, 0, 1), ar = clamp(h.armor / 100, 0, 1);
  const arc = (r, k, a0, span) => {
    const a1 = a0 + span * k, x0 = 118 + r * Math.cos(a0), y0 = 118 + r * Math.sin(a0), x1 = 118 + r * Math.cos(a1), y1 = 118 + r * Math.sin(a1);
    return k <= 0 ? '' : `M${x0} ${y0} A${r} ${r} 0 ${span * k > Math.PI ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const a0 = Math.PI * 0.62, span = Math.PI * 1.76;
  const col = hp > 0.5 ? '#5fd35a' : hp > 0.25 ? '#e8c43a' : '#ff4b4b';
  $('ring').innerHTML = `<path d="${arc(113, 1, a0, span)}" stroke="#0008" stroke-width="7" fill="none" stroke-linecap="round"/>
    <path d="${arc(113, hp, a0, span)}" stroke="${col}" stroke-width="5" fill="none" stroke-linecap="round"/>
    ${ar > 0 ? `<path d="${arc(105, ar, a0, span)}" stroke="#4c8dff" stroke-width="4" fill="none" stroke-linecap="round"/>` : ''}
    <path d="${arc(105, G.player.stamina, Math.PI * 0.25, -Math.PI * 0.5)}" stroke="#ffffff66" stroke-width="3" fill="none"/>`;
}
const BADGE = (on, dim) => `<svg viewBox="0 0 30 30"><path d="M15 2 L26 6 L25 16 C24 22 19 26 15 28 C11 26 6 22 5 16 L4 6 Z" fill="${on ? (dim ? '#ffffff55' : '#ffffff') : '#00000055'}" stroke="${on ? '#1b2b55' : '#ffffff44'}" stroke-width="2"/><circle cx="15" cy="14" r="4" fill="${on ? '#1b2b55' : 'none'}"/></svg>`;
let lastWanted = '';
function wanted() {
  const flashing = W.level > 0 && !W.seen && Math.sin(G.time * 7) > 0;
  const key = W.level + (flashing ? 'f' : '') + (W.flash > 0 && Math.sin(G.time * 20) > 0 ? 'x' : '');
  if (key === lastWanted) return;
  lastWanted = key;
  let s = '';
  for (let i = 0; i < 5; i++) s += BADGE(i < W.level, flashing || (W.flash > 0 && Math.sin(G.time * 20) > 0));
  $('wanted').innerHTML = W.level ? s : '';
}

// ---------- aggiornamento per frame ----------
let miniT = 0;
export function initHud() {
  mini = $('minimap');
  mctx = mini.getContext('2d');
  buildAreaGrid();
  $('bigmap').addEventListener('mousedown', mapMouse);
  $('bigmap').addEventListener('mousemove', mapMouse);
  addEventListener('mouseup', () => (mapDrag = null));
  $('bigmap').addEventListener('wheel', (e) => {
    mapView.zoom = clamp(mapView.zoom * (e.deltaY > 0 ? 0.85 : 1.18), 0.15, 3);
    drawMap();
  });
}
export function updateHud(dt) {
  const p = G.player, h = p.h;
  updateGps(dt);
  const hh = Math.floor(G.clock / 3600), mm = Math.floor((G.clock % 3600) / 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  $('money').textContent = fmtMoney(G.money);
  wanted();
  const w = WEAPONS[p.weapon], s = p.inv[p.weapon];
  $('weapon').innerHTML = w.melee ? '' : `${esc(w.name)}<b>${w.throw ? s.mag : `${s.mag} / ${s.ammo}`}</b>`;
  ring();
  miniT -= dt;
  if (miniT < 0) {
    miniT = 1 / 30;
    drawMini();
  }
  helpT -= dt;
  if (helpT < 0) $('help').classList.add('hidden');
  bigT -= dt;
  $('big').style.opacity = bigT > 0 ? 1 : 0;
  subT -= dt;
  if (subT < 0) $('subs').textContent = '';
  radioT -= dt;
  $('radio').style.opacity = radioT > 0 ? 1 : 0;
  // quartiere e via
  areaT -= dt;
  if (areaT < 0) {
    areaT = 0.7;
    const pos = p.vehicle ? p.vehicle.pos : h.pos;
    let best = null, bd = 1e12;
    for (const pl of M.places) {
      const d = (pl.x - pos.x) ** 2 + (pl.z - pos.z) ** 2;
      if (d < bd) (bd = d), (best = pl);
    }
    let street = '';
    edgeGrid.query(pos.x - 25, pos.z - 25, pos.x + 25, pos.z + 25, (sg) => {
      if (sg.e.name && !street) street = sg.e.name;
    });
    const dname = best && bd < 1400 ** 2 ? best.name : 'Vallagarina';
    if (dname !== hud.district) {
      hud.district = dname;
      $('district').textContent = dname;
      $('area').style.opacity = 1;
      hud.areaT = 5;
    }
    $('street').textContent = street;
  }
  hud.areaT = (hud.areaT || 0) - dt;
  $('area').style.opacity = hud.areaT > 0 || p.vehicle ? 1 : 0.0;
  // veicolo
  if (p.vehicle) {
    $('vname').textContent = p.vehicle.m.name;
    $('speedo').textContent = Math.round(p.vehicle.speed * 3.6) + ' km/h';
  } else $('vname').textContent = $('speedo').textContent = '';
  $('cross').classList.toggle('hidden', !(p.aiming && !w.melee));
  $('cross').classList.toggle('dot', w.id === 'shotgun' || w.throw);
  const hurt = clamp((50 - h.health) / 50, 0, 1) + (G.time - h.lastHit < 0.25 ? 0.6 : 0);
  $('vignette').style.boxShadow = `inset 0 0 ${180 + hurt * 120}px rgba(200,0,0,${hurt * 0.55})`;
}

// ---------- mappa grande ----------
const mapView = { x: 0, z: 0, zoom: 0.5 };
let mapDrag = null;
function buildMapCanvas() {
  const s = 0.5, Wd = Math.round((DENSE.x1 - DENSE.x0) * s), Hd = Math.round((DENSE.z1 - DENSE.z0) * s);
  const c = document.createElement('canvas');
  c.width = Wd;
  c.height = Hd;
  const x = c.getContext('2d');
  x.fillStyle = '#1b2026';
  x.fillRect(0, 0, Wd, Hd);
  x.scale(s, s);
  x.translate(-DENSE.x0, -DENSE.z0);
  const poly = (pts) => {
    x.beginPath();
    pts.forEach((q, i) => (i ? x.lineTo(q.x, q.z) : x.moveTo(q.x, q.z)));
    x.closePath();
  };
  for (const a of M.areas) if (AREAC[a.kind]) (x.fillStyle = AREAC[a.kind]), poly(a.pts), x.fill();
  x.strokeStyle = AREAC.water;
  x.lineCap = 'round';
  for (const w of M.water) {
    if (w.width < 4) continue;
    x.lineWidth = w.width;
    x.beginPath();
    w.pts.forEach((q, i) => (i ? x.lineTo(q.x, q.z) : x.moveTo(q.x, q.z)));
    x.stroke();
  }
  x.fillStyle = '#36404a';
  for (const b of M.buildings) poly(b.pts), x.fill();
  x.lineJoin = 'round';
  for (const pass of [0, 1])
    for (const e of M.edges) {
      x.strokeStyle = pass === 0 ? '#0d1014' : e.cls <= 1 ? '#e2b25a' : e.cls <= 4 ? '#d9d4c9' : e.cls <= 8 ? '#9e9a91' : '#6d6a64';
      x.lineWidth = ROADW[e.cls] + (pass === 0 ? 3 : 0);
      x.beginPath();
      e.pts.forEach((q, i) => (i ? x.lineTo(q.x, q.z) : x.moveTo(q.x, q.z)));
      x.stroke();
    }
  return c;
}
export function openMap(on) {
  $('mapview').classList.toggle('hidden', !on);
  G.uiOpen = on ? 'map' : null;
  if (!on) return;
  if (!mapCanvas) mapCanvas = buildMapCanvas();
  const p = G.player.vehicle ? G.player.vehicle.pos : G.player.h.pos;
  mapView.x = p.x;
  mapView.z = p.z;
  const cv = $('bigmap');
  cv.width = innerWidth * devicePixelRatio;
  cv.height = innerHeight * devicePixelRatio;
  $('mapview').querySelector('.legend').innerHTML = 'Clic sinistro: destinazione GPS · Clic destro: rimuovi · Rotella: zoom · Trascina: sposta · <kbd>M</kbd> chiudi<br>' +
    '<span style="color:#ffd54a">●</span> missioni &nbsp; <span style="color:#7fd4ff">$</span> colpi &nbsp; <span style="color:#ff8c5a">⌖</span> armeria &nbsp; <span style="color:#9be36d">✚</span> ospedale &nbsp; <span style="color:#c9a0ff">⌂</span> rifugio';
  drawMap();
}
function mapToScreen(x, z) {
  const cv = $('bigmap'), k = mapView.zoom * devicePixelRatio;
  return [cv.width / 2 + (x - mapView.x) * k, cv.height / 2 + (z - mapView.z) * k];
}
function screenToMap(sx, sy) {
  const cv = $('bigmap'), k = mapView.zoom * devicePixelRatio;
  return [(sx * devicePixelRatio - cv.width / 2) / k + mapView.x, (sy * devicePixelRatio - cv.height / 2) / k + mapView.z];
}
export function drawMap() {
  const cv = $('bigmap'), x = cv.getContext('2d'), k = mapView.zoom * devicePixelRatio;
  x.fillStyle = '#14181d';
  x.fillRect(0, 0, cv.width, cv.height);
  const [ox, oy] = mapToScreen(DENSE.x0, DENSE.z0);
  x.imageSmoothingEnabled = true;
  x.drawImage(mapCanvas, ox, oy, mapCanvas.width * 2 * k, mapCanvas.height * 2 * k);
  if (gps.path) {
    x.strokeStyle = '#b78cff';
    x.lineWidth = 4 * devicePixelRatio;
    x.beginPath();
    gps.path.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](...mapToScreen(q.x, q.z)));
    x.stroke();
  }
  // nomi dei luoghi
  x.font = `${14 * devicePixelRatio}px sans-serif`;
  x.textAlign = 'center';
  x.fillStyle = '#ffffffaa';
  for (const pl of M.places) x.fillText(pl.name, ...mapToScreen(pl.x, pl.z));
  for (const b of blips) {
    // icone "di quartiere" (bar, negozi) solo da vicino
    if (b.hidden || (b.near && b.near < 300 && mapView.zoom < 1.2)) continue;
    const [sx, sy] = mapToScreen(b.x, b.z);
    drawIcon(x, b, sx, sy, devicePixelRatio);
  }
  if (gps.target) drawIcon(x, { icon: '◆', color: '#b78cff' }, ...mapToScreen(gps.target.x, gps.target.z), devicePixelRatio);
  const p = G.player.vehicle ? G.player.vehicle.pos : G.player.h.pos, [px, py] = mapToScreen(p.x, p.z), ph = G.player.vehicle ? G.player.vehicle.h : G.player.h.heading;
  x.save();
  x.translate(px, py);
  x.rotate(-ph + Math.PI);
  x.scale(devicePixelRatio, devicePixelRatio);
  x.fillStyle = '#fff';
  x.strokeStyle = '#000';
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(0, -12);
  x.lineTo(9, 10);
  x.lineTo(0, 5);
  x.lineTo(-9, 10);
  x.closePath();
  x.fill();
  x.stroke();
  x.restore();
}
function mapMouse(e) {
  if (e.type === 'mousedown') {
    if (e.button === 2) {
      setGps(null);
      drawMap();
      return;
    }
    mapDrag = { x: e.clientX, y: e.clientY, mx: mapView.x, mz: mapView.z, moved: false };
    return;
  }
  if (!mapDrag) return;
  const dx = e.clientX - mapDrag.x, dy = e.clientY - mapDrag.y;
  if (Math.abs(dx) + Math.abs(dy) > 4) mapDrag.moved = true;
  mapView.x = mapDrag.mx - dx / mapView.zoom;
  mapView.z = mapDrag.mz - dy / mapView.zoom;
  drawMap();
}
addEventListener('mouseup', (e) => {
  if (G.uiOpen !== 'map' || e.button !== 0 || e.target.id !== 'bigmap') return;
  if (mapDragClick) {
    const [x, z] = screenToMap(e.clientX, e.clientY);
    setGps(x, z);
    gps.t = 0;
    updateGps(0);
    drawMap();
    sfx.ui('blip');
  }
});
let mapDragClick = true;
addEventListener('mousedown', () => (mapDragClick = true));
addEventListener('mousemove', (e) => {
  if (mapDrag && Math.abs(e.clientX - mapDrag.x) + Math.abs(e.clientY - mapDrag.y) > 4) mapDragClick = false;
});
export function mapKeys(dt) {
  // gamepad / tastiera nella mappa
  const sp = 600 / mapView.zoom;
  if (C.moveX || C.moveY) {
    mapView.x += C.moveX * sp * dt;
    mapView.z -= C.moveY * sp * dt;
    drawMap();
  }
}

// ---------- menu generico (titolo, pausa, impostazioni, negozi, telefono) ----------
let menuState = null;
export function menu(title, items, opts = {}) {
  menuState = { title, items, sel: Math.max(0, items.findIndex((i) => !i.disabled)), opts };
  renderMenu();
  $('menu').classList.remove('hidden');
  G.uiOpen = 'menu';
}
export function closeMenu() {
  $('menu').classList.add('hidden');
  menuState = null;
  if (G.uiOpen === 'menu') G.uiOpen = null;
}
export const menuOpen = () => !!menuState;
function renderMenu() {
  const m = menuState, o = m.opts;
  const logo = o.logo ? `<div class="logo">MALA<span>PACE</span></div><div class="sub">Rovereto · Vallagarina</div>` : `<div class="sub" style="font-size:34px;letter-spacing:4px;margin-bottom:20px">${esc(m.title)}</div>`;
  const body = m.items
    .map((it, i) => {
      if (it.html) return `<div class="txt">${it.html}</div>`;
      if (it.range) return `<div class="row ${i === m.sel ? 'sel' : ''}" data-i="${i}"><span>${esc(it.label)}</span><input type="range" min="${it.range[0]}" max="${it.range[1]}" step="${it.range[2]}" value="${it.get()}" data-i="${i}"></div>`;
      if (it.options) return `<div class="row ${i === m.sel ? 'sel' : ''}" data-i="${i}" style="${i === m.sel ? 'border-left:4px solid var(--acc)' : ''}"><span>${esc(it.label)}</span><span>◂ ${esc(it.options[it.get()])} ▸</span></div>`;
      return `<button class="${i === m.sel ? 'sel' : ''}" data-i="${i}" ${it.disabled ? 'disabled style="opacity:.35"' : ''}>${esc(it.label)}${it.right ? `<span style="float:right;opacity:.8">${esc(it.right)}</span>` : ''}</button>`;
    })
    .join('');
  $('menu').innerHTML = `<div class="menu ${o.shop ? 'shop' : ''}">${logo}${body}${o.hint !== false ? `<div style="margin-top:26px;opacity:.6;font-size:16px;letter-spacing:1px">${o.hint || '↑↓ scegli · Invio conferma · Esc indietro'}</div>` : ''}</div>`;
  $('menu').querySelectorAll('button').forEach((b) => (b.onclick = () => activate(+b.dataset.i)));
  $('menu').querySelectorAll('.row').forEach((r) => {
    const it = m.items[+r.dataset.i];
    if (it.options) r.onclick = () => (it.set((it.get() + 1) % it.options.length), renderMenu());
  });
  $('menu').querySelectorAll('input[type=range]').forEach((r) => (r.oninput = () => m.items[+r.dataset.i].set(+r.value)));
}
function activate(i) {
  const it = menuState?.items[i];
  if (!it || it.disabled || !it.action) return;
  sfx.ui('blip');
  it.action();
}
export function menuInput() {
  const m = menuState;
  if (!m) return;
  const sel = (d) => {
    let i = m.sel;
    for (let k = 0; k < m.items.length; k++) {
      i = (i + d + m.items.length) % m.items.length;
      const it = m.items[i];
      if (!it.html && !it.disabled) break;
    }
    m.sel = i;
    sfx.ui('blip');
    renderMenu();
  };
  if (C.up) sel(-1);
  if (C.downK) sel(1);
  const it = m.items[m.sel];
  if (it?.options && (C.left || C.right)) {
    it.set((it.get() + (C.right ? 1 : it.options.length - 1)) % it.options.length);
    renderMenu();
  } else if (it?.range && (C.left || C.right)) {
    it.set(clamp(+it.get() + (C.right ? 1 : -1) * it.range[2], it.range[0], it.range[1]));
    renderMenu();
  }
  if (C.ok && !(it?.options || it?.range)) activate(m.sel);
  if (C.back && m.opts.back) (sfx.ui('back'), m.opts.back());
}

// ---------- telefono ----------
const APPS = [
  { id: 'piazza', icon: '💬', name: 'Piazza' },
  { id: 'missioni', icon: '★', name: 'Missioni' },
  { id: 'meteo', icon: '⛅', name: 'Meteo' },
  { id: 'lavori', icon: '💼', name: 'Lavori' },
  { id: 'bepi', icon: '🔧', name: 'Bepi' },
  { id: 'salva', icon: '💾', name: 'Salva' },
  { id: 'mappa', icon: '🗺', name: 'Mappa' },
  { id: 'opzioni', icon: '⚙', name: 'Opzioni' },
];
const phone = { app: null, sel: 0 };
export function openPhone(on) {
  $('phone').classList.toggle('hidden', !on);
  G.uiOpen = on ? 'phone' : null;
  phone.app = null;
  phone.sel = 0;
  if (on) renderPhone(), sfx.ui('blip');
}
function renderPhone() {
  const hh = Math.floor(G.clock / 3600), mm = Math.floor((G.clock % 3600) / 60), time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  let body = '';
  if (!phone.app) body = `<div class="apps">${APPS.map((a, i) => `<div class="app ${i === phone.sel ? 'sel' : ''}"><i>${a.icon}</i>${a.name}</div>`).join('')}</div>`;
  else if (phone.app === 'piazza')
    body = `<div class="list">${feedItems.length ? feedItems.slice(0, 7).map((f) => `<div class="row"><b>@${esc(f.user)}</b><br>${esc(f.text)}</div>`).join('') : '<div class="row">Ancora niente. Fai parlare di te.</div>'}</div>`;
  else if (phone.app === 'missioni') body = `<div class="list">${(hud.missionList?.() || []).map((m, i) => `<div class="row ${i === phone.sel ? 'sel' : ''}">${esc(m.name)}<small>${esc(m.info)}</small></div>`).join('')}</div>`;
  else if (phone.app === 'lavori') {
    const J = [
      ['Consegne a domicilio', 'Pizzeria Leno (P arancione sulla mappa): 5 pizze in scooter, mance per la velocità.'],
      ['Tassista', 'Fermo al volante di un taxi bianco, premi E. Scendi per finire il turno.'],
      ['Pattuglia', 'In una volante, senza ricercato: accendi la sirena con E e ferma i sospetti.'],
      ['Lista di Bepi', 'Modelli su ordinazione pagati il doppio e mezzo (app Bepi).'],
      ['Giro del Leno', 'Sfida a tempo: bandierina blu sulla mappa.'],
    ];
    body = `<div class="list">${J.map(([n, t]) => `<div class="row">${n}<small>${t}</small></div>`).join('')}</div>`;
  } else if (phone.app === 'bepi') {
    const l = hud.bepiList?.() || [];
    body = `<div class="list"><div class="row">Bepi cerca questi modelli<small>Portali allo sfasciacarrozze: li paga il doppio e mezzo. Lista completa: + € 2.000.</small></div>${l.length ? l.map((x) => `<div class="row">${x.done ? '✔ ' : ''}${esc(x.name)}<small>${x.done ? 'consegnata' : 'da trovare'}</small></div>`).join('') : '<div class="row">Bepi non ti conosce ancora.</div>'}</div>`;
  } else if (phone.app === 'meteo') body = `<div class="list"><div class="row">Rovereto · ${time}<small>${esc(hud.weatherName?.() || '')}</small></div><div class="row">Ricercato: ${W.level ? W.level + ' / 5' : 'no'}<small>Soldi: ${fmtMoney(G.money)}</small></div><div class="row">Statistiche<small>Missioni: ${G.flags.done?.length || 0} · Colpi: ${G.stats.robberies} · Gettoni: ${G.flags.tokens?.length || 0}/20</small></div></div>`;
  $('phone').innerHTML = `<div class="top">${time} · ${phone.app ? esc(APPS.find((a) => a.id === phone.app).name) : 'MALAPACE'}</div>${body}<div class="hint">frecce/WASD · Invio apri · Esc/T indietro</div>`;
}
export function phoneInput() {
  if (C.back || C.phone) {
    if (phone.app) (phone.app = null), (phone.sel = 0), renderPhone();
    else openPhone(false);
    return;
  }
  if (!phone.app) {
    const n = APPS.length;
    if (C.right) phone.sel = (phone.sel + 1) % n;
    if (C.left) phone.sel = (phone.sel + n - 1) % n;
    if (C.downK) phone.sel = (phone.sel + 3) % n;
    if (C.up) phone.sel = (phone.sel + n - 3) % n;
    if (C.ok) {
      const a = APPS[phone.sel].id;
      if (a === 'salva') return openPhone(false), hud.onSave?.();
      if (a === 'mappa') return openPhone(false), openMap(true);
      if (a === 'opzioni') return openPhone(false), hud.onSettings?.();
      phone.app = a;
      phone.sel = 0;
    }
    if (C.up || C.downK || C.left || C.right || C.ok) sfx.ui('blip');
    renderPhone();
  } else if (phone.app === 'missioni') {
    const list = hud.missionList?.() || [];
    if (C.downK) phone.sel = Math.min(list.length - 1, phone.sel + 1);
    if (C.up) phone.sel = Math.max(0, phone.sel - 1);
    if (C.ok && list[phone.sel]?.x !== undefined) setGps(list[phone.sel].x, list[phone.sel].z), openPhone(false), hud.help('GPS impostato sulla missione.', 3);
    renderPhone();
  }
}
export { gps };
