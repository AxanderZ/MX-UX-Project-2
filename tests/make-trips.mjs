// Writes the trips the driver app's tests replay, with the website's own answers.
//   node tests/make-trips.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createTrip } from '../assets/js/trip.js';
import { createDrive } from '../assets/js/drive.js';
const data = JSON.parse(readFileSync(new URL('../assets/data/roads.json', import.meta.url)));
const plans = {
  usual: [{ stop: 1 }, { stop: 2 }, { stop: 0 }], skip1: [{ stop: 2 }, { stop: 0 }], skip2: [{ stop: 1 }, { stop: 0 }],
  detour: [{ via: [42.4668, -71.3497] }, { stop: 1 }, { stop: 2 }, { via: [42.4760, -71.3585] }, { stop: 0 }],
};
const out = Object.entries(plans).map(([name, plan]) => {
  const drive = createDrive(data, plan), trip = createTrip(drive.roads), said = [], readings = [];
  for (let s = 0; s < drive.length; s += 2) {
    const w = drive.at(s), { lat, lng } = drive.roads.toLatLng(w);
    const r = [s, +lat.toFixed(6), +lng.toFixed(6), +w.speed.toFixed(1), w.heading === null ? null : +w.heading.toFixed(0)];
    readings.push(r);
    const a = trip.update({ lat: r[1], lng: r[2], speed: r[3], heading: r[4], accuracy: 6 }, s * 1000), key = a.at === null ? `to ${a.next}` : `at ${a.at}`;
    if (said.at(-1) !== key) said.push(key);
  }
  return { name, expected: said.join(', '), readings };
});
writeFileSync(new URL('../driver-app/Tests/DriverCoreTests/trips.json', import.meta.url), JSON.stringify(out));
for (const t of out) console.log(t.name, t.expected);
