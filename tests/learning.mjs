// Teaches the learning code with weeks of simulated rides, then checks that predictions got better.
//   node tests/learning.mjs [weeks] [seed]
// The simulated town has its own truth, which the code is never told: Lowell Road and Main Street
// are slower than usual, more so early on weekdays, and the van waits longer at Curtis Center.
import { readFileSync } from 'node:fs';
import { createRoads } from '../assets/js/roads.js';
import { createTrip } from '../assets/js/trip.js';
import { createLearner, createAverages, timeOfWeek } from '../assets/js/learn.js';
import { createDrive } from '../assets/js/drive.js';

const data = JSON.parse(readFileSync(new URL('../assets/data/roads.json', import.meta.url)));
const weeks = Number(process.argv[2]) || 2;
let seed = Number(process.argv[3]) || 1;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const between = (a, b) => a + (b - a) * rnd();
const bell = () => (rnd() + rnd() + rnd() + rnd() - 2) * 1.7;
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, info); };

const truth = (time) => ({
  factor: (key) => (key.startsWith('Lowell Road') ? 1.3 : key.startsWith('Main Street') ? 1.6 : 1) * (time === 'weekday-early' ? 1.2 : 1),
  weak: () => false,
});
const WAIT = { 'weekday-early': [300, 50, 40], other: [540, 50, 40] };
const waits = (time) => WAIT[time] ?? WAIT.other;

const usual = createRoads(data);
const drives = {}; // one per time of week and plan: only traffic differs between rides
const PLANS = [[{ stop: 1 }, { stop: 2 }, { stop: 0 }], [{ stop: 1 }, { stop: 2 }, { stop: 0 }], [{ stop: 2 }, { stop: 0 }], [{ stop: 1 }, { stop: 0 }]];

/** One ride from Curtis Center and back, seen by the phone every two seconds. */
function ride(learner, start, { jam = 0 } = {}) {
  const time = timeOfWeek(start), plan = PLANS[Math.floor(rnd() * PLANS.length)], mean = waits(time);
  const drive = createDrive(data, plan.map((p) => ({ ...p, wait: mean[p.stop] * between(0.5, 1.5) })), { averages: truth(time), pace: between(0.9, 1.1) });
  let gx = 0, gz = 0;
  for (let s = 0; s < drive.length + jam; s += 2) {
    const w = drive.at(s < 200 ? s : Math.max(200, s - jam)), stuck = s >= 200 && s < 200 + jam; // broken down on the road
    gx = gx * 0.9 + bell() * 2.5; gz = gz * 0.9 + bell() * 2.5;
    const r = { ...usual.toLatLng({ x: w.x + gx, z: w.z + gz }), accuracy: 8, speed: stuck ? 0 : Math.max(0, w.speed + bell() * 0.4), heading: w.speed > 1 && !stuck && w.heading !== null ? (w.heading + bell() * 8 + 360) % 360 : null };
    const t = start + s * 1000, a = trip.update(r, t);
    learner.follow(trip.place, a.at, t);
    // No signal on the middle of Barnes Hill's stretch of Lowell Road.
    learner.signal(!usual.stretch(trip.place).startsWith('Lowell Road|from town|2'), t);
  }
  return start + (drive.length + jam) * 1000;
}

const NY = Date.UTC(2027, 0, 4, 20, 45); // Monday 3:45 pm in Concord
const DAY = 86400000;
let trip = createTrip(usual), learner = createLearner(usual, null), saved = null, rides = 0;
for (let day = 0; day < weeks * 7; day++) {
  const weekend = day % 7 > 4;
  let t = NY + day * DAY - (weekend ? 3.25 * 3600000 : 0);
  const end = NY + day * DAY + 3.2 * 3600000;
  trip = createTrip(usual);
  while (t < end) { t = ride(learner, t); rides++; }
  // The app is restarted every night, and only what it saved is left.
  saved = learner.save();
  learner = createLearner(usual, saved);
}
console.log(`${rides} rides, ${(saved.length / 1024).toFixed(1)} KB of averages`);

