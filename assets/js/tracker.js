// Where the van is, from the database when the shuttle's phone is sharing, otherwise from the
// temporary demo. The rest of the app only asks `getVan()`.
//
//   connecting  nothing known yet
//   live        the phone is sharing
//   lost        it was sharing, but nothing has arrived for half a minute
//   off         not sharing: paused, outside service hours, or silent for two minutes
//   demo        made-up movement, see demo.js
import { watchShuttle } from './auth.js?v=4';
import { loadData, createRoute } from './route.js?v=1';
import { createVan } from './van.js?v=1';
import { createFreshness } from './freshness.js?v=1';
import { DEMO, demoForced, startDemo } from './demo.js?v=1';

const SEEN = 'striperide.vanSeen';
const seen = () => { try { return localStorage.getItem(SEEN) === '1'; } catch { return false; } };

let route = null;
let van = null;
let stopDemo = null;
let answered = false; // the database has said something, or we stopped waiting
let sharing = false;
const fresh = createFreshness();

function useDemo(on) {
  if (!route || on === !!stopDemo) return;
  van.reset();
  if (on) stopDemo = startDemo(route, (r) => van.receive(r, Date.now()));
  else { stopDemo(); stopDemo = null; }
}

function onDatabase({ exists, data }) {
  if (demoForced) return;
  answered = true;
  if (exists) { try { localStorage.setItem(SEEN, '1'); } catch { /* private browsing */ } }
  useDemo(DEMO && !exists && !seen());
  sharing = !!data?.active;
  if (!sharing) { if (!stopDemo) van.reset(); return; }
  fresh.note(data.updatedAt, Date.now());
  van.receive(data, Date.now() - fresh.age(Date.now()));
}

export const trackerReady = loadData().then((data) => {
  route = createRoute(data);
  van = createVan(route);
  if (demoForced) { answered = true; useDemo(true); return; }
  watchShuttle(onDatabase);
  // No answer (offline, or blocked): don't leave the page waiting.
  setTimeout(() => { if (!answered) onDatabase({ exists: false }); }, 5000);
});

/** { kind, age, ...position }. The position is missing when there is nothing to show. */
export function getVan(now = Date.now()) {
  if (!answered) return { kind: 'connecting' };
  if (stopDemo) return { kind: 'demo', ...van.at(now) };
  if (!sharing) return { kind: 'off' };
  const age = fresh.age(now);
  if (age > 120000) return { kind: 'off' };
  return { kind: age > 30000 ? 'lost' : 'live', age, ...van.at(now) };
}
