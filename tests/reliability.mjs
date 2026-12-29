// Simulates many shuttle trips and measures the map against the truth.
//   node tests/reliability.mjs [trips] [seed]
// Every trip has its own traffic, red lights and GPS error. Some skip stops, take other roads,
// or lose signal. The phone's logic (trip.js) and the website's (van.js) are the real ones.
// Exits with an error when a target is missed.
import { readFileSync } from 'node:fs';
import { createTrip } from '../assets/js/trip.js';
import { createVan, LATE } from '../assets/js/van.js?v=5';
import { createDrive } from '../assets/js/drive.js?v=3';

const data = JSON.parse(readFileSync(new URL('../assets/data/roads.json', import.meta.url)));
const trips = Number(process.argv[2]) || 1000;
let seed = Number(process.argv[3]) || 1;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const between = (a, b) => a + (b - a) * rnd();
const bell = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;
const pick = (list) => list[Math.floor(rnd() * list.length)];

// Other ways between campus and town: Monument Street, Barnes Hill Road, Barretts Mill Road.
const DETOURS = [[42.4668, -71.3497], [42.4760, -71.3585], [42.4725, -71.3672]];
// Errands on the far side of town. They pass a stop's turn and come back, which looks just like
// skipping it, so here the test is that the answer is right again by the time it matters.
const ERRANDS = [[42.4602, -71.3650], [42.4640, -71.3440]];
const plans = {
  usual: () => [{ stop: 1 }, { stop: 2 }, { stop: 0 }],
  skip1: () => [{ stop: 2 }, { stop: 0 }],
  skip2: () => [{ stop: 1 }, { stop: 0 }],
  detourOut: () => [{ via: pick(DETOURS) }, { stop: 1 }, { stop: 2 }, { stop: 0 }],
  detourBack: () => [{ stop: 1 }, { stop: 2 }, { via: pick(DETOURS) }, { stop: 0 }],
  errand: () => [{ via: pick(ERRANDS) }, { stop: 1 }, { stop: 2 }, { stop: 0 }],
  detourSkip: () => [{ via: pick(DETOURS) }, { stop: 2 }, { stop: 0 }],
};

const stats = {};
const note = (key, v) => (stats[key] ??= []).push(v);
const q = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const wrong = {};
const example = {};

for (let n = 0; n < trips; n++) {
  const kind = Object.keys(plans)[n % 7], dropout = rnd() < 0.5;
  const pace = between(0.75, 1.1); // the typical times already include an average wait at lights
  const plan = plans[kind]().map((p) => (p.stop !== undefined ? { ...p, wait: between(15, 90) } : p));
  const drive = createDrive(data, plan, { pace, light: () => (rnd() < 0.012 ? between(8, 45) : 0) });
  const roads = drive.roads, trip = createTrip(roads), van = createVan(roads);

  // When each stop is really reached, and when the van really gave up on one.
  const reach = [];
  for (let s = 0; s < drive.length; s++) { const w = drive.at(s); if (w.at !== null && reach.at(-1)?.stop !== w.at) reach.push({ stop: w.at, s }); }
  const arrival = (s) => reach.find((r) => r.s >= s);

  // One dropout, up to 5 minutes, starting anywhere on the run.
  const from = dropout ? between(30, drive.length - 120) : Infinity, to = from + between(40, 300);
  let gx = 0, gz = 0, told = null, next = null, missed = null, drawn = null, back = null;
  for (let s = 0; s < drive.length - 1; s += 1) {
    const w = drive.at(s);
    if (s % 2 === 0) {
      gx = gx * 0.9 + bell() * 2.5; gz = gz * 0.9 + bell() * 2.5;
      const bad = rnd() < 0.004 ? 70 : 0;
      const reading = {
        ...roads.toLatLng({ x: w.x + gx + bad * bell(), z: w.z + gz + bad * bell() }), accuracy: bad ? 65 : 8,
        speed: Math.max(0, w.speed + bell() * 0.4), heading: w.speed > 1 && w.heading !== null ? (w.heading + bell() * 8 + 360) % 360 : null,
      };
      told = { ...reading, ...trip.update(reading, s * 1000) };
    }
    if (told.next !== next) { next = told.next; }
    // How long after passing a skipped stop's turn the phone notices. Until then nobody could know.
    if (w.at === null && told.next !== 0 && told.next < (w.next || 3)) {
      const left = roads.time(roads.place({ ...roads.toLatLng(w), speed: w.speed, heading: w.heading, accuracy: 5 }), told.next);
      if (missed === null || missed.stop !== told.next) missed = { stop: told.next, least: left, s };
      else if (left < missed.least) { missed.least = left; missed.s = s; }
    } else if (missed && w.at === null) { note(`skip noticed after (s)`, s - missed.s); missed = null; }
    else if (missed) { note('skip only noticed on arrival', 1); missed = null; }
    // A stop dropped although the van does go there is the worst mistake.
    const close = Math.min(...[0, 1, 2].map((i) => roads.toStop(w, i))) < 80; // rolling into the stop
    if (!close && w.at === null && w.next !== 0 && (told.next === 0 || told.next > w.next)) { wrong[kind] = (wrong[kind] ?? new Set()).add(n); if (process.env.TRACE) console.log(kind, n, s, 'said', told.next, 'really', w.next, 'xz', w.x | 0, w.z | 0, 'gps', gx.toFixed(0), gz.toFixed(0), JSON.stringify([0, 1, 2].map((i) => Math.round(roads.time(roads.place(told), i)))));
      example[kind] ??= `${n} at ${s}s: said ${told.next}, really ${w.next}`; }

    const quiet = s >= from && s < to;
    if (s % 10 === 0 && !quiet || (back === null && s >= to)) van.receive(told, s * 1000);
    if (s >= to && back === null) back = s;
    const seen = van.at(s * 1000);
    const off = Math.hypot(seen.x - w.x, seen.z - w.z);
    if (!seen.estimated && s > 20 && !(back !== null && s - back < 15)) note('place, live (m)', off);
    if (back !== null && s - back === 15) note('place, 15 s after signal returns (m)', off);
    if (seen.estimated && s - from < 300) note('place, estimated (m)', off);
    // Arrival time, once the phone knows the stop.
    if (seen.mode === 'driving' && w.at === null && told.next === w.next && seen.nextStop === w.next) {
      const real = arrival(s).s - s, err = seen.secondsToNext - real;
      if (seen.estimated) {
        note(`arrival, estimated, ${kind === 'errand' ? 'errand' : kind.startsWith('detour') ? 'other roads' : 'usual road'} (s)`, Math.abs(err)); if (kind !== 'errand') {
          const age = seen.silent < 60 ? 'under 1 min' : seen.silent < 180 ? '1-3 min' : '3-5 min';
          note(`range holds, silent ${age}`, real >= Math.floor(seen.range[0] / 60) * 60 && real <= Math.ceil(seen.range[1] / 60) * 60 ? 1 : 0); note('range width (min)', Math.ceil(seen.range[1] / 60) - Math.floor(seen.range[0] / 60)); note(`bias, silent ${age} (s)`, err);
        }
      } else note(`arrival, live, ${kind === 'errand' ? 'errand' : kind.startsWith('detour') ? 'other roads' : 'usual road'} (s)`, Math.abs(err));
      if (seen.estimated !== (seen.silent > LATE)) note('estimate shown as live', 1);
    }
    if (drawn && Math.hypot(seen.x - drawn.x, seen.z - drawn.z) > 200) note('jumps', 1);
    drawn = seen;
  }
}

