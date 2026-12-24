// Saves streets, buildings, water and heights of the 100 largest cities of the United States.
//   node tools/mapdata.mjs update [--out=mapdata] [--only=dallas-tx,tampa-fl] [--force]
//   node tools/mapdata.mjs load 32.7763 -96.7969 [--half=400] [--dir=mapdata] [--live]    times one place
// The workflow in .github/workflows/mapdata.yml runs the first one and puts the files on GitHub.
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
import { encode } from '../src/mapdata/area.ts';
import { buildIndex, each, keepFooters, latestRelease, readSpots } from '../src/mapdata/overture.ts';
import { loadArea, manifest, readLive } from '../src/mapdata/store.ts';

/** Half the side of the square around the middle of a city, in metres. */
const HALF = 4000;
/** Cities read at the same time. */
const WIDTH = 4;
// Cities close to each other share files, and this machine has the memory.
keepFooters(24);

const [command, ...rest] = process.argv.slice(2);
const options = Object.fromEntries(rest.filter((a) => a.startsWith('--')).map((a) => [a.slice(2).split('=')[0], a.split('=')[1] ?? true]));
const plain = rest.filter((a) => !a.startsWith('--'));
const seconds = (from) => `${((performance.now() - from) / 1000).toFixed(1)} s`;
const slug = (c) => `${c.name}-${c.state}`.toLowerCase().replace(/[^a-z]+/g, '-');

async function update() {
  const out = options.out ?? 'mapdata';
  const start = performance.now();
  const release = await latestRelease();
  const old = await manifest(`${out}/before`);
  const changed = old?.release !== release;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed || !!options.force}\n`);
  if (!changed && !options.force) return console.log(`Overture Maps ${release} is saved already`);
  const only = options.only?.split(',');
  const cities = JSON.parse(readFileSync(new URL('../src/mapdata/cities.json', import.meta.url), 'utf8')).filter((c) => !only || only.includes(slug(c)));
  mkdirSync(out, { recursive: true });
  const index = await buildIndex(release);
  const indexFile = `index.${release}.json.gz`;
  writeFileSync(`${out}/${indexFile}`, gzipSync(JSON.stringify(index)));
  console.log(`index of Overture Maps ${release} in ${seconds(start)}`);
  const spotsFile = `spots.${release}.json.gz`;
  const spots = await readSpots(release, cities);
  writeFileSync(`${out}/${spotsFile}`, gzipSync(JSON.stringify(Object.fromEntries(cities.map((c, i) => [`${c.name}, ${c.state}`, spots[i]])))));
  console.log(`${spots.flat().length} neighborhoods and districts, none in ${cities.filter((_, i) => !spots[i].length).map((c) => c.name).join(', ') || 'no city'}, ${seconds(start)}`);
  const done = [];
  const failed = [];
  await each(cities, WIDTH, async (c) => {
    const t = performance.now();
    try {
      const area = await readLive(index, c.lat, c.lon, HALF);
      const file = `${slug(c)}.${release}.json.gz`;
      writeFileSync(`${out}/${file}`, gzipSync(encode(area)));
      const bytes = statSync(`${out}/${file}`).size;
      const before = old?.cities.find((o) => o.name === c.name && o.state === c.state)?.bytes ?? 0;
      if (area.buildings.length < 500 || area.roads.length < 500 || !area.terrain) throw new Error(`only ${area.buildings.length} buildings, ${area.roads.length} streets, ${area.terrain ? '' : 'no '}heights`);
      if (bytes < before / 2) throw new Error(`${bytes} bytes after ${before} last time`);
      done.push({ ...c, half: HALF, file, bytes });
      const tall = area.buildings.filter((b) => b.tags.height).length / area.buildings.length;
      console.log(`${c.name}, ${c.state}: ${area.buildings.length} buildings (${Math.round(tall * 100)}% with height), ${area.roads.length} streets, ${area.trees.length} trees, ${Math.round(area.terrain.heights.reduce((a, b) => Math.min(a, b)))} to ${Math.round(area.terrain.heights.reduce((a, b) => Math.max(a, b)))} m, ${(bytes / 1e6).toFixed(1)} MB, ${seconds(t)}, ${area.sources.join(' + ')}`);
    } catch (e) {
      failed.push(`${c.name}, ${c.state}: ${e.message}`);
    }
  });
  // An incomplete set is never put online: the last one stays.
  if (failed.length) throw new Error(`${failed.length} cities failed\n${failed.join('\n')}`);
  const order = new Map(cities.map((c, i) => [c.name + c.state, i]));
  done.sort((a, b) => order.get(a.name + a.state) - order.get(b.name + b.state));
  writeFileSync(`${out}/manifest.json`, JSON.stringify({ release, index: indexFile, spots: spotsFile, cities: done }, null, 1));
  console.log(`${done.length} cities, ${(done.reduce((a, c) => a + c.bytes, 0) / 1e6).toFixed(0)} MB, in ${seconds(start)}`);
}

async function load() {
  const [lat, lon] = plain.map(Number);
  const dir = options.dir ?? 'mapdata';
  const list = JSON.parse(readFileSync(`${dir}/manifest.json`, 'utf8'));
  const t = performance.now();
  const { area, from, city } = await loadArea({ lat, lon, half: Number(options.half ?? 400) }, { dir, manifest: options.live ? { ...list, cities: [] } : list });
  console.log(`${seconds(t)} ${from}${city ? ` (${city})` : ''}: ${area.buildings.length} buildings, ${area.roads.length} streets, ${area.water.length} waters, ${area.ground.length} grounds, ${area.trees.length} trees, heights ${area.terrain ? 'yes' : 'no'}`);
}

const run = { update, load }[command];
if (!run) throw new Error('Use: node tools/mapdata.mjs update, or load <lat> <lon>');
await run();
