// Checks the road network, the next-stop logic and the van's motion. Run: node --test tests/tracker.test.mjs
// tests/reliability.mjs does the same with many random trips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { createRoads } = await import('../assets/js/roads.js');
const { createTrip } = await import('../assets/js/trip.js');
const { createVan } = await import('../assets/js/van.js');
const { createDrive } = await import('../assets/js/drive.js');
const { createFreshness } = await import('../assets/js/freshness.js');
const file = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const data = JSON.parse(file('assets/data/roads.json'));
const roads = createRoads(data);
const MONUMENT = { via: [42.4668, -71.3497] }, BARNES = { via: [42.4760, -71.3585] }, BARRETTS = { via: [42.4725, -71.3672] };

const reading = (w) => ({ ...roads.toLatLng(w), speed: w.speed, heading: w.heading, accuracy: 6 });
/** Runs the phone's logic over a drive and lists what it said: 'to 1', 'at 1', ... */
function said(plan) {
  const drive = createDrive(data, plan), trip = createTrip(roads), out = [];
  for (let s = 0; s < drive.length; s += 2) {
    const a = trip.update(reading(drive.at(s)), s * 1000), key = a.at === null ? `to ${a.next}` : `at ${a.at}`;
    if (out.at(-1) !== key) out.push(key);
  }
  return out.join(', ');
}

test('every road can be driven to every stop, in a sensible time', () => {
  for (const [from, to, min, max] of [[0, 1, 6, 8], [1, 2, 1.5, 3], [2, 0, 6.5, 8.5]]) {
    const t = roads.time(roads.place({ ...roads.toLatLng(roads.stops[from]), accuracy: 0 }), to) / 60;
    assert.ok(t > min && t < max, `${from} to ${to}: ${t.toFixed(1)} min`);
  }
  for (let i = 0; i < data.nodes.length; i += 14) {
    const p = roads.place({ ...roads.toLatLng({ x: data.nodes[i] / 10, z: data.nodes[i + 1] / 10 }), accuracy: 5 });
    for (const s of [0, 1, 2]) assert.ok(roads.time(p, s) < 45 * 60);
  }
});

test('the usual run', () => assert.equal(said([{ stop: 1 }, { stop: 2 }, { stop: 0 }, { stop: 1 }]), 'to 1, at 1, to 2, at 2, to 0, at 0, to 1, at 1'));
test('drives past Stop 1: switches to Stop 2', () => assert.equal(said([{ stop: 2 }, { stop: 0 }]), 'to 1, to 2, at 2, to 0, at 0'));
test('heads home after Stop 1: switches to Curtis Center', () => assert.equal(said([{ stop: 1 }, { stop: 0 }]), 'to 1, at 1, to 2, to 0, at 0'));
test('skipping one stop doesn’t carry over to the next run', () => assert.equal(said([{ stop: 2 }, { stop: 0 }, { stop: 1 }, { stop: 2 }]), 'to 1, to 2, at 2, to 0, at 0, to 1, at 1, to 2, at 2'));
test('other roads are not mistaken for a skipped stop', () => {
  for (const via of [MONUMENT, BARNES, BARRETTS]) {
    assert.equal(said([via, { stop: 1 }, { stop: 2 }, via, { stop: 0 }]), 'to 1, at 1, to 2, at 2, to 0, at 0');
  }
});
test('one wild GPS reading changes nothing', () => {
  const drive = createDrive(data, [{ stop: 1 }, { stop: 2 }]), trip = createTrip(roads);
  for (let s = 0; s < 300; s += 2) {
    const r = reading(drive.at(s));
    if (s % 60 === 58) r.lat += 0.006;
    assert.equal(trip.update(r, s * 1000).next, 1, `${s}s`);
  }
});
test('switched on in the middle of a run', () => {
  for (const [s, next] of [[200, 1], [900, 0]]) {
    const drive = createDrive(data, [{ stop: 1 }, { stop: 2 }, { stop: 0 }]);
    assert.equal(createTrip(roads).update(reading(drive.at(s)), 0).next, next);
  }
});

