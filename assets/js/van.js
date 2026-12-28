// Turns a position every ten seconds into a van that drives smoothly along the route.
import { LEGS } from './schedule.js?v=3';

const STOP_RADIUS = 60;   // meters; the van counts as at a stop inside this, when still
const STILL = 1.5;        // meters per second
const LOOKAHEAD = 12;     // seconds the van may be carried forward on its last known speed

export function createVan(route) {
  let fix = null;   // the last reading, placed on the route
  let shown = null; // where the van is drawn, in meters along the loop
  let shownAt = 0;

  /** `t` is when the reading was taken, in this device's milliseconds. */
  function receive(r, t) {
    const speed = r.speed ?? 0;
    const prev = fix && !fix.off ? { d: fix.d, seconds: Math.max(0, (t - fix.t) / 1000) } : null;
    const hit = route.match(r, prev && prev.seconds < 120 ? prev : null);
    if (!hit) {
      const p = route.toLocal(r.lat, r.lng);
      fix = { off: true, t, x: p.x, z: p.z, heading: r.heading ?? 0 };
      shown = null;
      return;
    }
    let atStop = null;
    if (speed < STILL) {
      route.stopD.forEach((s, i) => { if (Math.abs(route.gap(hit.d, s)) < STOP_RADIUS) atStop = i % 3; });
    }
    fix = { d: atStop === null ? hit.d : route.stopD[atStop], speed, t, atStop };
  }

  function reset() { fix = null; shown = null; }

  /** Where the van is at time `t`, or null before the first reading. */
  function at(t) {
    if (!fix) return null;
    if (fix.off) return { mode: 'detour', x: fix.x, z: fix.z, heading: fix.heading };

    // Carry on at the last known speed until the next reading, but never past the next stop.
    let target = fix.d;
    if (fix.atStop === null) {
      const ahead = fix.speed * Math.min(LOOKAHEAD, Math.max(0, (t - fix.t) / 1000));
      target += Math.min(ahead, Math.max(0, route.stopD[route.legOf(route.wrap(fix.d)) + 1] - fix.d - 1));
    }
    if (shown === null) shown = target;
    else {
      const gap = route.gap(shown, target), dt = Math.max(0, (t - shownAt) / 1000);
      if (Math.abs(gap) > 700) shown = target;                       // too far to be driving: jump
      else if (gap > 0 || gap < -80 || fix.atStop !== null) shown += gap * (1 - Math.exp(-dt / 1.6));
      // Slightly ahead of the van: wait for it, rather than rolling backward.
    }
    shownAt = t;
    shown = route.wrap(shown);

    if (fix.atStop !== null && Math.abs(route.gap(shown, fix.d)) < 25) {
      return { mode: 'boarding', atStop: fix.atStop, nextStop: (fix.atStop + 1) % 3, progress: fix.atStop / 3 };
    }
    const leg = route.legOf(shown);
    const left = (route.stopD[leg + 1] - shown) / (route.stopD[leg + 1] - route.stopD[leg]);
    return { mode: 'driving', nextStop: (leg + 1) % 3, progress: route.toProgress(shown), secondsToNext: left * LEGS[leg].drive * 60 };
  }

  return { receive, reset, at };
}
