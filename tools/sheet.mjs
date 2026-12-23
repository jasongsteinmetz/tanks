// Puts several pictures into one, to look at them together. Usage: node tools/sheet.mjs out.png a.png b.png ... [--cols=2] [--w=800]
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const flag = (n, d) => Number(args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d);
const [out, ...files] = args.filter((a) => !a.startsWith('--'));
const cols = flag('cols', 2);
const w = flag('w', 800);
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: cols * w, height: 100 } });
await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(${cols},${w}px);background:#333;gap:0}img{width:${w}px;display:block}</style>${files.map((f) => `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}">`).join('')}`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