for (const [k, list] of Object.entries(stats)) {
  const v = Float64Array.from(list).sort();
  console.log(`${k.padEnd(42)} n ${String(v.length).padStart(8)}   mean ${(v.reduce((x, y) => x + y, 0) / v.length).toFixed(2).padStart(7)}   median ${q(v, 0.5).toFixed(0).padStart(5)}   90% ${q(v, 0.9).toFixed(0).padStart(5)}   99% ${q(v, 0.99).toFixed(0).padStart(5)}`);
}
for (const k of Object.keys(wrong)) console.log(`stop dropped by mistake, ${k}: ${wrong[k].size} of ${Math.ceil(trips / 7)} trips (e.g. trip ${example[k]})`);

for (const k of Object.keys(stats).filter((n) => n.startsWith('arrival') && !n.includes('errand')).sort()) {
  const within = (s) => `${Math.round((stats[k].filter((v) => v <= s).length / stats[k].length) * 100)}%`;
  console.log(`${k.padEnd(42)} within 1 min ${within(60)}, 2 min ${within(120)}, 3 min ${within(180)}`);
}

// The targets.
const at = (k, p) => q(Float64Array.from(stats[k] ?? [Infinity]).sort(), p), mean = (k) => stats[k].reduce((x, y) => x + y, 0) / stats[k].length;
const ordinary = Object.keys(wrong).filter((k) => k !== 'errand').reduce((n, k) => n + wrong[k].size, 0);
const targets = [
  ['no stop dropped by mistake on ordinary trips', ordinary === 0],
  ['an estimate is never shown as live', !stats['estimate shown as live']],
  ['usual road: half of arrival times within 40 s, 9 in 10 within 2.5 min', at('arrival, live, usual road (s)', 0.5) < 40 && at('arrival, live, usual road (s)', 0.9) < 150],
  ['no signal: 9 in 10 arrival times within 2.5 min', at('arrival, estimated, usual road (s)', 0.9) < 150],
  ['no signal: the range holds 8 times in 10', mean('range holds, silent 1-3 min') > 0.8],
  ['signal back for 15 s: 9 in 10 within 100 m', at('place, 15 s after signal returns (m)', 0.9) < 100],
  ['a skipped stop is noticed within 45 s, usually', at('skip noticed after (s)', 0.5) < 45],
];
for (const [name, ok] of targets) console.log(ok ? 'PASS' : 'FAIL', name);
if (targets.some(([, ok]) => !ok)) process.exitCode = 1;
