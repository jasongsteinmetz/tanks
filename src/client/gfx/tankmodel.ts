// Tank models: hull, turret, gun, wheels on their own suspension and moving tracks.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, float, floor, Fn, fract, int, ivec2, max, mix, normalGeometry, normalLocal, normalMap, normalView, normalWorld, output, positionGeometry, positionLocal, positionWorld, pow, saturate, screenUV, sin, smoothstep, step, texture, textureLoad, transformNormalToView, uniform, varying, vec2, vec3, vec4, viewportSharedTexture,
} from 'three/tsl';
import { SPECS, TankClass, Team } from '../../shared/config.ts';
import { clamp } from '../../shared/math.ts';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { markEdges, ModelBuilder } from './geo.ts';
import { either, laid, later } from './photos.ts';
import { REAL, realTank, type Shapes, stencil } from './realtanks.ts';
import type { Surfaces } from './textures.ts';

const PATH = 128;
/** Rows in the shared texture of track shapes. Each tank uses two. */
const ROWS = 96;

/** Value that differs from tank to tank while all share one material. */
const perTank = (key: string): THREE.Node<'float'> => uniform(0).onObjectUpdate(({ object }) => (object!.userData[key] as number | undefined) ?? 0) as unknown as THREE.Node<'float'>;

export interface Look {
  body: number;
  dark: number;
  wheels: number;
  wheelR: number;
  trackW: number;
  accent: number;
  /** Height of the covers over the tracks, radius of the end wheels and places of the road wheels, if not the usual ones. */
  deck?: number;
  end?: number;
  wheelZ?: number[];
}

const TEAM_COLOUR: Record<number, number> = { [Team.A]: 0x2f9bff, [Team.B]: 0xff8a1f, [Team.Machines]: 0xff2a14 };

const LOOKS: Record<number, Look> = {
  [TankClass.Player]: { body: 0x4d5240, dark: 0x23261f, wheels: 7, wheelR: 0.33, trackW: 0.63, accent: 0, deck: 1.05, end: 0.32 },
  [TankClass.Leopard]: { body: 0x47513a, dark: 0x20241c, wheels: 7, wheelR: 0.35, trackW: 0.63, accent: 0, deck: 1.08, end: 0.31, wheelZ: [-2.48, -1.74, -1.0, -0.12, 0.62, 1.5, 2.36] },
  [TankClass.T72]: { body: 0x4a5034, dark: 0x22241a, wheels: 6, wheelR: 0.38, trackW: 0.58, accent: 0, deck: 0.98, end: 0.28, wheelZ: [-2.2, -1.32, -0.44, 0.42, 1.28, 2.14] },
  [TankClass.Panzer]: { body: 0x75683f, dark: 0x2a261a, wheels: 8, wheelR: 0.235, trackW: 0.4, accent: 0, deck: 1.02, end: 0.32, wheelZ: [-1.86, -1.36, -0.86, -0.36, 0.14, 0.64, 1.14, 1.64] },
  [TankClass.Sherman]: { body: 0x4b4a30, dark: 0x232218, wheels: 6, wheelR: 0.26, trackW: 0.58, accent: 0, deck: 1.2, end: 0.32, wheelZ: [-1.8, -1.2, -0.28, 0.32, 1.24, 1.84] },
  [TankClass.Drifter]: { body: 0x4a4238, dark: 0x241f1b, wheels: 6, wheelR: 0.38, trackW: 0.52, accent: 0x7a3a1c },
  [TankClass.Hound]: { body: 0x383d40, dark: 0x1b1e20, wheels: 5, wheelR: 0.33, trackW: 0.4, accent: 0x6a2a1a },
  [TankClass.Sleeper]: { body: 0x3f3a36, dark: 0x1d1a19, wheels: 8, wheelR: 0.38, trackW: 0.7, accent: 0x5e3420 },
  [TankClass.Stalker]: { body: 0x22262a, dark: 0x101315, wheels: 6, wheelR: 0.32, trackW: 0.48, accent: 0x1c2a30 },
  [TankClass.Command]: { body: 0x2e2a29, dark: 0x151312, wheels: 8, wheelR: 0.42, trackW: 0.74, accent: 0x641a10 },
};

export interface TankParts {
  hull: THREE.BufferGeometry;
  turret: THREE.BufferGeometry;
  gun: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
  track: THREE.BufferGeometry;
  /** Plain versions for tanks that are far away. */
  wheelFar: THREE.BufferGeometry;
  trackFar: THREE.BufferGeometry;
  look: Look;
  /** Wheel centres along the hull, and the ends of the track loop. */
  wheelZ: number[];
  wheelY: number;
  trackX: number;
  front: { y: number; z: number; r: number };
  rear: { y: number; z: number; r: number };
  loop: number;
  lamps: THREE.Vector3[];
  exhausts: THREE.Vector3[];
}

const cache = new Map<string, TankParts>();

/** True once tanks need to know where their edges are, which only photographed steel does. */
let edged = false;

const trim = (p: TankParts): void => {
  for (const g of [p.hull, p.turret, p.gun]) markEdges(g);
};

/** Finds the edges of every tank there is, and of all that come later. */
export function wearEdges(): void {
  if (edged) return;
  edged = true;
  for (const p of cache.values()) trim(p);
}

export function tankParts(cls: TankClass, team: Team): TankParts {
  const key = `${cls}/${team}`;
  let p = cache.get(key);
  if (!p) {
    p = build(cls, team);
    if (edged) trim(p);
    cache.set(key, p);
  }
  return p;
}

