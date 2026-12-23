// Runs a match without any browser and shows how long its steps take, and which are slowest.
// Usage: node tools/ticks.mjs coop|versus [players] [seconds]
import { Mode, Team } from '../src/shared/config.ts';
import { Session } from '../src/shared/session.ts';
const [mode = 'coop', players = '4', seconds = '60'] = process.argv.slice(2);
const t0 = performance.now();
const session = new Session({ seed: 7, mode: mode === 'coop' ? Mode.Coop : Mode.Versus });
console.log(`city and match ready after ${(performance.now() - t0).toFixed(0)} ms`);
const m = session.match;
let bytes = 0;
for (let i = 0; i < Number(players); i++) {
  const seat = m.addSeat(i + 1, `P${i}`, mode === 'coop' ? Team.A : i % 2, false);
  session.watch(seat, (d) => { bytes += typeof d === 'string' ? d.length : d.byteLength; });
}
const n = Number(seconds) * 40;
const times = [];
for (let i = 0; i < n; i++) {
  const t = performance.now();
  session.step();
  times.push([performance.now() - t, i]);
}
const sum = times.reduce((s, t) => s + t[0], 0);
times.sort((a, b) => b[0] - a[0]);
console.log(`${n} steps, ${(sum / n).toFixed(2)} ms on average, ${((sum / n / 25) * 100).toFixed(1)} % of one core, ${(bytes / Number(seconds) / Number(players) / 1024).toFixed(1)} KB/s per player`);
console.log(`slowest: ${times.slice(0, 12).map(([ms, i]) => `${ms.toFixed(0)} ms at ${(i / 40).toFixed(1)} s`).join(', ')}`);
