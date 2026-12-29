// TEMPORARY: stands in for the shuttle's phone until the driver app is running.
//
// It drives a pretend van on the real roads and sends positions in the same form the phone does,
// every ten seconds, using the phone's own logic for the next stop. It runs inside each visitor's
// own page and never writes to the database, so it can't be mistaken for, or overwrite, the real
// van. The site labels it "Demo".
//
// It retires itself: once the phone has shared even one position, the demo stops for good.
// To remove it by hand, set DEMO to false.
//
// Add `?demo` to the address to see it anyway, or one of these to see a special case, starting as
// the van leaves Curtis Center (add `&speed=5` to hurry it along, `&offset=3` to skip 3 minutes):
//   ?demo=skip1    drives past Stop 1       ?demo=signal   loses signal on Lowell Road
//   ?demo=skip2    heads home after Stop 1  ?demo=detour   takes other roads both ways
import { SCHEDULE, dayKey, LOOP_MIN, simNow } from './schedule.js?v=3';
import { createDrive } from './drive.js?v=3';
import { createTrip } from './trip.js?v=3';

export const DEMO = true;

const params = new URLSearchParams(globalThis.location?.search ?? '');
export const demoForced = params.has('demo') || params.has('speed') || params.has('offset');

const MONUMENT = { via: [42.4668, -71.3497] }, BARNES = { via: [42.4760, -71.3585] };
const PLANS = {
  usual: [{ stop: 1 }, { stop: 2 }, { stop: 0 }],
  skip1: [{ stop: 2 }, { stop: 0 }],
  skip2: [{ stop: 1 }, { stop: 0 }],
  detour: [MONUMENT, { stop: 1 }, { stop: 2 }, BARNES, { stop: 0 }],
};
PLANS.signal = PLANS.usual;

/** Starts sending. Returns { stop, now }: a way to stop it, and its clock in milliseconds. */
export function startDemo(data, send, plan = params.get('demo')) {
  const special = plan in PLANS;
  const drive = createDrive(data, PLANS[special ? plan : 'usual']);
  let trip = createTrip(drive.roads);
  // The van's day in seconds: special cases start now, the usual one follows the timetable.
  const begin = Date.now();
  const clock = () => simNow().getTime();
  const seconds = (ms) => {
    if (special) return (ms - begin) / 1000;
    const d = new Date(ms), { open } = SCHEDULE[dayKey(d)];
    return (d.getHours() * 60 + d.getMinutes() - open[0] * 60 - open[1]) * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
  };
  const loop = Math.max(LOOP_MIN * 60, Math.ceil(drive.length / 60) * 60);
  // Real GPS is a few meters off, so this is too.
  const blur = () => (Math.random() - 0.5) * 8;

  function step(ms) {
    const s = ((seconds(ms) % loop) + loop) % loop, v = drive.at(Math.min(s, drive.length - 1));
    const reading = { ...drive.roads.toLatLng({ x: v.x + blur(), z: v.z + blur() }), speed: v.at === null ? v.speed : 0, heading: v.heading, accuracy: 6 };
    const answer = trip.update(reading, ms);
    const quiet = plan === 'signal' && drive.roads.weakAt(v);
    if (ms > clock() - 60000 && Math.round(ms / 2000) % 5 === 0 && !quiet) send({ ...reading, ...answer }, ms);
  }
  // The phone sees the whole ride, and the next stop depends on which ones were served. So start
  // from when this ride left Curtis Center, however far along it is by now.
  const rideStart = (now) => {
    const from = special ? now - (seconds(now) % loop) * 1000 : Math.min(now - 40000, now - (((seconds(now) % loop) + loop) % loop) * 1000);
    trip = createTrip(drive.roads);
    return Math.floor(from / 2000) * 2000;
  };
  // The phone looks at its GPS every two seconds. Catch up on what the clock has passed since.
  let done = rideStart(clock());
  const tick = () => {
    const now = clock();
    if (now - done > 600000) done = Math.max(done, rideStart(now)); // the page was asleep
    while (done + 2000 <= now) step(done += 2000);
  };
  tick();
  const id = setInterval(tick, 100);
  return { stop: () => clearInterval(id), now: clock };
}