/** The machines, and the small tanks that team mates drive. */
function drawMachine(cls: TankClass, team: Team, deck: number, m: ModelBuilder): Shapes {
  const spec = SPECS[cls]!;
  const look = LOOKS[cls]!;
  const { hx, hz, hullH } = spec;
  const machine = team === Team.Machines;
  const mark = TEAM_COLOUR[team]!;
  const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
  const glass = { color: 0x0a1418, rough: 0.08, metal: 0.3 };
  const canvas = { color: 0x3a3527, rough: 0.96, metal: 0 };
  // Friends wear the same paint as the player, whatever they drive.
  const paint = paintOf(cls, team);

  const tw = look.trackW;
  const inner = (hx - tw - 0.04) * 2;
  const lamps: THREE.Vector3[] = [];
  const exhausts: THREE.Vector3[] = [];

  // Lower hull between the tracks, then the wider upper hull over them.
  m.profile([[-hz + 0.12, deck], [-hz + 0.55, 0.42], [hz - 0.75, 0.42], [hz - 0.12, deck - 0.05], [hz - 0.3, deck + 0.1], [-hz + 0.12, deck + 0.1]], inner, 0, dark);
  m.profile([[-hz, deck], [-hz + 0.06, hullH - 0.06], [-hz * 0.3, hullH], [hz * 0.4, hullH], [hz - 0.02, deck + 0.05], [hz - 0.1, deck - 0.02]], hx * 2 - 0.05);
  // Welded plates on the glacis and a splash board.
  const slope = Math.atan2(hullH - deck - 0.05, hz * 0.6);
  m.box([0, (hullH + deck) / 2 + 0.05, hz * 0.7], [hx * 1.25, 0.05, hz * 0.42], {}, [slope, 0, 0]);
  m.box([0, hullH * 0.93, hz * 0.52], [hx * 1.5, 0.12, 0.05], dark, [-0.5, 0, 0]);

  for (const s of [-1, 1]) {
    // Fenders, skirts in separate plates, and mud flaps.
    m.box([s * (hx - tw / 2), deck + 0.02, 0], [tw + 0.03, 0.045, hz * 2 + 0.05], dark);
    const plates = Math.round(hz * 1.55);
    for (let i = 0; i < plates; i++) {
      if (machine && (i * 7 + cls * 3 + (s > 0 ? 1 : 0)) % 5 === 0) continue;
      const len = (hz * 1.86) / plates;
      const z = -hz * 0.93 + len * (i + 0.5);
      m.box([s * (hx - 0.01), deck - 0.17, z], [0.045, 0.46, len - 0.03], i % 3 === 1 ? { color: scale(look.body, 0.88) } : {}, [0, 0, s * 0.02]);
      m.cyl([s * (hx + 0.045), deck - 0.02, z - len * 0.32], 0.022, 0.022, 0.05, 'x', steel, 6);
      m.cyl([s * (hx + 0.045), deck - 0.02, z + len * 0.32], 0.022, 0.022, 0.05, 'x', steel, 6);
    }
    m.box([s * (hx - tw / 2), deck - 0.18, -hz - 0.02], [tw, 0.36, 0.025], rubber);
    m.box([s * (hx - tw / 2), deck - 0.1, hz + 0.02], [tw, 0.22, 0.025], rubber);

    // Headlamps in guards.
    const lx = s * (hx * 0.66);
    const ly = deck + 0.2;
    m.cyl([lx, ly, hz * 0.9], 0.1, 0.12, 0.13, 'z', steel);
    m.cyl([lx, ly, hz * 0.9 + 0.07], 0.095, 0.095, 0.012, 'z', { color: machine ? 0xffb060 : 0xfff0d0, rough: 0.1, metal: 0, glow: 0.12 });
    for (const k of [-0.15, 0.15]) m.tube([[lx + k, ly - 0.12, hz * 0.9 + 0.02], [lx + k, ly + 0.05, hz * 0.9 + 0.15], [lx + k, ly + 0.14, hz * 0.9 - 0.04]], 0.013, steel);
    lamps.push(new THREE.Vector3(lx, ly, hz * 0.9 + 0.12));
    // Tail lamps carry the team colour, so friends are easy to recognise from behind.
    m.box([s * (hx * 0.8), deck + 0.12, -hz - 0.03], [0.16, 0.07, 0.04], { color: mark, rough: 0.3, metal: 0, glow: machine ? 0.6 : 1.1 }, undefined, 0.01);
    m.box([s * (hx * 0.6), deck + 0.1, -hz - 0.03], [0.1, 0.1, 0.05], steel);

    // Boxes, tools and a tow cable on the fenders.
    m.box([s * (hx - tw * 0.52), deck + 0.17, -hz * 0.45], [tw * 0.78, 0.24, hz * 0.34], { color: scale(look.body, 0.92) });
    m.box([s * (hx - tw * 0.52), deck + 0.3, -hz * 0.45], [tw * 0.82, 0.025, hz * 0.355], dark);
    m.box([s * (hx - tw * 0.5), deck + 0.13, hz * 0.18], [tw * 0.6, 0.18, hz * 0.2]);
    m.cyl([s * (hx - 0.12), deck + 0.07, hz * 0.45], 0.022, 0.022, hz * 0.45, 'z', { color: 0x5a4630, rough: 0.9, metal: 0 }, 6);
    m.tube([[s * (hx - 0.3), deck + 0.06, -hz * 0.1], [s * (hx - 0.24), deck + 0.07, hz * 0.2], [s * (hx - 0.34), deck + 0.07, hz * 0.55], [s * (hx * 0.62), deck + 0.12, hz * 0.8]], 0.024, steel);

    // Exhausts.
    m.box([s * hx * 0.55, hullH - 0.18, -hz - 0.05], [0.42, 0.2, 0.14], { color: 0x2a2019, rough: 0.9, metal: 0.4 });
    for (let i = 0; i < 4; i++) m.box([s * hx * 0.55 - 0.15 + i * 0.1, hullH - 0.18, -hz - 0.125], [0.02, 0.17, 0.02], dark, undefined, 0.004);
    exhausts.push(new THREE.Vector3(s * hx * 0.55, hullH - 0.15, -hz - 0.2));
  }

  // Engine deck grilles, driver's hatch and periscopes.
  for (let g = 0; g < 2; g++) {
    m.box([0, hullH + 0.015, -hz * (0.55 + g * 0.24)], [hx * 1.15, 0.05, hz * 0.2], dark);
    for (let i = 0; i < 9; i++) m.box([-hx * 0.5 + (i * hx) / 8, hullH + 0.045, -hz * (0.55 + g * 0.24)], [0.035, 0.025, hz * 0.19], steel, undefined, 0.006);
  }
  m.cyl([hx * 0.34, hullH + 0.005, hz * 0.36], 0.27, 0.25, 0.06, 'y', dark);
  if (machine) m.cyl([hx * 0.34 + 0.24, hullH + 0.2, hz * 0.3], 0.25, 0.25, 0.04, 'y', paint).add(new THREE.CylinderGeometry(0.2, 0.2, 0.02, 16), [hx * 0.34, hullH + 0.04, hz * 0.36], [0, 0, 0], { color: 0x020202, rough: 1, metal: 0 });
  for (const a of [-0.22, 0, 0.22]) m.box([hx * 0.34 + a, hullH + 0.05, hz * 0.36 + 0.3], [0.15, 0.07, 0.08], glass, [0, a, 0], 0.012);
  // Tow hooks and spare track links.
  for (const s of [-1, 1]) m.add(new THREE.TorusGeometry(0.075, 0.026, 6, 12), [s * hx * 0.42, deck - 0.12, hz - 0.12], [0, 0, 0], steel);
  if (cls !== TankClass.Stalker) for (let i = 0; i < 4; i++) m.box([-hx * 0.45 + i * 0.34, (hullH + deck) / 2 - 0.02, hz * 0.86], [0.29, 0.06, 0.18], { color: 0x3a302a, rough: 0.75, metal: 0.7 }, [slope, 0, 0]);
  // Team stripe across the nose and rear deck.
  if (!machine) {
    m.box([0, hullH + 0.012, -hz * 0.28], [hx * 1.5, 0.02, 0.16], { color: mark, rough: 0.6, metal: 0, glow: 0.05 }, undefined, 0.004);
    m.box([-hx * 0.62, (hullH + deck) / 2 + 0.05, hz * 0.7], [0.16, 0.05, hz * 0.4], { color: mark, rough: 0.6, metal: 0, glow: 0.05 }, [slope, 0, 0], 0.004);
  }
  const hull = m.build();

  // ---- turret, around its own axis with y measured from the ground ----
  const { thx, thz, turretTop, gunLen } = spec;
  const y0 = hullH + 0.03;
  const roof = turretTop - 0.12;
  m.cyl([0, hullH + 0.03, 0], thx * 0.92, thx * 0.92, 0.1, 'y', dark, 28);
  const wedge = cls === TankClass.Hound || cls === TankClass.Stalker ? 0.5 : 0.32;
  const outline = (k: number, dz: number): [number, number][] => [
    [thx * wedge * k, thz * 1.12 * k + dz], [thx * k, thz * 0.35 * k + dz], [thx * 0.98 * k, -thz * 0.55 * k + dz], [thx * 0.8 * k, -thz * k + dz],
    [-thx * 0.8 * k, -thz * k + dz], [-thx * 0.98 * k, -thz * 0.55 * k + dz], [-thx * k, thz * 0.35 * k + dz], [-thx * wedge * k, thz * 1.12 * k + dz],
  ];
  const waist = y0 + (roof - y0) * 0.42;
  m.loft(outline(0.93, 0), outline(1.02, 0), y0 + 0.02, waist);
  m.loft(outline(1.02, 0), outline(0.8, -0.08), waist, roof);
  // Bustle rack with stowage.
  m.box([0, y0 + 0.22, -thz - 0.18], [thx * 1.35, 0.36, 0.42], { color: scale(look.body, 0.9) });
  for (let i = 0; i < 3; i++) {
    m.box([-thx * 0.45 + i * thx * 0.45, y0 + 0.5, -thz - 0.16], [thx * 0.36, 0.2, 0.34], i === 1 ? canvas : { color: 0x36392c, rough: 0.8, metal: 0.1 }, [0, (i - 1) * 0.08, 0], 0.05);
  }
  m.tube([[-thx * 0.72, y0 + 0.44, -thz], [-thx * 0.72, y0 + 0.44, -thz - 0.44], [thx * 0.72, y0 + 0.44, -thz - 0.44], [thx * 0.72, y0 + 0.44, -thz]], 0.018, steel);
  // Commander's cupola with vision blocks, loader's hatch and sight housings.
  const cx = -thx * 0.42;
  m.cyl([cx, roof + 0.05, -thz * 0.12], 0.34, 0.31, 0.16, 'y', paint, 20);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    m.box([cx + Math.sin(a) * 0.3, roof + 0.09, -thz * 0.12 + Math.cos(a) * 0.3], [0.13, 0.075, 0.05], glass, [0, a, 0], 0.01);
  }
  if (machine) {
    // Nobody is inside: the hatches hang open over black holes.
    m.cyl([cx, roof + 0.135, -thz * 0.12], 0.23, 0.23, 0.01, 'y', { color: 0x010101, rough: 1, metal: 0 }, 18);
    m.add(new THREE.CylinderGeometry(0.25, 0.25, 0.045, 18), [cx, roof + 0.34, -thz * 0.12 - 0.28], [-1.25, 0, 0.1], paint);
    m.add(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 16), [thx * 0.42, roof + 0.18, -thz * 0.42], [-1.9, 0.3, 0], paint);
    m.cyl([thx * 0.42, roof + 0.02, -thz * 0.14], 0.2, 0.2, 0.012, 'y', { color: 0x010101, rough: 1, metal: 0 }, 16);
  } else {
    m.cyl([cx, roof + 0.15, -thz * 0.12], 0.25, 0.22, 0.05, 'y', dark, 18);
    m.cyl([thx * 0.42, roof + 0.025, -thz * 0.14], 0.22, 0.21, 0.05, 'y', dark, 18);
  }
  m.box([thx * 0.4, roof + 0.13, thz * 0.32], [0.34, 0.27, 0.38]);
  m.box([thx * 0.4, roof + 0.14, thz * 0.32 + 0.195], [0.24, 0.15, 0.012], machine ? { color: 0xff1a08, rough: 0.2, metal: 0, glow: 3 } : glass, undefined, 0.004);
  // Smoke launchers.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const g = new THREE.CylinderGeometry(0.052, 0.052, 0.24, 10);
      g.rotateX(Math.PI / 2 - 0.5);
      m.add(g, [s * (thx * 0.98 + 0.03), waist + 0.05 + (i % 2) * 0.13, thz * (0.18 - Math.floor(i / 2) * 0.14)], [0, s * (0.5 + i * 0.14), 0], dark);
    }
  }
  // Roof machine gun, aerials and side baskets.
  m.cyl([cx + 0.12, roof + 0.24, thz * 0.14], 0.03, 0.03, 0.2, 'y', steel, 8);
  m.box([cx + 0.12, roof + 0.36, thz * 0.14], [0.11, 0.13, 0.42], dark);
  m.cyl([cx + 0.12, roof + 0.37, thz * 0.14 + 0.55], 0.022, 0.02, 0.75, 'z', steel, 8);
  for (const s of cls === TankClass.Command ? [-1, 1, -0.4] : [1]) {
    m.cyl([s * thx * 0.72, roof + 0.05, -thz * 0.8], 0.04, 0.03, 0.12, 'y', dark, 8);
    m.cyl([s * thx * 0.72, roof + 1.05, -thz * 0.8], 0.011, 0.004, 1.9, 'y', dark, 5);
  }
  if (cls === TankClass.Command) {
    // Raised sensor mast with a slow red eye.
    m.box([0, roof + 0.32, -thz * 0.55], [0.5, 0.5, 0.5], dark);
    m.cyl([0, roof + 0.72, -thz * 0.55], 0.16, 0.13, 0.32, 'y', steel);
    m.cyl([0, roof + 0.72, -thz * 0.55], 0.172, 0.172, 0.09, 'y', { color: 0xff1200, rough: 0.3, metal: 0, glow: 5 }, 20);
    for (const s of [-1, 1]) m.box([s * thx * 0.98, waist, thz * 0.1], [0.16, 0.5, thz * 0.8], { color: look.accent }, [0, s * -0.12, 0]);
  }
  // Extra armour bricks on the cheeks.
  if (cls === TankClass.Drifter || cls === TankClass.Sleeper) {
    for (const s of [-1, 1]) {
      const a = Math.atan2(thx * (1 - wedge), thz * 0.77);
      for (let i = 0; i < 3; i++) {
        if (machine && (i + cls) % 3 === 0) continue;
        const f = 0.2 + i * 0.28;
        m.box([s * (thx * wedge + thx * (1 - wedge) * f + 0.04), waist + 0.02, thz * 1.12 - thz * 0.77 * f + 0.03], [0.12, (roof - y0) * 0.62, 0.3], { color: scale(look.body, 0.94) }, [0, s * -a, s * 0.12]);
      }
    }
  }
  if (!machine) {
    for (const s of [-1, 1]) m.box([s * thx * 0.985, waist + 0.02, -thz * 0.3], [0.05, 0.22, 0.5], { color: mark, rough: 0.5, metal: 0, glow: 0.07 }, undefined, 0.006);
    // Beacon on the roof in the team colour.
    m.cyl([thx * 0.05, roof + 0.07, -thz * 0.72], 0.045, 0.04, 0.09, 'y', { color: mark, rough: 0.3, metal: 0, glow: 1.5 }, 12);
  }
  if (!machine) {
    for (const s of [-1, 1]) {
      const lean = Math.atan2(thx * 0.22, roof - waist);
      const up = new THREE.Vector3(-s * Math.sin(lean), Math.cos(lean), 0);
      const right = new THREE.Vector3(0, 0, -s);
      stencil(m, team === Team.A ? '27' : '64', new THREE.Vector3(s * (thx * 0.9 + 0.02), (waist + roof) / 2, -thz * 0.12), right, up, 0.13, { color: 0xc9c4b4, rough: 0.8, metal: 0, glow: 0.015 });
    }
    stencil(m, team === Team.A ? '27' : '64', new THREE.Vector3(0, y0 + 0.2, -thz - 0.4), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), 0.1, { color: 0xc9c4b4, rough: 0.8, metal: 0, glow: 0.015 });
  }
  const turret = m.build();

  // ---- gun, around its pivot and pointing along +z ----
  const bore = cls === TankClass.Hound ? 0.055 : cls === TankClass.Command || cls === TankClass.Sleeper ? 0.105 : 0.088;
  const pivot = thz * 0.72;
  m.box([0, 0, pivot + 0.18], [thx * 0.72, Math.min(0.62, (roof - y0) * 0.8), 0.5], {}, undefined, 0.09);
  m.cyl([0, 0, pivot + 0.5], bore * 2.5, bore * 1.9, 0.36, 'z', dark, 18);
  const barrel = gunLen - pivot - 0.5;
  m.cyl([0, 0, pivot + 0.5 + barrel / 2], bore * 1.45, bore * 1.12, barrel, 'z', { rough: 0.55, metal: 0.45 }, 20);
  for (const f of [0.18, 0.4, 0.78]) m.cyl([0, 0, pivot + 0.5 + barrel * f], bore * 1.62, bore * 1.62, 0.05, 'z', dark, 18);
  m.cyl([0, 0, pivot + 0.5 + barrel * 0.56], bore * 2, bore * 2, barrel * 0.16, 'z', {}, 20);
  if (cls === TankClass.Sleeper || cls === TankClass.Drifter) {
    m.box([0, 0, gunLen - 0.16], [bore * 4.2, bore * 2.9, 0.34], dark);
    m.box([0, 0, gunLen - 0.16], [bore * 4.4, bore * 1.7, 0.12], { color: 0x050505, rough: 1, metal: 0 });
  } else {
    m.cyl([0, 0, gunLen - 0.1], bore * 1.35, bore * 1.35, 0.2, 'z', steel, 18);
  }
  m.cyl([0, 0, gunLen + 0.001], bore * 0.9, bore * 0.9, 0.012, 'z', { color: 0x010101, rough: 1, metal: 0 }, 16);
  m.cyl([thx * 0.27, 0.05, pivot + 0.52], 0.035, 0.03, 0.42, 'z', steel, 10);
  return { hull, turret, gun: m.build(), lamps, exhausts };
}

