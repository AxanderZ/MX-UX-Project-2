// Checks the road network, the next-stop logic and the van's motion. Run: node --test tests/tracker.test.mjs
// tests/reliability.mjs does the same with many random trips.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.location = { search: '' };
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
  for (const [ours, app] of [['js/roads.js', 'roads.js.txt'], ['js/trip.js', 'trip.js.txt'], ['js/learn.js', 'learn.js.txt'], ['data/roads.json', 'roads.json']]) {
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

const { predictRides, rideTime } = await import('../assets/js/rides.js');
const { formatClock } = await import('../assets/js/schedule.js');
const monday = (h, m) => new Date(2027, 0, 4, h, m);
const shown = (van, now) => {
  const { when, rides } = predictRides(van, now);
  return [when, ...rides.map((r) => r.stops.map((x) => rideTime(x, now, formatClock).replace(' pm', '')).join(' '))];
};
const LIVE = { kind: 'live', mode: 'driving', legs: [420, 420, 180], estimated: false, lost: false };
test('the next three rides follow the van', () => {
  assert.deepEqual(shown({ ...LIVE, nextStop: 1, secondsToNext: 240 }, monday(16, 0)), ['live', '– 4:04 4:08', '~4:15 ~4:22 ~4:26', '~4:35 ~4:42 ~4:46']);
  // Three minutes later it is still three minutes from Stop 1, so everything moves.
  assert.equal(shown({ ...LIVE, nextStop: 1, secondsToNext: 180 }, monday(16, 3))[1], '– 4:06 4:10');
  assert.equal(shown({ ...LIVE, nextStop: 2, secondsToNext: 60 }, monday(16, 5))[1], '– – 4:06', 'Stop 1 was skipped');
  const home = shown({ ...LIVE, nextStop: 0, secondsToNext: 120 }, monday(16, 10));
  assert.equal(home.length, 4, 'heading home: three new rides');
  assert.equal(home[1], '~4:13 ~4:20 ~4:24');
  assert.equal(shown({ ...LIVE, mode: 'boarding', atStop: 0, nextStop: 1 }, monday(16, 0))[1], 'Here now 4:07 4:11');
  assert.equal(shown({ ...LIVE, mode: 'boarding', atStop: 2, nextStop: 0 }, monday(16, 0))[1], '– – Here now');
  assert.match(shown({ ...LIVE, estimated: true, nextStop: 1, secondsToNext: 240 }, monday(16, 0))[1], /^– ~4:04/);
});
test('the roads line up with the drawn map', () => {
  const map = JSON.parse(readFileSync(new URL('../assets/data/concord.json', import.meta.url)));
  const line = [];
  for (let i = 0; i < map.route.p.length; i += 2) line.push({ x: map.route.p[i] / 10, z: map.route.p[i + 1] / 10 });
  const off = (p) => Math.min(...line.slice(1).map((b, i) => {
    const a = line[i], dx = b.x - a.x, dz = b.z - a.z, f = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(p.x - a.x - dx * f, p.z - a.z - dz * f);
  }));
  const net = createRoads(JSON.parse(readFileSync(new URL('../assets/data/roads.json', import.meta.url))));
  for (const i of [0, 1, 2]) {
    const start = net.place({ ...net.toLatLng(net.stops[(i + 2) % 3]), accuracy: 0 });
    assert.ok(net.toStop(start, (i + 2) % 3) < 12, `stop ${(i + 2) % 3} is on a road`);
    const far = net.path(start, i).filter((p) => off(p) > 3 && net.toStop(p, (i + 2) % 3) > 120);
    assert.deepEqual(far, [], `the usual way to stop ${i} is the drawn one`);
  }
});
test('waits learned from past rides move the later rides', () => {
  const waits = [300, 60, 60], van = { ...LIVE, nextStop: 1, secondsToNext: 240 };
  assert.equal(predictRides({ ...van, waits }, monday(16, 0)).rides[1].stops[0].at - predictRides(van, monday(16, 0)).rides[1].stops[0].at, 4 * 60000);
  // Before opening, too.
  assert.match(shown({ kind: 'off', legs: [420, 600, 180], waits }, monday(9, 0))[1], /^~3:45 ~3:55 /);
});
test('no ride is promised past closing, or when the van can’t be seen', () => {
  assert.equal(shown({ ...LIVE, nextStop: 0, secondsToNext: 120 }, monday(18, 30)).length, 3);
  assert.equal(shown({ ...LIVE, nextStop: 1, secondsToNext: 120 }, monday(18, 58)).length, 2);
  assert.equal(shown({ ...LIVE, nextStop: 0, secondsToNext: 120 }, monday(19, 10))[0], 'tomorrow');
  assert.deepEqual(shown({ kind: 'off' }, monday(16, 0)), ['unknown']);
  assert.deepEqual(shown({ ...LIVE, lost: true, nextStop: 1, secondsToNext: 1 }, monday(16, 0)), ['unknown']);
  assert.match(shown({ kind: 'off' }, monday(9, 0)).join('|'), /^today\|~3:45 /);
  assert.match(shown({ kind: 'off' }, new Date(2027, 0, 8, 20, 0)).join('|'), /^tomorrow\|~12:30 /);
});
