// Learns from real rides how long each stretch of road takes, how long the van waits at each stop,
// and where the phone loses signal.
//
// The driver app runs createLearner and uploads the result now and then. The website reads it with
// createAverages. Same rules as roads.js: no imports, nothing only a browser has.
//
// Only running averages are kept: "Lowell Road, toward town, takes 1.2 times as long as usual".
// They can't show where the van was on any day. Newer rides count more, and every number starts at
// the usual value and moves away from it only as rides come in.

const FADE = 0.98;          // how much older rides count after each new one (about 50 rides of memory)
const TRUST = 2;            // rides' worth of belief in the usual value
const TRUST_TIME = 4;       // rides' worth of belief that a time of day is like the others
const LONGEST_JAM = 120;    // seconds one ride may add to a stretch, so a breakdown doesn't count
const LONGEST_WAIT = 1800;  // a longer stop than this is a break, not a wait for students
const USUAL_WAIT = 60;
const STANDING = 1.2;       // m/s; creeping through the lot is driving, not waiting
const MOST_STRETCHES = 250;
const TIMES = ['weekday-early', 'weekday-late', 'weekend-early', 'weekend-late'];

/** Which kind of time `t` (ms) is, on Concord's clock whatever the device's own is. */
export function timeOfWeek(t) {
  const parts = {};
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  for (const p of format.formatToParts(new Date(t))) parts[p.type] = p.value;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return minutes < 16 * 60 ? TIMES[2] : TIMES[3];
  return minutes < 17 * 60 + 30 ? TIMES[0] : TIMES[1];
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// A saved number list is used only if it is exactly the right shape.
const numbers = (v, n) => (Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x) && x >= 0) ? v : null);

/** Reads saved averages. Anything damaged is dropped, so the worst case is the usual values. */
function read(saved) {
  const out = { v: 1, roads: {}, waits: {}, signal: {} };
  let d = null;
  try { d = typeof saved === 'string' ? JSON.parse(saved) : saved; } catch { /* damaged: start over */ }
  if (!d || d.v !== 1) return out;
  const table = (from, to, n) => {
    if (!from || typeof from !== 'object') return;
    for (const [key, row] of Object.entries(from)) {
      const kept = {};
      for (const time of ['all', ...TIMES]) { const list = numbers(row?.[time], n); if (list) kept[time] = list; }
      if (kept.all) to[key] = kept;
    }
  };
  table(d.roads, out.roads, 3);
  table(d.waits, out.waits, 2);
  for (const [key, row] of Object.entries(d.signal ?? {})) { const list = numbers(row, 2); if (list) out.signal[key] = list; }
  return out;
}

/** [rides, real seconds, usual seconds] and a starting value -> how much longer than usual. */
const ratio = (row, start, trust) => {
  if (!row || !row[0] || !row[2]) return start;
  const one = row[2] / row[0]; // the usual seconds of one ride over this stretch
  return (start * trust * one + row[1]) / (trust * one + row[2]);
};
const mean = (row, start, trust) => (row && row[0] ? (start * trust + row[1]) / (trust + row[0]) : start);

/** What the averages say for the time `t`, in the form createRoads and rides.js use. */
export function createAverages(saved, t) {
  const d = read(saved), time = timeOfWeek(t);
  return {
    /** How many times longer than usual a stretch takes. */
    factor(key) {
      const row = d.roads[key];
      return row ? clamp(ratio(row[time], ratio(row.all, 1, TRUST), TRUST_TIME), 0.6, 2.5) : 1;
    },
    /** Whether the phone usually can't send from there. */
    weak(key) {
      const row = d.signal[key];
      return !!row && row[0] + row[1] >= 12 && row[1] / (row[0] + row[1]) > 0.3;
    },
    /** Seconds the van usually waits at Curtis Center, Stop 1 and Stop 2. */
    waits: [0, 1, 2].map((i) => clamp(mean(d.waits[i]?.[time], mean(d.waits[i]?.all, USUAL_WAIT, TRUST), TRUST_TIME), 15, 1200)),
  };
}

