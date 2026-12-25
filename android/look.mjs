// Temporary: why does the keyboard cover the name although the page says that it does not?
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const [apk, out] = process.argv.slice(2);
const adb = (...a) => execFileSync('adb', a, { maxBuffer: 1 << 26 });
const sh = (c) => { try { return adb('shell', c).toString().trim(); } catch (e) { return String(e.message).slice(0, 300); } };
const sleep = (ms) => new Promise((d) => setTimeout(d, ms));
adb('install', '-r', apk);
for (const c of ['settings put global hide_error_dialogs 1', 'settings put secure immersive_mode_confirmations confirmed', 'wm size 540x1200', 'wm density 210']) sh(c);
sh(`am start -W -n com.playyourmap.tanks/.GameActivity -a android.intent.action.VIEW -d 'https://go.playyourmap.com/?debug&nopanel&gl&seed=7&q=-1&time=day&weather=clear'`);
let run = null;
for (let i = 0; i < 40 && !run; i++) {
  await sleep(1500);
  try {
    adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${sh('pidof com.playyourmap.tanks')}`);
    const page = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((p) => p.type === 'page' && p.url.includes('playyourmap'));
    const sock = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((d, f) => Object.assign(sock, { onopen: d, onerror: f }));
    let n = 0; const w = new Map();
    sock.onmessage = (e) => { const m = JSON.parse(e.data); w.get(m.id)?.(m.result?.result?.value); };
    run = (expression) => Promise.race([new Promise((d) => { w.set(++n, d); sock.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } })); }), sleep(20000)]);
  } catch {}
}
const from = Date.now();
while (Date.now() - from < 120000 && (await run('window.tanks?.menu.showing')) !== 'start') await sleep(1000);
await run(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Join a lobby').click()`);
await sleep(1500);
const at = await run(`(() => { const r = document.querySelector('.menu input').getBoundingClientRect(); return [(r.left + r.width / 2) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio].map(Math.round).join(' '); })()`);
sh(`input tap ${at}`);
for (let i = 0; i < 8; i++) {
  await sleep(2000);
  writeFileSync(`${out}/${i}.png`, adb('exec-out', 'screencap', '-p'));
  console.log(i, await run(`JSON.stringify({ inner: innerHeight, client: document.documentElement.clientHeight, visual: [visualViewport.height, visualViewport.offsetTop, visualViewport.scale], scroll: [scrollY, document.querySelector('#ui').scrollTop, document.querySelector('.menu').scrollTop], ui: document.querySelector('#ui').getBoundingClientRect().height, input: (({ top, bottom }) => [top, bottom])(document.querySelector('.menu input').getBoundingClientRect()) })`));
}
console.log(sh('logcat -d -s Tanks'));
console.log(sh('dumpsys activity top | grep -A30 "View Hierarchy" | grep -E "DecorView|FrameLayout|WebView" | tail -8'));
process.exit(0);
