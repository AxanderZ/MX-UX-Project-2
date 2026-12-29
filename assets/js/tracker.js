// Where the van is, from the database when the shuttle's phone is sharing, otherwise from the
// temporary demo. The rest of the app only asks `getVan()`.
//
//   connecting  nothing known yet
//   live        the phone is sharing
//   estimated   no signal for a moment: the van is drawn where it has probably got to
//   lost        silent for so long that an estimate would be a guess
//   off         not sharing: paused, outside service hours, or silent for a long time
//   demo        made-up movement, see demo.js (`estimated` and `lost` are set on it as well)
import { watchShuttle, readAverages } from './auth.js?v=6';
import { loadRoads } from './route.js?v=3';
import { createRoads } from './roads.js?v=2';
import { createTrip } from './trip.js?v=2';
import { createAverages, timeOfWeek } from './learn.js?v=1';
import { createVan } from './van.js?v=4';
import { createFreshness } from './freshness.js?v=1';
import { DEMO, demoForced, startDemo } from './demo.js?v=3';

const SEEN = 'striperide.vanSeen';
const seen = () => { try { return localStorage.getItem(SEEN) === '1'; } catch { return false; } };
const OFF = 600; // seconds of silence before the van is treated as not running

let data = null;
let usual = null;     // the roads with their usual drive times
let learned = null;   // the same, corrected by past rides
let averages = null;
let learnedFrom = '';
let lastDoc = null;
let van = null;
let trip = null;
let demo = null;
let answered = false; // the database has said something, or we stopped waiting
let sharing = false;
const fresh = createFreshness();

// The demo always uses the usual times: it has no past rides.
function reset() { van = createVan(demo ? usual : learned ?? usual); trip = createTrip(usual); }

function useDemo(on) {
  if (!data || on === !!demo) return;
  if (on) {
    van = createVan(usual);
    demo = startDemo(data, (r, t) => van.receive(r, t));
  } else {
    demo.stop();
    demo = null;
    reset();
  }
}

function onDatabase({ exists, data: d }) {
  if (demoForced) return;
  answered = true;
  if (exists) { try { localStorage.setItem(SEEN, '1'); } catch { /* private browsing */ } }
  useDemo(DEMO && !exists && !seen());
  sharing = !!d?.active;
  lastDoc = sharing ? d : null;
  if (!sharing) { if (!demo) reset(); return; }
  fresh.note(d.updatedAt, Date.now());
  place(d);
}

function place(d) {
  const now = Date.now();
  // A weak signal can deliver a reading some seconds after it was taken.
  const late = Math.min(60000, Math.max(0, d.updatedAt - (d.recordedAt ?? d.updatedAt)));
  const t = now - fresh.age(now) - late;
  // The phone says which stop is next. If it doesn't, work it out from what this page has seen.
  van.receive(d.next === undefined ? { ...d, ...trip.update(d, t) } : d, t);
}

// Averages change slowly, but what they say depends on the time of day, so look again now and then.
async function learn() {
  const model = await readAverages();
  const from = timeOfWeek(Date.now()) + model;
  if (!model || from === learnedFrom) return;
  learnedFrom = from;
  averages = createAverages(model, Date.now());
  learned = createRoads(data, averages);
  if (demo) return;
  reset();
  if (lastDoc) place(lastDoc);
}

export const trackerReady = loadRoads().then((d) => {
  data = d;
  usual = createRoads(d);
  reset();
  if (demoForced) { answered = true; useDemo(true); return; }
  watchShuttle(onDatabase);
  learn();
  setInterval(() => { if (!document.hidden) learn(); }, 30 * 60000);
  // No answer (offline, or blocked): don't leave the page waiting.
  setTimeout(() => { if (!answered) onDatabase({ exists: false }); }, 5000);
});

/** { kind, ...the van }. Only `kind` when there is nothing to show. */
export function getVan() {
  if (!answered) return { kind: 'connecting' };
  if (demo) return { kind: 'demo', ...van.at(demo.now()) };
  const s = sharing ? van.at(Date.now()) : null;
  // Not sharing: what past rides showed still helps to predict the first rides.
  if (!s || s.silent > OFF) return { kind: 'off', ...(learned && { legs: van.legs, waits: averages.waits }) };
  return { kind: s.lost ? 'lost' : s.estimated ? 'estimated' : 'live', ...s, waits: averages?.waits };
}
