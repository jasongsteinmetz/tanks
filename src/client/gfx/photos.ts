// Photographed surfaces: ground, walls, wood and steel. Medium graphics and better show them.
// Lower ones never load them and keep the surfaces that are worked out in code.
//
// A photo never gives a surface its colour. The maps do that, as they do without photos. A photo
// says how the colour varies from place to place, how the surface is shaped, and how rough it is.

import * as THREE from 'three/webgpu';
import { dFdx, dFdy, exp, float, Fn, If, int, mat3, mix, smoothstep, texture, vec2, vec3, vec4 } from 'three/tsl';
import sheet from '../photos/photos.json' with { type: 'json' };

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
export type Photo = keyof typeof sheet;

const NAMES = Object.keys(sheet) as Photo[];
const SIZE = 512;
/** Only asked for in a browser: the tests load this file without the tool that finds the pictures. */
const files = () => import.meta.glob('../photos/*.webp', { query: '?url', import: 'default' }) as Record<string, () => Promise<string>>;

export const photos = {
  /** True while surfaces are drawn with photos. */
  on: false,
  /** False leaves them out where they are too far away to make out, which Medium graphics do. */
  fine: true,
  /** True once they are here. */
  ready: false,
};

const pages = (srgb: boolean): THREE.DataArrayTexture => {
  const t = new THREE.DataArrayTexture(null, SIZE, SIZE, NAMES.length);
  t.format = THREE.RGBAFormat;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 2;
  return t;
};
/** Colour, with the height in alpha. */
const colours = pages(true);
/** Slope across and down, and roughness. */
const shapes = pages(false);

/** How clear photos stay on ground seen at a flat angle. Each step costs time, so weaker graphics take less. */
export function clearness(steps: number): void {
  for (const t of [colours, shapes]) {
    if (t.anisotropy === steps) continue;
    t.anisotropy = steps;
    // A picture that is in use has to be sent again for this to count.
    if (photos.ready) t.needsUpdate = true;
  }
}

async function read(name: string, size: number): Promise<Uint8ClampedArray> {
  const response = await fetch(await files()[`../photos/${name}.webp`]!());
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  const img = await createImageBitmap(await response.blob());
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(img, 0, 0, size, size);
  img.close();
  return c.getImageData(0, 0, size, size).data;
}

let loading: Promise<boolean> | null = null;

/** Fetches the photos, once. Without them the game looks as it does on low graphics. */
export function loadPhotos(): Promise<boolean> {
  return (loading ??= (async () => {
    try {
      const bytes = SIZE * SIZE * 4;
      const [a, b] = [new Uint8Array(bytes * NAMES.length), new Uint8Array(bytes * NAMES.length)];
      await Promise.all(NAMES.map(async (name, layer) => {
        const [colour, shape] = await Promise.all([read(`${name}-colour`, SIZE), read(`${name}-shape`, SIZE * 2)]);
        const start = layer * bytes;
        a.set(colour, start);
        // Four grey pictures side by side: slope across, slope down, height, roughness.
        const wide = SIZE * 2;
        for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
          const o = start + (j * SIZE + i) * 4;
          const from = (j * wide + i) * 4;
          b[o] = shape[from]!;
          b[o + 1] = shape[from + SIZE * 4]!;
          b[o + 2] = shape[from + (SIZE * wide + SIZE) * 4]!;
          b[o + 3] = 255;
          a[o + 3] = shape[from + SIZE * wide * 4]!;
        }
      }));
      colours.image.data = a;
      shapes.image.data = b;
      colours.needsUpdate = shapes.needsUpdate = true;
      photos.ready = true;
    } catch (err) {
      console.warn('surfaces stay plain', err);
      loading = null;
    }
    return photos.ready;
  })());
}

/** Shows one of two looks, whichever fits the graphics at the time the shader is built. */
class Either extends THREE.Node {
  private readonly rich: () => THREE.Node;
  private readonly plain: THREE.Node;

  constructor(type: string, rich: () => THREE.Node, plain: THREE.Node) {
    super(type as never);
    this.rich = rich;
    this.plain = plain;
  }

  override setup(): THREE.Node {
    return photos.on ? this.rich() : this.plain;
  }
}

/** `rich` is only worked out where photos are shown. */
export const either = <T extends 'float' | 'vec2' | 'vec3' | 'vec4'>(type: T, rich: () => THREE.Node, plain: THREE.Node): THREE.Node<T> => new Either(type, rich, plain) as unknown as THREE.Node<T>;

/** Works something out when it is first asked for. */
export function later<T>(make: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= make());
}

/** One surface among others that meet on the ground. */
export interface Layer {
  photo: Photo;
  /** Side of the photo in metres. */
  metres: number;
  /** 0 to 1: how much of the place it takes. */
  share: Float;
  /** Colour of the surface. The photo varies it. */
  colour: Vec3;
  rough?: Float | number;
  /** How far the colours of the photo itself show, from 0 to 1. */
  own?: number;
  /** How deep its bumps are. */
  bump?: Float | number;
  /** Stones in rows look wrong where two copies blend, so these simply repeat. */
  rows?: boolean;
}

export interface Skin {
  colour: Vec3;
  slope: Vec2;
  rough: Float;
  /** 0 in the deepest gaps, 1 on the highest points. */
  height: Float;
}

