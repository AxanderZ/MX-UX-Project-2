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

const AT = 60;          // meters: the van is at a stop when it stands still this close
const STILL = 1.5;      // m/s
const GROWN = 40;       // seconds the drive must have grown before a stop counts as skipped
const GROWN_CLOSE = 20; // the same, when the van went right by the stop
const NEARER = 0.35;     // how much of that must have come off the drive to another stop
const SURE = 7000;       // milliseconds it must stay that way, so one bad reading changes nothing
const VAGUE = 35;        // meters of GPS error above which a reading is ignored here
const CAMPUS = 90;      // seconds from Curtis Center that count as having been back

export function createTrip(roads) {
  let next = null, at = null, place = null, last = 0;
  let best = null;     // the moment the drive to `next` was shortest: { times, x, z }
  let doubt = null;    // { to, since }: a skip waiting to be confirmed
  let open = [1, 2];   // stops this run could still serve: neither served nor behind one that was
  let standing = null; // { stop, since }: standing still near a stop that isn't the next one

  const head = (stop, times) => { next = stop; best = { times, x: place.x, z: place.z }; doubt = null; };

  /** Takes a GPS reading and the time it was taken, in milliseconds. Returns { next, at }. */
  function update(r, t) {
    // A vague reading can't say which stop the van is going to.
    if (next !== null && r.accuracy > VAGUE) return { next, at };
    place = roads.place(r, place && { place, seconds: Math.max(0, (t - last) / 1000) });
    last = t;
    const spot = roads.toLocal(r.lat, r.lng), speed = r.speed ?? 0;
    const times = [0, 1, 2].map((i) => roads.time(place, i));

    if (next === null) {
      // Just switched on. Take the first stop, in order, that the van is pointed toward.
      const guess = roads.toStop(spot, 0) < 250 ? 1 : [1, 2, 0].find((i) => roads.facing(place, i)) ?? 1;
      head(guess, times);
    }

    // At a stop?
    const near = [0, 1, 2].find((i) => roads.toStop(spot, i) < AT);
    if (near !== undefined && speed < STILL) {
      const expected = near === next || near === at || (near + 1) % 3 === next;
      if (!standing || standing.stop !== near) standing = { stop: near, since: t };
      // Somewhere unexpected could be a red light, so wait before believing it.
      if (expected || t - standing.since >= 20000) {
        at = near;
        open = [[1, 2], [2], []][near];
        head((near + 1) % 3, times);
      }
    } else {
      standing = null;
      if (near !== at || speed > 3) at = null;
    }
    if (at !== null) { best = { times, x: spot.x, z: spot.z }; return { next, at }; }

    // Still getting closer?
    if (times[next] <= best.times[next]) {
      best = { times, x: spot.x, z: spot.z };
      doubt = null;
      return { next, at };
    }
    const grown = times[next] - best.times[next], left = best.times[next];
    const moved = Math.hypot(spot.x - best.x, spot.z - best.z);
    let to = grown >= (left < 20 ? GROWN_CLOSE : GROWN) && moved > 60 ? instead(times, left) : null;
    if (to === 0 && next === 1 && grown < 2 * GROWN) to = null; // skipping both is rare
    if (to === null) doubt = null;
    else if (!doubt || doubt.to !== to) doubt = { to, since: t };
    else if (t - doubt.since >= SURE) head(to, times);
    return { next, at };
  }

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
    if (most < Math.max(8, grown * NEARER)) return null;
    return others[closer.findIndex((c) => c >= most - 10)];
  }

  return { update, get place() { return place; } };
}
