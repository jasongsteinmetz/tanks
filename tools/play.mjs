// Plays the real game in an installed Chrome and takes pictures.
// Usage: node tools/play.mjs name "query" "step; step; ..." [name "query" "steps" ...] [--size=960x540] [--gpu]
// Steps: solo | scene NAME | show NAME | wait SECONDS | frames N | shot [NAME] | key CODE | hold CODE | up CODE | turn DX DY | click TEXT | type TEXT | eval JS (or @FILE) | state
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from '../src/server/main.ts';

const args = process.argv.slice(2);
const flag = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const list = args.filter((a) => !a.startsWith('--'));
const [w, h] = flag('size', '960x540').split('x').map(Number);
const limit = Number(flag('limit', 45)) * 1000;
mkdirSync('shots', { recursive: true });
const server = await serve({ port: 0, host: '127.0.0.1', dev: true });
const flags = args.includes('--gpu') ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'] : [];
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio', ...flags] });
let bad = false;

const STATE = () => {
  const g = window.tanks?.game;
  if (!g) return { menu: window.tanks?.menu.showing, frames: window.tanks?.frames };
  const b = g.net.own?.body;
  return { frames: window.tanks.frames, time: +g.net.time.toFixed(1), ms: Math.round(g.frameMs), hp: g.net.hp, at: b && [b.x, b.y, b.z, b.yaw, b.v].map((v) => +v.toFixed(2)), tanks: g.net.tanks?.size, calls: g.view.stage.renderer.info?.render?.drawCalls, tris: g.view.stage.renderer.info?.render?.triangles, played: g.sound.played };
};

async function run(name, query, steps) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const seen = new Set();
  page.on('console', (m) => {
    const text = m.text().slice(0, 1800);
    if (['error', 'warning'].includes(m.type()) && !seen.has(text) && !/GPU stall|GL Driver Message|powerPreference/.test(text)) {
      if (m.type() === 'error') bad = true;
      console.log(`[${name}] ${m.type()}: ${text}`);
    }
    seen.add(text);
  });
  page.on('pageerror', (e) => { bad = true; console.log(`[${name}] page error: ${e.stack?.slice(0, 1500)}`); });
  const t0 = Date.now();
  await page.goto(`http://127.0.0.1:${server.port}/?debug&nopanel&${query}`);
  await page.waitForFunction(() => window.tanks?.frames > 0 && window.tanks.menu.showing !== 'none', null, { timeout: limit, polling: 200 });
  console.log(`[${name}] ready after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  let n = 0;
  for (const raw of steps.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [cmd, ...rest] = raw.split(' ');
    const arg = rest.join(' ');
    if (cmd === 'solo') {
      await page.getByRole('button', { name: 'Single player' }).click();
      await page.waitForFunction(() => window.tanks.game?.net.time > 0.3, null, { timeout: limit, polling: 100 });
    } else if (cmd === 'scene') await page.evaluate((s) => window.tanks.link.command({ t: 'scene', name: s }), arg);
    else if (cmd === 'show') await page.evaluate((s) => window.tanks.game.director.show(s, window.tanks.game.view.stage.camera), arg);
    else if (cmd === 'wait') await page.waitForTimeout(Number(arg) * 1000);
    else if (cmd === 'frames') await page.evaluate((k) => new Promise((done) => {
      const end = window.tanks.frames + k;
      const look = () => (window.tanks.frames >= end ? done(0) : setTimeout(look, 5));
      look();
    }), Number(arg));
    else if (cmd === 'shot') await page.screenshot({ path: `shots/${name}${arg ? `-${arg}` : n++ ? `-${n}` : ''}.png`, timeout: 90000 }).catch((e) => console.log(e.message));
    else if (cmd === 'key') await page.keyboard.press(arg);
    else if (cmd === 'wheel') await page.mouse.wheel(0, Number(arg));
    else if (cmd === 'mouse') await (arg.endsWith('up') ? page.mouse.up({ button: arg.split(' ')[0] }) : page.mouse.down({ button: arg }));
    else if (cmd === 'press') await page.keyboard.down(arg);
    else if (cmd === 'release') await page.keyboard.up(arg);
    else if (cmd === 'hold') await page.evaluate((k) => window.tanks.input.hold(k, true), arg);
    else if (cmd === 'up') await page.evaluate((k) => window.tanks.input.hold(k, false), arg);
    else if (cmd === 'turn') await page.evaluate(([x, y]) => { window.tanks.input.dx += x; window.tanks.input.dy += y; }, arg.split(' ').map(Number));
    else if (cmd === 'click') await page.getByRole('button', { name: arg }).first().click();
    else if (cmd === 'type') await page.keyboard.type(arg);
    else if (cmd === 'eval') console.log(`[${name}]`, JSON.stringify(await page.evaluate(arg.startsWith('@') ? readFileSync(arg.slice(1), 'utf8') : arg)));
    else if (cmd === 'state') console.log(`[${name}]`, JSON.stringify(await page.evaluate(STATE)));
    else console.log(`unknown step ${raw}`);
  }
  console.log(`[${name}] done after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

const jobs = [];
for (let i = 0; i < list.length; i += 3) jobs.push(run(list[i], list[i + 1], list[i + 2]).catch((e) => { bad = true; console.log(`[${list[i]}] failed: ${e.message.slice(0, 600)}`); }));
await Promise.all(jobs);
await browser.close();
await server.close();
process.exit(bad ? 1 : 0);
