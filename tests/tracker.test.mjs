// Replays the demo's readings through the real matching code. Run: node --test tests/tracker.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.location = { search: '' };
const { createRoute } = await import('../assets/js/route.js');
const { createVan } = await import('../assets/js/van.js');
const { createFreshness } = await import('../assets/js/freshness.js');
const { demoReading } = await import('../assets/js/demo.js');
const { getShuttleState } = await import('../assets/js/schedule.js');

const route = createRoute(JSON.parse(readFileSync(new URL('../assets/data/concord.json', import.meta.url))));
const T0 = new Date(2027, 0, 4, 15, 45).getTime();
const truth = (t) => route.wrap(route.fromProgress(getShuttleState(new Date(t)).progress));

test('coordinates and distances convert both ways', () => {
  for (let d = 0; d < route.total; d += 97) {
    const p = route.at(d), ll = route.toLatLng(p), q = route.toLocal(ll.lat, ll.lng);
    assert.ok(Math.hypot(p.x - q.x, p.z - q.z) < 0.01);
    assert.ok(Math.abs(route.fromProgress(route.toProgress(d)) - d) < 0.1);
  }
  assert.ok(Math.abs(route.toLatLng(route.at(0)).lat - 42.5) < 0.001);
});

test('three loops: right place, right direction, never backward, right stops', () => {
  const van = createVan(route);
  let prev = null, worst = 0;
  const calls = [];
  for (let t = T0; t < T0 + 60 * 60000; t += 100) {
    if ((t - T0) % 10000 === 0) van.receive(demoReading(route, new Date(t)), t);
    const s = van.at(t), d = route.fromProgress(s.progress);
    if (prev !== null) assert.ok(route.gap(prev, d) > -30, `rolled back ${route.gap(prev, d)} m at ${(t - T0) / 1000}s`);
    prev = d;
    if (t > T0 + 20000) worst = Math.max(worst, Math.abs(route.gap(d, truth(t))));
    const key = s.mode === 'boarding' ? `at ${s.atStop}` : `to ${s.nextStop}`;
    if (calls.at(-1) !== key) calls.push(key);
  }
  assert.ok(worst < 250, `off by up to ${worst.toFixed(0)} m`);
  const loop = ['to 1', 'at 1', 'to 2', 'at 2', 'to 0', 'at 0'];
  const seq = calls[0] === 'at 0' ? calls.slice(1) : calls;
  seq.forEach((c, i) => assert.equal(c, loop[i % 6], seq.join(', ')));
  assert.ok(seq.length >= 17);
});

test('on Lowell Road the heading tells out from back, even with no history', () => {
  let checked = 0;
  for (let d = 300; d < route.stopD[1] - 900; d += 60) {
    const p = route.at(d);
    const out = route.match({ ...route.toLatLng(p), speed: 12, heading: p.heading, accuracy: 8 });
    assert.ok(Math.abs(route.gap(d, out.d)) < 60, `out at ${d}: ${out.d}`);
    const back = route.match({ ...route.toLatLng(p), speed: 12, heading: (p.heading + 180) % 360, accuracy: 8 });
    if (back.error < 30) { checked++; assert.ok(back.d > route.stopD[2], `back at ${d}: ${back.d}`); }
  }
  assert.ok(checked > 20);
});

test('stopped in traffic on Lowell Road keeps its direction', () => {
  for (const d of [2500, route.total - 2500]) {
    const van = createVan(route), p = route.at(d);
    van.receive({ ...route.toLatLng(p), speed: 12, heading: p.heading, accuracy: 8 }, 0);
    for (let i = 1; i < 12; i++) {
      van.receive({ ...route.toLatLng({ x: p.x + (i % 3) * 3, z: p.z }), speed: 0, heading: null, accuracy: 15 }, i * 10000);
    }
    const s = van.at(120000);
    assert.equal(s.nextStop, d < 5000 ? 1 : 0);
    assert.equal(s.mode, 'driving');
  }
});

test('off the route it is shown where it is, and it recovers', () => {
  const van = createVan(route);
  van.receive({ lat: 42.47, lng: -71.335, speed: 9, heading: 90, accuracy: 8 }, 0);
  const s = van.at(10);
  assert.equal(s.mode, 'detour');
  assert.ok(s.x > 1400 && s.z < -1200 && s.heading === 90);
  van.receive(demoReading(route, new Date(T0 + 120000)), 10000);
  assert.equal(van.at(10010).mode, 'driving');
});

test('a silent phone never drives on, or past a stop', () => {
  const run = (start) => {
    const van = createVan(route), p = route.at(start);
    van.receive({ ...route.toLatLng(p), speed: 15, heading: p.heading, accuracy: 8 }, 0);
    let d;
    for (let t = 0; t < 120000; t += 100) d = route.fromProgress(van.at(t).progress);
    return d;
  };
  const d = run(3000);
  assert.ok(d > 3100 && d < 3200, String(d));
  assert.ok(run(route.stopD[1] - 100) < route.stopD[1]);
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
