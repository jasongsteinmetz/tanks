// Painted signs of the village: shop boards, hanging trade signs, the place name and
// signposts. They hang on walls and posts, and go with them when those break.

import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, float, mix, normalWorld, positionWorld, smoothstep, texture, varying, vec3, vec4 } from 'three/tsl';
import { movingPieces, type StateStore } from './pieces.ts';
import type { Surfaces } from './textures.ts';

export const SHOPS = ['Bäckerei', 'Metzgerei', 'Kolonialwaren', 'Apotheke', 'Schuhmacher', 'Sattlerei', 'Postamt', 'Eisenwaren', 'Uhrmacher', 'Schneiderei', 'Buchhandlung', 'Friseur', 'Weinstube', 'Schreinerei', 'Kohlen & Holz', 'Milch & Käse', 'Tabakwaren', 'Töpferei', 'Gärtnerei', 'Küferei'] as const;
/** Boards for buildings that everybody should find. */
export const NAMES = ['Rathaus', 'Schule', 'Schmiede', 'Mühle', 'Krähenfurt', 'Gasthof zum Raben', 'Gutshof', 'Nach Lindach 7 km', 'Marien-Apotheke'] as const;
/** Pictures on signs that hang over the street. */
export const TRADES = ['pretzel', 'mug', 'key', 'boot', 'horseshoe', 'raven', 'shears', 'mortar'] as const;
export const ARMS = ['Mühle', 'Bahnhof', 'Kirche', 'Lindach', 'Markt', 'Furt'] as const;

const SIZE = 2048;
type Cell = readonly [number, number, number, number];
export const cell = (x: number, y: number, w: number, h: number): Cell => [x / SIZE, 1 - (y + h) / SIZE, w / SIZE, h / SIZE];
export const boardCell = (i: number): Cell => cell((i % 4) * 512, Math.floor(i / 4) * 128, 512, 128);
export const nameCell = (i: number): Cell => boardCell(SHOPS.length + i);
export const tradeCell = (i: number): Cell => cell(i * 256, 1024, 256, 256);
export const PLACE = cell(0, 1280, 512, 352);
export const armCell = (i: number): Cell => cell(512 + (i % 3) * 512, 1280 + Math.floor(i / 3) * 96, 512, 96);
/** A dark spot for edges and brackets. */
const PLAIN = cell(1900, 1900, 4, 4);

const SERIF = "Georgia, 'Palatino Linotype', 'Times New Roman', serif";
const COATS: readonly (readonly [string, string])[] = [['#22352a', '#d8c48a'], ['#cdbf9c', '#2a1c12'], ['#4a1a14', '#dccfa6'], ['#1b2430', '#d6cdb4'], ['#6d5434', '#17100a'], ['#b79a55', '#231508']];

function picture(g: CanvasRenderingContext2D, what: (typeof TRADES)[number]): void {
  g.beginPath();
  switch (what) {
    case 'pretzel':
      g.lineWidth = 17;
      g.moveTo(-34, 44);
      g.bezierCurveTo(30, 10, 84, -34, 44, -56);
      g.bezierCurveTo(16, -70, 0, -38, 0, -20);
      g.bezierCurveTo(0, -38, -16, -70, -44, -56);
      g.bezierCurveTo(-84, -34, -30, 10, 34, 44);
      g.stroke();
      break;
    case 'mug':
      g.rect(-40, -34, 62, 88);
      g.fill();
      g.lineWidth = 12;
      g.strokeRect(22, -14, 26, 44);
      for (const [x, y, r] of [[-32, -40, 17], [-8, -48, 20], [14, -40, 15]] as const) {
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
      }
      break;
    case 'key':
      g.lineWidth = 14;
      g.arc(0, -40, 24, 0, 7);
      g.stroke();
      g.fillRect(-7, -16, 14, 80);
      g.fillRect(0, 34, 30, 12);
      g.fillRect(0, 54, 24, 12);
      break;
    case 'boot':
      g.moveTo(-30, -64);
      g.lineTo(14, -64);
      g.lineTo(14, 14);
      g.quadraticCurveTo(60, 20, 62, 50);
      g.lineTo(-32, 50);
      g.closePath();
      g.fill();
      g.fillRect(-32, 52, 26, 14);
      break;
    case 'horseshoe':
      g.lineWidth = 20;
      g.arc(0, -10, 40, Math.PI * 0.72, Math.PI * 2.28);
      g.stroke();
      break;
    case 'raven':
      g.moveTo(-66, -26);
      g.lineTo(-34, -36);
      g.quadraticCurveTo(-14, -56, 6, -28);
      g.quadraticCurveTo(52, -10, 72, 44);
      g.lineTo(40, 26);
      g.quadraticCurveTo(0, 40, -20, 6);
      g.quadraticCurveTo(-26, -14, -66, -26);
      g.fill();
      g.fillRect(4, 20, 6, 38);
      g.fillRect(20, 20, 6, 36);
      break;
    case 'shears':
      g.lineWidth = 11;
      for (const s of [-1, 1]) {
        g.moveTo(s * -26, -64);
        g.lineTo(s * 20, 26);
        g.moveTo(s * 42, 44);
        g.arc(s * 24, 44, 18, 0, 7);
      }
      g.stroke();
      break;
    default:
      g.moveTo(-46, -20);
      g.lineTo(46, -20);
      g.quadraticCurveTo(40, 44, 14, 48);
      g.lineTo(26, 62);
      g.lineTo(-26, 62);
      g.lineTo(-14, 48);
      g.quadraticCurveTo(-40, 44, -46, -20);
      g.fill();
      g.lineWidth = 13;
      g.moveTo(6, -24);
      g.lineTo(34, -72);
      g.stroke();
  }
}

