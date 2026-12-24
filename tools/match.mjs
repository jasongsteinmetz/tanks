// Plays an online match in several real Chrome pages, driven automatically, and compares what they saw.
// Usage: node tools/match.mjs [--players=8] [--mode=versus|coop] [--map=village] [--time=Night] [--weather=Snow] [--seconds=60] [--rounds=1] [--query=delay=75&jitter=10&loss=1] [--late] [--drop] [--air] [--win] [--draw=0]
// With --url=https://the-site the pages play on a running server. Matches then last their full time.
import { mkdirSync } from 'node:fs';
import { rmSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { serve } from '../src/server/main.ts';
import { mapOf, MAPS } from '../src/shared/maps.ts';

const args = process.argv.slice(2);
const flag = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d;
const players = Number(flag('players', 8));
const mode = flag('mode', 'versus');
const map = mapOf(flag('map', 'village'));
const sky = [flag('time', ''), flag('weather', '')].filter(Boolean);
const seconds = Number(flag('seconds', 60));
const rounds = Number(flag('rounds', 1));
const extra = flag('query', '');
const draw = Number(flag('draw', 0));
const late = args.includes('--late');
const drop = args.includes('--drop');
const air = args.includes('--air');
const site = flag('url', '').replace(/\/$/, '');
const win = args.includes('--win') && !site;
mkdirSync('shots', { recursive: true });

const logs = [];
// A build of its own, so that editing files meanwhile does not reload the pages.
const root = `dist/test-${process.pid}`;
if (!site) await build({ logLevel: 'error', build: { outDir: root } });
const server = site ? null : await serve({ port: 0, host: '127.0.0.1', root, matchSeconds: seconds, seed: Number(flag('seed', 7)), log: (t) => logs.push(t) });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
let bad = 0;
const fail = (t) => { bad++; console.log(`FAIL ${t}`); };
const base = site || `http://127.0.0.1:${server.port}`;
const url = `${base}/?debug&nopanel&gl&q=0&auto&${extra}`;

async function open(i, hash = '') {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_|WebSocket/.test(m.text())) fail(`page ${i} console: ${m.text().slice(0, 400)}`);
  });
  page.on('pageerror', (e) => fail(`page ${i}: ${e.stack?.slice(0, 600)}`));
  await page.goto(`${url}${i < draw ? '' : '&norender'}${hash}`);
  await page.waitForFunction(() => window.tanks?.menu.showing !== 'none' && window.tanks?.frames > 0, null, { timeout: 60000 });
  return page;
}
async function named(page, name) {
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
}
const SUMMARY = () => {
  const { game } = window.tanks;
  const n = game.net;
  return {
    map: n.world.map, sky: n.world.sky, things: n.world.solids.length,
    over: game.over && { winner: game.over.winner, reason: game.over.reason, seats: game.over.seats.map((s) => [s.name, s.team, s.kills, s.deaths, Math.round(s.damage ?? s.command ?? 0)]) },
    score: n.score, destroyed: n.destroyed, sites: [...n.sitesDown].sort(), wrecks: n.wrecks.map((w) => w.id).sort((a, b) => a - b),
    broken: [...n.world.state].reduce((h, v, i) => (v ? (h * 31 + i) | 0 : h), 7), count: [...n.world.state].filter(Boolean).length,
    buildings: [...n.world.buildingState].join(''), ping: Math.round(n.ping), fps: Math.round(1000 / game.frameMs), worst: +(window.worst ?? 0).toFixed(2),
  };
};

