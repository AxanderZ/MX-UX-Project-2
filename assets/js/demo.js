// TEMPORARY: stands in for the shuttle's phone until the driver app is running.
//
// It sends made-up positions in the same form the phone does, every ten seconds, following the
// timetable. It runs inside each visitor's own page and never writes to the database, so it
// can't be mistaken for, or overwrite, the real van. The site labels it "Demo".
//
// It retires itself: once the phone has shared even one position, the demo stops for good.
// To remove it by hand, set DEMO to false. Add `?demo` to the address to see it anyway.
import { getShuttleState, simNow } from './schedule.js?v=3';

export const DEMO = true;

const params = new URLSearchParams(globalThis.location?.search ?? '');
export const demoForced = params.has('demo') || params.has('speed') || params.has('offset');
const SPEED = Math.max(1, Math.min(120, Number(params.get('speed')) || 1));

/** The reading the phone would send at simulated time `now` (a Date). */
export function demoReading(route, now) {
  const here = getShuttleState(now);
  const d = route.fromProgress(here.progress);
  const soon = route.fromProgress(getShuttleState(new Date(now.getTime() + 1000)).progress);
  const point = route.at(d);
  const speed = here.mode === 'boarding' ? 0 : Math.max(0, route.gap(d, soon));
  // Real GPS is a few meters off, so this is too.
  const blur = () => (Math.random() - 0.5) * 8;
  return {
    ...route.toLatLng({ x: point.x + blur(), z: point.z + blur() }),
    speed, heading: speed > 1 ? point.heading : null, accuracy: 6,
  };
}

/** Starts sending. Returns a function that stops it. */
export function startDemo(route, send) {
  const tick = () => {
    const r = demoReading(route, simNow());
    send({ ...r, speed: r.speed * SPEED });
  };
  tick();
  const id = setInterval(tick, Math.max(400, 10000 / SPEED));
  return () => clearInterval(id);
}
