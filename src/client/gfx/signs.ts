// Neon signs on the fronts of buildings. They flicker, light the street, and tear loose
// when something explodes beside them or when their building gives way.

import * as THREE from 'three/webgpu';
import { attribute, cos, exp, float, max, mix, normalLocal, normalMap, positionGeometry, positionLocal, sin, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { hashInt, Rng } from '../../shared/math.ts';
import { type Building, Style, type World } from '../../shared/world.ts';
import { blinkNode, blinkValue } from './blink.ts';
import { env } from './env.ts';
import { Blink } from './geo.ts';
import type { Lights, LightSource } from './lights.ts';
import type { Surfaces } from './textures.ts';

const WIDE = ['HOTEL', 'BAR', 'OPEN 24 H', 'DINER', 'PAWN SHOP', 'CINEMA', 'NOODLES', 'LIQUOR', 'LAUNDRY', 'PIZZA', 'ARCADE', 'GARAGE', 'RADIO', 'TATTOO', 'GROCERY', 'BILLIARDS', 'COFFEE', 'BAKERY', 'PHARMACY', 'RECORDS', 'JAZZ CLUB', 'BOWLING', 'MOTEL', 'KARAOKE', 'BARBER', 'FISH BAR', 'LOANS', 'TAXI', 'BOOKS', 'GYM', 'FLOWERS', 'REPAIRS'];
const TALL = ['HOTEL', 'CINEMA', 'RAMEN', 'BAR', 'THEATRE', 'CASINO', 'PARKING', 'CLUB', 'DRUGS', 'BOWL', 'SUSHI', 'DISCO', 'GARAGE', 'LUNCH', 'RADIO', 'MOTEL'];
const COLOURS = [0xff2a55, 0xff5a1c, 0x24d6ff, 0x3a6bff, 0x3cff9a, 0xff3cd2, 0xffc02e, 0xf4f1ff];
const SIZE = 2048;

interface Sign {
  x: number;
  y: number;
  z: number;
  building: number;
  rnd: number;
  light: LightSource;
  broken: boolean;
}

/** Letters as bent glass tubes: a bright core with a soft glow around it. */
function letters(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, SIZE, SIZE);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = g.lineCap = 'round';
  const tube = (text: string, x: number, y: number, size: number, room: number): void => {
    g.font = `700 ${size}px Bahnschrift, 'Arial Narrow', Arial, sans-serif`;
    const squeeze = Math.min(1, room / g.measureText(text).width);
    g.save();
    g.translate(x, y);
    g.scale(squeeze, 1);
    g.shadowColor = '#fff';
    g.shadowBlur = 22;
    g.strokeStyle = '#6a6a6a';
    g.lineWidth = 9;
    g.strokeText(text, 0, 0);
    g.shadowBlur = 6;
    g.strokeStyle = '#fff';
    g.lineWidth = 3.4;
    g.strokeText(text, 0, 0);
    g.restore();
  };
  const frame = (x: number, y: number, w: number, h: number): void => {
    g.strokeStyle = '#d0d0d0';
    g.lineWidth = 3;
    g.shadowColor = '#fff';
    g.shadowBlur = 9;
    g.beginPath();
    g.roundRect(x + 9, y + 9, w - 18, h - 18, 14);
    g.stroke();
    g.shadowBlur = 0;
  };
  WIDE.forEach((t, i) => {
    const x = (i % 4) * 512;
    const y = Math.floor(i / 4) * 128;
    tube(t, x + 256, y + 68, 84, 440);
    if (i % 3 !== 1) frame(x, y, 512, 128);
  });
  for (let i = 0; i < 32; i++) {
    const t = TALL[i % TALL.length]!;
    const x = (i % 16) * 128;
    const y = 1024 + Math.floor(i / 16) * 512;
    const step = Math.min(88, 440 / t.length);
    [...t].forEach((ch, k) => tube(ch, x + 64, y + 256 + (k - (t.length - 1) / 2) * step, Math.min(82, step * 1.05), 80));
    if (i % 2 === 0) frame(x, y, 128, 512);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

let atlas: THREE.CanvasTexture | null = null;

export class Signs {
  readonly mesh: THREE.InstancedMesh;
  private readonly list: Sign[] = [];
  private readonly broken: THREE.InstancedBufferAttribute;

  constructor(world: World, s: Surfaces, lights: Lights) {
    const places: { m: THREE.Matrix4; cell: [number, number, number, number]; color: THREE.Color; ground: number }[] = [];
    const add = (b: Building, side: number, along: number, y: number, tall: boolean, r: Rng): void => {
      // Sides: 0 +z, 1 +x, 2 -z, 3 -x.
      const nx = side === 1 ? 1 : side === 3 ? -1 : 0;
      const nz = side === 0 ? 1 : side === 2 ? -1 : 0;
      const out = (nx ? b.hx : b.hz) + (tall ? 1.05 : 0.32);
      const x = b.x + nx * out + (nx ? 0 : along);
      const z = b.z + nz * out + (nz ? 0 : along);
      const w = tall ? 1.35 : r.range(4.2, 6.4);
      const h = tall ? 5.4 : w / 4;
      const yaw = Math.atan2(nx, nz) + (tall ? Math.PI / 2 : 0);
      const n = r.int(32);
      const color = new THREE.Color(r.pick(COLOURS));
      const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(w, h, 0.16));
      places.push({ m, cell: tall ? [(n % 16) / 16, 0.5 - (Math.floor(n / 16) + 1) / 4, 1 / 16, 1 / 4] : [(n % 4) / 4, 1 - (Math.floor(n / 4) + 1) / 16, 1 / 4, 1 / 16], color, ground: world.ground(x, z, y) });
      const rnd = 0.12 + 0.88 * r.next();
      const light = lights.add(x + nx * 0.9, y - h * 0.2, z + nz * 0.9, color.getHex(), 0, 15);
      this.list.push({ x, y, z, building: b.id, rnd, light, broken: false });
    };
    for (const b of world.buildings) {
      if (b.style === Style.House || b.style === Style.Warehouse || world.buildingState[b.id]) continue;
      const r = new Rng(hashInt(b.seed, 77));
      if (b.hollow) {
        // Shops carry their sign on the edge of the roof.
        if (r.chance(0.8)) add(b, b.front, r.range(-0.3, 0.3) * (b.front % 2 ? b.hz : b.hx), b.y + b.h + 0.75, false, r);
        continue;
      }
      for (const side of [b.front, (b.front + 1) % 4, (b.front + 3) % 4]) {
        if (!r.chance(side === b.front ? 0.62 : 0.24)) continue;
        const half = side % 2 ? b.hz : b.hx;
        if (half < 5) continue;
        // Only where people would see it: a road has to run past.
        const nx = side === 1 ? 1 : side === 3 ? -1 : 0;
        const nz = side === 0 ? 1 : side === 2 ? -1 : 0;
        const px = b.x + nx * (b.hx + 9);
        const pz = b.z + nz * (b.hz + 9);
        if (!world.roads.some((o) => Math.abs((o.vertical ? px : pz) - o.at) < o.half + 7)) continue;
        if (r.chance(0.55)) add(b, side, r.range(-0.6, 0.6) * (half - 3.4), b.y + r.range(4.9, 5.6), false, r);
        if (r.chance(0.6)) add(b, side, (r.chance(0.5) ? 1 : -1) * (half - 0.9), b.y + r.range(7.4, 9), true, r);
      }
    }
    const box = new THREE.BoxGeometry(1, 1, 1);
    const n = places.length;
    const cell = new Float32Array(n * 4);
    const tint = new Float32Array(n * 4);
    this.broken = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2);
    this.mesh = new THREE.InstancedMesh(box, material(s), n);
    places.forEach((p, i) => {
      this.mesh.setMatrixAt(i, p.m);
      cell.set(p.cell, i * 4);
      tint.set([p.color.r, p.color.g, p.color.b, this.list[i]!.rnd], i * 4);
      this.broken.setXY(i, 1e7, p.ground - this.list[i]!.y);
    });
    box.setAttribute('cell', new THREE.InstancedBufferAttribute(cell, 4));
    box.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 4));
    box.setAttribute('broke', this.broken);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
  }

  /** Tears down the signs near an impact. Returns the places, for sparks and sound. */
  hit(x: number, y: number, z: number, r: number): Sign[] {
    return this.tear((s) => Math.hypot(s.x - x, s.y - y, s.z - z) < r);
  }

  fall(building: number): Sign[] {
    return this.tear((s) => s.building === building);
  }

  private tear(which: (s: Sign) => boolean): Sign[] {
    const out: Sign[] = [];
    this.list.forEach((s, i) => {
      if (s.broken || !which(s)) return;
      s.broken = true;
      this.broken.setX(i, env.time.value + (out.length % 4) * 0.12);
      this.broken.needsUpdate = true;
      out.push(s);
    });
    return out;
  }

  renew(): void {
    this.list.forEach((s, i) => {
      s.broken = false;
      this.broken.setX(i, 1e7);
    });
    this.broken.needsUpdate = true;
  }

  update(): void {
    for (const s of this.list) s.light.power = s.broken ? 0 : 42 * blinkValue(Blink.Neon, s.rnd);
  }
}

