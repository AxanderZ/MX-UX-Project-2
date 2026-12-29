// Decides which stop the van is going to next, and notices when it skips one.
//
// The driver app runs this and sends the answer with each position, because only the phone sees
// the whole trip. The website runs it for the demo. Same rules as roads.js: no imports, nothing
// only a browser has.
//
// The van always goes Curtis Center (0), Stop 1, Stop 2, Curtis Center, but drives past a stop
// nobody needs. There is no fixed line on the map where that is decided. Instead, while the van
// is really going to a stop, the drive left to it keeps shrinking. Once that drive has grown
// well past its shortest, and the drive to another stop has been shrinking instead, the van has
// passed the turn. This works on any road, and for a van that heads back to campus early.
//
// The rides it expects: 1, 2, home; 1, home; 2, home. Anything else falls back to following where
// the van is getting closer to. When the driving doesn't fit the answer, or the van was first
// seen in the middle of a ride, the answer is still the best guess but is marked `likely`.

const AT = 60;          // meters: the van is at a stop when it stands still this close
const STILL = 1.5;      // m/s
const GROWN = 40;       // seconds the drive must have grown before a stop counts as skipped
const GROWN_CLOSE = 20; // the same, when the van went right by the stop
const NEARER = 0.35;     // how much of that must have come off the drive to another stop
const CLEAR = 14;        // seconds nearer another stop that are enough after a clear turn-off
const SURE = 6000;       // milliseconds it must stay that way, so one bad reading changes nothing
const DRIVEN = 25;       // meters it must drive meanwhile: at a red light, GPS wobble alone can look like a turn
const VAGUE = 35;        // meters of GPS error above which a reading is ignored here
const FORGET = 600000;   // milliseconds after which a saved ride is too old to carry on
const CAMPUS = 90;      // seconds from Curtis Center that count as having been back

/** `saved` is what save() gave before a restart: the ride carries on from there. */
export function createTrip(roads, saved = null) {
  let next = null, at = null, place = null, last = 0;
  let best = null;     // the moment the drive to `next` was shortest: { times, x, z }
  let doubt = null;    // { to, since, x, z }: a skip waiting to be confirmed
  let open = [1, 2];   // stops this run could still serve: neither served nor behind one that was
  let guessed = false; // first seen in the middle of a ride, and no stop reached since
  let standing = null; // { stop, since }: standing still near a stop that isn't the next one

  const head = (stop, times) => { next = stop; best = { times, x: place.x, z: place.z }; doubt = null; };

  /** Carries on a saved ride, unless it's damaged or old. */
  function resume(t) {
    let d = null;
    try { d = JSON.parse(saved); } catch { /* damaged: start over */ }
    saved = null;
    if (!d || ![0, 1, 2].includes(d.next) || !(t >= d.t && t - d.t < FORGET)) return false;
    if (!Array.isArray(d.best) || d.best.length !== 3 || !d.best.every(Number.isFinite) || !Array.isArray(d.open)) return false;
    next = d.next; guessed = !!d.guessed; open = d.open.filter((i) => i === 1 || i === 2);
    best = { times: d.best, x: place.x, z: place.z };
    return true;
  }

  /** The ride so far as text, for carrying on after a restart. It holds no position. */
  function save() {
    return next === null ? saved ?? '' : JSON.stringify({ next, open, guessed, t: last, best: best.times.map(Math.round) });
  }

  /**
   * Takes a GPS reading and the time it was taken, in milliseconds. Returns { next, at }, with
   * `likely: true` when the next stop is only the best guess.
   */
  function update(r, t) {
    // A vague reading can't say which stop the van is going to.
    if (next !== null && r.accuracy > VAGUE) return answer(guessed);
    place = roads.place(r, place && { place, seconds: Math.max(0, (t - last) / 1000) });
    last = t;
    const spot = roads.toLocal(r.lat, r.lng), speed = r.speed ?? 0;
    const times = [0, 1, 2].map((i) => roads.time(place, i));

    if (next === null && !(saved && resume(t))) {
      // Just switched on. Take the first stop, in order, that the van is pointed toward.
      const guess = roads.toStop(spot, 0) < 250 ? 1 : [1, 2, 0].find((i) => roads.facing(place, i)) ?? 1;
      head(guess, times);
      guessed = roads.toStop(spot, 0) >= 250;
    }

    // At a stop?
    const near = [0, 1, 2].find((i) => roads.toStop(spot, i) < AT);
    if (near !== undefined && speed < STILL) {
      const expected = near === next || near === at || (near + 1) % 3 === next;
      if (!standing || standing.stop !== near) standing = { stop: near, since: t };
      // Somewhere unexpected could be a red light, so wait before believing it.
      if (expected || t - standing.since >= 20000) {
        at = near;
        guessed = false;
        open = [[1, 2], [2], []][near];
        head((near + 1) % 3, times);
      }
    } else {
      standing = null;
      if (near !== at || speed > 3) at = null;
    }
    if (at !== null) { best = { times, x: spot.x, z: spot.z }; return answer(false); }

    // Still getting closer?
    if (times[next] <= best.times[next]) {
      best = { times, x: spot.x, z: spot.z };
      doubt = null;
      return answer(guessed);
    }
    const grown = times[next] - best.times[next], left = best.times[next];
    const moved = Math.hypot(spot.x - best.x, spot.z - best.z);
    let to = grown >= (left < 20 ? GROWN_CLOSE : GROWN) && moved > 60 ? instead(times, left) : null;
    if (to === 0 && next === 1 && grown < 2 * GROWN) to = null; // skipping both is rare
    if (to === null) doubt = null;
    else if (!doubt || doubt.to !== to) doubt = { to, since: t, x: spot.x, z: spot.z };
    else if (t - doubt.since >= SURE && Math.hypot(spot.x - doubt.x, spot.z - doubt.z) > DRIVEN) { head(to, times); guessed = false; return answer(false); }
    return answer(guessed || (grown >= GROWN && moved > 60));
  }

  const answer = (likely) => (likely ? { next, at, likely } : { next, at });

  /** The other stop the van has been getting closer to, or null. */
  function instead(times, left) {
    // A new run starts only once the van has been back at Curtis Center.
    const back = next === 0 && left < CAMPUS;
    if (back) open = [1, 2];
    // A stop that was dropped too early can come back, as long as it's still open.
    const others = [...open, 0].filter((i) => i !== next);
    const closer = others.map((i) => best.times[i] - times[i]), most = Math.max(...closer);
    // Really driving there, not just wandering a little nearer on the way past.
    const grown = times[next] - best.times[next];
    // Right after passing the stop, or on the way from Stop 1, a turn-off is easy to tell.
    const clear = next === 2 || left < 60;
    if (most < Math.max(8, Math.min(clear ? CLEAR : Infinity, grown * NEARER))) return null;
    return others[closer.findIndex((c) => c >= most - 10)];
  }

  return { update, save, get place() { return place; } };
}
