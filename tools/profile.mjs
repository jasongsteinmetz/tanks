// Measures where the page's own code spends its time. Usage: node tools/profile.mjs "query" "scene" [seconds]
import { chromium } from 'playwright-core';
import { serve } from '../src/server/main.ts';
const [query = '', scene = 'firefight', seconds = '8'] = process.argv.slice(2);
const server = await serve({ port: 0, host: '127.0.0.1', dev: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.goto(`http://127.0.0.1:${server.port}/?debug&nopanel&gl&seed=7&${query}`);
await page.waitForFunction(() => window.tanks?.frames > 0 && window.tanks.menu.showing !== 'none', null, { timeout: 60000 });
await page.getByRole('button', { name: 'Single player' }).click();
await page.waitForFunction(() => window.tanks.game?.net.time > 0.3, null, { timeout: 40000 });
await page.evaluate((s) => window.tanks.link.command({ t: 'scene', name: s }), scene);
await page.waitForTimeout(1500);
const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
const f0 = await page.evaluate(() => window.tanks.frames);
await cdp.send('Profiler.start');
await page.waitForTimeout(Number(seconds) * 1000);
const { profile } = await cdp.send('Profiler.stop');
const frames = await page.evaluate(() => window.tanks.frames) - f0;
const self = new Map();
const total = new Map();
const byId = new Map(profile.nodes.map((n) => [n.id, n]));
const parent = new Map();
for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
const name = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').slice(-2).join('/').split('?')[0]}:${n.callFrame.lineNumber + 1}`;
profile.samples.forEach((id, i) => {
  const dt = profile.timeDeltas[i] / 1000;
  self.set(name(byId.get(id)), (self.get(name(byId.get(id))) ?? 0) + dt);
  const seen = new Set();
  for (let p = id; p; p = parent.get(p)) {
    const k = name(byId.get(p));
    if (!seen.has(k)) total.set(k, (total.get(k) ?? 0) + dt);
    seen.add(k);
  }
});
const show = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${(v / frames).toFixed(3).padStart(9)} ms  ${k}`).join('\n');
console.log(`${frames} frames in ${seconds} s\n\nown time per frame\n${show(self, 24)}\n\nwith everything it calls\n${show(total, 45)}`);
await browser.close();
await server.close();
process.exit(0);
