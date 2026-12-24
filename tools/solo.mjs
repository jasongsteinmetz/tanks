// Checks single player on a page that has no match server: start, pause, win, restart, lose, restart, leave.
// Then checks that the lobby screen notices when the server is switched on, and the settings.
import { rmSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { build } from 'vite';
import { serve } from '../src/server/main.ts';

const root = `dist/test-${process.pid}`;
await build({ logLevel: 'error', build: { outDir: root } });
let server = await serve({ port: 0, host: '127.0.0.1', root });
const { port } = server;
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const context = await browser.newContext({ viewport: { width: 960, height: 540 } });
const page = await context.newPage();
let bad = 0;
const check = (ok, text) => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
page.on('pageerror', (e) => check(false, `page error ${e.stack?.slice(0, 500)}`));
page.on('console', (m) => m.type() === 'error' && !/WebSocket|ERR_/.test(m.text()) && check(false, `console ${m.text().slice(0, 300)}`));
const button = (name) => page.getByRole('button', { name, exact: true });
const until = (f, what, timeout = 15000) => page.waitForFunction(f, null, { timeout }).then(() => check(true, what), () => check(false, what));
const scene = (name) => page.evaluate((n) => window.tanks.link.command({ t: 'scene', name: n }), name);
const time = () => page.evaluate(() => window.tanks.game?.net.time ?? 0);

await page.goto(`http://127.0.0.1:${port}/?debug&nopanel&gl&q=0&norender&seed=7`);
await page.waitForFunction(() => window.tanks?.menu.showing === 'start', null, { timeout: 40000 });
// From here on there is no server at all.
await server.close();

let t = Date.now();
await button('Single player').click();
await until(() => window.tanks.game?.net.own, 'single player starts without a server');
console.log(`     after ${Date.now() - t} ms`);
await page.waitForTimeout(700);
await page.keyboard.press('KeyM');
await until(() => !document.querySelector('.bigmap').hidden, 'M opens the large map');
const before = await time();
await page.waitForTimeout(500);
check((await time()) > before + 0.2, 'and the match goes on under it');
await page.keyboard.press('KeyM');
await until(() => document.querySelector('.bigmap').hidden, 'M closes it again');
await page.keyboard.press('KeyM');
await page.keyboard.press('KeyP');
await until(() => window.tanks.menu.showing === 'pause' && document.querySelector('.bigmap').hidden, 'P opens the menu and closes the map');
await page.keyboard.press('KeyP');
await until(() => window.tanks.menu.showing === 'none', 'and P goes back to the match');
await page.evaluate(() => window.tanks.game.onMenu());
await until(() => window.tanks.menu.showing === 'pause', 'Escape opens the menu');
await page.waitForTimeout(200);
const steps = () => page.evaluate(() => window.tanks.game.net.latest / 40);
const a = await steps();
await page.waitForTimeout(1200);
const b = await steps();
check(Math.abs(b - a) < 0.1, `the match stands still while paused (${a.toFixed(2)} and ${b.toFixed(2)})`);
await button('Continue').click();
await page.waitForTimeout(900);
const c = await time();
check(c > b + 0.3 && c < b + 2, `and goes on afterwards (${c.toFixed(2)})`);

await scene('win');
await until(() => window.tanks.menu.showing === 'end', 'destroying all command tanks ends the match');
check((await page.locator('.end h1').innerText()) === 'VICTORY', 'with a victory');
t = Date.now();
await button('Play again').click();
await until(() => window.tanks.game?.net.own && !window.tanks.game.over && window.tanks.game.net.time < 3, 'play again starts a new match');
check(Date.now() - t < 3000, `in ${Date.now() - t} ms`);
await scene('lose');
await until(() => window.tanks.menu.showing === 'end', 'losing the tank ends the match');
check((await page.locator('.end h1').innerText()) === 'DEFEAT', 'with a defeat');
t = Date.now();
await page.keyboard.press('Enter');
await until(() => window.tanks.game?.net.own && !window.tanks.game.over && window.tanks.game.net.time < 3, 'Enter restarts');
check(Date.now() - t < 3000, `in ${Date.now() - t} ms`);
const broken = await page.evaluate(() => window.tanks.game.net.world.state.reduce((n, v) => n + (v ? 1 : 0), 0));
check(broken < 40, `the city is whole again (${broken} things broken)`);

// The other map, chosen on the end screen, plays at once and is remembered.
const map = () => page.evaluate(() => [window.tanks.game.net.world.map, window.tanks.game.view.city.map]);
check((await map()).join() === '0,0', 'the first matches were in the city');
await scene('win');
await until(() => window.tanks.menu.showing === 'end', 'the match ends');
await button('German village').click();
t = Date.now();
await button('Play again').click();
await until(() => window.tanks.game?.net.own && window.tanks.game.net.world.map === 1, 'the next match is in the village');
check((await map()).join() === '1,1', `and the village is on screen after ${Date.now() - t} ms`);
await scene('steeple');
await until(() => window.tanks.game.net.world.buildings.some((b) => b.style === 14 && window.tanks.game.net.world.buildingState[b.id] === 3), 'the church tower falls');
await page.waitForTimeout(500);

// Settings survive a reload.
await page.evaluate(() => window.tanks.game.onMenu());
await button('Settings').click();
await page.getByLabel('Reduce flashing lights').check();
await page.keyboard.press('Escape');
await until(() => document.querySelector('.menu h2')?.textContent === 'Paused', 'Escape leaves the settings, not the pause');
await button('Leave').click();
await until(() => window.tanks.menu.showing === 'start', 'leaving returns to the start screen');
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tanks.settings') ?? '{}'));
check(stored.calmFlashes === true && stored.map === 1, 'settings and map are stored');

// The lobby screen waits for the server.
await button('Join a lobby').click();
await page.getByLabel('Your name').fill('Test');
await button('Continue').click();
await until(() => /match server is off/i.test(document.querySelector('.menu').innerText), 'the lobby screen says that the server is off');
server = await serve({ port, host: '127.0.0.1', root });
await until(() => /Lobbies/.test(document.querySelector('.menu').innerText), 'and continues by itself when the server is on', 12000);

await browser.close();
await server.close();
rmSync(root, { recursive: true, force: true });
console.log(bad ? `${bad} problems` : 'single player works');
process.exit(bad ? 1 : 0);
