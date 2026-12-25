// Makes a playable map of a real place, and says how long each step took.
//   node tools/place.mjs tampa        makes one of the places below again
//   node tools/place.mjs tampa 1612   the same with another width in metres
// The map is written to src/places. Add it to src/shared/maps.ts to play it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { check } from '../src/mapdata/check.ts';
import { MARGIN, makePlace } from '../src/mapdata/make.ts';
import { loadArea, manifest } from '../src/mapdata/store.ts';

const PLACES = {
  tampa: { lat: 27.947603, lon: -82.459383, half: 700, name: 'Tampa', place: 'downtown Tampa', story: 'Downtown Tampa. Five command tanks hold the streets on both sides of the Hillsborough River. Hunt them down.', stops: [{ name: 'Dick Greco Plaza', lat: 27.942055, lon: -82.454622 }] },
};

const key = process.argv[2];
const ask = PLACES[key] && { ...PLACES[key], ...(process.argv[3] && { half: Number(process.argv[3]) / 2 }) };
if (!ask) throw new Error(`Choose one of ${Object.keys(PLACES).join(', ')}`);
const start = performance.now();
const list = await manifest('mapdata');
const { area, from } = await loadArea({ lat: ask.lat, lon: ask.lon, half: ask.half + MARGIN }, { dir: 'mapdata', manifest: list });
const loaded = (performance.now() - start) / 1000;
const { data, times, notes } = await makePlace(area, { key, ...ask });
const checking = performance.now();
const bad = check(data);
times.checks = (performance.now() - checking) / 1000;
if (bad.length) {
  console.log(`This map cannot be played:\n${bad.join('\n')}`);
  process.exit(1);
}
mkdirSync('src/places', { recursive: true });
const text = JSON.stringify(data);
writeFileSync(`src/places/${key}.json`, `${text}\n`);
for (const [name, s] of Object.entries({ [`data (${from})`]: loaded, ...times })) console.log(`${s.toFixed(2).padStart(6)} s  ${name}`);
console.log(`${((performance.now() - start) / 1000).toFixed(2).padStart(6)} s  in all, ${(text.length / 1024).toFixed(0)} KB\n${notes.join('\n')}`);
