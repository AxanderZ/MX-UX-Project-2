// The shuttle's route as distances in meters, and the math to place a GPS reading on it.
// Everything here is plain calculation, so it can be tested without a browser.

const wrapHalf = (d, total) => ((((d + total / 2) % total) + total) % total) - total / 2;
const angleDiff = (a, b) => Math.abs(wrapHalf(a - b, 360));

export function createRoute(data) {
  const [lat0, lng0] = data.origin;
  const M_LAT = 111320, M_LNG = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const flat = data.route.p; // decimeters: x east, z south
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push({ x: flat[i] / 10, z: flat[i + 1] / 10 });
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const total = len[len.length - 1];
  // Distance of each stop, with the return to Curtis Center last: [0, Stop 1, Stop 2, total].
  const stopD = [...data.route.stops.map((i) => len[i]), total];

  const toLocal = (lat, lng) => ({ x: (lng - lng0) * M_LNG, z: (lat0 - lat) * M_LAT });
  const toLatLng = ({ x, z }) => ({ lat: lat0 - z / M_LAT, lng: lng0 + x / M_LNG });
  const wrap = (d) => ((d % total) + total) % total;

  /** Point and compass heading at `d` meters along the loop. */
  function at(d) {
    d = wrap(d);
    let lo = 0, hi = len.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (len[m] <= d) lo = m; else hi = m; }
    const a = pts[lo], b = pts[hi], k = (d - len[lo]) / Math.max(1e-6, len[hi] - len[lo]);
    return {
      x: a.x + (b.x - a.x) * k,
      z: a.z + (b.z - a.z) * k,
      heading: ((Math.atan2(b.x - a.x, a.z - b.z) * 180) / Math.PI + 360) % 360,
    };
  }

  /** Which leg `d` is on: 0 to Stop 1, 1 to Stop 2, 2 back to Curtis Center. */
  const legOf = (d) => (d < stopD[1] ? 0 : d < stopD[2] ? 1 : 2);

  // The map and the trip bar give each leg a third of the loop.
  function toProgress(d) {
    d = wrap(d);
    const i = legOf(d);
    return (i + (d - stopD[i]) / (stopD[i + 1] - stopD[i])) / 3;
  }
  function fromProgress(p) {
    const f = Math.min(2.999999, Math.max(0, p * 3)), i = Math.floor(f);
    return stopD[i] + (stopD[i + 1] - stopD[i]) * (f - i);
  }

  /**
   * Places a GPS reading on the route. Returns { d, error } or null when it is nowhere near.
   * Much of the loop runs both ways along the same road, so the closest point isn't enough:
   * the van's heading and where it was last (`prev`: { d, seconds ago }) pick the direction.
   */
  function match({ lat, lng, speed, heading, accuracy = 0 }, prev = null) {
    const p = toLocal(lat, lng);
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = len[i] - len[i - 1];
      if (L < 1e-6) continue;
      const k = Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / (L * L)));
      const error = Math.hypot(p.x - a.x - (b.x - a.x) * k, p.z - a.z - (b.z - a.z) * k);
      if (error > 100 + accuracy) continue;
      const d = len[i - 1] + L * k;
      let score = error;
      if (heading != null && speed > 2) {
        const road = ((Math.atan2(b.x - a.x, a.z - b.z) * 180) / Math.PI + 360) % 360;
        score += (angleDiff(heading, road) / 180) * 160;
      }
      if (prev) {
        const moved = wrapHalf(d - prev.d, total);
        const reach = 60 + 30 * prev.seconds; // farther than it could have driven
        if (moved < -60) score += Math.min(120, 20 + (-moved - 60) * 0.2);
        else if (moved > reach) score += Math.min(120, 20 + (moved - reach) * 0.2);
      }
      if (!best || score < best.score) best = { d, error, score };
    }
    return best && { d: best.d, error: best.error };
  }

  return { total, stopD, at, wrap, legOf, toProgress, fromProgress, match, toLocal, toLatLng, gap: (a, b) => wrapHalf(b - a, total) };
}

let loading = null;
/** Street and route data, fetched once and shared with the map. */
export const loadData = () => (loading ??= fetch(new URL('../data/concord.json', import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`Map data: ${r.status}`);
  return r.json();
}));
