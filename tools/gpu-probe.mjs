// Reports which graphics paths a real Chrome window gets on this machine.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
const srv = createServer((_, r) => r.setHeader('content-type', 'text/html').end('<canvas></canvas>')).listen(0);
await new Promise((r) => srv.once('listening', r));
const url = `http://localhost:${srv.address().port}/`;
const modes = { default: [], unsafeWebgpu: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'] };
await Promise.all(Object.entries(modes).map(async ([name, args]) => {
  const b = await chromium.launch({ channel: 'chrome', headless: true, args, timeout: 30000 });
  try {
    const p = await b.newPage();
    await p.goto(url);
    console.log(name, JSON.stringify(await p.evaluate(async () => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      const a = await navigator.gpu?.requestAdapter().catch((e) => String(e));
      return { webgl2: gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : null,
        webgpu: a ? (a.info ? `${a.info.vendor} ${a.info.architecture} ${a.info.description}` : a) : null };
    })));
  } finally { await b.close(); }
}));
srv.close();
