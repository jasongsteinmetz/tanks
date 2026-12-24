// Lets computer drivers play whole matches as fast as possible, to see how hard and how lively they are.
// Usage: node tools/balance.mjs solo|coop|versus [matches] [level 0 to 2] [players] [--map=village]
import { mapOf } from '../src/shared/maps.ts';
import { Mode, SPECS, TankClass, Team } from '../src/shared/config.ts';
import { Cause } from '../src/shared/events.ts';
import { Match } from '../src/shared/match.ts';
import { Kind } from '../src/shared/world.ts';
const [mode = 'solo', matches = '8', level = '1', players = mode === 'solo' ? '1' : mode === 'coop' ? '4' : '8'] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const map = mapOf(process.argv.find((a) => a.startsWith('--map='))?.slice(6));
const kinds = Object.fromEntries(Object.entries(Kind).map(([k, v]) => [v, k]));
const count = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const all = [];
for (let seed = 1; seed <= Number(matches); seed++) {
  const m = new Match({ seed, map, mode: { solo: Mode.Solo, coop: Mode.Coop, versus: Mode.Versus }[mode], level: Number(level) });
  const ours = [];
  for (let i = 0; i < Number(players); i++) ours.push(m.addSeat(i + 1, `P${i}`, mode === 'versus' ? i % 2 : Team.A, false));
  const s = { by: {}, broke: {}, wake: 0, dealt: 0, taken: 0, taker: {}, supplies: 0, first: null, awake: 0, steps: 0, near: 0 };
  const own = (id) => ours.some((o) => o.tank?.id === id);
  let last = 0;
  while (!m.over && m.tick < 40 * 900) {
    m.step();
    s.steps++;
    const t = m.tick / 40;
    if (m.tick % 40 === 0) {
      const me = ours[0].tank;
      if (me) s.near += m.tanks.filter((o) => o.team === Team.Machines && Math.hypot(o.body.x - me.body.x, o.body.z - me.body.z) < 90).length;
    }
    for (const e of m.events.splice(0)) {
      if (e.k === 'kill') { count(s.by, `${e.byTeam === Team.Machines ? 'machines' : 'players'}>${e.victimTeam === Team.Machines ? SPECS[e.cls].name : 'player'}`); last = t; }
      if (e.k === 'hit') { if (own(e.target)) { (s.reach ??= []).push(Math.round(Math.hypot((m.tanks.find((o) => o.id === e.by)?.body.x ?? e.x) - e.x, (m.tanks.find((o) => o.id === e.by)?.body.z ?? e.z) - e.z))); s.taken += e.damage; s.first ??= t; const by = m.tanks.find((o) => o.id === e.by); count(s.taker, by ? (SPECS[by.body?.cls ?? by.cls]?.name ?? "?") : 'gone', e.damage); } else s.dealt += e.damage; }
      if (e.k === 'break' && e.cause !== Cause.Shell) count(s.broke, kinds[m.world.solids[e.id].kind]);
      if (e.k === 'wake') s.wake++;
      if (e.k === 'supply' && !e.ready) s.supplies++;
    }
  }
  all.push({ seed, time: m.tick / 40, winner: m.winner, down: m.score ?? 0, ...s });
  const r = all.at(-1);
  console.log(`seed ${seed}: ${r.time.toFixed(0)} s, winner ${r.winner}, command ${JSON.stringify(m.score)}, first hit ${r.first?.toFixed(0)} s, damage taken ${r.taken.toFixed(0)}, machines near ${(r.near / (r.steps / 40)).toFixed(1)}, kills ${JSON.stringify(r.by)}, taken from ${JSON.stringify(Object.fromEntries(Object.entries(r.taker).map(([k, v]) => [k, Math.round(v)])))}, supplies ${r.supplies}, woke ${r.wake}`);
}
const sum = {};
for (const r of all) for (const [k, v] of Object.entries(r.broke)) count(sum, k, v);
console.log('driven through:', JSON.stringify(sum));
