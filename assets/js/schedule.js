// When the shuttle runs. Every time here is Concord time, whatever the visitor's own clock says.

export const STOPS = [
  { id: 'curtis', name: 'Curtis Center' },
  { id: 'stop1', name: 'Stop 1' },
  { id: 'stop2', name: 'Stop 2' },
];

// Minutes per leg, from Google Maps drive times (about 17 min of driving per loop).
// Each leg: drive to the next stop, then dwell there.
export const LEGS = [
  { from: 0, to: 1, drive: 7, dwell: 1 }, // Curtis Center -> Stop 1 (parking lot) via Lowell Rd
  { from: 1, to: 2, drive: 3, dwell: 1 }, // Stop 1 -> Stop 2 (117 Thoreau St)
  { from: 2, to: 0, drive: 7, dwell: 1 }, // Stop 2 -> Curtis Center (boarding for next loop)
];

export const LOOP_MIN = LEGS.reduce((t, l) => t + l.drive + l.dwell, 0); // 20

// Service hours, 24h clock. Keep in sync with the Hours section in index.html.
export const SCHEDULE = {
  weekday: { open: [15, 45], close: [19, 15] },
  sat: { open: [12, 30], close: [19, 15] },
  sun: { open: [12, 30], close: [19, 15] },
};

/* ---------- Concord's clock ---------- */
const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
});
const QUARTER = 15 * 60000, DAY = 86400000;
const offsets = new Map(); // the clock only ever changes on a quarter hour, so one answer covers it
function offset(t) {
  const q = Math.floor(t / QUARTER) * QUARTER;
  if (!offsets.has(q)) {
    if (offsets.size > 500) offsets.clear();
    const p = {};
    for (const { type, value } of parts.formatToParts(q)) p[type] = Number(value);
    offsets.set(q, Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - q);
  }
  return offsets.get(q);
}
// A Date whose UTC fields read as Concord's clock.
const local = (date) => new Date(Number(date) + offset(Number(date)));
const pad = (n) => String(n).padStart(2, '0');

export const dayKey = (date) => ({ 0: 'sun', 6: 'sat' })[local(date).getUTCDay()] ?? 'weekday';
/** Minutes since midnight in Concord, with fractions. */
export const minutesOf = (date) => (Number(local(date)) % DAY) / 60000;
export const dateKey = (date) => local(date).toISOString().slice(0, 10);
/** Whether the visitor's own clock shows a different time from Concord's. */
export const elsewhere = (date) => offset(Number(date)) !== -new Date(date).getTimezoneOffset() * 60000;

/* ---------- Days off ----------
   School breaks and cancelled days are in assets/data/days-off.json; the README says how to edit it. */
let daysOff = [];
// A real date: '2027-02-30' isn't one.
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
/** Keeps the entries that make sense, so one typing mistake can't hide the others. */
export function setDaysOff(list) {
  daysOff = (Array.isArray(list) ? list : []).flatMap((d) => {
    const from = d?.from, to = d?.to ?? from;
    if (!isDate(from) || !isDate(to) || to < from) { console.warn('days-off.json: skipped', d); return []; }
    return [{ from, to, name: typeof d.name === 'string' ? d.name.trim() : '' }];
  });
}
export async function loadDaysOff() {
  try {
    // "no-cache" asks the server whether it changed, so a cancelled day shows up right away.
    const res = await fetch(new URL('../data/days-off.json', import.meta.url), { cache: 'no-cache' });
    if (res.ok) setDaysOff(await res.json());
  } catch (err) { console.warn('Days off unavailable', err); }
}

/** Service on the Concord day `days` after the one `date` falls on. `off` is set on a day off. */
export function hoursOn(date, days = 0) {
  const d = local(date);
  const at = ([h, m]) => {
    const wall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + days, h, m);
    return wall - offset(wall - offset(wall));
  };
  const noon = at([12, 0]), key = dateKey(noon), { open, close } = SCHEDULE[dayKey(noon)];
  return { open: at(open), close: at(close), off: daysOff.find((o) => o.from <= key && key <= o.to) ?? null };
}
/** The next day with service that hasn't opened yet, or null if there is none for four months. */
export function nextOpening(date) {
  for (let days = 0; days < 120; days++) {
    const h = hoursOn(date, days);
    if (!h.off && h.open > Number(date)) return { ...h, days };
  }
  return null;
}
/** 'today', 'tomorrow', 'Monday', or 'January 5' when it's a week or more away. */
export function dayName(at, now) {
  const days = Math.round((Date.parse(dateKey(at)) - Date.parse(dateKey(now))) / DAY);
  if (days < 2) return days === 1 ? 'tomorrow' : 'today';
  const style = days < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric' };
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', ...style }).format(at);
}

// `?speed=20` runs the simulated clock 20x faster, handy for previewing motion.
const params = new URLSearchParams(location.search);
const SPEED = Math.max(1, Math.min(120, Number(params.get('speed')) || 1));
// `?offset=12` shifts the simulated clock by 12 minutes, to preview a point in the loop.
const OFFSET = (Number(params.get('offset')) || 0) * 60000;
const T0 = Date.now();
export const simNow = () => new Date(T0 + OFFSET + (Date.now() - T0) * SPEED);

/** Minutes since midnight as '3:45 pm'. */
export function formatMinutes(mins) {
  const h = Math.floor(mins / 60) % 24;
  return `${h % 12 || 12}:${pad(Math.floor(mins % 60))} ${h >= 12 ? 'pm' : 'am'}`;
}
export const formatClock = (date) => formatMinutes(minutesOf(date));

// Minutes after leaving Curtis Center that the shuttle reaches each stop: [0, 7, 11].
export const STOP_OFFSETS = LEGS.reduce((acc, leg, i) => {
  if (i < LEGS.length - 1) acc.push(acc[acc.length - 1] + (i ? LEGS[i - 1].dwell : 0) + leg.drive);
  return acc;
}, [0]);

/**
 * Times the shuttle reaches `stopIndex` (1 or 2) on `day`, within service hours.
 * Today's list skips times less than two minutes away.
 * Returns [{ time: 'HH:MM', label: '3:47 pm' }].
 */
export function pickupTimes(stopIndex, day, now = new Date()) {
  const { open, close } = SCHEDULE[dayKey(day)];
  const first = open[0] * 60 + open[1];
  const last = close[0] * 60 + close[1];
  const start = first; // the first run leaves at opening time
  const isToday = dateKey(day) === dateKey(now);
  const nowMin = minutesOf(now) + 2;
  const out = [];
  // Every run is back at Curtis Center by closing time.
  for (let dep = start; dep + LOOP_MIN <= last; dep += LOOP_MIN) {
    const m = dep + STOP_OFFSETS[stopIndex];
    if (isToday && m < nowMin) continue;
    const h = Math.floor(m / 60), mm = m % 60;
    out.push({ time: `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, label: formatMinutes(m) });
  }
  return out;
}
