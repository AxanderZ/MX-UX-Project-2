// Turns a position every ten seconds, and the gaps when there's no signal, into a van that
// drives smoothly along real roads.
//
// Two things are kept apart: what is known (the last reading) and what is estimated (where the
// van has probably got to since). `at()` says how old the reading is, so the page can label it.

export const LATE = 25;          // seconds without a reading before the position is an estimate
const GIVE_UP = 180;             // seconds of silence before the estimate isn't worth showing
const GIVE_UP_WEAK = 390;        // the same where the signal is known to be weak
const COAST = 12;                // seconds the van is carried on at its last known speed
const PRIOR = 400;               // seconds of driving before this trip's own pace counts for half
const BACK = 140;                // meters the van may be ahead of itself and simply wait

export function createVan(roads) {
  let fix = null;                // the last reading: { t, place, speed, next, at, path }
  let line = null;               // what the van is drawn along: [{ x, z, m }]
  let base = 0;                  // meters along `line` where the reading is
  let shown = 0, shownAt = 0;    // meters along `line` where the van is drawn, and when
  let slip = { x: 0, z: 0 };     // offset that melts away when the van changes roads
  let turned = null;             // heading drawn
  const legs = [0, 1, 2].map((i) => roads.time(roads.place({ ...roads.toLatLng(roads.stops[(i + 2) % 3]), accuracy: 0 }), i)); // usual drive to each stop
  // The van leaves Stop 2 the way it was facing when it came in, up Belknap Street.
  const in2 = roads.path(roads.place({ ...roads.toLatLng(roads.stops[1]), accuracy: 0 }), 2);
  if (in2) legs[0] = roads.time(in2.end, 0);
  let real = 0, typical = 0;     // seconds driven lately, and how long that usually takes

  // How this trip compares with a typical one: 1.2 means traffic is a fifth slower.
  const pace = () => Math.min(1.5, Math.max(0.8, (PRIOR + real) / (PRIOR + typical)));

  const lengthOf = (l) => l[l.length - 1].m;
  function pointAt(l, m) {
    let lo = 0, hi = l.length - 1;
    if (hi === 0) return { ...l[0], k: 0 };
    while (hi - lo > 1) { const c = (lo + hi) >> 1; if (l[c].m <= m) lo = c; else hi = c; }
    const a = l[lo], b = l[hi], f = Math.min(1, Math.max(0, (m - a.m) / Math.max(1e-6, b.m - a.m)));
    return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, t: a.t + (b.t - a.t) * f, k: lo };
  }
  /** Where along `l` a point lies: { m, error }, looking no farther than `limit` meters along. */
  function project(l, p, limit = Infinity) {
    let best = null;
    for (let i = 1; i < l.length && l[i - 1].m < limit; i++) {
      const a = l[i - 1], b = l[i], L = Math.hypot(b.x - a.x, b.z - a.z);
      if (L < 1e-6) continue;
      const f = Math.min(1, Math.max(0, ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / (L * L)));
      const error = Math.hypot(p.x - a.x - (b.x - a.x) * f, p.z - a.z - (b.z - a.z) * f);
      if (!best || error < best.error - 0.5) best = { m: a.m + (b.m - a.m) * f, error };
    }
    return best ?? { m: 0, error: Infinity };
  }

  /** Meters along the path after `t` seconds of typical driving from its start. */
  function typicalMeters(path, t) {
    let i = 1;
    while (i < path.length && path[i].t < t) i++;
    if (i >= path.length) return lengthOf(path);
    const a = path[i - 1], b = path[i];
    return a.m + (b.m - a.m) * Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t)));
  }

  /** Meters driven along the way ahead `seconds` after the reading. */
  function advance(seconds) {
    const { path, speed } = fix, moving = speed > 1.5;
    // At its last speed first, but slowing for turns and slower roads ahead as any van would.
    // One that was standing still may just be at a light.
    const coast = moving ? COAST : LATE, c = Math.min(seconds, coast);
    const first = moving ? Math.min(speed * c, typicalMeters(path, c * 1.2)) : 0;
    if (seconds <= coast) return first;
    // Then at the typical speed of each road, stopping at the next stop until the phone says more.
    return typicalMeters(path, pointAt(path, first).t + (seconds - coast) / pace());
  }

  /** `t` is when the reading was taken, in this device's milliseconds. `r` has `next` and maybe `at`. */
  function receive(r, t) {
    if (fix && t < fix.t) return; // older than what we have
    const before = line && shownAt ? { ...pointAt(line, shown), m: shown } : null;
    const prev = fix ? { place: fix.place, seconds: Math.max(0, (t - fix.t) / 1000) } : null;
    const at = r.at ?? null;
    let place = roads.place(r, prev);
    if (at !== null) { const p = roads.stops[at]; place = { ...place, x: p.x, z: p.z }; }
    if (fix && prev.seconds < 90 && fix.next === r.next && fix.at === null && at === null && !fix.off && place.lane !== undefined) {
      const drove = roads.time(fix.place, r.next) - roads.time(place, r.next);
      if (drove > -5 && drove < prev.seconds * 3) { // otherwise it turned off, which says nothing about traffic
        const fade = Math.exp(-prev.seconds / 400);
        real = real * fade + prev.seconds; typical = typical * fade + Math.max(0, drove);
      }
    }
    // Parked at a stop, or somewhere without roads, it stays where it was seen.
    const path = (at === null && roads.path(place, r.next)) || [{ x: place.x, z: place.z, m: 0, t: 0, weak: false }];
    fix = { t, place, speed: r.speed ?? 0, next: r.next, likely: !!r.likely, at, path, way: at === null ? path : roads.path(place, r.next) ?? path, off: place.lane === undefined };

    const old = line;
    line = path; base = 0;
    if (!before) { shown = 0; slip = { x: 0, z: 0 }; shownAt = 0; return; }
    const now = { x: before.x + slip.x, z: before.z + slip.z };
    const on = project(path, before, 900);
    if (on.error < 25) shown = on.m;                                    // already on the way ahead
    else {
      const meet = project(old, path[0]);
      if (meet.error < 30 && meet.m >= before.m - 5) {                  // still has to drive up to it
        const lead = [before, ...old.filter((q) => q.m > before.m && q.m < meet.m)].map((q) => ({ ...q, m: q.m - before.m, t: 0 }));
        base = Math.max(0, meet.m - before.m);
        line = [...lead, ...path.map((q) => ({ ...q, m: q.m + base }))];
      }
      shown = 0;
    }
    const p = pointAt(line, shown);
    slip = { x: now.x - p.x, z: now.z - p.z };
    if (Math.hypot(slip.x, slip.z) > 700) slip = { x: 0, z: 0 };        // too far to be driving: jump
  }

  function reset() { fix = null; line = null; shownAt = 0; turned = null; slip = { x: 0, z: 0 }; real = typical = 0; }

  /** The van at time `t`, or null before the first reading. */
  function at(t) {
    if (!fix) return null;
    const age = Math.max(0, (t - fix.t) / 1000);
    const m = advance(age), target = base + m, dt = shownAt ? Math.min(1, Math.max(0, (t - shownAt) / 1000)) : 0;
    const gap = target - shown;
    if (!shownAt || Math.abs(gap) > 700) shown = target;
    else if (gap > 0 || gap < -BACK) shown += gap * (1 - Math.exp(-dt / 1.6));
    // A little ahead of itself: wait, rather than rolling backward.
    const melt = Math.exp(-dt / 0.7);
    slip.x *= melt; slip.z *= melt;
    shownAt = t || 1;

    const p = pointAt(line, shown), a = line[p.k], b = line[p.k + 1];
    if (b && Math.hypot(b.x - a.x, b.z - a.z) > 0.1) {
      const want = ((Math.atan2(b.x - a.x, a.z - b.z) * 180) / Math.PI + 360) % 360;
      turned = turned === null ? want : turned + ((((want - turned) % 360) + 540) % 360 - 180) * (1 - Math.exp(-dt / 0.25));
    } else if (turned === null) turned = fix.place.heading ?? 0;

    const soon = pointAt(fix.path, m), end = fix.path[fix.path.length - 1];
    const weak = fix.path.some((q) => q.weak && q.t < 120);
    const out = {
      x: p.x + slip.x, z: p.z + slip.z, heading: ((turned % 360) + 360) % 360,
      way: fix.way, gone: fix.at === null ? Math.max(0, shown - base) : 0, // the road ahead, and how much of it is behind
      legs, nextStop: fix.next, likely: fix.likely, silent: age, estimated: age > LATE, lost: age > (weak ? GIVE_UP_WEAK : GIVE_UP),
    };
    if (out.lost) { out.x = fix.place.x; out.z = fix.place.z; } // where it was last seen, no guessing
    if (fix.at !== null) return { ...out, mode: 'boarding', atStop: fix.at, progress: fix.at / 3 };
    // Without a road under it there's only a rough time, and no estimate to drive.
    const seconds = fix.off ? Math.max(20, roads.time(fix.place, fix.next) - age) : (end.t - soon.t) * pace();
    // An estimate gets less certain the longer the silence and the drive, and delays are likelier
    // than time made up. tests/reliability.mjs checks how often the real time falls inside.
    const early = out.estimated ? 20 + 0.1 * seconds + 0.2 * age : 0, late = out.estimated ? 40 + 0.15 * seconds + 0.35 * age : 0;
    return {
      ...out, mode: 'driving', about: fix.off, secondsToNext: seconds,
      range: [Math.max(0, seconds - early), seconds + late],
      waiting: out.estimated && !fix.off && m >= end.m - 1,
      progress: ((fix.next + 2) % 3 + Math.min(0.98, Math.max(0.02, 1 - seconds / legs[fix.next]))) / 3,
    };
  }

  return { legs, receive, reset, at };
}
