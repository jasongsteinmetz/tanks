// Temporary: is the broken HUD on Android 16 the emulator's or the app's? The same match in the app and in Chrome.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [apk, out] = process.argv.slice(2);
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 26 });
const sh = (c) => { try { return adb('shell', c).toString().trim(); } catch (e) { return String(e.message).slice(0, 300); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
adb('install', '-r', apk);
for (const c of ['settings put global hide_error_dialogs 1', 'settings put secure immersive_mode_confirmations confirmed', 'wm size 540x1200', 'wm density 210', 'settings put system accelerometer_rotation 0', 'settings put system user_rotation 1',
  'echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line', 'am set-debug-app --persistent com.android.chrome']) sh(c);
const url = 'https://go.playyourmap.com/?debug&nopanel&gl&seed=7&q=-1&time=day&weather=clear';
for (const [name, start, socket] of [
  ['chrome', `am start -W -a android.intent.action.VIEW -d '${url}' com.android.chrome`, () => 'chrome_devtools_remote'],
  ['app', `am start -W -n com.playyourmap.tanks/.GameActivity -a android.intent.action.VIEW -d '${url}'`, () => `webview_devtools_remote_${sh('pidof com.playyourmap.tanks')}`],
]) {
  sh(start);
  let run = null;
  for (let i = 0; i < 40 && !run; i++) {
    await sleep(1500);
    try {
      adb('forward', 'tcp:9333', `localabstract:${socket()}`);
      const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((p) => p.type === 'page' && p.url.includes('playyourmap'));
      const sock = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((d, f) => Object.assign(sock, { onopen: d, onerror: f }));
      let n = 0; const w = new Map();
      sock.onmessage = (e) => { const m = JSON.parse(e.data); w.get(m.id)?.(m.result?.result?.value); };
      run = (expression) => Promise.race([new Promise((d) => { w.set(++n, d); sock.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); }), sleep(20000)]);
    } catch {}
  }
  if (!run) { console.log(name, 'no page'); continue; }
  const from = Date.now();
  while (Date.now() - from < 120000 && (await run('window.tanks?.menu.showing')) !== 'start') await sleep(1000);
  await run(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Single player').click()`);
  for (let i = 1; i < 4; i++) { await sleep(5000); writeFileSync(`${out}/${name}-${i}.png`, adb('exec-out', 'screencap', '-p')); }
  console.log(name, await run('navigator.userAgent + innerWidth + "x" + innerHeight'));
  sh('am force-stop com.android.chrome');
}
process.exit(0);
