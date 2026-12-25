// Tries the debug app on a connected device or emulator: starts it with and without the internet,
// plays a little and saves pictures. node android/check.mjs app.apk [folder]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const [apk, out = 'shots'] = process.argv.slice(2);
const APP = 'com.playyourmap.tanks';
mkdirSync(out, { recursive: true });
const adb = (...args) => execFileSync('adb', args, { maxBuffer: 1 << 26 });
const sh = (command) => adb('shell', command).toString().trim();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let bad = 0;
const check = (ok, text) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const shot = (name) => writeFileSync(`${out}/${name}.png`, adb('exec-out', 'screencap', '-p'));

/** Speaks to the page inside the app. */
async function attach() {
  for (let i = 0; i < 60; i++) {
    await sleep(1000);
    try {
      const pid = sh(`pidof ${APP}`);
      adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
      const [page] = (await (await fetch('http://127.0.0.1:9333/json')).json()).filter((p) => p.type === 'page' && p.url.startsWith('https://'));
      if (!page) continue;
      const sock = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((done, fail) => Object.assign(sock, { onopen: done, onerror: fail }));
      const waiting = new Map();
      let n = 0;
      sock.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.method === 'Runtime.exceptionThrown') check(false, `page error ${JSON.stringify(m.params.exceptionDetails).slice(0, 500)}`);
        waiting.get(m.id)?.(m.result);
        waiting.delete(m.id);
      };
      const send = (method, params = {}) => new Promise((done) => {
        waiting.set(++n, done);
        sock.send(JSON.stringify({ id: n, method, params }));
      });
      await send('Runtime.enable');
      return {
        run: async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }))?.result?.value,
        close: () => sock.close(),
      };
    } catch {
      // Not there yet.
    }
  }
  throw new Error('The page inside the app does not answer');
}

async function until(page, what, text, seconds = 60) {
  const from = Date.now();
  let ok = false;
  while (!ok && Date.now() - from < seconds * 1000) {
    ok = await page.run(`!!(${what})`);
    if (!ok) await sleep(500);
  }
  check(ok, `${text} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
  return ok;
}
const press = (page, name) => page.run(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(name)})?.click()`);
const open = () => sh(`am start -W -n ${APP}/.GameActivity -a android.intent.action.VIEW -d 'https://go.playyourmap.com/?debug&nopanel&seed=7&q=-1'`);
const showing = (name) => `window.tanks?.menu.showing === '${name}'`;

console.log(sh('dumpsys webviewupdate | grep -i "current webview"'));
adb('install', '-r', apk);
sh('settings put secure immersive_mode_confirmations confirmed');
try {
  for (const online of [true, false]) {
    console.log(online ? '\nWith the internet' : '\nWithout the internet');
    sh(`am force-stop ${APP}`);
    adb('logcat', '-c');
    if (!online) {
      sh('svc wifi disable');
      sh('svc data disable');
      await sleep(4000);
    }
    open();
    const page = await attach();
    if (!(await until(page, showing('start'), 'the start screen appears', 240))) shot(`stuck-${online}`);
    check(sh('logcat -d -s Tanks').includes(online ? 'Page from the website' : 'Page from the app'), `the page comes from the ${online ? 'website' : 'app'}`);
    console.log(`     ${await page.run('navigator.userAgent')}`);
    console.log(`     drawing with ${await page.run('window.tanks.menu.backend')}, ${await page.run('innerWidth')} x ${await page.run('innerHeight')} at ${await page.run('devicePixelRatio')}`);
    await sleep(1500);
    shot(online ? '1-start' : '5-start-offline');
    if (online) {
      await press(page, 'Join a lobby');
      await until(page, showing('name'), 'Join a lobby asks for a name');
      sh('input keyevent KEYCODE_BACK');
      await until(page, showing('start'), 'Back returns to the start screen', 15);
      await page.run(`navigator.clipboard.writeText('from the page')`);
    }
    await press(page, 'Single player');
    await until(page, 'window.tanks.game?.net.own', 'single player starts', 180);
    const steps = 'window.tanks.game.net.latest';
    const a = await page.run(steps);
    await sleep(5000);
    check((await page.run(steps)) > a + 20, 'the match goes on');
    shot(online ? '2-match' : '6-match-offline');
    if (!online) continue;
    sh('input keyevent KEYCODE_BACK');
    await until(page, showing('pause'), 'Back pauses', 15);
    await sleep(500);
    shot('3-pause');
    sh('input keyevent KEYCODE_BACK');
    await until(page, showing('none'), 'and Back goes on', 15);
    sh('input keyevent KEYCODE_HOME');
    await sleep(3000);
    shot('4-home');
    sh(`am start -W -n ${APP}/.GameActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`);
    await until(page, showing('pause'), 'leaving the app pauses the match, and coming back finds it there', 20);
    page.close();
  }
} catch (e) {
  check(false, e.message);
  shot('failed');
} finally {
  writeFileSync(`${out}/log.txt`, adb('logcat', '-d'));
  sh('svc wifi enable');
  sh('svc data enable');
}
console.log(bad ? `\n${bad} failed` : '\nAll fine');
process.exit(bad ? 1 : 0);