const steel = { color: 0x55565a, rough: 0.42, metal: 0.85 };
const rubber = { color: 0x101010, rough: 0.92, metal: 0 };

// The small tanks of team mates wear the green of the first tank.
const paintOf = (cls: TankClass, team: Team): { color: number; rough: number; metal: number } => ({ color: (team === Team.Machines || REAL(cls) ? LOOKS[cls] : LOOKS[TankClass.Player])!.body, rough: 0.68, metal: 0.25 });

function build(cls: TankClass, team: Team): TankParts {
  const { hx, hz, hullH } = SPECS[cls]!;
  const look = LOOKS[cls]!;
  const deck = look.deck ?? hullH * 0.64;
  const tw = look.trackW;
  const m = new ModelBuilder();
  m.style = { ...paintOf(cls, team), glow: 0, blink: 0 };
  const { hull, turret, gun, lamps, exhausts } = REAL(cls) ? realTank(cls, team, look, deck, TEAM_COLOUR[team]!, m) : drawMachine(cls, team, deck, m);

  // ---- running gear ----
  const wr = look.wheelR;
  // Two discs with a gap for the guide teeth.
  for (const s of [-1, 1]) {
    m.cyl([s * tw * 0.26, 0, 0], wr, wr, tw * 0.36, 'x', rubber, 22);
    m.cyl([s * tw * 0.445, 0, 0], wr * 0.8, wr * 0.72, 0.03, 'x', { color: scale(look.body, 0.75), rough: 0.7, metal: 0.4 }, 20);
    m.cyl([s * tw * 0.47, 0, 0], wr * 0.3, wr * 0.24, 0.07, 'x', steel, 12);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      m.cyl([s * tw * 0.462, Math.cos(a) * wr * 0.52, Math.sin(a) * wr * 0.52], 0.024, 0.024, 0.03, 'x', steel, 6);
    }
  }
  const wheel = m.build();
  m.cyl([0, 0, 0], wr, wr, tw * 0.88, 'x', rubber, 12);
  for (const s of [-1, 1]) m.cyl([s * tw * 0.445, 0, 0], wr * 0.78, wr * 0.7, 0.03, 'x', { color: scale(look.body, 0.75), rough: 0.7, metal: 0.4 }, 10);
  const wheelFar = m.build();

  const thick = 0.07;
  const wheelY = wr + thick;
  const span = hz * 1.36;
  const wheelZ = look.wheelZ ?? Array.from({ length: look.wheels }, (_, i) => -span / 2 + (span * i) / (look.wheels - 1) - 0.05);
  const end = look.end ?? Math.min(0.34, wr * 0.92);
  const front = { y: deck - end - 0.14, z: hz - end - 0.16, r: end };
  const rear = { y: deck - end - 0.14, z: -hz + end + 0.16, r: end };
  const loop = loopLength(front, rear, wheelZ, wheelY, wr);

  // One link, repeated around the loop. Its z is the distance along the loop.
  const links = Math.round(loop / 0.165);
  const pitch = loop / links;
  for (let i = 0; i < links; i++) {
    const z = (i + 0.5) * pitch;
    m.box([0, 0.012, z], [tw * 0.97, 0.045, pitch * 0.9], { color: 0x2b2724, rough: 0.6, metal: 0.75 }, undefined, 0.01);
    for (const s of [-1, 1]) m.box([s * tw * 0.23, 0.048, z], [tw * 0.36, 0.04, pitch * 0.42], rubber, undefined, 0);
    m.box([0, -0.05, z], [0.05, 0.09, pitch * 0.4], { color: 0x3a3532, rough: 0.5, metal: 0.8 }, undefined, 0);
    for (const s of [-1, 1]) m.cyl([s * tw * 0.45, 0.01, z + pitch * 0.5], 0.026, 0.026, tw * 0.1, 'x', steel, 6);
  }
  const track = m.build();
  for (let i = 0; i < links; i++) m.box([0, 0.024, (i + 0.5) * pitch], [tw * 0.97, 0.06, pitch * (i % 2 ? 0.86 : 0.7)], { color: 0x2b2724, rough: 0.6, metal: 0.75 }, undefined, 0);
  const trackFar = m.build();
  // The strip is bent around the wheels while drawing, so its real outline is that of the running gear.
  for (const g of [track, trackFar]) g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), hz + 1);
  return { hull, turret, gun, wheel, track, wheelFar, trackFar, look, wheelZ, wheelY, trackX: hx - tw / 2, front, rear, loop, lamps, exhausts };
}

