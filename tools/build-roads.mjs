// Builds assets/data/roads.json, the road network used for arrival times, from OpenStreetMap.
//   node tools/build-roads.mjs <overpass.json>
// The query is in tools/roads-query.txt. Map data © OpenStreetMap contributors, ODbL.
import { readFileSync, writeFileSync } from 'node:fs';

const osm = JSON.parse(readFileSync(process.argv[2]));
const file = new URL('../assets/data/', import.meta.url);
const map = JSON.parse(readFileSync(new URL('concord.json', file)));
const [lat0, lng0] = map.origin;
const M_LAT = 110540, M_LNG = 111320 * Math.cos((lat0 * Math.PI) / 180); // the same as in assets/js/roads.js

const pos = new Map();
for (const e of osm.elements) if (e.type === 'node') pos.set(e.id, [(e.lon - lng0) * M_LNG, (lat0 - e.lat) * M_LAT]);
const stops = map.route.stops.map((i) => [map.route.p[2 * i] / 10, map.route.p[2 * i + 1] / 10]);
const near = (id, r) => stops.some((s, i) => Math.hypot(pos.get(id)[0] - s[0], pos.get(id)[1] - s[1]) < r[i]);

// Typical speed in mph where no limit is posted.
const TYPICAL = { motorway: 55, trunk: 45, primary: 30, secondary: 30, tertiary: 30, unclassified: 25, residential: 25, living_street: 10, service: 10 };
const ways = osm.elements.filter((e) => {
  if (e.type !== 'way') return false;
  const t = e.tags;
  if (t.access === 'no') return false;
  if (t.highway !== 'service' && t.access !== 'private') return true;
  // Driveways and private lanes only matter around the stops: campus roads and the parking lot.
  if (e.nodes.some((n) => near(n, [700, 200, 200]))) return t.service !== 'driveway' || e.nodes.some((n) => near(n, [250, 60, 60]));
  return !t.service && t.access !== 'private';
});

const uses = new Map();
for (const w of ways) w.nodes.forEach((n, i) => uses.set(n, (uses.get(n) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1)));
let edges = [];
for (const w of ways) {
  const t = w.tags, link = t.highway.replace('_link', '');
  const mph = link === 'service' ? 10 : parseFloat(t.maxspeed) || TYPICAL[link];
  const one = t.oneway === 'yes' || t.junction === 'roundabout' || t.junction === 'circular' || link === 'motorway';
  let run = [w.nodes[0]];
  for (let i = 1; i < w.nodes.length; i++) {
    run.push(w.nodes[i]);
    if (uses.get(w.nodes[i]) > 1 || i === w.nodes.length - 1) {
      edges.push({ a: run[0], b: run.at(-1), p: run, mph, one, name: t.name ?? '', service: link === 'service' });
      run = [w.nodes[i]];
    }
  }
}

// Keep what can be driven to and from Curtis Center.
const reach = (fwd) => {
  const next = new Map();
  const add = (a, b) => (next.get(a) ?? next.set(a, []).get(a)).push(b);
  for (const e of edges) { add(fwd ? e.a : e.b, fwd ? e.b : e.a); if (!e.one) add(fwd ? e.b : e.a, fwd ? e.a : e.b); }
  let start = null, best = Infinity;
  for (const n of next.keys()) { const [x, z] = pos.get(n), d = Math.hypot(x - stops[0][0], z - stops[0][1]); if (d < best) { best = d; start = n; } }
  const seen = new Set([start]), todo = [start];
  while (todo.length) for (const n of next.get(todo.pop()) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  return seen;
};
const out = reach(true), back = reach(false);
const before = edges.length;
edges = edges.filter((e) => [e.a, e.b].every((n) => out.has(n) && back.has(n)));

// The middle of Lowell Road, away from campus and town, is where the phone tends to lose signal.
const mid = (e) => { const [x, z] = pos.get(e.p[e.p.length >> 1]); return [x, z]; };
const weak = (e) => {
  if (e.name !== 'Lowell Road') return false;
  const [x, z] = mid(e);
  return Math.hypot(x - stops[0][0], z - stops[0][1]) > 700 && Math.hypot(x - stops[1][0], z - stops[1][1]) > 900;
};

const ids = new Map(), nodes = [];
const id = (n) => { if (!ids.has(n)) { ids.set(n, ids.size); nodes.push(...pos.get(n).map((v) => Math.round(v * 10))); } return ids.get(n); };
const names = [];
const nameId = (n) => { let i = names.indexOf(n); if (i < 0) i = names.push(n) - 1; return i; };
// Vans don't reach the posted limit in the center of town, with its lights, crossings and parked
// cars. These two numbers make the usual loop take the drive times in schedule.js (7, 3, 7 min).
const TOWN = 0.52, OPEN = 1.2;
// Narrow streets the van doesn't use. At the usual speed they'd look a few seconds quicker than
// Belknap Street, its real way home.
const AVOID = ['Middle Street', 'Academy Lane'], NARROW = 0.6;
const pace = (e) => { const [x, z] = mid(e); return Math.round(e.mph * (AVOID.includes(e.name) ? NARROW : 1) * (Math.min(...[1, 2].map((i) => Math.hypot(x - stops[i][0], z - stops[i][1]))) < 550 ? TOWN : OPEN) * 10) / 10; };
const rows = edges.map((e) => [
  id(e.a), id(e.b), pace(e), (e.one ? 1 : 0) | (e.service ? 2 : 0) | (weak(e) ? 4 : 0), nameId(e.name),
  e.p.slice(1, -1).flatMap((n) => pos.get(n).map((v) => Math.round(v * 10))),
]);
const text = JSON.stringify({ source: '© OpenStreetMap contributors, ODbL', origin: map.origin, stops: stops.map((s) => s.map((v) => Math.round(v * 10))), names, nodes, edges: rows });
writeFileSync(new URL('roads.json', file), text);
console.log(`${ways.length} ways, ${before} edges, kept ${edges.length}, ${ids.size} nodes, ${(text.length / 1024).toFixed(0)} KB`);
