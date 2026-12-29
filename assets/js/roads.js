// The road network: where the van is on it, and how long the drive to each stop takes.
//
// The website and the driver app run this same file, so both always agree (the app has a copy,
// see driver-app/README.md). Keep it free of imports and of anything only a browser has.
//
// Every road counts once per direction, so "on Lowell Road toward town" and "on Lowell Road
// toward campus" are different places. That is what makes passing a stop noticeable: the way
// back suddenly includes turning around.

const M_PER_S = 0.44704;     // one mph; the data holds typical speeds, not limits
const TURN = 4;              // seconds lost turning at a junction
const U_TURN = 150;          // seconds a turn-around counts for on a road: vans hardly ever do it
const U_TURN_LOT = 20;       // the same in a parking lot or on a campus drive
const JUNCTION = 25;         // meters
const OFF_ROAD_SPEED = 5;    // m/s in a straight line, where the map has no roads

const angleBetween = (a, b) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/** `averages` (see learn.js) corrects the usual speeds with what real rides have shown. */
export function createRoads(data, averages = null) {
  const [lat0, lng0] = data.origin;
  // Meters per degree. These must be the ones concord.json was made with, or the van and its path
  // drift off the drawn map: 32 m at Curtis Center when they once differed.
  const M_LAT = 110540, M_LNG = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const toLocal = (lat, lng) => ({ x: (lng - lng0) * M_LNG, z: (lat0 - lat) * M_LAT });
  const toLatLng = ({ x, z }) => ({ lat: lat0 - z / M_LAT, lng: lng0 + x / M_LNG });
  const node = (i) => ({ x: data.nodes[2 * i] / 10, z: data.nodes[2 * i + 1] / 10 });

  // Learning works in stretches: a road, in one direction, about a kilometer at a time.
  const [townX, townZ] = data.stops[1].map((v) => v / 10);
  const stretchOf = (name, p) => {
    const away = (q) => Math.hypot(q.x - townX, q.z - townZ), a = away(p[0]), b = away(p[p.length - 1]);
    return `${name || 'Unnamed'}|${b < a ? 'to town' : 'from town'}|${Math.floor((a + b) / 2000)}`;
  };

  // Lane 2i runs along edge i as drawn, lane 2i+1 the other way. One-way streets have only the first.
  const lanes = [];
  const leaving = data.nodes.map(() => []); // node -> lanes that start there
  const entering = data.nodes.map(() => []);
  data.edges.forEach(([a, b, mph, flags, name, mid], i) => {
    const pts = [node(a)];
    for (let k = 0; k < mid.length; k += 2) pts.push({ x: mid[k] / 10, z: mid[k + 1] / 10 });
    pts.push(node(b));
    const add = (id, from, to, p) => {
      const len = [0];
      for (let k = 1; k < p.length; k++) len.push(len[k - 1] + Math.hypot(p[k].x - p[k - 1].x, p[k].z - p[k - 1].z));
      const heading = (k) => ((Math.atan2(p[k + 1].x - p[k].x, p[k].z - p[k + 1].z) * 180) / Math.PI + 360) % 360;
      const length = Math.max(0.1, len[len.length - 1]);
      const stretch = stretchOf(data.names[name], p);
      lanes[id] = { id, from, to, pts: p, len, length, stretch, pace: (averages ? averages.factor(stretch) : 1) / (mph * M_PER_S), weak: !!(flags & 4) || !!averages?.weak(stretch), service: !!(flags & 2), name: data.names[name], first: heading(0), last: heading(p.length - 2), heading,
        x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)), z0: Math.min(...p.map((q) => q.z)), z1: Math.max(...p.map((q) => q.z)) };
      leaving[from].push(id);
      entering[to].push(id);
    };
    add(2 * i, a, b, pts);
    if (!(flags & 1)) add(2 * i + 1, b, a, pts.slice().reverse());
  });
  const back = (id) => lanes[id ^ 1];
  const around = (lane) => (lane.service ? U_TURN_LOT : U_TURN);
  const turn = (a, b) => (b.id === (a.id ^ 1) ? around(a) : angleBetween(a.last, b.first) > 50 ? TURN : 0);

  /** Nearest point of a lane: { s: meters along it, error: meters away, k: piece of the line }. */
  function onLane(lane, p) {
    let best = null;
    for (let k = 0; k < lane.pts.length - 1; k++) {
      const a = lane.pts[k], b = lane.pts[k + 1], L = lane.len[k + 1] - lane.len[k];
      const f = L < 1e-6 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / (L * L)));
      const error = Math.hypot(p.x - a.x - (b.x - a.x) * f, p.z - a.z - (b.z - a.z) * f);
      if (!best || error < best.error) best = { s: lane.len[k] + L * f, error, k };
    }
    return best;
  }

  function heap() {
    const h = [];
    return {
      push(cost, id) {
        let i = h.push([cost, id]) - 1;
        while (i && h[(i - 1) >> 1][0] > h[i][0]) { const j = (i - 1) >> 1; [h[i], h[j]] = [h[j], h[i]]; i = j; }
      },
      pop() {
        const top = h[0], end = h.pop();
        if (h.length) {
          h[0] = end;
          for (let i = 0; ;) {
            const l = 2 * i + 1, r = l + 1;
            let m = i;
            if (l < h.length && h[l][0] < h[m][0]) m = l;
            if (r < h.length && h[r][0] < h[m][0]) m = r;
            if (m === i) break;
            [h[i], h[m]] = [h[m], h[i]]; i = m;
          }
        }
        return top;
      },
      get size() { return h.length; },
    };
  }

  // For each stop, seconds from the start of every lane to that stop. Worked out once.
  const stops = data.stops.map(([x, z]) => {
    const p = { x: x / 10, z: z / 10 };
    let best = null;
    for (const lane of lanes) if (lane) { const hit = onLane(lane, p); if (!best || hit.error < best.error - 1e-6) best = { ...hit, id: lane.id }; }
    const spots = new Map([[best.id, best.s]]);
    if (back(best.id)) spots.set(best.id ^ 1, lanes[best.id].length - best.s);
    const cost = new Float64Array(lanes.length).fill(Infinity), q = heap();
    for (const [id, s] of spots) { cost[id] = s * lanes[id].pace; q.push(cost[id], id); }
    while (q.size) {
      const [c, id] = q.pop();
      if (c > cost[id]) continue;
      const lane = lanes[id];
      for (const pid of entering[lane.from]) {
        const prev = lanes[pid], t = c + turn(prev, lane) + prev.length * prev.pace;
        if (t < cost[pid]) { cost[pid] = t; q.push(t, pid); }
      }
    }
    return { ...p, spots, cost };
  });

  function onward(lane, stop) {
    let best = Infinity, next = null;
    for (const id of leaving[lane.to]) {
      const t = turn(lane, lanes[id]) + stop.cost[id];
      if (t < best) { best = t; next = id; }
    }
    return { time: best, next };
  }

  function laneTime(id, s, i) {
    const lane = lanes[id], stop = stops[i], spot = stop.spots.get(id);
    if (spot !== undefined && spot >= s - 5) return Math.max(0, spot - s) * lane.pace;
    return (lane.length - s) * lane.pace + onward(lane, stop).time;
  }
  // Turning around where it is, if that's quicker than carrying on to somewhere to turn.
  const turned = (place) => (back(place.lane) ? { lane: place.lane ^ 1, s: lanes[place.lane].length - place.s } : null);

  /** Seconds of driving from a place to stop `i`. */
  function time(place, i) {
    if (place.lane === undefined) return place.toRoad / OFF_ROAD_SPEED + (place.near ? time(place.near, i) : Math.hypot(place.x - stops[i].x, place.z - stops[i].z) / OFF_ROAD_SPEED);
    const t = laneTime(place.lane, place.s, i), r = turned(place);
    return r ? Math.min(t, around(lanes[r.lane]) + laneTime(r.lane, r.s, i)) : t;
  }

  /** Whether the van is pointed the quick way to stop `i`. */
  function facing(place, i) {
    const r = place.lane === undefined ? null : turned(place);
    return !r || laneTime(place.lane, place.s, i) <= laneTime(r.lane, r.s, i);
  }

  // Lanes that can be reached from `place` within `limit` meters, and how far each start is.
  function reachable(place, limit) {
    const dist = new Map([[place.lane, -place.s]]), q = heap();
    q.push(-place.s, place.lane);
    while (q.size) {
      const [d, id] = q.pop();
      if (d > dist.get(id)) continue;
      const lane = lanes[id];
      for (const n of leaving[lane.to]) {
        const next = d + lane.length + (n === (id ^ 1) ? (lane.service ? 30 : 600) : 0);
        if (next < limit && next < (dist.get(n) ?? Infinity)) { dist.set(n, next); q.push(next, n); }
      }
    }
    return dist;
  }

  /**
   * Places a GPS reading on the network. `prev` is { place, seconds ago }, if there is one.
   * Returns { lane, s, x, z, error }, or { x, z, toRoad, near } where there's no road.
   */
  function place({ lat, lng, speed, heading, accuracy }, prev = null) {
    const p = toLocal(lat, lng), moving = heading != null && speed > 2;
    const range = 35 + Math.min(60, accuracy ?? 0);
    const last = prev && prev.seconds < 90 && prev.place.lane !== undefined ? prev : null;
    const could = last ? 80 + 32 * last.seconds : 0;
    const likely = last ? 60 + 1.5 * last.seconds * Math.max(4, speed ?? 0, last.place.speed ?? 0) : 0;
    const reach = last ? reachable(last.place, could) : null;
    let best = null;
    for (const lane of lanes) {
      if (!lane || p.x < lane.x0 - range || p.x > lane.x1 + range || p.z < lane.z0 - range || p.z > lane.z1 + range) continue;
      const hit = onLane(lane, p);
      if (hit.error > range) continue;
      let score = hit.error + (lane.service ? 6 : 0);
      // Right at a junction, don't claim the van has gone one way until it clearly has.
      if (hit.s < JUNCTION && !(last && last.place.lane === lane.id)) score += JUNCTION - hit.s;
      if (moving) score += (angleBetween(heading, lane.heading(hit.k)) / 180) * 160;
      if (reach) {
        const start = reach.get(lane.id);
        const drove = start === undefined ? null : start + hit.s;
        let odd = 0; // how badly this fits with where the van just was
        if (drove === null || drove > could) odd = 70;
        else if (lane.id === last.place.lane && drove < -40) odd = 50;
        else if (lane.id === (last.place.lane ^ 1)) odd = lane.service ? 25 : 60;
        else odd = Math.min(60, Math.max(0, drove - likely) * 0.3);
        // A clear heading is better evidence than the last reading, which may have been wrong.
        score += moving ? odd * 0.4 : odd;
      }
      if (!best || score < best.score) best = { lane: lane.id, s: hit.s, error: hit.error, score };
    }
    if (best) return { lane: best.lane, s: best.s, error: best.error, speed: speed ?? 0, ...pointOn(best.lane, best.s) };
    // No road here: remember the nearest one.
    let nearest = null;
    for (const lane of lanes) {
      const hit = lane && onLane(lane, p);
      if (hit && (!nearest || hit.error < nearest.error)) nearest = { lane: lane.id, s: hit.s, error: hit.error };
    }
    return { x: p.x, z: p.z, heading: heading ?? 0, toRoad: nearest ? nearest.error : 0, near: nearest && { lane: nearest.lane, s: nearest.s } };
  }

  function pointOn(id, s) {
    const lane = lanes[id];
    let k = 0;
    while (k < lane.len.length - 2 && lane.len[k + 1] < s) k++;
    const a = lane.pts[k], b = lane.pts[k + 1], f = Math.min(1, Math.max(0, (s - lane.len[k]) / Math.max(1e-6, lane.len[k + 1] - lane.len[k])));
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
  }

  /**
   * The drive from a place to stop `i`: points with the meters (`m`) and seconds (`t`) to each,
   * and whether the signal is usually weak there. `end` is the place it finishes.
   */
  function path(from, i) {
    let { lane: id, s } = from, t = 0, m = 0;
    if (id === undefined) return null;
    const r = turned(from);
    if (r && around(lanes[id]) + laneTime(r.lane, r.s, i) < laneTime(id, s, i)) { id = r.lane; s = r.s; t = around(lanes[id]); }
    const stop = stops[i], out = [{ ...pointOn(id, s), m, t, weak: lanes[id].weak }];
    for (let guard = 0; guard < 2000; guard++) {
      const lane = lanes[id], spot = stop.spots.get(id);
      const end = spot !== undefined && spot >= s - 5 ? Math.max(s, spot) : lane.length;
      for (let k = 0; k < lane.len.length; k++) {
        if (lane.len[k] <= s || lane.len[k] >= end) continue;
        out.push({ ...lane.pts[k], m: m + lane.len[k] - s, t: t + (lane.len[k] - s) * lane.pace, weak: lane.weak });
      }
      m += end - s; t += (end - s) * lane.pace;
      out.push({ ...pointOn(id, end), m, t, weak: lane.weak });
      if (spot !== undefined && spot >= s - 5) return Object.assign(out, { end: { lane: id, s: end } });
      const next = onward(lane, stop).next;
      if (next === null) return out;
      t += turn(lane, lanes[next]);
      id = next; s = 0;
    }
    return out;
  }

  /** Seconds the drive between two nearby places usually takes, or null if one doesn't lead to the other. */
  function between(a, b) {
    if (a.lane === undefined || b.lane === undefined) return null;
    if (a.lane === b.lane) return b.s - a.s > -40 ? (b.s - a.s) * lanes[a.lane].pace : null;
    const first = lanes[a.lane], left = first.length - a.s;
    const seen = new Map([[a.lane, left * first.pace]]), todo = [[a.lane, left]];
    let best = null;
    while (todo.length) {
      const [id, m] = todo.shift(), t = seen.get(id);
      for (const n of leaving[lanes[id].to]) {
        if (n === (id ^ 1)) continue;
        const start = t + turn(lanes[id], lanes[n]);
        if (n === b.lane) { const end = start + b.s * lanes[n].pace; if (best === null || end < best) best = end; continue; }
        const end = start + lanes[n].length * lanes[n].pace;
        if (m + lanes[n].length < 400 && end < (seen.get(n) ?? Infinity)) { seen.set(n, end); todo.push([n, m + lanes[n].length]); }
      }
    }
    return best;
  }
  const stretch = (p) => (p.lane === undefined ? '' : lanes[p.lane].stretch);

  // Whether the phone tends to lose signal around `p`.
  const weakAt = (p) => lanes.some((l) => l && l.weak && onLane(l, p).error < 40);
  const toStop = (p, i) => Math.hypot(p.x - stops[i].x, p.z - stops[i].z);
  return { toLocal, toLatLng, place, time, facing, path, between, stretch, toStop, weakAt, stops: stops.map(({ x, z }) => ({ x, z })), nameOf: (p) => (p.lane === undefined ? '' : lanes[p.lane].name) };
}
