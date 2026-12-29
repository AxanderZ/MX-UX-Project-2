// Map data, fetched once and shared.
const load = (file) => fetch(new URL(`../data/${file}`, import.meta.url)).then((r) => {
  if (!r.ok) throw new Error(`Map data: ${r.status}`);
  return r.json();
});
let map = null, roads = null;
/** Streets, buildings and the usual route, as drawn. */
export const loadData = () => (map ??= load('concord.json'));
/** The road network, for arrival times. */
export const loadRoads = () => (roads ??= load('roads.json?v=3'));
