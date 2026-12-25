# Tanks

Tank combat in downtown Tampa, a ruined German village, the desert by day or the old town of
Rothenburg, played in the browser. Drive
alone against the machines, together with up to three friends, or in two teams of four.

## Play on this computer

Needs [Node.js](https://nodejs.org) 24 or newer.

```
npm install
npm run dev
```

Open the address it prints. Others on the same network can join with the second address.
The game draws with WebGPU where the browser offers it, and with WebGL 2 otherwise. It has been
tested in Chrome only.

| | |
| --- | --- |
| **Single player** | Starts at once, can be paused, and runs without the match server. Destroy all five command tanks with a single life, on easy, normal or hard. |
| **Maze** | Single player in one of 100 mazes from 800 to 1,400 m, in order of difficulty. Finishing one opens the next, and finished ones can be played again. The whole map shows for five seconds, then find the exit. After that the maps show only what you have explored. Best times and one to three stars for each maze are kept in the browser. |
| **Survival** | Single player against growing waves of machines, every fifth with a command tank. The most waves held out on each map are kept in the browser. |
| **Hill** | Single player: be the first to hold the marked hill for 90 seconds. A lost tank comes back. |
| **Co-op** | 2 to 4 players destroy all five command tanks within 15 minutes. |
| **Versus** | Two teams of up to four. The team that did the most damage gets the command tank. First to three wins. Computer drivers fill empty places and hand over when someone joins. |
| **Capture the flag** | A versus lobby about flags: bring the flag of the other team to your own, which has to be at home. First to three wins, within 15 minutes. |

Four maps, each different for every match and playable in all modes:

- **German village**: Krähenfurt, a made-up place in 1945. Half-timbered houses along winding
  lanes, a market square, a church whose tower can be brought down, a stream with a bridge and
  fords, farms, fields and a small railway halt.
- **Desert Storm**: Wadi al-Rimal, a made-up oil field in February 1991. Dunes with
  trenches, burning wells under black smoke, a mud-brick village, an airfield with jets and
  shelters, and a highway full of wrecks. Towers and oil tanks fall.
- **Rothenburg**: the old town of Rothenburg ob der Tauber on a morning in 1945, at true size and on a
  larger map of 806 m. Streets, about 1,000 houses, the town wall and its towers stand where they stand
  in OpenStreetMap. The slopes are made up, because that data has no heights, and the Spital quarter in
  the south is left out. The wall can be shot down. The Plönlein, the fork with the yellow house, is
  drawn after the real place.
- **Tampa**: 1,140 m of downtown Tampa with the Hillsborough River and the Kennedy bridge, made
  automatically from map data. Streets, the outlines of the buildings and most heights are real. The walls come
  from the template pictures. The smaller buildings fall, the towers do not.

Every map can be played by day, at dusk or at night, in clear weather, under clouds, in rain, a
thunderstorm or fog. The German maps can also have snow, and the desert a dust storm.
Tampa has neither.
Fog, snow and dust shorten how far everybody sees, the computer's tanks included.

Pick the map, the time of day and the weather on the start screen for single player. In a lobby
the host picks them, until the match starts.

To join friends, choose **Join a lobby**, enter a name, and pick a lobby, type its code or
open the link that the host copied. New lobbies are private: only people with the code or the
link get in. Tick **Anyone can join** before creating one to put it on the list. A lost
connection can be resumed for 30 seconds.

## Controls

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| W S, up, down | Throttle, a quarter for each press | A D, left, right | Turn the hull |
| Mouse | Aim the turret | Left button | Main gun |
| Right button, held | Gunner's sight | Wheel | Into the sight, then magnification |
| | | | **The ring** is where the next shell can land. It grows when you drive, turn, swing the turret or fire, and shrinks while you hold steady |
| Space, held | Machine gun | Shift, held | Engine surge |
| 1, 2 | Armour piercing, high explosive | F | Smoke |
| L | Headlights | E, held | Repair while standing still |
| G, twice | Airstrike where you look, once in each match: a P-47 in the village and in Rothenburg, an A-10 elsewhere | | |
| Q | Mark a place | C, held, then a number | Quick message |
| M | Large map, press again to close | P or Esc | Menu |
| Tab, held | Scores | V | Camera: chase, wide chase, driver |

The first press of G shows where the plane would shoot, the second one calls it. Red smoke marks
the place for everybody, and the guns follow five seconds later: enough time to drive out of it.
Roofs give shelter.

Hit the side and the rear. Angled armour bounces shells.

On phones and tablets a stick on the left drives and one on the right aims. Let go of it and tap to fire.
The settings can change it to aiming by dragging. Buttons do the rest.
They begin with lighter graphics. *Lowest* draws simple shapes far away, but never leaves out a building or
wall that stops shells. *Show the frame rate* in the settings helps to compare devices.

## Put it online

The game needs one small Linux machine (1 processor, 1 GB of memory, Ubuntu 24.04). You
build here, and only the finished files are copied.

1. **Address.** The public address is set in one place, `game.config.json`. Under `also` stand
   older addresses that keep working. After a change, `npm run deploy -- --address` tells the
   machine, and the next update tells the page.
2. **DNS.** Add an A record for each address with the machine's public IP. When the machine
   changes, change this record and nothing else.
   With Cloudflare, "DNS only" gives the shortest delay. Its country and bot rules can also
   stop the certificate check, which comes from several countries. If its proxy stays on, set the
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

The landing page in `site` has its own address, `site` in `game.config.json`. Point that name and
its `www` name at the same machine, then run `npm run deploy:site`. The page opens at the `www`
name, and the bare name leads there. The game keeps running.

Lobbies and matches live in memory only. There is no database and there are no accounts.

## Android app

The folder `android` holds an app for Android 9 and newer, Amazon's Fire tablets from Fire OS 7 on
included. It shows the game's page over the full screen. The start page comes from the website, so
the app follows every deploy by itself and always fits the match server. Without the internet it
starts a copy of the page that is packed into it, and single player works. That copy is as old as
the app, so make a new app now and then.

Links to a lobby or a map open in the app once the website names it in `/.well-known/assetlinks.json`,
with the fingerprint of the signing key. Until then, switch it on in the app's settings on the phone,
under "Open by default".

The workflow "Android app" builds it after a change in `android`, or when started by hand, and plays
on two emulated phones. The result is at the bottom of the run's page on GitHub. Sign it with
`android/sign.sh`, always with the same key, which is not in this repository. To build it here instead:
`npm run build`, then `./gradlew assembleDebug` in `android`, with the Android SDK installed.

To offer the signed app for download, save it as `site/tanks.apk` and run `npm run deploy:site`. It is
then at `/tanks.apk` on the landing page's address, and no page mentions it. Git ignores the file. A
later deploy without it keeps the one on the server.

## Work on it

| Command | What it does |
| --- | --- |
| `npm test` | Rules, movement, armour, network and shader names |
| `npm run typecheck` | Types |
| `node tools/match.mjs --players=8 --mode=versus` | A real match and rematch in eight browser pages, then compares what each one saw. Also `--map=village`, `--late`, `--drop`, `--win` and `"--query=delay=75&jitter=10&loss=1"` |
| `node tools/ticks.mjs versus 8` | How long each step of a match takes, and the data each player gets. Also `--map=village` |
| `node tools/soak.mjs` | Many matches in a row on all maps, to see that the server's memory stays level |
| `node tools/balance.mjs solo 20 1` | Lets the computer play many matches, to compare difficulty. Also `--map=village` |
| `node tools/place.mjs tampa` | Makes a map from city data, tries it out and prints how long every step took |
| `node tools/sheets.mjs` | Measures the template pictures again. Needed after changing one |
| `node tools/key.mjs` | Asks for the Claude API key without showing it and saves it on the server. `--check` says if one is there, `--remove` deletes it |
| `node tools/own-maps.mjs` | Runs the game and the map maker on this computer and opens the page. Pick a spot and a width there, up to 1,612 m |
| `node tools/maker.mjs` | Shows the address of the private page that makes maps of real places. `--owner` shows the owner's own address, where maps can also be deleted: never share that one. `--on` and `--off` switch it, after a deploy |
| `node tools/map.mjs` | Draws the plan of a map. Its first lines list the options |
| `node tools/solo.mjs` | Single player from start to victory, defeat and restart, without a server |
| `node tools/play.mjs name "gl&q=1" "solo; scene firefight; frames 2; shot a"` | Plays steps and saves pictures in `shots/`. `map=village` in the query picks the map |

When a map is ready, the server looks up famous buildings on it (Wikidata), picks up to five that are worth it, and has the missing ones modelled as plain shape data, one after another (`src/landmarks`). Finished models stay in a library in the state folder (`landmarks/`), so each building is paid for once, and the map is made again with them. `costs.jsonl` there records every step. `MAKER_LANDMARKS` is the limit in dollars for 30 days (50, and 0 switches landmarks off).

Open the page with `?debug` for a panel that jumps to scenes, starts events, shows frame
times and imitates a bad connection. `q=0` to `q=3` sets the graphics, `gl` forces WebGL 2,
`map=village`, `desert`, `rothenburg` or `tampa` picks the map and `seed=7` its variant.
`time=day`, `dusk` or `night` and `weather=clear`, `cloudy`, `rain`, `thunderstorm`, `fog`, `snow` or `dust` pick the sky.

`src/shared` holds the rules that the server, the solo game and the browser's prediction all
run. `src/server` holds lobbies and connections, `src/client` everything on screen.

To add a map, write its plan (`src/shared/village.ts` is an example), put it on the list in
`src/shared/maps.ts`, and give it a scene in `src/client/view.ts`. The tests in
`test/world.test.ts` then check its spawns, routes and size.

### Template buildings

`src/client/templates` holds ready-made building artwork for maps of real cities. It is not used by
the maps yet. See it with `npm run dev` at `/templates.html?view=downtown`, `homes`, `styles`,
`materials` or `europe`, with `&region=northeast`, `midwest`, `south`, `southwest` or `west`, and
`&light=night` for the dark.

- `svg/` has 130 pictures: 57 facades, 43 wall materials, 16 roof coverings and 14 gables. Each
  facade shows a small building in centimetres: a cornice, storeys that repeat, and the ground
  floor. The `data-` numbers at its top say where these begin, and `data-door` which bay belongs on
  the street. Class names tell the game what parts are made of: `glass` or `metal`, `deep`, `in`,
  `out` or `high` for depth, `paint` for what takes the building's own colour, `wall` for what is
  filled with a wall material, and `ink` for shadows and curtains.
- Facades and wall materials are separate pictures that the graphics card puts together, so one
  facade can be brick, vinyl or stucco without a second copy.
- `styles.ts` picks style, material, colour and roof from OpenStreetMap tags and the region. The
  main shares of house siding follow the
  [2025 Survey of Construction](https://eyeonhousing.org/2026/07/exterior-material-trends-in-single-family-homes/);
  how common each house style is has no such count and is a judgement.
- `shell.ts` builds walls and a roof on any outline, or on the boxes that the maps use. Height and
  storeys may be missing. `planAll` keeps the number of different facades on a map down, because
  each takes about 11 MB on the graphics card. Every other picture takes about 3 MB.
- To add a style, draw its SVG and give it a line in `STYLES`. `test/templates.test.ts` checks it.

### Map data of real places

`src/mapdata` gets streets, buildings, water, ground cover, trees and heights of a real place, in
metres from its middle. No map uses it yet.

```
const { area } = await loadArea({ lat: 32.7763, lon: -96.7969, half: 400 }, { dir: 'mapdata' });
```

- The 100 largest cities of the United States (Census estimates for July 2025) are saved, each as a
  square of 8 km around its centre. The list is `src/mapdata/cities.json`. A city is downloaded the
  first time it is wanted and then kept in `dir`, which may be emptied at any time.
- Any other place is read straight from the sources, which takes 5 to 15 seconds longer. Heights outside
  the United States come from the Copernicus elevation model, with roofs and trees taken off
  (`terrain.ts`).
- `world.json` lists every city with more than 60,000 people, and every capital. `node tools/cities.mjs`
  writes it again.
- `cut` can turn the square, and `alongStreets` finds the turn that lines it up with a grid of streets.
- `loadSpots` gives the neighborhoods and boroughs of each city with a point inside, to suggest places
  from. Boroughs are marked `district`, because they are too large for one map.
- Buildings carry OpenStreetMap tags, as `templates/styles.ts` reads them, and `osm` names the
  element, to find landmarks. Tags such as `start_date`, `shop` and `building:architecture` are not in
  the source.
- `.github/workflows/mapdata.yml` looks every Monday for a new edition of
  [Overture Maps](https://overturemaps.org), which comes about once a month, and then replaces the
  files in the release `mapdata` of this repository. If any city fails, the old files stay. GitHub
  stops scheduled jobs after 60 days without a commit and sends an email; one click under Actions
  starts them again. Overture deletes editions after about two months, and places outside the saved
  cities then fail until the job has run.
- `node tools/mapdata.mjs load 32.7763 -96.7969` times one place, and `--live` leaves out the saved
  city. It needs a folder that `node tools/mapdata.mjs update --only=dallas-tx` has filled.

## Measured

On an ordinary desktop processor:

| Match | One step (25 ms available) | Processor | Data to each player |
| --- | --- | --- | --- |
| Co-op, 4 players | 0.23 ms | 0.9 % of a core | 3.9 KB/s |
| Versus, 8 players | 0.34 ms | 1.4 % of a core | 4.1 KB/s |

- The village takes 0.20 ms (co-op) and 0.28 ms (versus), with 5.4 KB/s for each player.
- On the real server (1 processor, 1 GB), a versus match with eight connected players who did
  not touch the controls took 1.1 ms per step, 6 % of the processor, 89 MB of memory and
  2.6 to 4.5 KB/s for each player. No step came late.
- With eight browsers on the desktop, the busiest second used 18 % of a core. That includes
  starting the match and sending the page to all eight.
- Memory: 75 to 85 MB with one match, and level at about 135 MB after 90 matches in a row.
  The service may use up to 600 MB before it is restarted.
- Eight browsers finished a versus match and a rematch with 150 ms of delay there and back,
  10 ms of jitter and 1 % loss. All eight ended with the same score, wrecks and broken things.

## Known gaps

- Frame rates are **not confirmed**. The computer it was built on has no graphics card, so the
  goals of 60 frames per second on a mid-range card and 30 on built-in graphics still have
  to be checked. `?debug` shows the frame time. The game lowers its resolution by itself when
  frames take too long, and quality can be changed in the settings.
- Guns, blasts, engine, tracks and weather come from CC0 recordings listed in `CREDITS.md`; music, radio and signals are computed.
- The village uses the sounds of modern maps, so carts, haystacks and the falling church tower
  have no sounds of their own yet.
- There is no touch or gamepad control.
- Lobbies and matches end when the server restarts.

## Maps of real places on request

`/maker` takes a place anywhere in the world in plain words, shows it on the picker, and makes a map of it once the player agrees. Claude finds the spot or turns the request down with suggestions (`src/maker/ask.ts`), the map data comes from the saved cities or live from Overture Maps, and eight computer drivers fight two short matches before the map counts as playable (`src/maker/trial.ts`). All this runs in a program of its own, one map at a time, with a limit for each day. `record.jsonl` in the state folder keeps the time, cost and result of every request, and the page shows them. A made map opens with `?made=` and its number, for single player. Maps line up with the streets around their middle, unless somebody turns the square by hand; the compass and the large map know where north is. A spot can also be picked on a map from OpenStreetMap, which needs no AI: the map is then named after its neighborhood or its closest streets (`src/maker/spot.ts`). The free map pictures are for light use only, so a paid service needs another provider (`TILES` in `public/maker.html`).