/** All boards on one picture. The alpha channel is not used. */
function paintings(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.fillStyle = '#15130f';
  g.fillRect(0, 0, SIZE, SIZE);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = g.lineCap = 'round';
  const words = (text: string, x: number, y: number, size: number, room: number, style = '700'): void => {
    g.font = `${style} ${size}px ${SERIF}`;
    g.save();
    g.translate(x, y);
    g.scale(Math.min(1, room / g.measureText(text).width), 1);
    g.fillText(text, 0, 0);
    g.restore();
  };
  [...SHOPS, ...NAMES].forEach((t, i) => {
    const x = (i % 4) * 512;
    const y = Math.floor(i / 4) * 128;
    // The station has white letters on black, as stations did.
    const [back, ink] = t === 'Krähenfurt' ? ['#d9d3c0', '#14120f'] : t.startsWith('Nach') ? ['#c79a2c', '#14120f'] : COATS[i % COATS.length]!;
    g.fillStyle = back;
    g.fillRect(x, y, 512, 128);
    g.strokeStyle = g.fillStyle = ink;
    g.lineWidth = 3;
    if (i % 2) g.strokeRect(x + 10, y + 10, 492, 108);
    else {
      g.strokeRect(x + 8, y + 8, 496, 112);
      g.strokeRect(x + 16, y + 16, 480, 96);
    }
    words(i % 3 === 1 ? t.toUpperCase() : t, x + 256, y + 68, i % 3 === 1 ? 62 : 76, 440, i % 4 === 2 ? 'italic 700' : '700');
  });
  TRADES.forEach((t, i) => {
    const [back, ink] = COATS[(i * 2 + 1) % COATS.length]!;
    g.fillStyle = back;
    g.fillRect(i * 256, 1024, 256, 256);
    g.save();
    g.translate(i * 256 + 128, 1152);
    g.strokeStyle = g.fillStyle = ink;
    g.lineWidth = 6;
    g.strokeRect(-112, -112, 224, 224);
    g.scale(1.25, 1.25);
    picture(g, t);
    g.restore();
  });
  // The place name, in black on yellow.
  g.fillStyle = '#c79a2c';
  g.fillRect(0, 1280, 512, 352);
  g.strokeStyle = g.fillStyle = '#14120f';
  g.lineWidth = 9;
  g.strokeRect(12, 1292, 488, 328);
  words('Krähenfurt', 256, 1400, 92, 440);
  g.fillRect(60, 1470, 392, 5);
  words('Kreis Lindach', 256, 1530, 48, 420, '400');
  ARMS.forEach((t, i) => {
    const x = 512 + (i % 3) * 512;
    const y = 1280 + Math.floor(i / 3) * 96;
    g.fillStyle = '#b9ab86';
    g.fillRect(x, y, 512, 96);
    g.fillStyle = '#17110b';
    words(t, x + 256, y + 51, 66, 420);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

let atlas: THREE.CanvasTexture | null = null;

/** Collects boards and draws them all at once. */
export class Boards {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly piv: number[] = [];
  private readonly surf: number[] = [];

  /** Board with its middle at a place, facing `yaw`, with a picture on the front and perhaps on the back. `lean` tilts it sideways. */
  add(id: number, x: number, y: number, z: number, yaw: number, w: number, h: number, pic: Cell, back = false, lean = 0): void {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, yaw, lean, 'YXZ')).setPosition(x, y, z);
    this.slab(id, m, [0, 0, 0], [w / 2, h / 2, 0.025], pic, back ? pic : PLAIN, [x, y, z]);
  }

  /** Square sign on an iron arm that sticks out from a wall. */
  hang(id: number, x: number, y: number, z: number, yaw: number, size: number, pic: Cell): void {
    const m = new THREE.Matrix4().makeRotationY(yaw + Math.PI / 2).setPosition(x, y, z);
    const at: [number, number, number] = [x, y, z];
    // In this frame the wall lies at positive x.
    this.slab(id, m, [-size / 2 - 0.35, 0, 0], [size / 2, size / 2, 0.025], pic, pic, at);
    this.slab(id, m, [-size / 2 - 0.15, size / 2 + 0.1, 0], [size / 2 + 0.3, 0.018, 0.018], PLAIN, PLAIN, at);
    for (const s of [-0.75, 0.75]) this.slab(id, m, [-size / 2 - 0.35 + (s * size) / 2, size / 2 + 0.05, 0], [0.012, 0.06, 0.012], PLAIN, PLAIN, at);
  }

  private slab(id: number, m: THREE.Matrix4, c: readonly number[], half: readonly number[], front: Cell, back: Cell, piv: readonly number[]): void {
    const v = new THREE.Vector3();
    const rnd = ((Math.abs(Math.sin(piv[0]! * 12.9 + piv[2]! * 78.2)) * 43758.5) % 1) * 255;
    for (let axis = 0; axis < 3; axis++) {
      for (const s of [1, -1]) {
        const n = [0, 0, 0];
        n[axis] = s;
        const [a, b] = axis === 2 ? [0, 1] : axis === 0 ? [2, 1] : [0, 2];
        const pic = axis === 2 ? (s > 0 ? front : back) : PLAIN;
        // Corners run anticlockwise as seen from outside.
        const flip = axis === 2 ? s : axis === 0 ? -s : -s;
        for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
          const p = [c[0]!, c[1]!, c[2]!];
          p[axis]! += s * half[axis]!;
          p[a!]! += i * flip * half[a!]!;
          p[b!]! += j * half[b!]!;
          v.set(p[0]!, p[1]!, p[2]!).applyMatrix4(m);
          this.position.push(v.x, v.y, v.z);
          v.set(n[0]!, n[1]!, n[2]!).transformDirection(m);
          this.normal.push(v.x * 127, v.y * 127, v.z * 127, 0);
          this.uv.push(pic[0] + ((i + 1) / 2) * pic[2], pic[1] + ((j + 1) / 2) * pic[3]);
          this.piv.push(piv[0]!, piv[1]!, piv[2]!, id);
          this.surf.push(0, 0, 0, rnd);
        }
      }
    }
  }

  /** One mesh with all boards. Their pictures come from `paint`, or from the boards of the village. */
  build(s: Surfaces, store: StateStore, paint?: THREE.Texture): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.position), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.normal), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('piv', new THREE.BufferAttribute(new Float32Array(this.piv), 4));
    g.setAttribute('surf', new THREE.BufferAttribute(new Uint8Array(this.surf), 4, true));
    const mesh = new THREE.Mesh(g, material(s, store, paint ?? (atlas ??= paintings())));
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

function material(s: Surfaces, store: StateStore, pictures: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const moved = movingPieces(store);
  mat.positionNode = moved.position;
  const uv = varying(attribute<'vec2'>('uv', 'vec2'));
  const paint = texture(pictures, uv).rgb;
  const wp = positionWorld;
  const worn = texture(s.noise, vec3(wp.x.add(wp.z), wp.y, 0).xy.mul(0.9));
  const big = texture(s.noise, vec3(wp.x.add(wp.z), wp.y, 0).xy.mul(0.21));
  // Paint has flaked off the wood below.
  const flaked = smoothstep(0.58, 0.68, worn.g.mul(0.6).add(big.r.mul(0.45)));
  const wood = vec3(0.07, 0.055, 0.04).mul(worn.b.mul(0.6).add(0.6));
  mat.colorNode = mix(mix(paint.mul(0.62), wood, flaked).mul(worn.r.mul(0.4).add(0.68)), vec3(0.015), moved.burn);
  mat.roughnessNode = float(0.6).sub(worn.a.mul(0.2));
  mat.metalnessNode = float(0);
  mat.normalNode = cameraViewMatrix.mul(vec4(normalWorld, 0)).xyz.normalize();
  return mat;
}
