import { STOPS, dayKey, dayName, hoursOn, elsewhere, loadDaysOff, formatClock } from './schedule.js?v=4';
import { predictRides, rideAt, rideTime } from './rides.js?v=4';
import { getVan, trackerReady } from './tracker.js?v=7';

const { gsap } = window;
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
// `?still` renders final states without motion (handy for screenshots).
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('still');

document.documentElement.classList.add('js');

/* ---------- Map ----------
   The map (three.js plus street data) loads in the background. The rest of the app
   works without it, so nothing waits on it and a failure only shows a note. */
let map = null;
const mapEl = $('[data-map]');
// Bump ?v= with map changes: GitHub Pages lets browsers cache files for 10 minutes.
const mapReady = import('./map.js?v=8')
  .then(async (mod) => ({
    map: await mod.createMap({ container: mapEl, canvas: $('[data-map-canvas]'), labels: $('[data-map-labels]') }),
    REST: mod.REST,
  }))
  .catch((err) => {
    console.warn('Map unavailable', err);
    $('[data-map-fallback]').hidden = false;
    mapEl.classList.add('is-fallback');
    return null;
  });

/* ---------- Tabs ----------
   Each tab is a panel over the map: a bottom sheet on phones, a left column on wider screens.
   The hash (#live, #stops, #times) is the source of truth, so links and Back work. */
const header = $('[data-header]');
const tabbar = $('[data-tabbar]');
const tabs = $$('[data-tab]');
const panels = $$('[data-panel]');
const wide = () => window.innerWidth >= 900;
let current = null;

function activePanel() { return panels.find((p) => p.dataset.panel === current) || panels[0]; }

// The part of the screen the map can use, so the camera frames the route there.
const insets = { top: 0, bottom: 0, left: 0 };
function targetInsets() {
  const panel = activePanel();
  const top = header.offsetHeight;
  if (wide()) return { top, bottom: 0, left: panel.offsetLeft + panel.offsetWidth };
  // On phones the map controls float above the Live sheet; keep the shuttle clear of them too.
  const controls = current === 'live' ? $('[data-map-controls]').offsetHeight + 12 : 0;
  return { top, bottom: panel.offsetHeight + tabbar.offsetHeight + controls, left: 0 };
}
function syncInsets(animate) {
  const live = $('[data-panel="live"]');
  document.documentElement.style.setProperty('--live-h', `${live.offsetHeight}px`);
  if (!map) return;
  const to = targetInsets();
  gsap.killTweensOf(insets);
  if (!animate || reduced) {
    Object.assign(insets, to);
    map.setInsets(insets.top, insets.bottom, insets.left);
    return;
  }
  gsap.to(insets, { ...to, duration: 0.7, ease: 'expo.out', onUpdate: () => map.setInsets(insets.top, insets.bottom, insets.left) });
}