const TURN = [Math.cos(0.9), Math.sin(0.9)] as const;

/**
 * Lays several surfaces over each other. Where two meet, the high points of one stand out of the
 * other, as gravel does out of mud. `patch` is a slow noise that hides how photos repeat.
 */
export function laid(at: Vec2, patch: Float, layers: readonly Layer[]): Skin {
  const all = Fn(() => {
    const [dx, dy] = [dFdx(at).toVar(), dFdy(at).toVar()];
    const colour = vec3(0).toVar();
    // Slope, roughness, height.
    const slope = vec2(0).toVar();
    const rest = vec2(0).toVar();
    const total = float(0).toVar();
    // Far away a photo shimmers and repeats, so the plain colour takes over.
    const size = dx.dot(dx).max(dy.dot(dy)).sqrt().toVar();
    const turned = smoothstep(0.45, 0.55, patch).toVar();
    // Worked out ahead of the branches: whatever is first worked out inside one is missing outside of it.
    const ready = layers.map((l) => ({ ...l, share: l.share.toVar(), colour: l.colour.toVar(), rough: typeof l.rough === 'object' ? l.rough.toVar() : l.rough, bump: typeof l.bump === 'object' ? l.bump.toVar() : l.bump }));
    for (const l of ready) {
      const { share } = l;
      If(share.greaterThan(0.01), () => {
        const { mean, rough: usual } = sheet[l.photo];
        const layer = int(NAMES.indexOf(l.photo));
        const take = (uv: Vec2, x: Vec2, y: Vec2): readonly [THREE.Node<'vec4'>, THREE.Node<'vec4'>] => [
          texture(colours, uv).depth(layer).grad(x, y) as unknown as THREE.Node<'vec4'>,
          texture(shapes, uv).depth(layer).grad(x, y) as unknown as THREE.Node<'vec4'>,
        ];
        const k = 1 / l.metres;
        // Two copies take turns, turned against each other, and most places need only one of them.
        const other = l.rows ? float(0) : turned;
        // What a photo comes down to when seen from far away.
        const tint = vec4(mean[0]!, mean[1]!, mean[2]!, 0.5).toVar();
        const shape = vec3(0, 0, usual).toVar();
        const there = photos.fine ? null : smoothstep(l.metres * 0.06, l.metres * 0.035, size).toVar();
        const wanted = (share: THREE.Node<'bool'>): THREE.Node<'bool'> => there ? share.and(there.greaterThan(0)) as THREE.Node<'bool'> : share;
        const first = (): void => {
          const [c1, s1] = take(at.mul(k) as Vec2, dx.mul(k) as Vec2, dy.mul(k) as Vec2);
          tint.assign(c1);
          shape.assign(vec3(s1.xy.mul(2).sub(1), s1.z));
        };
        If(wanted(other.lessThan(0.99)), first);
        if (!l.rows) If(wanted(other.greaterThan(0.01)), () => {
          const j = k * 0.77;
          const turn = (v: Vec2): Vec2 => vec2(v.x.mul(TURN[0]).sub(v.y.mul(TURN[1])), v.x.mul(TURN[1]).add(v.y.mul(TURN[0]))).mul(j) as Vec2;
          const [c2, s2] = take(turn(at).add(vec2(0.37, 0.71)) as Vec2, turn(dx as Vec2), turn(dy as Vec2));
          const lean = s2.xy.mul(2).sub(1).toVar();
          const back = vec2(lean.x.mul(TURN[0]).add(lean.y.mul(TURN[1])), lean.y.mul(TURN[0]).sub(lean.x.mul(TURN[1])));
          tint.assign(mix(tint, c2, other));
          shape.assign(mix(shape, vec3(back, s2.z), other));
        });
        if (there) {
          tint.assign(mix(vec4(mean[0]!, mean[1]!, mean[2]!, 0.5), tint, there));
          shape.assign(mix(vec3(0, 0, usual), shape, there));
        }
        const w = share.mul(exp(share.mul(2).add(tint.a).mul(5))).toVar();
        const grey = 0.3 * mean[0]! + 0.5 * mean[1]! + 0.2 * mean[2]!;
        const near = smoothstep(l.metres * 0.12, l.metres * 0.012, size);
        const vary = mix(tint.rgb.div(vec3(...(mean as [number, number, number]))), tint.rgb.div(grey), l.own ?? 0).toVar();
        colour.addAssign(l.colour.mul(mix(vec3(1), vary, near.mul(0.75).add(0.25))).mul(w));
        slope.addAssign(shape.xy.mul(l.bump ?? 1).mul(near).mul(w));
        rest.addAssign(vec2(shape.z.sub(usual).mul(0.6).add(l.rough ?? usual), tint.a).mul(w));
        total.addAssign(w);
      });
    }
    const sum = total.max(1e-5);
    // Three columns, because a function gives back one value.
    return mat3(colour.div(sum), vec3(slope.div(sum), rest.x.div(sum)), vec3(rest.y.div(sum), 0, 0));
  })().toVar() as unknown as { element: (i: number) => Vec3 };
  const [a, b, c] = [all.element(0), all.element(1), all.element(2)];
  return { colour: a, slope: b.xy as Vec2, rough: b.z as Float, height: c.x as Float };
}
