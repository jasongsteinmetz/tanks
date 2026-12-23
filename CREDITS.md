# Credits

Everything in this game is made by its own code: the city, the tanks, all textures, all
sounds and the music. The repository contains no recorded sounds, scanned textures or
models from other people.

Where the plan preferred recorded material, code stands in for it:

| Wanted | What the game uses |
| --- | --- |
| Recorded guns, engines, rain and thunder | Sounds computed when the page opens (`src/client/synth.ts`) |
| Photographed asphalt, brick, metal and mud | Textures computed when the page opens (`src/client/gfx/textures.ts`) |
| Tank models | Shapes built from parts in code (`src/client/gfx/tankmodel.ts`) |

Libraries: [three.js](https://threejs.org) (MIT) draws the game, [ws](https://github.com/websockets/ws)
(MIT) carries the online messages. Vite, esbuild, TypeScript and Playwright are used only
while building and testing.