function scale(hex: number, k: number): number {
  return new THREE.Color(hex).multiplyScalar(k).getHex();
}

type End = TankParts['front'];

function loopLength(front: End, rear: End, wheelZ: number[], wheelY: number, wr: number): number {
  return loopPoints(front, rear, wheelZ, wheelZ.map(() => wheelY), wr).length;
}

interface Loop {
  pts: { y: number; z: number }[];
  length: number;
}

/** Closed line that the track follows: along the ground, up around both ends and back over the top. */
function loopPoints(front: End, rear: End, wheelZ: number[], wheelY: number[], wr: number): Loop {
  const pts: { y: number; z: number }[] = [];
  for (let i = 0; i < wheelZ.length; i++) pts.push({ y: wheelY[i]! - wr, z: wheelZ[i]! });
  const arc = (e: End, from: number, to: number): void => {
    for (let i = 0; i <= 9; i++) {
      const a = from + ((to - from) * i) / 9;
      pts.push({ y: e.y + Math.sin(a) * e.r, z: e.z + Math.cos(a) * e.r });
    }
  };
  arc(front, -1.05, Math.PI / 2);
  // The upper run sags a little between its rollers.
  for (let i = 1; i < 8; i++) {
    const t = i / 8;
    pts.push({ y: front.y + front.r - 0.05 * Math.sin(t * Math.PI * 4) ** 2 - 0.02, z: front.z + (rear.z - front.z) * t });
  }
  arc(rear, Math.PI / 2, Math.PI + 1.05);
  let length = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    length += Math.hypot(a.y - b.y, a.z - b.z);
  }
  return { pts, length };
}