const placeOn = (drive, s, next) => ({ ...reading(drive.at(s)), next });
test('no signal: the van drives on, says so, and never passes the next stop', () => {
  const drive = createDrive(data, [{ stop: 1 }]), van = createVan(roads);
  for (let s = 0; s <= 150; s += 10) { van.receive(placeOn(drive, s, 1), s * 1000); van.at(s * 1000); }
  let last = Infinity;
  for (let s = 151; s < 700; s++) {
    const v = van.at(s * 1000), left = roads.toStop(v, 1);
    assert.equal(v.estimated, s - 150 > 25, `${s}s`);
    if (v.estimated && !v.lost) assert.ok(v.range[1] - v.range[0] >= 60);
    if (s === 330) { const w = drive.at(s); assert.ok(Math.hypot(v.x - w.x, v.z - w.z) < 400, 'three minutes on, it is about right'); }
    if (!v.lost) last = left;
  }
  assert.ok(last < 5, 'it waits at the stop');
  assert.equal(van.at(520 * 1000).waiting, true);
  assert.equal(van.at(700 * 1000).lost, true);
});
test('no signal in town is given up on sooner', () => {
  const van = createVan(roads), drive = createDrive(data, [{ stop: 1 }, { stop: 2, wait: 5 }]);
  van.receive(placeOn(drive, 500, 2), 0);
  assert.equal(van.at(170000).lost, false);
  assert.equal(van.at(190000).lost, true);
});
test('small corrections never roll the van backward', () => {
  const drive = createDrive(data, [{ stop: 1 }]), van = createVan(roads);
  let before = null, backward = 0, forward = 0;
  for (let s = 0; s < 360; s += 0.1) {
    const tenth = Math.round(s * 10);
    // Every other position arrives four seconds late, so the van is drawn ahead of it.
    if (tenth % 100 === 0) van.receive(placeOn(drive, Math.max(0, s - (tenth % 200 ? 4 : 0)), 1), s * 1000);
    const v = van.at(s * 1000), h = (v.heading * Math.PI) / 180;
    if (before) {
      const along = (v.x - before.x) * Math.sin(h) - (v.z - before.z) * Math.cos(h);
      if (along < 0) backward -= along; else forward += along;
    }
    before = v;
  }
  assert.ok(forward > 4500, `drove ${forward.toFixed(0)} m`);
  assert.ok(backward < 15, `rolled back ${backward.toFixed(0)} m in all`);
});
test('where the map has no roads there is still a rough time', () => {
  const van = createVan(roads);
  van.receive({ lat: 42.4885, lng: -71.3385, speed: 5, heading: 200, accuracy: 8, next: 1 }, 0);
  const v = van.at(1000);
  assert.equal(v.about, true);
  assert.ok(v.secondsToNext > 120 && v.secondsToNext < 1500);
});

test('the driver app carries the same files', () => {
  for (const [ours, app] of [['js/roads.js', 'roads.js.txt'], ['js/trip.js', 'trip.js.txt'], ['data/roads.json', 'roads.json']]) {
    assert.ok(file(`assets/${ours}`) === file(`driver-app/Core/Shared/${app}`), `${ours} changed: run driver-app/sync.sh`);
  }
});

test('age is right even when the visitor’s clock is wrong', () => {
  for (const off of [0, 5 * 60000, -5 * 60000]) {
    const f = createFreshness();
    for (let i = 0; i < 4; i++) f.note(i * 10000, i * 10000 + 200 + off);
    assert.ok(f.age(30200 + off) < 500, `${off}: ${f.age(30200 + off)}`);
    assert.ok(Math.abs(f.age(100000 + off) - 70000) < 1000);
  }
  const old = createFreshness();
  old.note(0, 3600000); // a position left from an hour ago
  assert.ok(old.age(3600000) >= 3599999);
  assert.equal(createFreshness().age(0), Infinity);
});
