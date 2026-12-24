// Runs the game with the map maker on this computer, for trying maps that are wider than the ones online.
//   node tools/own-maps.mjs          opens the page in the browser. Ctrl+C ends it
//   node tools/own-maps.mjs --quiet  only prints the address
// Typing a place needs the API key on the server, so spots are picked on the map here.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { build } from 'vite';
import { HALVES } from '../src/maker/size.ts';
import { serve } from '../src/server/main.ts';
import { Maker } from '../src/server/maker.ts';

// The map data of the 100 cities lies here already.
process.env.STATE_DIRECTORY = '.';
console.log('Preparing the game…');
await build({ logLevel: 'error', build: { outDir: 'dist/own-maps' } });
const code = randomBytes(6).toString('hex');
const { port } = await serve({ port: 0, host: '127.0.0.1', root: 'dist/own-maps', maker: new Maker({ dir: '.', code, words: false, widest: HALVES.at(-1), log: console.log }) });
const page = `http://127.0.0.1:${port}/maker.html#${code}`;
console.log(`${page}\nCtrl+C ends it.`);
if (!process.argv.includes('--quiet')) spawn(process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open', [page], { stdio: 'ignore' });