/** How far off the predicted drives are, in seconds, with these averages. */
function error(averagesFor) {
  let sum = 0, n = 0;
  for (const t of [NY, NY + 2.5 * 3600000, NY + 5 * DAY, NY + 5 * DAY + 2.5 * 3600000]) {
    const guess = createRoads(data, averagesFor(t)), real = createRoads(data, truth(timeOfWeek(t)));
    for (const [from, to] of [[0, 1], [1, 2], [2, 0], [0, 2]]) {
      const p = usual.place({ ...usual.toLatLng(usual.stops[from]), accuracy: 0 });
      sum += Math.abs(guess.time(p, to) - real.time(p, to)); n++;
    }
  }
  return sum / n;
}
const before = error(() => null), after = error((t) => createAverages(saved, t));
check('drive times are much closer after learning', after < before * 0.45, `${before.toFixed(0)} s off before, ${after.toFixed(0)} s after`);
for (const [name, t] of [['weekday early', NY], ['weekend late', NY + 5 * DAY + 2.5 * 3600000]]) {
  const learned = createAverages(saved, t).waits, real = waits(timeOfWeek(t));
  check(`waits, ${name}`, learned.every((v, i) => Math.abs(v - real[i]) < Math.max(20, real[i] * 0.25)), `learned ${learned.map(Math.round)}, really ${real}`);
}
const a = createAverages(saved, NY);
check('finds where signal drops, and only there', a.weak('Lowell Road|from town|2') && !a.weak('Lowell Road|from town|1') && !a.weak('Main Street|to town|0'));

// One terrible ride: broken down for 40 minutes.
const calm = createRoads(data, createAverages(saved, NY)), jammed = createLearner(usual, saved);
trip = createTrip(usual);
ride(jammed, NY + weeks * 7 * DAY, { jam: 2400 });
const shaken = createRoads(data, createAverages(jammed.save(), NY)), p0 = usual.place({ ...usual.toLatLng(usual.stops[0]), accuracy: 0 });
const moved = Math.abs(shaken.time(p0, 1) - calm.time(p0, 1));
check('one breakdown barely changes anything', moved < 15, `${moved.toFixed(1)} s`);

const slow = createLearner(usual, saved); trip = createTrip(usual); ride(slow, NY + weeks * 7 * DAY, { jam: 400 });
const slower = Math.abs(createRoads(data, createAverages(slow.save(), NY)).time(p0, 1) - calm.time(p0, 1));
check('nor does one bad traffic jam', slower < 20, `${slower.toFixed(1)} s`);

// A single ride must not swing the predictions either.
const one = createLearner(usual, null); trip = createTrip(usual); ride(one, NY);
const f = createAverages(one.save(), NY).factor('Lowell Road|to town|2');
check('one ride only nudges the usual times', f >= 1 && f < 1.35, f.toFixed(2));

for (const [name, bad] of [['nothing', null], ['damaged text', '{"v":1,'], ['wrong shapes', '{"v":1,"roads":{"Lowell Road|to town|2":{"all":["x",1,2]}},"waits":[],"signal":{"a":5}}'], ['absurd numbers', '{"v":1,"roads":{"Lowell Road|to town|2":{"all":[50,999999,1]}},"waits":{"0":{"all":[50,99999999]}},"signal":{}}']]) {
  const x = createAverages(bad, NY), t = createRoads(data, x).time(p0, 1);
  check(`reads ${name} safely`, Number.isFinite(t) && t < 1500 && x.waits.every((v) => v >= 15 && v <= 1200), `${t.toFixed(0)} s`);
}
const kept = JSON.parse(saved), big = [];
JSON.stringify(kept, (k, v) => { if (typeof v === 'number' && v > 1e6) big.push(v); return v; });
const labels = new Set([kept.roads, kept.waits].flatMap((x) => Object.values(x).flatMap(Object.keys)));
check('holds no dates, clock times or coordinates', !big.length && [...labels].every((l) => /^(all|(weekday|weekend)-(early|late))$/.test(l)), [...labels].join(', '));
if (failed) process.exitCode = 1;
