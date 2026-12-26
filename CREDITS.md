# Credits

The city, the tanks and the music are made by the game's own code. The repository contains
no models from other people.

| Wanted | What the game uses |
| --- | --- |
| Surfaces on Low graphics, noise and smoke | Textures computed when the page opens (`src/client/gfx/textures.ts`) |
| Photographed ground, walls, wood and steel, from Medium graphics up | Photos from Poly Haven, listed below (`src/client/gfx/photos.ts`) |
| Tank models | Shapes built from parts in code (`src/client/gfx/tankmodel.ts`) |

## Photographed surfaces

The pictures in `src/client/photos` are made from surfaces that [Poly Haven](https://polyhaven.com)
released under [CC0](https://polyhaven.com/license). `tools/photos.mjs` shrinks and packs them.
Thank you to the people who photographed them:

| Surface | From |
| --- | --- |
| Cobbles | [cobblestone_floor_04](https://polyhaven.com/a/cobblestone_floor_04) |
| Grass, straw | [leafy_grass](https://polyhaven.com/a/leafy_grass) |
| Meadow | [forrest_ground_01](https://polyhaven.com/a/forrest_ground_01) |
| Mud, also on tanks | [brown_mud_03](https://polyhaven.com/a/brown_mud_03) |
| Dry soil | [dry_ground_rocks](https://polyhaven.com/a/dry_ground_rocks) |
| Sand, clay walls | [sand_01](https://polyhaven.com/a/sand_01) |
| Gravel and rubble | [gravelly_sand](https://polyhaven.com/a/gravelly_sand) |
| Streets | [asphalt_02](https://polyhaven.com/a/asphalt_02) |
| Concrete, cut stone, roofs | [concrete_floor_worn_001](https://polyhaven.com/a/concrete_floor_worn_001) |
| Brick | [red_brick_03](https://polyhaven.com/a/red_brick_03) |
| Plaster | [painted_plaster_wall](https://polyhaven.com/a/painted_plaster_wall) |
| Boards and beams | [weathered_planks](https://polyhaven.com/a/weathered_planks) |
| Trees | [bark_brown_02](https://polyhaven.com/a/bark_brown_02) |
| Stone walls | [rustic_stone_wall_02](https://polyhaven.com/a/rustic_stone_wall_02) |
| Tanks, painted metal | [green_metal_rust](https://polyhaven.com/a/green_metal_rust) |

## Recorded sounds

The clips in `src/client/sounds` are cut, layered and shaped from recordings that their
makers released under [CC0](https://creativecommons.org/publicdomain/zero/1.0/) on
OpenGameArt. `tools/sounds.mjs` holds the recipe of every clip and builds them again from
the unpacked recordings. Thank you to the people who shared them:

| Recording | Used for |
| --- | --- |
| [The Free Firearm Sound Library](https://opengameart.org/content/the-free-firearm-sound-library) by Ben Jaszczak, Brian Nelson, Kevin Heras and Matthew Nanney | Guns, machine guns, hits: Springfield 1917, Mosin-Nagant, Arisaka and AK-47 |
| [Battle at Sea](https://opengameart.org/content/battle-at-sea) | Guns, hits, explosions, falling buildings |
| [Chunky Explosion](https://opengameart.org/content/chunky-explosion), [Dull Explosion](https://opengameart.org/content/dull-explosion), [Muffled Distant Explosion](https://opengameart.org/content/muffled-distant-explosion) | Explosions, guns far away, thumps of the engine |
| [25 CC0 bang / firework SFX](https://opengameart.org/content/25-cc0-bang-firework-sfx) | Guns, machine gun, shells |
| [33 metal clang sounds](https://opengameart.org/content/33-metal-clang-sounds-cast-iron-pans), [100 CC0 metal and wood SFX](https://opengameart.org/content/100-cc0-metal-and-wood-sfx), [Chain & winch sounds](https://opengameart.org/content/chain-winch-sounds) | Armour hits, loading, tracks, repairs, wood |
| [75 CC0 breaking / falling / hit SFX](https://opengameart.org/content/75-cc0-breaking-falling-hit-sfx) | Glass, brick, wood, metal |
| [Engine sounds](https://opengameart.org/content/engine-sounds2), [30 CC0 SFX loops](https://opengameart.org/content/30-cc0-sfx-loops) | Engine, turret drive |
| [Rain loop](https://opengameart.org/content/amb-rain-loop-1), [Rain, long thunder](https://opengameart.org/content/rain-long-thunder), [Fire crackling](https://opengameart.org/content/fire-crackling) | Weather and fires |

The music and the few sounds without a recording (radio, sirens, signals) are computed
when the page opens (`src/client/synth.ts`).

## Libraries

[three.js](https://threejs.org) (MIT) draws the game, [Rapier](https://rapier.rs) (Apache 2.0) moves the loose debris, [ws](https://github.com/websockets/ws)
(MIT) carries the online messages. [hyparquet](https://github.com/hyparam/hyparquet) and
[geotiff.js](https://github.com/geotiffjs/geotiff.js) (both MIT) read the map data. Vite, esbuild, TypeScript and Playwright are used only
while building and testing.

The landing page in `site` uses the typefaces [Barlow and Barlow Condensed](https://github.com/jpt/barlow)
by Jeremy Tribby, under the SIL Open Font License (`site/fonts/OFL.txt`).

## Map data

The plan of the Rothenburg map is made from data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).
`src/shared/rothenburgdata.ts` is a derived database and is available under the same license.
`tools/osm.mjs` made it from an extract of the area 49.3725 to 49.3825 north, 10.1720 to 10.1865 east.

The saved cities (`src/mapdata`, kept in the release `mapdata`) come from [Overture Maps](https://overturemaps.org),
which joins OpenStreetMap with buildings and heights from Microsoft, Esri Community Maps (CC BY 4.0) and the US Geological Survey. They are a
derived database under the ODbL too. Heights of the ground are from the 3D Elevation Program of the US
Geological Survey, which is in the public domain. Heights outside the United States are produced using Copernicus
WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
European Union and ESA; all rights reserved. The list of cities in `src/mapdata/world.json` comes from Overture Maps. A map made from them has to show the OpenStreetMap credit.
`src/places/tampa.json` is such a map, made by `tools/place.mjs`, and is available under the ODbL as well.
