// Enlarges a part of a picture. Usage: node tools/crop.mjs in.png x y width height factor out.png
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
const [src, x, y, w, h, k, out] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: Math.round(w * k), height: Math.round(h * k) } });
await p.setContent(`<body style="margin:0;overflow:hidden"><img style="image-rendering:pixelated;position:absolute;left:${-x * k}px;top:${-y * k}px;width:${1600 * k}px" src="data:image/png;base64,${readFileSync(src).toString('base64')}">`);
writeFileSync(out, await p.screenshot());
await b.close();