const t0 = Date.now();
const took = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
try {
  const first = await open(0);
  await first.getByRole('button', { name: 'Join a lobby' }).click();
  await named(first, 'Host');
  await first.getByRole('button', { name: `New ${mode === 'coop' ? 'co-op' : 'versus'} lobby` }).click();
  await first.waitForFunction(() => window.tanks.online.lobby, null, { timeout: 10000 });
  const code = await first.evaluate(() => window.tanks.online.lobby.code);
  await first.getByRole('button', { name: MAPS[map].name, exact: true }).click();
  await first.waitForFunction((id) => window.tanks.online.lobby.map === id, map, { timeout: 10000 });
  for (const name of sky) await first.getByRole('button', { name, exact: true }).click();
  if (sky.length) await first.waitForFunction((names) => names.every((n) => [...document.querySelectorAll('.choice .on')].some((b) => b.textContent === n)), sky, { timeout: 10000 });
  const pages = [first];
  const now = late ? players - 1 : players;
  // Pages are opened a few at a time to spare the computer.
  for (let i = 1; i < now; i += 3) {
    pages.push(...await Promise.all(Array.from({ length: Math.min(3, now - i) }, async (_, k) => {
      const p = await open(i + k, `#${code}`);
      await named(p, `Driver ${i + k}`);
      await p.getByRole('button', { name: 'Ready' }).click();
      return p;
    })));
  }
  console.log(`${pages.length} players in lobby ${code} after ${took()}`);

  for (let round = 1; round <= rounds; round++) {
    if (round > 1) for (const p of pages.slice(1)) await p.getByRole('button', { name: 'Ready', exact: true }).click();
    await first.getByRole('button', { name: 'Start the match' }).click({ timeout: 15000 });
    await Promise.all(pages.map((p) => p.waitForFunction(() => window.tanks.game?.net.time > 0.5, null, { timeout: 40000 })));
    console.log(`round ${round} runs after ${took()}`);
    for (const p of pages) {
      await p.evaluate(() => {
        window.worst = 0;
        clearInterval(window.watch);
        window.watch = setInterval(() => { const n = window.tanks.game?.net; if (n) window.worst = Math.max(window.worst, n.correction ?? 0); }, 20);
      });
    }
    if (late && round === 1) {
      await first.waitForTimeout(6000);
      const p = await open(players - 1, `#${code}`);
      await named(p, 'Latecomer');
      await p.waitForFunction(() => window.tanks.game?.net.own, null, { timeout: 30000 });
      pages.push(p);
      console.log(`latecomer drives after ${took()}`);
    }
    if (drop && round === 1) {
      const p = pages[1];
      const before = await p.evaluate(() => window.tanks.game.net.seat?.id);
      await p.evaluate(() => window.tanks.online.link.sock.close());
      await p.waitForTimeout(2500);
      await p.waitForFunction(() => window.tanks.online.state === 'on' && performance.now() - window.tanks.game.net.lastMessageAt < 300, null, { timeout: 20000 });
      const after = await p.evaluate(() => window.tanks.game.net.seat?.id);
      if (before !== after) fail(`came back to another place: ${before} ${after}`);
      else console.log(`player 1 lost the connection and came back after ${took()}`);
      // A reload of the page returns as well.
      await pages[2].reload();
      await pages[2].waitForFunction(() => window.tanks?.menu.showing === 'name', null, { timeout: 30000 });
      await pages[2].getByRole('button', { name: 'Continue' }).click();
      await pages[2].waitForFunction(() => window.tanks.game?.net.seat, null, { timeout: 20000 });
      console.log(`player 2 reloaded the page and came back after ${took()}`);
    }
    if (win) {
      // Bring the match to its end the way skilled players would.
      const { match } = [...server.hub.rooms.values()][0].session;
      const team = mode === 'coop' ? 0 : 1;
      const by = match.seats.find((s) => s.team === team && s.human);
      (async () => {
        await new Promise((done) => setTimeout(done, 9000));
        for (const boss of match.tanks.filter((t) => t.site >= 0)) {
          if (match.over) break;
          match.hurt(boss, 99999, by.tank, team, true);
          await new Promise((done) => setTimeout(done, 900));
        }
      })();
    }
    if (air) {
      // Everybody calls a plane onto the nearest enemy, twice; only the first call may count.
      await first.waitForTimeout(6000);
      const seen = await Promise.all(pages.map((p) => p.evaluate(async () => {
        const g = window.tanks.game;
        const n = g.net;
        const rest = (ms) => new Promise((done) => setTimeout(done, ms));
        const out = { air: 0, rounds: 0, planes: 0, first: 0, gap: 0 };
        const { happen } = g;
        g.happen = function (e) {
          if (e.k === 'air') { out.air++; out.first = n.viewTime; }
          if (e.k === 'round' && ++out.rounds === 1) out.gap = +(n.viewTime - out.first).toFixed(2);
          return happen.call(this, e);
        };
        while (!n.own) await rest(200);
        const near = [...n.remotes.values()].filter((r) => r.now.team !== n.team).map((r) => [Math.hypot(r.now.x - g.drawn.x, r.now.z - g.drawn.z), r.now]).sort((a, b) => a[0] - b[0])[0];
        const share = near ? Math.min(1, 280 / near[0]) : 0;
        const x = near ? g.drawn.x + (near[1].x - g.drawn.x) * share : g.drawn.x * 0.7;
        const z = near ? g.drawn.z + (near[1].z - g.drawn.z) * share : g.drawn.z * 0.7;
        g.link.send({ t: 'air', x, z });
        g.link.send({ t: 'air', x, z });
        await rest(1500);
        out.planes = g.planes.length;
        await rest(7000);
        out.left = n.seat?.air;
        g.happen = happen;
        return out;
      })));
      for (const [i, s] of seen.entries()) {
        console.log(`page ${i} air support: ${JSON.stringify(s)}`);
        if (s.left !== false || s.air < 1 || s.air > pages.length) fail(`page ${i} saw the wrong number of planes`);
      }
    }
    const until = Date.now() + (seconds + 30) * 1000;
    let peak = 0;
    let cpu = process.cpuUsage();
    let at = Date.now();
    while (Date.now() < until) {
      await first.waitForTimeout(1500);
      const c = process.cpuUsage(cpu);
      peak = Math.max(peak, (c.user + c.system) / 10 / (Date.now() - at));
      cpu = process.cpuUsage();
      at = Date.now();
      if (await first.evaluate(() => Boolean(window.tanks.game?.over))) break;
    }
    await first.waitForTimeout(700);
    for (let i = 0; i < Math.min(draw, pages.length); i++) await pages[i].screenshot({ path: `shots/match-${i}.png` });
    const all = await Promise.all(pages.map((p) => p.evaluate(SUMMARY)));
    console.log(`round ${round} ended after ${took()}`, JSON.stringify(all[0]));
    console.log('  frames per second, delay and worst correction:', all.map((s) => `${s.fps}/${s.ping}/${s.worst}`).join('  '));
    if (!all[0].over) fail('the match did not end');
    if (all[0].map !== map) fail(`played on map ${all[0].map} instead of ${map}`);
    for (const [i, s] of all.entries()) for (const k of ['map', 'sky', 'things', 'over', 'score', 'destroyed', 'sites', 'wrecks', 'broken', 'buildings']) {
      if (JSON.stringify(s[k]) !== JSON.stringify(all[0][k])) fail(`page ${i} saw another ${k}: ${JSON.stringify(s[k])} instead of ${JSON.stringify(all[0][k])} (${s.count} and ${all[0].count} broken things)`);
    }
    const health = await (await fetch(`${base}/healthz`)).json();
    console.log('  server', JSON.stringify(health), site ? '' : `busiest second used ${peak.toFixed(0)}% of a core`);
    await Promise.all(pages.map(async (p) => {
      await p.waitForFunction(() => window.tanks.menu.showing === 'end', null, { timeout: 15000 });
      await p.getByRole('button', { name: 'Back to the lobby' }).click();
      await p.waitForFunction(() => window.tanks.menu.showing === 'room', null, { timeout: 15000 });
    }));
  }
} catch (e) {
  fail(e.stack?.slice(0, 900) ?? String(e));
}
if (logs.some((l) => /failed|error/i.test(l))) fail(`server: ${logs.filter((l) => /failed|error/i.test(l)).join('\n')}`);
await browser.close();
await server?.close();
rmSync(root, { recursive: true, force: true });
console.log(bad ? `${bad} problems` : 'all pages agree, no errors', took());
process.exit(bad ? 1 : 0);