function show(name, { animate = true } = {}) {
  if (!panels.some((p) => p.dataset.panel === name)) name = 'live';
  if (name === current) return;
  current = name;
  document.body.dataset.view = name;
  tabs.forEach((t) => {
    if (t.dataset.tab === name) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  panels.forEach((p) => {
    const on = p.dataset.panel === name;
    p.classList.toggle('is-active', on);
    p.inert = !on;
    if (on) p.scrollTop = 0;
  });
  if (name === 'stops') renderStops();
  if (name === 'times') renderTimes();
  requestAnimationFrame(() => syncInsets(animate));
}
window.addEventListener('hashchange', () => show(location.hash.slice(1)));

/* ---------- Map view switcher ---------- */
const modeBtns = $$('[data-mode]');
const modeThumb = $('[data-mode-thumb]');
let mapMode = 'trip';
function placeThumb() {
  const on = modeBtns.find((b) => b.dataset.mode === mapMode);
  // 'free' (the map was moved by hand) selects no view; tapping one recenters.
  modeThumb.style.opacity = on ? '' : '0';
  if (!on) return;
  modeThumb.style.width = `${on.offsetWidth}px`;
  modeThumb.style.transform = `translateX(${on.offsetLeft}px)`;
}
modeBtns.forEach((b) => b.addEventListener('click', () => {
  mapMode = b.dataset.mode;
  modeBtns.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  placeThumb();
  map?.setMode(mapMode);
}));
new ResizeObserver(placeThumb).observe($('[data-map-modes]'));

/* ---------- Live sheet ---------- */
const els = {
  label: $('[data-status-label]'),
  stop: $('[data-next-stop]'),
  num: $('[data-eta-num]'),
  unit: $('[data-eta-unit]'),
  time: $('[data-eta-time]'),
  fill: $('[data-trip-fill]'),
  bus: $('[data-trip-bus]'),
  trip: $('[data-trip]'),
  tripStops: $$('[data-trip-stop]'),
  pill: $('[data-van-pill]'),
};
const last = { kind: null, stop: null, num: null };
const setText = (el, v) => { if (el.textContent !== v) el.textContent = v; };

function rollText(el, value, animate = true) {
  if (el.textContent === value) return;
  el.textContent = value;
  gsap.killTweensOf(el);
  if (reduced || !animate) { gsap.set(el, { clearProps: 'all' }); return; }
  gsap.fromTo(el,
    { yPercent: 70, opacity: 0, filter: 'blur(6px)' },
    { yPercent: 0, opacity: 1, filter: 'blur(0px)', duration: 0.7, ease: 'expo.out', clearProps: 'filter' });
}

const capital = (s) => s[0].toUpperCase() + s.slice(1);
const onDay = (day) => (day === 'today' || day === 'tomorrow' ? day : `on ${day}`);
const ago = (sec) => {
  if (sec < 60) return `${Math.max(10, Math.floor(sec / 10) * 10)} sec ago`;
  return `${Math.floor(sec / 60)} min ago`;
};

/** The words on the Live sheet for the van's state. */
function describe(s) {
  const now = new Date();
  if (s.kind === 'connecting') return { label: 'Shuttle', stop: 'Finding it', num: '', unit: '', time: '' };
  if (s.lost) {
    return {
      label: `Signal lost ${ago(s.silent)}`, stop: 'No live time', num: '–', unit: '',
      time: s.mode === 'driving' ? `Was going to ${STOPS[s.nextStop].name}` : `Last seen at ${STOPS[s.atStop].name}`,
    };
  }
  if (s.kind === 'off' || !s.mode) {
    const { when, rides } = predictRides(s, now), { off, close } = hoursOn(now);
    if (when === 'unknown') return { label: 'The van isn’t sharing its location', stop: 'No live time', num: '–', unit: '', time: `Service until ${formatClock(close)}` };
    const label = off ? 'No shuttle today' : 'Not running right now';
    if (!rides.length) return { label, stop: 'No rides planned', num: '–', unit: '', time: '' };
    const at = rides[0].stops[0].at, [num, unit] = formatClock(at).split(' ');
    return { label, stop: 'First ride', num: `~${num}`, unit, time: when === 'today' ? 'From Curtis Center' : `${capital(dayName(at, now))}, Curtis Center` };
  }
  const last = `Last signal ${ago(s.silent)}`;
  if (s.mode === 'boarding') {
    const stop = STOPS[s.atStop].name;
    if (s.estimated) return { label: 'Last seen at', stop, num: '–', unit: '', time: last };
    return { label: 'Boarding at', stop, num: 'Here', unit: '', time: 'Leaves soon' };
  }
  const stop = STOPS[s.nextStop].name;
  if (s.waiting) return { label: 'Should be arriving at', stop, num: 'Soon', unit: '', time: last };
  // No signal: a range, never one exact number.
  if (s.estimated) {
    const from = Math.floor(s.range[0] / 60), to = Math.max(1, Math.ceil(s.range[1] / 60));
    return { label: 'Next stop, estimated', stop, num: from < 1 ? `<${to}` : `${from}–${to}`, unit: 'min', time: last };
  }
  if (s.secondsToNext < 45 && !s.about) return { label: s.likely ? 'Likely next stop' : 'Next stop', stop, num: 'Now', unit: '', time: 'Pulling in' };
  const minutes = String(Math.ceil(s.secondsToNext / 60));
  if (s.about) return { label: s.likely ? 'Likely next stop' : 'Next stop', stop, num: `~${minutes}`, unit: 'min', time: 'Rough estimate' };
  return { label: s.likely ? 'Likely next stop' : 'Next stop', stop, num: minutes, unit: 'min', time: `Arrives ${formatClock(new Date(now.getTime() + s.secondsToNext * 1000))}` };
}

const PILL = { connecting: 'Connecting', live: 'Live', estimated: 'Estimated', lost: 'Signal lost', off: 'Not sharing', demo: 'Demo' };
let state = { kind: 'connecting' };
function renderState() {
  const s = (state = getVan());
  const t = describe(s);
  if (last.kind !== s.kind) {
    last.kind = s.kind;
    document.body.dataset.van = s.kind;
    els.pill.textContent = PILL[s.kind];
  }
  setText(els.label, t.label);
  if (t.stop !== last.stop) { rollText(els.stop, t.stop); last.stop = t.stop; }
  if (t.num !== last.num) { rollText(els.num, t.num); last.num = t.num; }
  setText(els.unit, t.unit);
  setText(els.time, t.time);

  // The trip bar and stop highlights need a van to show.
  const placed = s.mode !== undefined && !s.lost;
  document.body.classList.toggle('is-estimated', !!s.estimated);
  els.trip.classList.toggle('is-empty', !placed);
  if (placed) {
    const pct = (s.progress * 100).toFixed(2) + '%';
    els.fill.style.width = pct;
    els.bus.style.left = pct;
  }
  const reached = placed ? Math.floor(s.progress * 3 + 0.0001) : -1;
  els.tripStops.forEach((li, i) => {
    li.classList.toggle('is-passed', i <= reached);
    li.classList.toggle('is-next', placed && s.mode === 'driving' && i === (s.nextStop || 3));
    li.classList.toggle('is-here', placed && s.mode === 'boarding' && i === s.atStop);
  });

  if (map) {
    map.setShuttle(s.mode ? { x: s.x, z: s.z, heading: s.heading, way: s.way, gone: s.gone, faded: s.estimated } : null);
    map.setNextStop(!placed ? -1 : s.mode === 'boarding' ? s.atStop : s.nextStop);
  }
}
trackerReady.catch((err) => console.warn('Tracker unavailable', err));

/* ---------- Stops panel ---------- */
function renderStops() {
  const s = state, now = new Date();
  const here = s.mode === 'boarding' && !s.estimated ? s.atStop : null;
  const { when, rides } = predictRides(s, now);
  $$('[data-stop-row]').forEach((row) => {
    const i = Number(row.dataset.stopRow);
    const n = rides.map((r) => r.stops[i]).find((x) => x.state !== 'passed');
    const wait = n ? Math.max(0, Math.floor((rideAt(n, now) - now) / 60000)) : 0;
    $('[data-stop-next]', row).textContent = n ? rideTime(n, now, formatClock) : '–';
    $('[data-stop-in]', row).textContent = !n ? 'No live time' : when === 'today' ? 'First ride' : when !== 'live' ? capital(dayName(n.at, now))
      : n.state === 'here' ? 'Boarding' : wait < 1 ? 'Arriving' : `in ${n.state === 'about' ? 'about ' : ''}${wait} min`;
    const isHere = here === i;
    const isNext = s.mode === 'driving' && !s.lost && s.nextStop === i;
    row.classList.toggle('is-here', isHere);
    row.classList.toggle('is-next', isNext);
    $('[data-stop-badge]', row).textContent = isHere ? 'Shuttle is here' : isNext ? (s.likely ? 'Shuttle likely heading here' : 'Shuttle heading here') : '';
  });
}

/* ---------- Times panel ---------- */
function renderTimes() {
  const now = new Date();
  const key = dayKey(now), { open, close, off } = hoursOn(now);
  $$('[data-day]').forEach((row) => row.classList.toggle('is-today', !off && row.dataset.day === key));
  $('[data-zone]').hidden = !elsewhere(now);
  const running = !off && now >= open && now < close;
  const status = $('[data-times-status]');
  status.classList.toggle('is-running', running);

  // The rides, worked out from where the van is.
  const { when, rides } = predictRides(state, now);
  const soon = ['today', 'tomorrow', 'later'].includes(when) ? onDay(dayName(rides[0].stops[0].at, now)) : '';
  status.textContent = running ? `Running now until ${formatClock(close)}.`
    : off ? `No shuttle today${off.name ? `: ${off.name}` : ''}.${soon ? ` Back ${soon}.` : ''}`
      : now < open ? `Starts today at ${formatClock(open)}.` : 'Done for today.';
  if (state.kind === 'demo') {
    status.textContent = 'Demo van, so these times are made up.';
    status.classList.remove('is-running');
  }
  $('[data-runs-title]').textContent = soon ? `First rides ${soon}`
    : rides.length === 1 ? 'Last ride today' : rides.length === 2 ? 'Last 2 rides today' : 'Next 3 rides';
  $('[data-runs-table]').hidden = !rides.length;
  $('[data-runs-none]').hidden = !!rides.length;
  $('[data-runs]').replaceChildren(...rides.map((ride) => {
    const tr = document.createElement('tr');
    for (const x of ride.stops) {
      const td = document.createElement('td');
      td.textContent = rideTime(x, now, formatClock);
      td.className = `is-${x.state}`;
      if (x.state === 'passed') td.setAttribute('aria-label', 'Already passed');
      tr.append(td);
    }
    return tr;
  }));
}

renderState();
gsap.ticker.add(renderState);
function renderPanel() {
  if (current === 'stops') renderStops();
  if (current === 'times') renderTimes();
}
loadDaysOff().then(renderPanel);
setInterval(() => { if (!document.hidden) loadDaysOff(); }, 10 * 60000);
show(location.hash.slice(1) || 'live', { animate: false });
new ResizeObserver(() => syncInsets(false)).observe($('[data-panel="live"]'));
window.addEventListener('resize', () => syncInsets(false));
setInterval(renderPanel, 2000);

/* ---------- Intro ---------- */
// The app chrome appears right away; the Live sheet slides in through its CSS transition.
document.documentElement.classList.add('is-ready');
if (!reduced) {
  gsap.timeline({ defaults: { ease: 'expo.out' } })
    .from('.site-header .brand, .site-header .account', { y: -16, opacity: 0, duration: 1.2, stagger: 0.08 }, 0.1)
    .from(tabbar, wide() ? { y: -16, opacity: 0, duration: 1.2 } : { yPercent: 100, duration: 1.2 }, 0.2)
    .from('[data-map-controls] > *', { y: -10, opacity: 0, duration: 1, stagger: 0.08 }, 0.6);
}

// When the map is ready: the route draws itself, then the camera settles on the shuttle's trip.
mapReady.then((res) => {
  if (!res) return;
  map = res.map;
  renderState();
  syncInsets(false);
  map.onFree = () => {
    mapMode = 'free';
    modeBtns.forEach((x) => x.setAttribute('aria-pressed', 'false'));
    placeThumb();
  };
  const settle = () => { if (mapMode !== 'free') map.setMode(mapMode); map.setInteractive(true); };
  if (reduced) { settle(); return; }
  const { REST } = res;
  Object.assign(map.view, { polar: 0.05, azimuth: -0.4, zoom: 1.35, draw: 0, stops: 0, rise: 0, shuttle: 0 });
  const intro = gsap.timeline()
    .to(map.view, { polar: REST.polar, azimuth: REST.azimuth, zoom: 1, duration: 3.2, ease: 'expo.inOut' }, 0)
    .to(map.view, { rise: 1, duration: 2.4, ease: 'power3.out' }, 0.5)
    .to(map.view, { draw: 1, duration: 2.2, ease: 'power2.inOut' }, 1.1)
    .to(map.view, { stops: 1, duration: 1.2, ease: 'power2.out' }, 1.7)
    .to(map.view, { shuttle: 1, duration: 0.9, ease: 'back.out(2.2)' }, 2.6)
    .add(settle, 3.4);
  // Touching the map mid-intro skips to the end, so the gesture starts at once.
  map.onWake = () => intro.progress(1);
});

syncInsets(false);
document.fonts?.ready.then(() => { placeThumb(); syncInsets(false); });