/** Writes evenly spaced points of the loop into a texture row. */
function writeLoop(loop: Loop, into: Float32Array): void {
  const { pts, length } = loop;
  let seg = 0;
  let start = 0;
  let a = pts[0]!;
  let b = pts[1]!;
  let len = Math.hypot(a.y - b.y, a.z - b.z);
  for (let i = 0; i < PATH; i++) {
    const s = (i / PATH) * length;
    while (s > start + len && seg < pts.length - 1) {
      start += len;
      seg++;
      a = pts[seg]!;
      b = pts[(seg + 1) % pts.length]!;
      len = Math.hypot(a.y - b.y, a.z - b.z);
    }
    const t = len > 0 ? (s - start) / len : 0;
    into[i * 4] = a.y + (b.y - a.y) * t;
    into[i * 4 + 1] = a.z + (b.z - a.z) * t;
  }
}

/** Shared look of armour: chipped paint, grime, mud near the ground and running rain. */
function armourMaterial(s: Surfaces, cloaked: boolean): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const heat = perTank('heat');
  const burnt = perTank('burnt');
  if (cloaked) camouflage(mat);
  const surf = attribute<'vec3'>('surf', 'vec3');
  // In the desert the same tanks wear sand paint. Lamps and team colours keep theirs.
  const own = attribute<'vec3'>('color', 'vec3');
  const pale = own.dot(vec3(0.3, 0.5, 0.2)).mul(vec3(4.3, 3.3, 2.1));
  const base = mix(own, pale, env.sand.mul(step(surf.z, 0.05)).mul(0.88));
  const p = varying(positionLocal);
  const n = varying(normalLocal);
  // Pick the flattest projection, which avoids stretched texture on any side.
  const side = abs(n.x).greaterThan(max(abs(n.y), abs(n.z)));
  const top = abs(n.y).greaterThan(abs(n.z));
  const flat = side.select(p.zy, top.select(p.xz, p.xy));
  const tone = texture(s.noise, flat.mul(0.31));
  const fine = texture(s.noise, flat.mul(1.7));
  // Paint wears off first where plates meet, which is where the surface looks between two sides.
  const corner = smoothstep(0.12, 0.28, float(1).sub(max(max(abs(n.x), abs(n.y)), abs(n.z))));
  const chips = smoothstep(0.76, 0.84, fine.g.mul(0.62).add(tone.g.mul(0.42)).add(corner.mul(0.13)));
  const mud = smoothstep(1.15, 0.15, p.y.add(tone.r.mul(0.7)).sub(0.2)).mul(0.8);
  const upright = float(1).sub(abs(n.y));
  const streak = texture(s.noise, vec2(flat.x.mul(2.3), p.y.mul(0.22).add(env.time.mul(0.16)))).g;
  const wet = smoothstep(0.5, 0.72, streak).mul(upright).mul(0.8).mul(env.wet);
  // Rust and soot run down from bolts and edges.
  const runs = smoothstep(0.52, 0.8, texture(s.noise, vec2(flat.x.mul(1.3), p.y.mul(0.1))).b).mul(upright);
  const blotch = smoothstep(0.35, 0.75, texture(s.noise, flat.mul(0.11)).g);
  const grime = tone.r.mul(0.5).add(0.62).mul(mix(float(0.72), float(1.12), blotch));
  const painted = base.mul(grime).mul(mix(1, 0.72, wet));
  const stained = mix(painted, vec3(0.05, 0.028, 0.016), runs.mul(surf.y.greaterThan(0.2).select(0.45, 0.1)));
  const chipped = mix(stained, vec3(0.2, 0.19, 0.18), chips.mul(surf.y.greaterThan(0.2).select(0.55, 0.1)));
  const soiled = mix(chipped, mix(vec3(0.055, 0.043, 0.03), vec3(0.4, 0.305, 0.19), env.sand), mud);
  const charred = vec3(0.012, 0.011, 0.01).add(tone.g.mul(0.02));

  // With photos: painted steel with scratches, worn edges, dust on top and caked mud below.
  const real = later(() => {
    const plate = surf.y.greaterThan(0.12).select(float(1), float(0)).mul(float(1).sub(step(0.01, surf.z)));
    // Fixed to each part, so that it turns along with a wheel.
    const [own, facing] = [varying(positionGeometry), abs(varying(normalGeometry))];
    const lies = facing.x.greaterThan(max(facing.y, facing.z)).select(own.zy, facing.y.greaterThan(facing.z).select(own.xz, own.xy));
    const slow = texture(s.noise, lies.mul(0.83).add(0.4));
    const up = saturate(normalWorld.y);
    const high = p.y.add(perTank('lift'));
    const edges = Fn(({ geometry }: { geometry: THREE.BufferGeometry }) => (geometry.getAttribute('rim') ? attribute<'vec3'>('rim', 'vec3') : vec3(0))) as unknown as () => THREE.Node<'vec3'>;
    const rim = varying(edges());
    const edge = float(10).sub(max(rim.x, max(rim.y, rim.z)));
    // Mud is thrown up from the tracks and thins out towards the deck.
    const caked = smoothstep(0.1, 0.62, float(1.08).sub(high).add(tone.r.sub(0.5).mul(0.9)).add(slow.g.sub(0.5).mul(0.55)));
    const dusty = smoothstep(0.35, 0.95, up).mul(smoothstep(0.32, 0.75, tone.g.mul(0.6).add(slow.r.mul(0.5)))).mul(env.wet.oneMinus()).mul(0.42);
    const dirt = mix(vec3(0.088, 0.068, 0.047), vec3(0.42, 0.325, 0.205), env.sand);
    // Paint is gone along the edges of plates, in chips of all sizes, and darker primer shows around them.
    const rubbed = smoothstep(0.46, 0.74, texture(s.noise, lies.mul(0.37).add(0.7)).r.mul(0.6).add(slow.g.mul(0.42)));
    const chip = fine.g.mul(0.7).add(texture(s.noise, lies.mul(3.9)).g.mul(0.45)).sub(0.5).mul(0.085).mul(rubbed).max(0);
    const worn = smoothstep(0.003, -0.002, edge.sub(chip)).mul(rubbed).mul(plate);
    const primer = smoothstep(0.014, -0.003, edge.sub(chip.mul(1.3).add(rubbed.mul(0.006)))).mul(rubbed.mul(0.7).add(0.3)).mul(plate);
    const faded = base.mul(mix(vec3(0.8, 0.82, 0.84), vec3(1.16, 1.13, 1.05), blotch)).mul(tone.r.mul(0.28).add(0.84));
    const skin = laid(lies as THREE.Node<'vec2'>, slow.r as THREE.Node<'float'>, [
      { photo: 'steel', metres: 1.15, share: float(1).sub(caked.mul(0.92)) as THREE.Node<'float'>, colour: faded.mul(mix(1, 0.75, wet)) as THREE.Node<'vec3'>, own: 0.18, bump: plate.mul(1.5).add(0.25) as THREE.Node<'float'>, rough: surf.x.mul(0.62).add(0.16) as THREE.Node<'float'> },
      { photo: 'mud', metres: 1.2, share: caked.mul(0.92) as THREE.Node<'float'>, colour: dirt as THREE.Node<'vec3'>, bump: 1.2, rough: mix(float(0.93), float(0.6), env.wet) as THREE.Node<'float'> },
    ]);
    const streaked = mix(skin.colour, vec3(0.052, 0.03, 0.018), runs.mul(plate).mul(0.5).mul(caked.oneMinus()));
    const bright = mix(mix(streaked, skin.colour.mul(0.45), primer.mul(0.6).mul(caked.oneMinus())), vec3(0.2, 0.19, 0.178), worn.mul(0.8).mul(caked.oneMinus()));
    const dusted = mix(bright, dirt.mul(1.15), dusty);
    // The photo lies on whichever side the surface faces, so its slopes are turned that way too.
    const across = side.select(vec3(0, 0, 1), vec3(1, 0, 0));
    const along = side.select(vec3(0, 1, 0), top.select(vec3(0, 0, 1), vec3(0, 1, 0)));
    const bent = n.normalize().add(across.mul(skin.slope.x)).add(along.mul(skin.slope.y)).normalize();
    return {
      normal: transformNormalToView(bent as never) as unknown as THREE.Node<'vec3'>,
      colour: mix(dusted, charred, burnt),
      rough: mix(mix(mix(skin.rough, 0.34, worn.mul(0.8)), 0.92, dusty), 0.14, wet.mul(0.75)).clamp(0.05, 1),
      metal: mix(surf.y.mul(0.8), 0.85, worn).mul(caked.mul(-0.95).add(1)).mul(dusty.oneMinus()).mul(burnt.mul(-0.6).add(1)),
    };
  });
  mat.colorNode = either('vec3', () => real().colour, mix(soiled, charred, burnt));
  mat.roughnessNode = either('float', () => real().rough, mix(mix(surf.x.mul(0.74).add(fine.a.mul(0.18)), 0.32, chips.mul(0.5)), 0.12, wet.mul(0.75)).add(mud.mul(0.18)).clamp(0.05, 1));
  mat.metalnessNode = either('float', () => real().metal, mix(surf.y, 0.8, chips.mul(0.4)).mul(float(1).sub(mud.mul(0.9))).mul(float(1).sub(burnt.mul(0.6))));
  mat.normalNode = either('vec3', () => real().normal, normalMap(texture(s.armour, flat.mul(0.9)), vec2(0.5)));
  snowed(mat, n.y as THREE.Node<'float'>, fine.g as THREE.Node<'float'>, float(0.55).mul(float(1).sub(burnt)));
  // A little heat shows only in a few places, a burning wreck glows all over.
  const ember = smoothstep(float(0.94).sub(heat.mul(0.24)), float(1.02).sub(heat.mul(0.2)), tone.g.mul(0.6).add(fine.g.mul(0.5))).mul(saturate(heat.mul(3)));
  // A faint edge of sky light keeps dark hulls readable against dark streets.
  const rim = pow(float(1).sub(saturate(normalWorld.dot(cameraPosition.sub(positionWorld).normalize()))), 3).mul(normalWorld.y.mul(0.5).add(0.6)).mul(float(1).sub(burnt.mul(0.7)));
  // By day the marks of a team need less light of their own to be seen.
  const marked = either('float', () => env.day.mul(-1.9).add(3), float(3));
  mat.emissiveNode = base.mul(surf.z).mul(float(1).sub(burnt)).mul(marked).add(vec3(1.1, 0.2, 0.025).mul(ember)).add(vec3(0.02, 0.028, 0.04).mul(rim)).add(env.flashColor.mul(env.flash).mul(rim).mul(0.12));
  return mat;
}