function material(s: Surfaces): THREE.MeshStandardNodeMaterial {
  atlas ??= letters();
  const mat = new THREE.MeshStandardNodeMaterial();
  const cell = attribute<'vec4'>('cell', 'vec4');
  const tint = attribute<'vec4'>('tint', 'vec4');
  const broke = attribute<'vec2'>('broke', 'vec2');
  const age = max(env.time.sub(broke.x), 0);
  // It swings down on one mount, then falls and stays on the pavement.
  const loose = step(0.001, age);
  const angle = float(1.25).mul(float(1).sub(exp(age.mul(-3)).mul(cos(age.mul(8))))).mul(loose);
  const drop = max(age.sub(1.3), 0);
  const down = max(broke.y.add(0.5), drop.mul(drop).mul(-4.9));
  const p = positionLocal;
  const g = positionGeometry;
  // positionLocal already holds the instance transform, so the swing is made from the corner of the panel.
  const wide = varying(attribute<'vec4'>('cell', 'vec4').z.greaterThan(0.1).select(float(5.2), float(1.35)));
  const tall = wide.greaterThan(2).select(float(1.3), float(5.4));
  const cx = g.x.add(0.5).mul(wide);
  const cy = g.y.sub(0.5).mul(tall);
  const lower = cx.mul(sin(angle)).add(cy.mul(float(1).sub(cos(angle)))).negate();
  mat.positionNode = p.add(vec3(0, lower.mul(loose).add(down.mul(step(0.0001, drop))), 0));
  const uv = varying(vec2(cell.x.add(g.x.add(0.5).mul(cell.z)), cell.y.add(g.y.add(0.5).mul(cell.w))));
  const back = varying(step(0.5, normalLocal.z.abs()));
  const facing = varying(g.z);
  const u = facing.lessThan(0).select(vec2(varying(cell.x.mul(2).add(cell.z)).sub(uv.x), uv.y), uv);
  const glass = texture(atlas, u).r.mul(back);
  const life = varying(blinkNode(float(Blink.Neon), tint.w).mul(mix(float(1), smoothstep(2.6, 0.4, age).mul(step(0, sin(age.mul(57)).add(sin(age.mul(23))))), loose)));
  const color = varying(tint.xyz);
  mat.colorNode = vec3(0.016, 0.017, 0.02).add(vec3(0.1).mul(glass));
  mat.roughnessNode = float(0.42);
  mat.metalnessNode = float(0.5);
  mat.normalNode = normalMap(texture(s.armour, uv.mul(8)), vec2(0.25));
  const core = smoothstep(0.62, 1, glass);
  mat.emissiveNode = mix(color, vec3(1), core.mul(0.55)).mul(glass.mul(glass).mul(5.5).add(glass.mul(0.25))).mul(life).add(color.mul(0.012).mul(life).mul(back));
  return mat;
}

