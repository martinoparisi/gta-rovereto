// Scarica i dati reali di Rovereto e scrive data/map.json, che il gioco include nel bundle.
// Fonti: OpenStreetMap (© OpenStreetMap contributors, ODbL) e quote Terrain Tiles (Mapzen / AWS Open Data).
// I download grezzi restano in data/raw/ (cancellali per riscaricare).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = path.join(ROOT, 'data', 'raw');
const OUT = path.join(ROOT, 'data', 'map.json');
fs.mkdirSync(RAW, { recursive: true });

const PLAY = { s: 45.866, n: 45.906, w: 11.012, e: 11.062 }; // area giocabile
const TERR = { s: 45.826, n: 45.946, w: 10.955, e: 11.12 }; // montagne attorno
const LAT0 = (PLAY.s + PLAY.n) / 2, LON0 = (PLAY.w + PLAY.e) / 2;
const RAD = (LAT0 * Math.PI) / 180;
const MY = 111132.954 - 559.822 * Math.cos(2 * RAD) + 1.175 * Math.cos(4 * RAD);
const MX = 111412.84 * Math.cos(RAD) - 93.5 * Math.cos(3 * RAD) + 0.118 * Math.cos(5 * RAD);
const px = (lon) => (lon - LON0) * MX; // est = +x
const pz = (lat) => (LAT0 - lat) * MY; // sud = +z
const B = { minX: px(PLAY.w), maxX: px(PLAY.e), minZ: pz(PLAY.n), maxZ: pz(PLAY.s) };
const q = (v) => Math.round(v * 10); // decimetri interi
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, file) {
  const f = path.join(RAW, file);
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'malapace-map-builder/1.0' } });
      if (r.ok) {
        const t = Buffer.from(await r.arrayBuffer());
        fs.writeFileSync(f, t);
        await sleep(400);
        return t.toString('utf8');
      }
      console.warn(`HTTP ${r.status} ${url}`);
    } catch (e) {
      console.warn(e.message);
    }
    await sleep(3000 * (i + 1));
  }
  throw new Error('download fallito: ' + url);
}