/** Bends the picture behind the hull, so the tank is only a ripple in the scene. */
function camouflage(mat: THREE.MeshStandardNodeMaterial): void {
  mat.transparent = true;
  const cloak = perTank('cloak');
  const wobble = vec2(sin(positionWorld.y.mul(5).add(env.time.mul(1.7))), sin(positionWorld.x.add(positionWorld.z).mul(4).sub(env.time.mul(1.3)))).mul(0.004);
  const behind = viewportSharedTexture(screenUV.add(normalView.xy.mul(0.02)).add(wobble)).rgb;
  // Parts of the skin fail for a moment now and then.
  const glitch = step(0.965, fract(sin(floor(positionWorld.y.mul(6)).add(floor(env.time.mul(9)))).mul(4375.5)));
  const hidden = cloak.mul(float(1).sub(glitch.mul(0.35)));
  mat.outputNode = vec4(mix(output.rgb, behind.mul(0.94), hidden), 1);
}

/** Materials and track shapes that every tank shares. */
export class TankMaterials {
  readonly armour: THREE.MeshStandardNodeMaterial;
  readonly armourCloaked: THREE.MeshStandardNodeMaterial;
  readonly track: THREE.MeshStandardNodeMaterial;
  readonly trackCloaked: THREE.MeshStandardNodeMaterial;
  readonly shapes = new Float32Array(PATH * ROWS * 4);
  readonly tex: THREE.DataTexture;
  private readonly free = Array.from({ length: ROWS }, (_, i) => ROWS - 1 - i);

