// Temporary: finds out why the picture is black on an emulator.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
const [apk, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 26 });
const sh = (c) => { try { return adb('shell', c).toString().trim(); } catch (e) { return String(e.message).slice(0, 300); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
const shot = (n) => writeFileSync(`${out}/${n}.png`, adb('exec-out', 'screencap', '-p'));
adb('install', '-r', apk);
sh('settings put global hide_error_dialogs 1'); sh('settings put secure immersive_mode_confirmations confirmed'); sh('wm size 540x1200'); sh('wm density 210');
console.log(sh('dumpsys SurfaceFlinger | grep GLES'));
const url = 'https://go.playyourmap.com/?debug&nopanel&gl&seed=7&q=-1&time=day&weather=clear';
sh(`echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line`);
sh('am set-debug-app --persistent com.android.chrome');
for (const [name, start, socket] of [
  ['app', `am start -W -n com.playyourmap.tanks/.GameActivity -a android.intent.action.VIEW -d '${url}'`, () => `webview_devtools_remote_${sh('pidof com.playyourmap.tanks')}`],
  ['chrome', `am start -W -a android.intent.action.VIEW -d '${url}' com.android.chrome`, () => 'chrome_devtools_remote'],
]) {
  console.log(`\n== ${name}`, sh(start).split('\n').pop());
  let run = null;
  for (let i = 0; i < 40 && !run; i++) {
    await sleep(1500);
    try {
      adb('forward', 'tcp:9333', `localabstract:${socket()}`);
      const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((p) => p.type === 'page' && p.url.includes('playyourmap'));
      const sock = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((d, f) => Object.assign(sock, { onopen: d, onerror: f }));
      let n = 0; const w = new Map();
      sock.onmessage = (e) => { const m = JSON.parse(e.data); w.get(m.id)?.(m.result?.result?.value ?? JSON.stringify(m.result ?? m.error)?.slice(0, 600)); };
      run = (expression) => Promise.race([new Promise((d) => { w.set(++n, d); sock.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); }), sleep(20000).then(() => 'no answer')]);
    } catch {}
  }
  if (!run) { console.log('no page', sh('pm list packages | grep -i chrome')); shot(`${name}-nopage`); continue; }
  const from = Date.now();
  while (Date.now() - from < 120000 && (await run(`window.tanks?.menu.showing`)) !== 'start') await sleep(1000);
  console.log('start after', (Date.now() - from) / 1000);
  await sleep(4000);
  shot(`${name}-start`);
  console.log(await run(`(() => {
    const out = {};
    const read = () => { const c = document.createElement('canvas'); c.width = 64; c.height = 32; const x = c.getContext('2d'); x.drawImage(document.querySelector('#view'), 0, 0, 64, 32); const d = x.getImageData(0, 0, 64, 32).data; return [0, 1, 2, 3].map((k) => { let s = 0; for (let i = k; i < d.length; i += 4) s += d[i]; return Math.round(s / 2048); }); };
    window.tanks.view.render();
    out.canvas = read();
    const c = document.createElement('canvas'); const g = c.getContext('webgl2');
    const i = g.getExtension('WEBGL_debug_renderer_info');
    out.renderer = i && g.getParameter(i.UNMASKED_RENDERER_WEBGL);
    out.ext = g.getSupportedExtensions().join(' ');
    for (const [n, f, a, b] of [['rgba16f', g.RGBA16F, g.RGBA, g.HALF_FLOAT], ['r11', g.R11F_G11F_B10F, g.RGB, g.FLOAT], ['depth', 0]]) {
      if (!f) continue;
      g.getExtension('EXT_color_buffer_float'); g.getExtension('EXT_color_buffer_half_float');
      const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.texImage2D(g.TEXTURE_2D, 0, f, 8, 8, 0, a, b, null);
      const fb = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, fb); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0);
      const st = g.checkFramebufferStatus(g.FRAMEBUFFER); g.clearColor(0.5, 0.25, 0, 1); g.clear(g.COLOR_BUFFER_BIT); const px = new Float32Array(4); g.readPixels(0, 0, 1, 1, g.RGBA, g.FLOAT, px);
      out[n] = [st === g.FRAMEBUFFER_COMPLETE, [...px], g.getError()];
    }
    const v = document.querySelector('#view').getContext('webgl2');
    out.err = v ? v.getError() : 'no context'; out.lost = v?.isContextLost(); out.size = [v?.drawingBufferWidth, v?.drawingBufferHeight];
    const red = document.createElement('canvas'); red.style.cssText = 'position:fixed;right:0;top:0;width:120px;height:120px;z-index:99'; document.body.append(red);
    const rg = red.getContext('webgl2'); const paint = () => { rg.clearColor(1, 0, 0, 1); rg.clear(rg.COLOR_BUFFER_BIT); requestAnimationFrame(paint); }; paint();
    return JSON.stringify(out);
  })()`));
  await sleep(4000);
  shot(`${name}-red`);
  writeFileSync(`${out}/${name}.log`, adb('logcat', '-d'));
  sh('am force-stop com.playyourmap.tanks');
}
process.exit(0);
