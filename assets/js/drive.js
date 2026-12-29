// A pretend van on the real road network, for the demo and the tests. It drives between stops
// and through detours, waits at stops and red lights, and reports positions the way a phone does.
import { createRoads } from './roads.js?v=3';

/**
 * `data` is roads.json. `plan` lists where to go: { stop: 0..2, wait: seconds } to serve a stop,
 * or { via: [lat, lng] } to pass through somewhere on the way.
 * `averages` changes how fast each road really is, for testing the learning.
 * Returns { length: seconds, at(s) } with the van's true place and next stop.
 */
export function createDrive(data, plan, { pace = 1, light = () => 0, start = 0, averages = null } = {}) {
  const plain = createRoads(data, averages);
  const vias = plan.filter((p) => p.via).map((p) => plain.toLocal(...p.via));
  const roads = createRoads({ ...data, stops: [...data.stops, ...vias.map((p) => [p.x * 10, p.z * 10])] }, averages);
  const moves = []; // { t0, t1, a, b, next, at }
  let t = 0, here = null, v = 3;
  const targets = plan.map((p) => (p.via ? v++ : p.stop));
  const first = roads.stops[start];
  here = roads.place({ ...roads.toLatLng(first), speed: 0, accuracy: 0 });
  plan.forEach((p, i) => {
    const next = plan.slice(i).find((q) => q.stop !== undefined)?.stop ?? 0;
    const path = roads.path(here, targets[i]);
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1], b = path[k];
      if (b.m - a.m < 0.01 && b.t - a.t < 0.01) continue;
      const wait = b.t - a.t > 1 && b.m - a.m < 0.01 ? 0 : light();
      if (wait) { moves.push({ t0: t, t1: t + wait, a, b: a, next, at: null }); t += wait; }
      const took = (b.t - a.t) * pace;
      moves.push({ t0: t, t1: t + took, a, b, next, at: null });
      t += took;
    }
    here = path.end;
    if (p.stop !== undefined) {
      const q = path[path.length - 1], wait = p.wait ?? 60;
      moves.push({ t0: t, t1: t + wait, a: q, b: q, next: (p.stop + 1) % 3, at: p.stop });
      t += wait;
    }
  });
  return {
    length: t, roads: plain,
    at(s) {
      let lo = 0, hi = moves.length - 1;
      while (lo < hi) { const c = (lo + hi) >> 1; if (moves[c].t1 <= s) lo = c + 1; else hi = c; }
      const { t0, t1, a, b, next, at } = moves[lo], f = Math.min(1, Math.max(0, (s - t0) / Math.max(1e-6, t1 - t0)));
      const far = Math.hypot(b.x - a.x, b.z - a.z);
      return {
        x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, next, at,
        speed: far / Math.max(0.01, t1 - t0), heading: far > 0.1 ? ((Math.atan2(b.x - a.x, a.z - b.z) * 180) / Math.PI + 360) % 360 : null,
      };
    },
  };
}
