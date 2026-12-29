// Predicts the next three rides from where the van is now. The van runs on demand, so there is no
// timetable: each ride is worked out from the one before it, and is less certain the later it is.
import { SCHEDULE, dayKey, LEGS } from './schedule.js?v=3';

const COUNT = 3;
const SEC = 1000, MIN = 60 * SEC;

function hoursOn(now, days = 0) {
  const at = ([h, m]) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const { open, close } = SCHEDULE[dayKey(at([12, 0]))];
  return { open: at(open).getTime(), close: at(close).getTime() };
}

/**
 * `van` is what getVan() returns. The answer is { when, rides }:
 *   when   'live' (from the van), 'today' or 'tomorrow' (not running yet), or 'unknown' (open,
 *          but the van's place isn't known)
 *   rides  up to three of { stops: [{ at: ms, state }] } for Curtis Center, Stop 1 and Stop 2.
 *          A later ride's stops also carry its `leave` time.
 *          state is 'passed', 'here', 'due' (the ride under way) or 'about' (a later one).
 */
export function predictRides(van, now) {
  const t = now.getTime(), { open, close } = hoursOn(now);
  // Drive times to Curtis Center, Stop 1 and Stop 2, each from the stop before.
  const legs = van.legs ? van.legs.map((s) => s * SEC) : [LEGS[2], LEGS[0], LEGS[1]].map((l) => l.drive * MIN);
  // The wait at Stop 1, Stop 2 and Curtis Center: learned from past rides, or the usual one.
  const DWELL = van.waits ? [1, 2, 0].map((i) => van.waits[i] * SEC) : LEGS.map((l) => l.dwell * MIN);
  const loop = legs[1] + DWELL[0] + legs[2] + DWELL[1] + legs[0];
  // Rides one after another from `leave`. The last one is back at Curtis Center by `end`.
  const series = (leave, end, count) => {
    const out = [];
    for (; out.length < count && leave + loop <= end; leave += loop + DWELL[2]) {
      const first = leave + legs[1];
      out.push({ stops: [leave, first, first + DWELL[0] + legs[2]].map((at) => ({ at, leave, state: 'about' })) });
    }
    return out;
  };
  const upcoming = (days) => { const h = hoursOn(now, days); return series(h.open, h.close, COUNT); };

  if (van.mode === undefined || van.lost) {
    if (t < open) return { when: 'today', rides: upcoming(0) };
    return t < close ? { when: 'unknown', rides: [] } : { when: 'tomorrow', rides: upcoming(1) };
  }

  const rides = [];
  const here = van.mode === 'boarding' ? van.atStop : null;
  let back; // when the van is next at Curtis Center
  if (here === null && van.nextStop === 0) back = t + van.secondsToNext * SEC;
  else {
    // The ride under way, or boarding now. People can still catch it at a stop it hasn't reached.
    const stops = [];
    let at = t;
    for (const i of [0, 1, 2]) {
      if (i < (here ?? van.nextStop)) stops.push({ at: null, state: 'passed' });
      else if (i === here) {
        stops.push({ at, state: 'here' });
        at += DWELL[(i + 2) % 3] / 2;
      } else {
        at += here === null && i === van.nextStop ? van.secondsToNext * SEC : legs[i];
        stops.push({ at, state: van.estimated || van.likely ? 'about' : 'due' });
        at += DWELL[i - 1];
      }
    }
    rides.push({ stops });
    back = at + legs[0];
  }
  // The demo van drives at any hour, so its rides don't stop at closing time.
  rides.push(...series(back + DWELL[2], van.kind === 'demo' ? Infinity : close, COUNT - rides.length));
  return rides.length ? { when: 'live', rides } : { when: 'tomorrow', rides: upcoming(1) };
}

/**
 * When to be there, in ms. A ride more than 15 minutes off leaves at a time rounded down to five
 * minutes, and its stops move with it, so nobody arrives too late.
 */
export const rideAt = ({ at, leave }, now) => at - (leave !== undefined && leave - now > 15 * MIN ? leave % (5 * MIN) : 0);

export function rideTime(x, now, format) {
  if (x.state === 'passed') return '–';
  if (x.state === 'here') return 'Here now';
  return (x.state === 'about' ? '~' : '') + format(new Date(rideAt(x, now)));
}
