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
      // An app that closed never answers.
      sock.onclose = () => {
        for (const done of waiting.values()) done();
        waiting.clear();
      };
      const send = (method, params = {}) => new Promise((done) => {
        if (sock.readyState !== WebSocket.OPEN) return done();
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
/**
 * Touches a button as a finger does. An emulator can be so slow that it takes every touch for a
 * long one, which presses nothing. After a few tries the page presses the button itself.
 */
async function press(page, name, what, text, seconds) {
  const at = await page.run(`(() => {
    const b = [...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(name)});
    const r = b?.getBoundingClientRect();
    return r && [(r.left + r.width / 2) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio].map(Math.round);
  })()`);
  check(!!at, `there is a button ${name}`);
  if (!at) return;
  const was = await page.run(SCREEN);
  for (let i = 0; i < 4 && (await page.run(SCREEN)) === was; i++) {
    if (i < 3) sh(`input tap ${at.join(' ')}`);
    else {
      console.log('     too slow for touches');
      await page.run(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`);
    }
    await sleep(3000);
  }
  await until(page, what, text, seconds);
}
const SCREEN = `document.querySelector('.menu')?.className`;
/** Draws one picture and says how bright it is on average, from 0 to 255. */
const LIGHT = `(() => {
  const c = document.createElement('canvas');
  [c.width, c.height] = [64, 32];
  const x = c.getContext('2d');
  window.tanks.view.render();
  x.drawImage(document.querySelector('#view'), 0, 0, 64, 32);
  const d = x.getImageData(0, 0, 64, 32).data;
  return Math.round(d.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / (64 * 32 * 3));
})()`;
const open = (query) => sh(`am start -W -n ${APP}/.GameActivity -a android.intent.action.VIEW -d 'https://go.playyourmap.com/?${query}seed=7&q=-1&time=day&weather=clear'`);
const showing = (name) => `document.querySelector('.menu.${name}') && !document.querySelector('.loading:not(.done)')`;

// A map that does not exist shows that the way there works, and the game falls back to its own maps.
async function elsewhere(online) {
  console.log(online ? '\nMade maps and the map maker' : '\nA made map without the internet');
  sh(`am force-stop ${APP}`);
  open('');
  const page = await attach();
  await until(page, showing('start'), 'the start screen appears', 240);
  if (online) {
    await press(page, 'My maps…', `document.querySelector('.menu.sub .mine')`, 'My maps opens', 15);
    sh('input keyevent KEYCODE_BACK');
    await until(page, `!document.querySelector('.mine') && ${showing('start')}`, 'Back closes My maps', 15);
    check((await page.run(`fetch('./made/aaaa.json').then((r) => r.status)`)) === 404, 'the website is asked for made maps');
    await page.run(`setTimeout(() => { const a = document.createElement('a'); a.href = './maker'; document.body.append(a); a.click(); }) && 1`);
    await until(page, `location.pathname === '/maker' && document.querySelector('main h1')`, 'the map maker opens in the app', 60);
    await sleep(2000);
    shot('8-maker');
    sh('input keyevent KEYCODE_BACK');
    await until(page, `location.pathname === '/' && ${showing('start')}`, 'Back returns to the game', 240);
  }
  if (!online) {
    await press(page, 'Maze', `document.querySelector('.mazes')`, 'mazes can be chosen', 15);
    await press(page, 'All', `document.querySelector('.menu.sub .grid')`, 'the list of mazes opens', 15);
    sh('input keyevent KEYCODE_BACK');
    await until(page, `!document.querySelector('.menu.sub') && ${showing('start')}`, 'Back closes the list', 15);
    await press(page, 'Single player', `${showing('none')} && document.querySelector('.hud')`, 'a maze starts', 90);
    await sleep(4000);
    shot('8-maze-offline');
  }
  await page.run(`setTimeout(() => { location.search = '?made=aaaa'; }) && 1`);
  await until(page, `location.search === '?made=aaaa' && ${showing('start')}`, 'a made map opens in the app', 240);
  shot(online ? '9-made' : '9-made-offline');
  page.close();
}

console.log(sh('dumpsys webviewupdate | grep -i "current webview"'));
adb('install', '-r', apk);
sh('settings put secure immersive_mode_confirmations confirmed');
// The processor draws here. A phone of the same shape with fewer pixels leaves it time for the rest.
sh('settings put global hide_error_dialogs 1');
sh('wm size 540x1200');
sh('wm density 210');
// A phone that has just started takes a while to get online.
for (let i = 0; i < 60 && !sh('dumpsys connectivity').includes('VALIDATED'); i++) await sleep(1000);
try {
  for (const online of [true, false]) {
    if (!online) await elsewhere(true);
    console.log(online ? '\nWith the internet' : '\nWithout the internet');
    sh(`am force-stop ${APP}`);
    adb('logcat', '-c');
    if (!online) {
      sh('svc wifi disable');
      sh('svc data disable');
      await sleep(4000);
    }
    open('debug&nopanel&');
    const page = await attach();
    if (!(await until(page, showing('start'), 'the start screen appears', 240))) shot(`stuck-${online}`);
    check(sh('logcat -d -s Tanks').includes(online ? 'Page from the website' : 'Page from the app'), `the page comes from the ${online ? 'website' : 'app'}`);
    console.log(`     ${await page.run('navigator.userAgent')}`);
    console.log(`     drawing with ${await page.run('window.tanks.menu.backend')}, ${await page.run('innerWidth')} x ${await page.run('innerHeight')} at ${await page.run('devicePixelRatio')}`);
    console.log(`     fingers: ${await page.run(`navigator.maxTouchPoints + ' points, ' + ['pointer: coarse', 'pointer: fine', 'any-pointer: coarse', 'any-pointer: fine'].filter((q) => matchMedia('(' + q + ')').matches)`)}`);
    check(await page.run('window.tanks.input.touch'), 'the menus are made for fingers');
    const light = await page.run(LIGHT);
    check(light > 30, `the village is drawn by daylight (${light} of 255)`);
    await sleep(1500);
    shot(online ? '1-start' : '5-start-offline');
    if (online) {
      await press(page, 'Join a lobby', showing('name'), 'Join a lobby asks for a name', 30);
      await until(page, `innerHeight < 380 && ((r) => r.top >= 0 && r.bottom <= innerHeight)(document.querySelector('.menu input').getBoundingClientRect())`, 'the name can be seen above the keyboard', 20);
      // The picture follows later than the page on a slow emulator.
      await sleep(5000);
      shot('1-name');
      // The first press puts the keyboard away.
      sh('input keyevent KEYCODE_BACK');
      await sleep(2000);
      check(await page.run(showing('name')), 'Back puts the keyboard away');
      sh('input keyevent KEYCODE_BACK');
      await until(page, showing('start'), 'Back returns to the start screen', 15);
      await page.run(`navigator.clipboard.writeText('from the page')`);
    }
    await press(page, 'Single player', 'window.tanks.game?.net.own', 'single player starts', 90);
    const steps = 'window.tanks.game.net.latest';
    const a = await page.run(steps);
    // A busy emulator can take many seconds over the first steps.
    await until(page, `${steps} > ${a + 20}`, 'the match goes on', 60);
    shot(online ? '2-match' : '6-match-offline');
    writeFileSync(`${out}/log-${online ? 'online' : 'offline'}.txt`, adb('logcat', '-d'));
    if (!online) continue;
    sh('input keyevent KEYCODE_BACK');
    await until(page, showing('pause'), 'Back pauses', 15);
    await sleep(500);
    shot('3-pause');
    sh('input keyevent KEYCODE_BACK');
    await until(page, showing('none'), 'and Back goes on', 15);
    page.close();
  }

  await elsewhere(false);

  // The test page does not pause by itself, so this is the game as players get it.
  console.log('\nLeaving and coming back, without the internet');
  sh(`am force-stop ${APP}`);
  open('');
  const page = await attach();
  await until(page, showing('start'), 'the start screen appears', 240);
  await press(page, 'Single player', `${showing('none')} && document.querySelector('.hud')`, 'single player starts', 90);
  for (let i = 0; i < 4; i++) {
    sh('input keyevent KEYCODE_HOME');
    const left = await until(page, 'document.hidden', 'Home leaves the app', 20);
    sh(`am start -W -n ${APP}/.GameActivity -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`);
    const back = await until(page, `!document.hidden && ${showing('pause')}`, 'coming back finds the match paused', 20);
    if (!left || !back) {
      console.log(`     hidden: ${await page.run('document.hidden')}, menu: ${await page.run(SCREEN)}`);
      console.log(sh('dumpsys activity activities | grep -iE "ResumedActivity|mCurrentFocus"; dumpsys window | grep -E "mCurrentFocus|mFocusedApp"; logcat -d -t 400 | grep -E "ActivityTaskManager|Tanks|WindowManager" || true'));
      break;
    }
    // The match goes on, to be left again.
    if (i < 3) {
      sh('input keyevent KEYCODE_BACK');
      await until(page, showing('none'), 'Back goes on with the match', 15);
    }
  }
  await sleep(1500);
  shot('7-back');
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
