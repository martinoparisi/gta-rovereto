// Decodifica data/map.json (coordinate in decimetri, x = est, z = sud) in strutture comode.
import raw from '../data/map.json';

const pts = (a, from) => {
  const out = [];
  for (let i = from; i + 1 < a.length; i += 2) out.push({ x: a[i] / 10, z: a[i + 1] / 10 });
  return out;
};
const nm = (i) => (i >= 0 ? raw.names[i] : null);

export const M = {
  attribution: raw.attribution,
  bounds: { minX: raw.bounds[0] / 10, minZ: raw.bounds[1] / 10, maxX: raw.bounds[2] / 10, maxZ: raw.bounds[3] / 10 },
  elev: raw.elev,
  elevHi: raw.elevHi,
  buildings: raw.buildings.map((b, i) => ({ id: i, type: b[0], h: b[1] / 10, roof: b[2], name: nm(b[3]), minH: b[4] / 10, pts: pts(b, 5) })),
  nodes: [],
  rail: raw.rail.map((r) => ({ bridge: !!r[0], pts: pts(r, 1) })),
  platforms: raw.platforms.map((r) => pts(r, 0)),
  water: raw.water.map((w) => ({ width: w[0] / 10, name: nm(w[1]), pts: pts(w, 2) })),
  areas: raw.areas.map((a) => ({ kind: a[0], pts: pts(a, 1) })),
  trees: pts(raw.trees, 0),
  pois: raw.pois.map((p) => ({ kind: p[0], x: p[1] / 10, z: p[2] / 10, name: nm(p[3]) })),
  places: raw.places.map((p) => ({ name: p[0], x: p[1] / 10, z: p[2] / 10, kind: p[3] })),
  landmarks: Object.fromEntries(Object.entries(raw.landmarks).map(([k, v]) => [k, { x: v[0] / 10, z: v[1] / 10 }])),
};
for (let i = 0; i < raw.nodes.length; i += 3)
  M.nodes.push({ id: i / 3, x: raw.nodes[i] / 10, z: raw.nodes[i + 1] / 10, signal: !!(raw.nodes[i + 2] & 1), edges: [] });
M.edges = raw.edges.map((e, id) => {
  const a = M.nodes[e[0]], b = M.nodes[e[1]];
  const p = [{ x: a.x, z: a.z }, ...pts(e, 6), { x: b.x, z: b.z }];
  const cum = [0];
  for (let k = 1; k < p.length; k++) cum.push(cum[k - 1] + Math.hypot(p[k].x - p[k - 1].x, p[k].z - p[k - 1].z));
  a.edges.push(id);
  if (e[1] !== e[0]) b.edges.push(id);
  return {
    id, a: e[0], b: e[1], cls: e[2], oneway: !!(e[3] & 1), bridge: !!(e[3] & 2), roundabout: !!(e[3] & 4), link: !!(e[3] & 8),
    name: nm(e[4]), width: e[5] / 10, pts: p, cum, len: cum[cum.length - 1],
  };
});
// classi percorribili dal traffico
export const DRIVABLE = (cls) => cls <= 7;