// ---------- OSM ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const dec = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);
const tagsOf = (body) => {
  const t = {};
  for (const m of body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\s*\/>/g)) t[dec(m[1])] = dec(m[2]);
  return t;
};
const osm = { nodes: new Map(), ways: new Map(), rels: new Map() };
function parseOsm(xml) {
  for (const m of xml.matchAll(/<(node|way|relation) ([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g)) {
    const a = m[2], body = m[4] || '';
    const id = a.match(/\bid="(-?\d+)"/)[1];
    if (m[1] === 'node') {
      if (osm.nodes.has(id)) continue;
      const lat = +a.match(/\blat="([^"]+)"/)[1], lon = +a.match(/\blon="([^"]+)"/)[1];
      osm.nodes.set(id, { x: px(lon), z: pz(lat), t: body ? tagsOf(body) : null });
    } else if (m[1] === 'way') {
      if (!osm.ways.has(id)) osm.ways.set(id, { id, nd: [...body.matchAll(/<nd ref="(\d+)"/g)].map((x) => x[1]), t: tagsOf(body) });
    } else if (!osm.rels.has(id)) {
      const mem = [...body.matchAll(/<member type="(\w+)" ref="(\d+)" role="([^"]*)"/g)].map((x) => ({ type: x[1], ref: x[2], role: x[3] }));
      osm.rels.set(id, { id, m: mem, t: tagsOf(body) });
    }
  }
}

for (let i = 0; PLAY.s + i * 0.01 < PLAY.n - 1e-9; i++)
  for (let j = 0; PLAY.w + j * 0.01 < PLAY.e - 1e-9; j++) {
    const b = [PLAY.w + j * 0.01, PLAY.s + i * 0.01, PLAY.w + (j + 1) * 0.01, PLAY.s + (i + 1) * 0.01].map((v) => v.toFixed(3)).join(',');
    process.stdout.write(`osm ${b}\r`);
    parseOsm(await get(`https://api.openstreetmap.org/api/0.6/map?bbox=${b}`, `osm_${b}.osm`));
  }
console.log(`\nOSM: ${osm.nodes.size} nodi, ${osm.ways.size} way, ${osm.rels.size} relazioni`);

// ---------- quote (Terrain Tiles su AWS Open Data, formato terrarium) ----------
function decodePng(buf) {
  let p = 8, w, h, ct;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString('ascii', p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      (w = d.readUInt32BE(0)), (h = d.readUInt32BE(4)), (ct = d[9]);
      if (d[8] !== 8 || d[12]) throw new Error('png non supportato');
    } else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ct], st = w * ch, raw = zlib.inflateSync(Buffer.concat(idat)), out = new Uint8Array(h * st);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (st + 1)], o = y * st, s = y * (st + 1) + 1;
    for (let x = 0; x < st; x++) {
      const a = x >= ch ? out[o + x - ch] : 0, b = y ? out[o - st + x] : 0, c = x >= ch && y ? out[o - st + x - ch] : 0;
      let v = raw[s + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[o + x] = v & 255;
    }
  }
  return { w, h, ch, data: out };
}
const TZ = 13, TN = 2 ** TZ;
const gx = (lon) => ((lon + 180) / 360) * TN * 256;
const gy = (lat) => ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * TN * 256;
const tiles = new Map();
for (let ty = Math.floor(gy(TERR.n) / 256); ty <= Math.floor(gy(TERR.s) / 256); ty++)
  for (let tx = Math.floor(gx(TERR.w) / 256); tx <= Math.floor(gx(TERR.e) / 256); tx++) {
    process.stdout.write(`quote ${tx},${ty}\r`);
    await get(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TZ}/${tx}/${ty}.png`, `dem_${TZ}_${tx}_${ty}.png`);
    tiles.set(tx + ',' + ty, decodePng(fs.readFileSync(path.join(RAW, `dem_${TZ}_${tx}_${ty}.png`))));
  }
const pix = (X, Y) => {
  const t = tiles.get(Math.floor(X / 256) + ',' + Math.floor(Y / 256)), i = ((Y & 255) * t.w + (X & 255)) * t.ch;
  return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
};
const height = (lat, lon) => {
  const X = gx(lon) - 0.5, Y = gy(lat) - 0.5, x0 = Math.floor(X), y0 = Math.floor(Y), fx = X - x0, fy = Y - y0;
  return (pix(x0, y0) * (1 - fx) + pix(x0 + 1, y0) * fx) * (1 - fy) + (pix(x0, y0 + 1) * (1 - fx) + pix(x0 + 1, y0 + 1) * fx) * fy;
};
// griglia regolare in metri locali: larga (montagne) e fine (città)
function grid(x0, z0, d, nx, nz) {
  const h = [];
  for (let i = 0; i < nz; i++) for (let j = 0; j < nx; j++) h.push(Math.round(height(LAT0 - (z0 + i * d) / MY, LON0 + (x0 + j * d) / MX) * 10));
  return { x0: q(x0), z0: q(z0), d: q(d), nx, nz, h };
}
const W0 = Math.ceil(px(TERR.w) / 120) * 120, N0 = Math.ceil(pz(TERR.n) / 120) * 120;
const elev = grid(W0, N0, 120, Math.floor((px(TERR.e) - W0) / 120) + 1, Math.floor((pz(TERR.s) - N0) / 120) + 1);
const elevHi = grid(-2304, -2592, 24, 193, 217);
console.log(`\nQuote: larga ${elev.nx}x${elev.nz}, fine ${elevHi.nx}x${elevHi.nz}, min ${Math.min(...elev.h) / 10} max ${Math.max(...elev.h) / 10}`);

// ---------- geometria ----------
const P = (id) => osm.nodes.get(id);
const inside = (p, m = 0) => p.x >= B.minX - m && p.x <= B.maxX + m && p.z >= B.minZ - m && p.z <= B.maxZ + m;
const area = (r) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x - r[i].x) * (r[j].z + r[i].z);
  return a / 2;
};
const centroid = (r) => {
  let x = 0, z = 0;
  for (const p of r) (x += p.x), (z += p.z);
  return { x: x / r.length, z: z / r.length };
};
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    let best = -1, bd = tol;
    const ax = pts[a].x, az = pts[a].z, dx = pts[b].x - ax, dz = pts[b].z - az, L = Math.hypot(dx, dz) || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i].x - ax) * dz - (pts[i].z - az) * dx) / L;
      if (d > bd) (bd = d), (best = i);
    }
    if (best > 0) (keep[best] = 1), st.push([a, best], [best, b]);
  }
  return pts.filter((_, i) => keep[i]);
}
// anello chiuso -> punti senza ripetizione finale, semplificato
function ring(ids, tol = 0.25) {
  if (ids.length < 4 || ids[0] !== ids[ids.length - 1] || ids.some((n) => !P(n))) return null;
  const r = ids.slice(0, -1).map(P);
  // Douglas-Peucker su anello: spezza nel punto più lontano dal primo
  let k = 0, kd = -1;
  r.forEach((p, i) => {
    const d = Math.hypot(p.x - r[0].x, p.z - r[0].z);
    if (d > kd) (kd = d), (k = i);
  });
  const out = [...simplify(r.slice(0, k + 1), tol), ...simplify([...r.slice(k), r[0]], tol).slice(1, -1)];
  return out.length >= 3 ? out : null;
}
function relRings(rel) {
  let parts = rel.m.filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === '')).map((m) => osm.ways.get(m.ref));
  if (!parts.length || parts.some((w) => !w || w.nd.some((n) => !P(n)))) return [];
  parts = parts.map((w) => w.nd.slice());
  const out = [];
  while (parts.length) {
    let cur = parts.pop();
    for (let g = 0; cur[0] !== cur[cur.length - 1] && g < 500; g++) {
      const last = cur[cur.length - 1];
      const i = parts.findIndex((p) => p[0] === last || p[p.length - 1] === last);
      if (i < 0) break;
      const p = parts.splice(i, 1)[0];
      cur = cur.concat((p[0] === last ? p : p.reverse()).slice(1));
    }
    const r = ring(cur);
    if (r) out.push(r);
  }
  return out;
}
const flat = (r) => r.flatMap((p) => [q(p.x), q(p.z)]);
const names = [], nameIdx = new Map();
const nm = (s) => {
  if (!s) return -1;
  if (!nameIdx.has(s)) nameIdx.set(s, names.push(s) - 1);
  return nameIdx.get(s);
};

// ---------- edifici ----------
const HOUSE = /^(house|detached|semidetached_house|terrace|bungalow|farm|villa|cabin)$/;
const SMALL = /^(garage|garages|shed|hut|carport|kiosk|service|greenhouse|toilets|storage_tank|transformer_tower|bunker)$/;
const IND = /^(industrial|warehouse|manufacture|hangar|depot|barn|farm_auxiliary|silo|storage)$/;
const COM = /^(commercial|retail|office|supermarket|hotel|parking)$/;
const PUB = /^(school|university|college|kindergarten|hospital|civic|public|government|train_station|transportation|sports_hall|sports_centre|fire_station|stadium)$/;
const CHURCH = /^(church|chapel|cathedral|religious|basilica|temple|monastery|convent)$/;
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};
const center = { x: px(11.04378), z: pz(45.89106) }; // piazza Rosmini
const buildings = [];
function addBuilding(r, t, id) {
  const a = area(r);
  if (Math.abs(a) < 10) return;
  if (a < 0) r.reverse(); // antiorario visto dall'alto (x est, z sud)
  const c = centroid(r);
  if (!inside(c)) return;
  const b = t.building, h1 = hash(id);
  let type = 0, h;
  if (t.historic === 'castle' || b === 'castle' || /castello/i.test(t.name || '')) type = 8;
  else if (CHURCH.test(b) || t.amenity === 'place_of_worship') type = 5;
  else if (HOUSE.test(b)) type = 1;
  else if (b === 'apartments' || b === 'residential') type = 2;
  else if (COM.test(b)) type = 3;
  else if (IND.test(b)) type = 4;
  else if (SMALL.test(b)) type = 6;
  else if (PUB.test(b)) type = 7;
  const lv = parseFloat(t['building:levels']);
  if (parseFloat(t.height) > 0) h = parseFloat(t.height);
  else if (lv > 0) h = lv * 3.2 + (lv <= 2 ? 0.6 : 0.3);
  else {
    const dc = Math.hypot(c.x - center.x, c.z - center.z);
    const big = Math.abs(a) > 400;
    h = [
      (dc < 700 ? 3 : 2) + Math.floor(h1 * (big ? 3 : 2)), // generico, in piani
      2 + Math.floor(h1 * 1.6),
      3 + Math.floor(h1 * (dc < 900 ? 4 : 3)),
      2 + Math.floor(h1 * 2),
      0, 0, 0,
      3 + Math.floor(h1 * 2),
      0,
    ][type] * 3.2;
    if (type === 4) h = 7 + h1 * 5;
    if (type === 5) h = 13 + h1 * 6;
    if (type === 6) h = 2.8 + h1;
    if (type === 8) h = 16;
  }
  const minH = parseFloat(t.min_height) || (parseFloat(t['building:min_level']) || 0) * 3.2;
  const rs = t['roof:shape'];
  const roof = rs ? (rs === 'flat' ? 0 : 1) : 2;
  const named = type === 5 || type === 8 || t.tourism === 'museum' || t.historic ? nm(t.name) : -1;
  buildings.push([type, q(Math.min(h, 80)), roof, named, q(minH), ...flat(r)]);
}
for (const w of osm.ways.values()) {
  const t = w.t;
  if (!t.building || /^(no|construction|roof|ruins|collapsed)$/.test(t.building) || t.location === 'underground') continue;
  const r = ring(w.nd);
  if (r) addBuilding(r, t, w.id);
}
for (const rel of osm.rels.values()) {
  if (rel.t.type !== 'multipolygon' || !rel.t.building || rel.t.building === 'no') continue;
  for (const r of relRings(rel)) addBuilding(r, rel.t, rel.id + '_' + buildings.length);
}

// ---------- strade (grafo) ----------
const CLS = {
  motorway: 0, motorway_link: 0, trunk: 1, trunk_link: 1, primary: 2, primary_link: 2, secondary: 3, secondary_link: 3,
  tertiary: 4, tertiary_link: 4, unclassified: 5, road: 5, residential: 6, living_street: 7, service: 8, pedestrian: 9,
  track: 10, footway: 11, path: 11, cycleway: 11, steps: 11, bridleway: 11,
};
const WIDTH = [11, 9, 9, 8, 7, 6, 6, 5, 4, 6, 3, 2.5];
const runs = [];
const plazas = [];
for (const w of osm.ways.values()) {
  const t = w.t, cls = CLS[t.highway];
  if (cls === undefined || (t.tunnel && t.tunnel !== 'no') || t.indoor === 'yes' || t.level?.startsWith('-')) continue;
  if (/^(sidewalk|crossing|traffic_island)$/.test(t.footway) || t.cycleway === 'crossing' || t.access === 'no') continue;
  if (t.area === 'yes') {
    const r = cls === 9 || cls === 11 ? ring(w.nd) : null;
    if (r) plazas.push(r);
    continue;
  }
  let cur = [];
  for (const id of w.nd) {
    const p = P(id);
    if (p && inside(p, 40)) cur.push(id);
    else {
      if (cur.length > 1) runs.push({ ids: cur, w });
      cur = [];
    }
  }
  if (cur.length > 1) runs.push({ ids: cur, w });
}
const use = new Map();
for (const r of runs) {
  r.ids.forEach((id, i) => use.set(id, (use.get(id) || 0) + (i === 0 || i === r.ids.length - 1 ? 2 : 1)));
}
const nodeIdx = new Map(), nodes = [];
const gnode = (id) => {
  if (!nodeIdx.has(id)) {
    const p = P(id);
    nodeIdx.set(id, nodes.length);
    nodes.push({ x: p.x, z: p.z, f: 0, deg: 0 });
  }
  return nodeIdx.get(id);
};
const edges = [];
for (const { ids, w } of runs) {
  const t = w.t, cls = CLS[t.highway];
  let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || t.junction === 'roundabout' || t.junction === 'circular' || t.highway === 'motorway';
  let seq = ids;
  if (t.oneway === '-1') (seq = ids.slice().reverse()), (oneway = true);
  const lanes = parseInt(t.lanes) || 0;
  let width = parseFloat(t.width) || (lanes ? lanes * (oneway ? 3.4 : 3.1) + 1 : WIDTH[cls]);
  width = Math.max(2, Math.min(width, 20));
  const flags = (oneway ? 1 : 0) | (t.bridge && t.bridge !== 'no' ? 2 : 0) | (t.junction === 'roundabout' ? 4 : 0) | (/_link$/.test(t.highway) ? 8 : 0);
  const name = nm(t.name || t.ref);
  let start = 0;
  for (let i = 1; i < seq.length; i++) {
    if (i === seq.length - 1 || use.get(seq[i]) >= 2) {
      const part = seq.slice(start, i + 1).map(P);
      const s = simplify(part, 0.4);
      const a = gnode(seq[start]), b = gnode(seq[i]);
      if (a !== b || s.length > 2) {
        nodes[a].deg++, nodes[b].deg++;
        edges.push([a, b, cls, flags, name, q(width), ...flat(s.slice(1, -1))]);
      }
      start = i;
    }
  }
}
// semafori: il nodo d'incrocio più vicino
const sig = [...osm.nodes.values()].filter((n) => n.t?.highway === 'traffic_signals' && inside(n));
for (const s of sig) {
  let best = -1, bd = 30;
  nodes.forEach((n, i) => {
    const d = Math.hypot(n.x - s.x, n.z - s.z);
    if (n.deg >= 3 && d < bd) (bd = d), (best = i);
  });
  if (best >= 0) nodes[best].f |= 1;
}

// ---------- ferrovia, acqua, aree ----------
function lines(filter, extra) {
  const out = [];
  for (const w of osm.ways.values()) {
    if (!filter(w.t)) continue;
    let cur = [];
    const flush = () => {
      if (cur.length > 1) out.push([...extra(w.t), ...flat(simplify(cur, 0.5))]);
      cur = [];
    };
    for (const id of w.nd) {
      const p = P(id);
      if (p && inside(p, 60)) cur.push(p);
      else flush();
    }
    flush();
  }
  return out;
}
const rail = lines((t) => /^(rail|light_rail)$/.test(t.railway) && !t.tunnel && !t.service, (t) => [t.bridge ? 1 : 0]);
const platforms = lines((t) => t.railway === 'platform' || t.public_transport === 'platform' && t.railway, () => []);
const RIVW = (t) => {
  const w = parseFloat(t.width);
  if (w > 0) return w;
  if (/adige/i.test(t.name || '')) return 65;
  if (/leno/i.test(t.name || '')) return 16;
  return { river: 14, canal: 6, stream: 4, ditch: 2, drain: 2 }[t.waterway] || 3;
};
const water = lines((t) => /^(river|canal|stream)$/.test(t.waterway) && !(t.tunnel && t.tunnel !== 'no'), (t) => [q(RIVW(t)), nm(t.name)]);

const KIND = (t) => {
  if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank') return 'water';
  if (t.landuse === 'forest' || t.natural === 'wood') return 'forest';
  if (t.landuse === 'vineyard') return 'vineyard';
  if (t.landuse === 'orchard') return 'orchard';
  if (/^(park|garden|dog_park)$/.test(t.leisure) || /^(recreation_ground|village_green)$/.test(t.landuse)) return 'park';
  if (/^(grass|meadow|greenfield)$/.test(t.landuse) || /^(grassland|heath)$/.test(t.natural)) return 'grass';
  if (/^(farmland|farmyard|allotments|plant_nursery)$/.test(t.landuse)) return 'farm';
  if (/^(pitch|sports_centre|stadium|track|playground)$/.test(t.leisure)) return 'pitch';
  if (t.landuse === 'cemetery' || t.amenity === 'grave_yard') return 'cemetery';
  if (t.amenity === 'parking' && t.parking !== 'underground' && !t.building) return 'parking';
  if (/^(industrial|commercial|retail|railway|construction|brownfield|garages)$/.test(t.landuse)) return 'industrial';
  if (t.landuse === 'residential') return 'residential';
  if (/^(scrub|bare_rock|scree|sand|shingle)$/.test(t.natural)) return 'scrub';
  if (t.place === 'square' || t.highway === 'pedestrian') return 'plaza';
  return null;
};
const areas = [];
const addArea = (kind, r) => {
  const c = centroid(r);
  if (Math.abs(area(r)) < 30 || !r.some((p) => inside(p, 200))) return;
  if (area(r) < 0) r.reverse();
  areas.push([kind, ...flat(r)]);
  return c;
};
for (const w of osm.ways.values()) {
  const k = KIND(w.t);
  if (!k || w.t.building) continue;
  const r = ring(w.nd, 0.8);
  if (r) addArea(k, r);
}
for (const rel of osm.rels.values()) {
  const k = rel.t.type === 'multipolygon' && KIND(rel.t);
  if (k) for (const r of relRings(rel)) addArea(k, r);
}
for (const r of plazas) addArea('plaza', r);

// alberi (singoli e filari)
const trees = [];
for (const n of osm.nodes.values()) if (n.t?.natural === 'tree' && inside(n)) trees.push(q(n.x), q(n.z));
for (const w of osm.ways.values()) {
  if (w.t.natural !== 'tree_row') continue;
  const ps = w.nd.map(P).filter(Boolean);
  for (let i = 1; i < ps.length; i++) {
    const L = Math.hypot(ps[i].x - ps[i - 1].x, ps[i].z - ps[i - 1].z), n = Math.max(1, Math.round(L / 8));
    for (let k = 0; k < n; k++) {
      const x = ps[i - 1].x + ((ps[i].x - ps[i - 1].x) * k) / n, z = ps[i - 1].z + ((ps[i].z - ps[i - 1].z) * k) / n;
      if (inside({ x, z })) trees.push(q(x), q(z));
    }
  }
}

// punti di interesse: negozi, benzinai, polizia, ospedale, fontane, bar…
const POI = (t) => {
  if (t.amenity === 'fuel') return 'fuel';
  if (t.amenity === 'police') return 'police';
  if (t.amenity === 'hospital') return 'hospital';
  if (t.amenity === 'fountain') return 'fountain';
  if (t.amenity === 'pharmacy') return 'pharmacy';
  if (/^(bar|cafe|pub|biergarten)$/.test(t.amenity)) return 'bar';
  if (/^(restaurant|fast_food|ice_cream)$/.test(t.amenity)) return 'food';
  if (t.amenity === 'bank') return 'bank';
  if (t.shop === 'car_repair' || t.craft === 'car_repair') return 'garage';
  if (/^(tobacco|convenience|supermarket|kiosk|newsagent|alcohol|beverages|wine|deli|bakery|butcher|greengrocer)$/.test(t.shop)) return 'store';
  if (/^(clothes|shoes|jewelry|boutique|fashion|bag)$/.test(t.shop)) return 'fashion';
  if (t.shop) return 'shop';
  if (t.tourism === 'museum' || t.tourism === 'attraction' || t.historic === 'castle' || t.historic === 'memorial' || t.historic === 'monument') return 'sight';
  if (t.amenity === 'place_of_worship') return 'church';
  return null;
};
const pois = [];
const seenPoi = new Set();
const addPoi = (t, p) => {
  const k = POI(t);
  if (!k || !inside(p)) return;
  const key = k + (t.name || '') + Math.round(p.x / 30) + ',' + Math.round(p.z / 30);
  if (seenPoi.has(key)) return;
  seenPoi.add(key);
  pois.push([k, q(p.x), q(p.z), nm(t.name)]);
};
for (const n of osm.nodes.values()) if (n.t) addPoi(n.t, n);
for (const w of osm.ways.values()) {
  if (!POI(w.t)) continue;
  const ps = w.nd.map(P).filter(Boolean);
  if (ps.length) addPoi(w.t, centroid(ps));
}

const places = [];
for (const n of osm.nodes.values())
  if (n.t?.name && /^(suburb|quarter|neighbourhood|hamlet|village|locality|town)$/.test(n.t.place) && inside(n, 800))
    places.push([n.t.name, q(n.x), q(n.z), n.t.place]);

// monumenti noti (coordinate verificate con Nominatim)
const LM = {
  mart: [45.894, 11.04502], castello: [45.88642, 11.04665], campana: [45.87399, 11.03883], ossario: [45.87161, 11.03404],
  stazione: [45.89122, 11.03299], rosmini: [45.89106, 11.04378], ospedale: [45.88206, 11.04163],
};
const landmarks = Object.fromEntries(Object.entries(LM).map(([k, [la, lo]]) => [k, [q(px(lo)), q(pz(la))]]));

const out = {
  attribution: '© OpenStreetMap contributors (ODbL) · quote Terrain Tiles (Mapzen/AWS: Copernicus EU-DEM, SRTM)',
  bounds: [q(B.minX), q(B.minZ), q(B.maxX), q(B.maxZ)],
  elev,
  elevHi,
  names,
  buildings,
  nodes: nodes.flatMap((n) => [q(n.x), q(n.z), n.f]),
  edges,
  rail,
  platforms,
  water,
  areas,
  trees,
  pois,
  places,
  landmarks,
};
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(
  `map.json ${(fs.statSync(OUT).size / 1e6).toFixed(2)} MB — edifici ${buildings.length}, nodi ${nodes.length}, archi ${edges.length}, ` +
    `semafori ${nodes.filter((n) => n.f & 1).length}, ferrovia ${rail.length}, acqua ${water.length}, aree ${areas.length}, alberi ${trees.length / 2}, poi ${pois.length}, luoghi ${places.length}`,
);