  constructor(s: Surfaces) {
    this.tex = new THREE.DataTexture(this.shapes, PATH, ROWS, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    this.armour = armourMaterial(s, false);
    this.armourCloaked = armourMaterial(s, true);
    this.track = trackMaterial(s, this.tex, false);
    this.trackCloaked = trackMaterial(s, this.tex, true);
  }

  take(): number {
    return this.free.pop() ?? 0;
  }

  give(row: number): void {
    this.free.push(row);
  }
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpP = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const AXLE = new THREE.Vector3(1, 0, 0);

/** One tank in the scene. */
export class TankModel {
  readonly root = new THREE.Group();
  readonly turret = new THREE.Group();
  readonly gun = new THREE.Group();
  readonly parts: TankParts;
  readonly cls: TankClass;
  readonly team: Team;
  private readonly mats: TankMaterials;
  private readonly wheels: THREE.InstancedMesh;
  private readonly wheelsFar: THREE.InstancedMesh;
  private readonly tracks: { mesh: THREE.Mesh; far: THREE.Mesh; row: number; data: Float32Array; whole: boolean }[] = [];
  private plain = false;
  private readonly meshes: THREE.Object3D[] = [];
  private readonly wheelY: number[][];
  private readonly turned = [0, 0];
  private recoil = 0;
  private readonly gunZ: number;

  constructor(cls: TankClass, team: Team, mats: TankMaterials) {
    this.mats = mats;
    this.cls = cls;
    this.team = team;
    const parts = tankParts(cls, team);
    this.parts = parts;
    const spec = SPECS[cls]!;
    const hides = cls === TankClass.Stalker;
    const mat = hides ? mats.armourCloaked : mats.armour;
    const mesh = (g: THREE.BufferGeometry, m: THREE.Material = mat): THREE.Mesh => {
      const o = new THREE.Mesh(g, m);
      o.castShadow = true;
      o.receiveShadow = true;
      this.meshes.push(o);
      return o;
    };
    this.root.add(mesh(parts.hull), this.turret);
    this.turret.position.z = spec.turretZ;
    this.turret.add(mesh(parts.turret), this.gun);
    this.gunZ = 0;
    this.gun.position.y = spec.gunY;
    const barrel = mesh(parts.gun);
    // Its shape is measured from its own axis, but mud only reaches so high above the ground.
    barrel.userData.lift = spec.gunY;
    this.gun.add(barrel);

    const count = parts.wheelZ.length;
    // Road wheels plus the two end wheels on each side.
    const gear = (g: THREE.BufferGeometry): THREE.InstancedMesh => {
      const o = new THREE.InstancedMesh(g, mat, (count + 2) * 2);
      o.castShadow = true;
      o.receiveShadow = true;
      o.boundingSphere = parts.track.boundingSphere!.clone();
      this.meshes.push(o);
      this.root.add(o);
      return o;
    };
    this.wheels = gear(parts.wheel);
    this.wheelsFar = gear(parts.wheelFar);
    this.wheelsFar.instanceMatrix = this.wheels.instanceMatrix;
    this.wheelsFar.visible = false;
    this.wheelY = [parts.wheelZ.map(() => parts.wheelY), parts.wheelZ.map(() => parts.wheelY)];

    for (let side = 0; side < 2; side++) {
      const row = mats.take();
      const data = mats.shapes.subarray(row * PATH * 4, (row + 1) * PATH * 4);
      const strip = (g: THREE.BufferGeometry): THREE.Mesh => {
        const o = mesh(g, hides ? mats.trackCloaked : mats.track);
        Object.assign(o.userData, { row, loop: parts.loop, roll: 0 });
        o.position.x = (side ? -1 : 1) * parts.trackX;
        this.root.add(o);
        return o;
      };
      const near = strip(parts.track);
      const far = strip(parts.trackFar);
      far.visible = false;
      this.tracks.push({ mesh: near, far, row, data, whole: true });
    }
    this.suspend(null, 0);
    this.spin(0, 0);
  }

  /** Lets each road wheel follow the ground. `ground` gives heights in the hull's frame. */
  suspend(ground: ((x: number, z: number) => number) | null, dt: number): void {
    const { parts } = this;
    const count = parts.wheelZ.length;
    for (let side = 0; side < 2; side++) {
      const x = (side ? -1 : 1) * parts.trackX;
      const ys = this.wheelY[side]!;
      for (let i = 0; i < count; i++) {
        const goal = parts.wheelY + (ground ? clamp(ground(x, parts.wheelZ[i]!), -0.16, 0.2) : 0);
        ys[i] = dt ? ys[i]! + (goal - ys[i]!) * Math.min(1, dt * 18) : goal;
        this.placeWheel(side * (count + 2) + i, x, ys[i]!, parts.wheelZ[i]!, this.turned[side]! / parts.look.wheelR, 1);
      }
      const k = parts.front.r / parts.look.wheelR;
      this.placeWheel(side * (count + 2) + count, x, parts.front.y, parts.front.z, this.turned[side]! / parts.front.r, k);
      this.placeWheel(side * (count + 2) + count + 1, x, parts.rear.y, parts.rear.z, this.turned[side]! / parts.rear.r, k);
      const t = this.tracks[side]!;
      writeLoop(loopPoints(parts.front, parts.rear, parts.wheelZ, ys, parts.look.wheelR), t.data);
    }
    this.wheels.instanceMatrix.needsUpdate = true;
    this.mats.tex.needsUpdate = true;
  }

  private placeWheel(i: number, x: number, y: number, z: number, angle: number, k: number): void {
    tmpM.compose(tmpP.set(x, y, z), tmpQ.setFromAxisAngle(AXLE, angle), k === 1 ? ONE : new THREE.Vector3(1, k, k));
    this.wheels.setMatrixAt(i, tmpM);
  }

  /** Rolls the left and right tracks by a distance in metres. */
  spin(left: number, right: number): void {
    this.turned[0]! += left;
    this.turned[1]! += right;
    this.tracks.forEach((t, i) => (t.mesh.userData.roll = t.far.userData.roll = this.turned[i]!));
  }

  /** A broken track disappears from its wheels. */
  setTracks(left: boolean, right: boolean): void {
    this.tracks[0]!.whole = left;
    this.tracks[1]!.whole = right;
    this.show();
  }

  /** Uses plain wheels and tracks when the tank looks small. `dist` already counts the sight's magnification. */
  detail(dist: number): void {
    const plain = dist > (this.plain ? 30 : 34);
    if (plain === this.plain) return;
    this.plain = plain;
    this.show();
  }

  private show(): void {
    this.wheels.visible = !this.plain;
    this.wheelsFar.visible = this.plain;
    for (const t of this.tracks) {
      t.mesh.visible = t.whole && !this.plain;
      t.far.visible = t.whole && this.plain;
    }
  }

  kick(): void {
    this.recoil = 1;
  }

  /** Glow of a fire inside, how charred the hull is, and how well it hides, from 0 to 1. */
  look(heat: number, burnt: number, cloak: number): void {
    for (const m of this.meshes) {
      m.userData.heat = heat;
      m.userData.burnt = burnt;
      m.userData.cloak = cloak;
    }
  }

  pose(b: { x: number; y: number; z: number; yaw: number; pitch: number; roll: number; turret: number; gun: number }, dt: number): void {
    this.root.position.set(b.x, b.y, b.z);
    this.root.rotation.set(-b.pitch, b.yaw, b.roll, 'YXZ');
    this.turret.rotation.y = b.turret;
    this.gun.rotation.x = -b.gun;
    // The barrel jumps back at once and returns slowly.
    this.recoil = Math.max(0, this.recoil - dt * 1.6);
    const r = this.recoil > 0.9 ? (1 - this.recoil) * 10 : (this.recoil / 0.9) ** 2;
    this.gun.position.z = this.gunZ - r * 0.42 * (this.cls === TankClass.Hound ? 0.5 : 1);
  }

  /** Makes a used model look new. */
  reset(): void {
    this.recoil = 0;
    this.root.visible = true;
    this.turret.visible = true;
    this.turret.position.set(0, 0, SPECS[this.cls]!.turretZ);
    this.turret.rotation.set(0, 0, 0);
    this.setTracks(true, true);
    this.look(0, 0, 0);
    this.suspend(null, 0);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.wheels.dispose();
    this.wheelsFar.dispose();
    for (const t of this.tracks) this.mats.give(t.row);
  }
}

/** Bends the straight strip of links around the loop held in a texture. */
function trackMaterial(s: Surfaces, path: THREE.DataTexture, cloaked: boolean): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  if (cloaked) camouflage(mat);
  const roll = perTank('roll');
  const loop = perTank('loop');
  const row = perTank('row');
  const burnt = perTank('burnt');
  const at = (i: THREE.Node<'int'>) => textureLoad(path, ivec2(i, int(row.add(0.5))));
  const bend = Fn(() => {
    // The lower run moves backwards relative to the hull when driving forwards.
    const s01 = fract(positionLocal.z.sub(roll).div(loop));
    const f = s01.mul(PATH);
    const i0 = int(floor(f)).mod(PATH);
    const i1 = i0.add(1).mod(PATH);
    const a = at(i0).xy;
    const b = at(i1).xy;
    const c = mix(a, b, fract(f));
    const d = b.sub(a).normalize();
    // d is (dy, dz). Outward is a quarter turn away from the direction of travel.
    const out = vec2(d.y.negate(), d.x);
    const nr = normalLocal;
    normalLocal.assign(vec3(nr.x, out.x.mul(nr.y).add(d.x.mul(nr.z)), out.y.mul(nr.y).add(d.y.mul(nr.z))));
    return vec3(positionLocal.x, c.x.add(out.x.mul(positionLocal.y)), c.y.add(out.y.mul(positionLocal.y)));
  });
  mat.positionNode = bend();
  const tone = texture(s.noise, positionWorld.xz.mul(0.9));
  const mud = smoothstep(0.35, 0.7, tone.g).mul(0.7);
  mat.colorNode = mix(mix(attribute<'vec3'>('color', 'vec3'), vec3(0.05, 0.04, 0.028), mud), vec3(0.012), burnt);
  const surf = attribute<'vec3'>('surf', 'vec3');
  mat.roughnessNode = mix(surf.x, 0.5, mud).mul(mix(1, 0.6, abs(normalWorld.y)));
  mat.metalnessNode = surf.y.mul(float(1).sub(mud));
  return mat;
}