export function createLearner(roads, saved) {
  const d = read(saved);
  let last = null;         // the last reading: { place, t }
  let leg = {};            // this drive so far: stretch -> [real seconds, usual seconds]
  let stay = null;         // { stop, since, stood }: the stop it's at, or has just left, and the seconds it stood still
  let signalAt = 0;
  let news = false;        // something was learned since the last save()

  const add = (table, key, time, values) => {
    const row = (table[key] ??= {});
    for (const k of ['all', time]) row[k] = [1, ...values].map((v, i) => (row[k]?.[i] ?? 0) * FADE + v);
    news = true;
  };

  function finishDrive(t) {
    let real = 0, usual = 0;
    for (const [r, u] of Object.values(leg)) { real += r; usual += u; }
    // A drive that took far too long says something about that day, not about the road.
    if (usual > 30 && real < usual * 3 && real > usual * 0.4) {
      for (const [key, [r, u]] of Object.entries(leg)) {
        if (u < 3) continue;
        const expected = u * ratio(d.roads[key]?.all, 1, TRUST);
        add(d.roads, key, timeOfWeek(t), [clamp(r, u * 0.4, expected + LONGEST_JAM), u]);
      }
    }
    leg = {};
  }

  function finishStay() {
    if (stay.whole && stay.stood > 0 && stay.stood <= LONGEST_WAIT) add(d.waits, stay.stop, timeOfWeek(stay.since), [stay.stood]);
    stay = null;
  }

  /** Takes where the van is (roads.place), the stop it's at (or null), and the time in ms. */
  function follow(place, at, t) {
    // After a gap, what happened in between is unknown: leave it out.
    if (last && (t - last.t > 30000 || t < last.t)) { last = null; stay = null; }
    if (at !== null) {
      if (!stay || stay.stop !== at) {
        if (stay) finishStay();
        // Seeing it arrive matters: a van found parked may have been there for an hour.
        stay = { stop: at, since: t, stood: 0, whole: last !== null };
        finishDrive(t);
      }
      if (last && (place.speed ?? 0) < STANDING) stay.stood += (t - last.t) / 1000;
      leg = {};
    } else {
      if (stay && roads.toStop(place, stay.stop) > 150) finishStay();
      const drove = last && !last.at ? roads.between(last.place, place) : null;
      if (drove !== null) {
        const sum = (leg[roads.stretch(place)] ??= [0, 0]);
        sum[0] += (t - last.t) / 1000;
        sum[1] += drove;
      }
    }
    last = { place, t, at: at !== null };
  }

  /** Takes whether a position got through from where the van is now. */
  function signal(ok, t) {
    if (!last || last.place.lane === undefined || (t >= signalAt && t - signalAt < 9000)) return;
    signalAt = t;
    const row = (d.signal[roads.stretch(last.place)] ??= [0, 0]);
    row[0] = row[0] * 0.995 + (ok ? 1 : 0);
    row[1] = row[1] * 0.995 + (ok ? 0 : 1);
  }

  /** The averages as text, for storing and uploading. */
  function save() {
    news = false;
    const round = (row) => row.map((v) => Math.round(v * 100) / 100);
    const top = Object.entries(d.roads).sort((a, b) => b[1].all[0] - a[1].all[0]).slice(0, MOST_STRETCHES);
    const tidy = (entries) => Object.fromEntries(entries.map(([k, row]) => [k, Object.fromEntries(Object.entries(row).map(([time, v]) => [time, round(v)]))]));
    const signals = Object.entries(d.signal).sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]).slice(0, MOST_STRETCHES);
    return JSON.stringify({ v: 1, roads: tidy(top), waits: tidy(Object.entries(d.waits)), signal: Object.fromEntries(signals.map(([k, v]) => [k, round(v)])) });
  }

  return { follow, signal, save, get news() { return news; } };
}
