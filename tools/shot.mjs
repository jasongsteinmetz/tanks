// Takes pictures of the game in an installed Chrome.
// Usage: node tools/shot.mjs name "query" [name "query" ...] [--size=960x540] [--gpu]
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { serve } from '../src/server/main.ts';

const args = process.argv.slice(2);
const flag = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const list = args.filter((a) => !a.startsWith('--'));
const [w, h] = flag('size', '960x540').split('x').map(Number);
const wait = Number(flag('wait', 90)) * 1000;
mkdirSync('shots', { recursive: true });
const server = await serve({ port: 0, host: '127.0.0.1', dev: true });
const flags = args.includes('--gpu') ? ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'] : [];
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', ...flags] });
let bad = false;
await Promise.all(Array.from({ length: Math.ceil(list.length / 2) }, async (_, i) => {
  const [name, query] = [list[i * 2], list[i * 2 + 1] ?? ''];
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const seen = new Set();
  page.on('console', (m) => {
    const text = m.text().slice(0, 1500);
    if (['error', 'warning'].includes(m.type()) && !seen.has(text) && !/GPU stall|GL Driver Message/.test(text)) console.log(`[${name}] ${m.type()}: ${text}`);
    seen.add(text);
  });
  page.on('pageerror', (e) => { bad = true; console.log(`[${name}] page error: ${e.stack?.slice(0, 1500)}`); });
  const t = Date.now();
  await page.goto(`http://127.0.0.1:${server.port}/?shot&${query}`);
  const frames = Number(new URLSearchParams(query).get('frames') ?? 4);
  try {
    await page.waitForFunction((n) => (window.stats?.frames ?? 0) >= n, frames, { timeout: wait, polling: 200 });
  } catch (e) { bad = true; console.log(`[${name}] never became ready`); }
  await page.screenshot({ path: `shots/${name}.png`, timeout: 60000 }).catch((e) => console.log(e.message));
  console.log(`[${name}] ${((Date.now() - t) / 1000).toFixed(1)} s`, JSON.stringify(await page.evaluate(() => window.stats).catch(() => null)));
}));
await browser.close();
await server.close();
process.exit(bad ? 1 : 0);
