// Starts and leaves many matches in a row and watches the server's memory.
// Usage: node tools/soak.mjs [matches] [seconds per match]
// The maps take turns.
import { MAPS } from '../src/shared/maps.ts';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { build } from 'esbuild';
import { WebSocket } from 'ws';

const matches = Number(process.argv[2] ?? 60);
const seconds = Number(process.argv[3] ?? 0.5);
const port = 8300 + (process.pid % 500);
const file = `dist/soak-${process.pid}.mjs`;
await build({
  entryPoints: ['src/server/main.ts'], outfile: file, bundle: true, platform: 'node', target: 'node24', format: 'esm', external: ['vite'], logLevel: 'error',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
const server = spawn(process.execPath, ['--max-old-space-size=384', file], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: ['ignore', 'ignore', 'inherit'] });
const health = async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
const until = async (what, name) => {
  for (let i = 0; i < 500; i++) {
    if (await what()) return;
    await sleep(20);
  }
  throw new Error(`waited too long for ${name}`);
};
try {
  await until(() => health().then((h) => h.ok, () => false), 'the server');
  const { PROTOCOL } = await import('../src/shared/protocol.ts');
  const log = [];
  for (let i = 0; i < matches; i++) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const seen = new Set();
    let states = 0;
    ws.on('message', (d, binary) => (binary ? states++ : seen.add(JSON.parse(String(d)).t)));
    await new Promise((done, fail) => ws.once('open', done).once('error', fail));
    const send = (m) => ws.send(JSON.stringify(m));
    send({ t: 'hello', v: PROTOCOL, name: 'Soak' });
    await until(() => seen.has('welcome'), 'a welcome');
    send({ t: 'create', mode: 2 - (i % 2), map: (i >> 1) % MAPS.length, sky: { time: i % 3, weather: i % 7 }, private: false });
    await until(() => seen.has('lobby'), 'a lobby');
    send({ t: 'start' });
    await until(() => states > 0, 'the match');
    await sleep(seconds * 1000);
    send({ t: 'leave' });
    await sleep(30);
    ws.close();
    if (i % Math.ceil(matches / 12) === 0 || i === matches - 1) {
      const h = await health();
      log.push(h.memoryMb);
      console.log(`after ${i + 1} matches: ${h.memoryMb} MB, ${h.matches} running, ${h.lobbies} lobbies, slowest step ${h.worstMs} ms`);
    }
  }
} finally {
  server.kill();
  rmSync(file, { force: true });
}
