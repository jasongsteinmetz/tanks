# Tanks

Tank combat in a dark, burning city, played in the browser. Drive alone against the
machines, together with up to three friends, or in two teams of four.

## Play on this computer

Needs [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run dev
```

Open the address it prints. Others on the same network can join with the second address.
A good desktop browser is Chrome or Edge. Firefox and Safari use the simpler WebGL 2 path.

| | |
| --- | --- |
| **Single player** | Starts at once, can be paused, and runs without the match server. Destroy all five command tanks with a single life, on easy, normal or hard. |
| **Co-op** | 2 to 4 players destroy all five command tanks within 12 minutes. |
| **Versus** | Two teams of up to four. The team that did the most damage gets the command tank. First to three wins. Computer drivers fill empty places and hand over when someone joins. |

To join friends, choose **Join a lobby**, enter a name, and pick a lobby, type its code or
open the link that the host copied. A lost connection can be resumed for 30 seconds.

## Controls

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| W S, up, down | Drive | A D, left, right | Turn the hull |
| Mouse | Aim the turret | Left button | Main gun |
| Right button, held | Gunner's sight | Wheel | Magnification |
| Space, held | Machine gun | Shift, held | Engine surge |
| 1, 2 | Armour piercing, high explosive | F | Smoke |
| L | Headlights | E, held | Repair while standing still |
| Q | Mark a place | C, held, then a number | Quick message |
| Tab, held | Scores | Esc | Menu |

Hit the side and the rear. Angled armour bounces shells.

## Put it online

The game needs one small Linux machine (1 processor, 1 GB of memory, Ubuntu 24.04). You
build here, and only the finished files are copied.

1. **Address.** The public address is set in one place, `game.config.json`.
2. **DNS.** Add an A record for that address with the machine's public IP. When the machine
   changes, change this record and nothing else.
   With Cloudflare, "DNS only" gives the shortest delay. If its proxy stays on, set the
   zone's encryption mode to **Full (strict)**, or the page redirects in circles.
3. **Firewall.** Open TCP ports 80 and 443, also in the provider's own firewall.
4. **Where to connect.** Create a file `.env.deploy` here. It is ignored by git.
   ```
   TANKS_SSH=root@the-machine
   TANKS_KEY=~/.ssh/the-key
   ```
5. **First time.** `npm run deploy -- --setup` prepares the machine: Node.js, a web server
   that gets certificates by itself, a service that starts with the machine and restarts
   after a crash, and a check every minute.
6. **Every update.** `npm run deploy`. If the new version does not answer, the old one comes
   back. Matches in progress end.

The page can also live on any static host: copy `dist/client` there, and start the server
with `PAGE_ORIGINS=https://that-host`. Single player keeps working while the match server is
off, and the lobby screen keeps checking until it is back.

Lobbies and matches live in memory only. There is no database and there are no accounts.

## Work on it

| Command | What it does |
| --- | --- |
| `npm test` | Rules, movement, armour, network and shader names |
| `npm run typecheck` | Types |
| `node tools/match.mjs --players=8 --mode=versus` | A real match and rematch in eight browser pages, then compares what each one saw. Also `--late`, `--drop`, `--win` and `"--query=delay=75&jitter=10&loss=1"` |
| `node tools/solo.mjs` | Single player from start to victory, defeat and restart, without a server |
| `node tools/play.mjs name "gl&q=1" "solo; scene firefight; frames 2; shot a"` | Plays steps and saves pictures in `shots/` |

Open the page with `?debug` for a panel that jumps to scenes, starts events, shows frame
times and imitates a bad connection. `q=0` to `q=3` sets the graphics, `gl` forces WebGL 2.

`src/shared` holds the rules that the server, the solo game and the browser's prediction all
run. `src/server` holds lobbies and connections, `src/client` everything on screen.

## Known gaps

- Frame rates on real graphics cards are not measured yet. See the notes below.
- All sounds are computed, not recorded. `CREDITS.md` lists the substitutions.
- There is no touch or gamepad control.
- Lobbies and matches end when the server restarts.

