// Writes the list of the world's cities to choose from in the map maker, largest first.
//   node tools/cities.mjs
// It takes about half a minute and about 100 MB of downloads, and is only needed again when cities are missing.
import { writeFileSync } from 'node:fs';
import { latestRelease, readTowns } from '../src/mapdata/overture.ts';

const towns = await readTowns(await latestRelease(), 60_000);
writeFileSync('src/mapdata/world.json', `[\n${towns.map((t) => JSON.stringify(t)).join(',\n')}\n]\n`);
console.log(`${towns.length} cities`);
