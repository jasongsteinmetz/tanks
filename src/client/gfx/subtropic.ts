// Trees of a warm city: palms and live oaks, and the concrete walls and floats that close a map.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { Blink, ModelBuilder, type PartStyle, Skin } from './geo.ts';
import type { Template } from './pieces.ts';
import { limbs } from './rural.ts';

type V3 = readonly [number, number, number];
const finish = (m: ModelBuilder): Template => ({ geometry: m.build(), loose: false });

/** Height that the trees are modelled at. */
export const PALM = 9;
export const OAK = 8;

/** Cabbage palm, with old leaf stumps under a round head of fans. */
export function palm(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 811));
  const bark: PartStyle = { color: 0x4a4338, rough: 0.95, metal: 0, blink: Blink.Sway };
  const [lx, lz] = [r.range(-0.35, 0.35), r.range(-0.35, 0.35)];
  let from: V3 = [0, -0.3, 0];
  const n = 6;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const to: V3 = [lx * t * t, t * 6.9, lz * t * t];
    const d = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
    const g = new THREE.CylinderGeometry(i === n ? 0.24 : 0.17, i === n ? 0.17 : 0.18, d.length() * 1.03, 9, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
    m.add(g, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2], [0, 0, 0], bark);
    from = to;
  }
  const green: number[] = [];
  const brown: number[] = [];
  for (let i = 0; i < 34; i++) {
    const old = i < 5;
    const a = i * 2.4 + r.range(-0.2, 0.2);
    const lift = old ? r.range(-1.2, -0.8) : r.range(-0.5, 1.25);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const long = r.range(1.5, 2.1);
    const out = green;
    // A stem, then a folded fan whose tips hang down.
    const at = (d: number, side: number, drop: number): V3 => {
      const flat = Math.cos(lift) * d;
      return [from[0] + c * flat - s * side, from[1] + Math.sin(lift) * d - drop, from[2] + s * flat + c * side];
    };
    const list = old ? brown : out;
    const tri = (p: V3, q: V3, o: V3): void => void list.push(...p, ...q, ...o, ...p, ...o, ...q);
    const hub = at(long * 0.45, 0, 0);
    tri(at(0, 0.02, 0), at(0, -0.02, 0), hub);
    const leaves = 9;
    for (let k = 0; k < leaves; k++) {
      const w = (k / (leaves - 1) - 0.5) * 2.5;
      const reach = long * (0.75 + 0.25 * Math.cos(w)) * 0.62;
      const tip = at(long * 0.45 + Math.cos(w) * reach, Math.sin(w) * reach, reach * 0.34);
      const near = (off: number): V3 => at(long * 0.45 + Math.cos(w + off) * reach * 0.6, Math.sin(w + off) * reach * 0.6, reach * 0.08);
      tri(hub, near(-0.13), near(0.13));
      tri(near(-0.13), tip, near(0.13));
    }
  }
  for (const [pos, color] of [[green, seed % 2 ? 0x2c3d17 : 0x35431c], [brown, 0x5a4526]] as const) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    m.add(g, [0, 0, 0], [0, 0, 0], { color, rough: 0.7, metal: 0, blink: Blink.Sway });
  }
  return finish(m);
}

/** Broad evergreen oak with a dense crown. */
export function oak(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 812));
  const leaf: PartStyle = { color: [0x26331a, 0x2d391c, 0x222e18][seed % 3]!, rough: 0.8, metal: 0, blink: Blink.Sway };
  limbs(m, r, new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(r.range(-0.08, 0.08), 1, r.range(-0.08, 0.08)).normalize(), 2.7, 0.27, 3, { forks: 4, spread: 1.05, lift: 0.28, leaves: 0, leaf, keep: 0.94 });
  // Clumps of leaves make up the crown.
  const pos: number[] = [];
  for (let i = 0; i < 3000; i++) {
    const a = r.range(0, Math.PI * 2);
    const u = Math.sqrt(r.next());
    const top = 3.4 + 4.3 * Math.sqrt(Math.max(0, 1 - u * u * 0.92)) * (0.86 + 0.14 * Math.sin(a * 5 + seed));
    const y = r.chance(0.7) ? top - r.range(0, 0.9) : r.range(2.9, top);
    const [x, z] = [Math.cos(a) * u * 4.3, Math.sin(a) * u * 4.3];
    const s = r.range(0.12, 0.26);
    const k = (): number => r.range(-s, s);
    const c = [x + k(), y + k() * 0.7, z + k(), x + k(), y + k() * 0.7, z + k(), x + k(), y + k() * 0.7, z + k()];
    pos.push(...c, ...c.slice(0, 3), ...c.slice(6, 9), ...c.slice(3, 6));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  m.add(g, [0, 0, 0], [0, 0, 0], leaf);
  // Dark lumps inside keep the sky from showing through everywhere.
  for (let i = 0; i < 13; i++) {
    const a = i * 2.4;
    const u = Math.sqrt(i / 13);
    const lump = new THREE.IcosahedronGeometry(1, 1);
    const p = lump.getAttribute('position');
    for (let k = 0; k < p.count; k++) {
      const f = 0.8 + 0.4 * Math.abs(Math.sin(p.getX(k) * 7 + p.getY(k) * 5 + p.getZ(k) * 9 + i));
      p.setXYZ(k, p.getX(k) * f * 0.95, p.getY(k) * f * 0.5, p.getZ(k) * f * 0.95);
    }
    lump.computeVertexNormals();
    m.add(lump, [Math.cos(a) * u * 3, 3.5 + 3.1 * Math.sqrt(1 - u * u * 0.9), Math.sin(a) * u * 3], [0, 0, 0], { ...leaf, color: 0x1c2611 });
  }
  return finish(m);
}

const CONCRETE: PartStyle = { color: 0x77736a, rough: 0.92, metal: 0, blink: Skin.Concrete };

/** Three metres of blast wall, along x, with coils of wire on top. */
export function blastWall(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 813));
  for (let i = 0; i < 2; i++) {
    const x = i * 1.5 - 0.75;
    const lean = r.range(-0.012, 0.012);
    m.box([x, 1.8, 0], [1.46, 4.4, 0.3], CONCRETE, [lean, 0, 0], 0.03);
    m.box([x, 0.05, 0], [1.46, 0.6, 1.3], CONCRETE, undefined, 0.08);
  }
  const loops: V3[] = Array.from({ length: 25 }, (_, i) => [-1.5 + i / 8, 4.25 + Math.sin((i * Math.PI) / 2) * 0.26, Math.cos((i * Math.PI) / 2) * 0.26]);
  m.tube(loops, 0.012, { color: 0x8a8d8f, rough: 0.45, metal: 0.8 }, 3);
  return finish(m);
}

/** Three metres of floating barrier, along x. */
export function boom(): Template {
  const m = new ModelBuilder(true);
  for (const x of [-0.75, 0.75]) m.cyl([x, 0, 0], 0.34, 0.34, 1.36, 'x', { color: 0xa8431a, rough: 0.6, metal: 0 }, 12);
  m.cyl([0, 0, 0], 0.05, 0.05, 3, 'x', { color: 0x4a4d50, rough: 0.5, metal: 0.7 }, 6);
  return finish(m);
}

/** Steel railing along z. */
export function railing(hz: number, h: number): Template {
  const m = new ModelBuilder(true);
  const steel: PartStyle = { color: 0x5d6468, rough: 0.5, metal: 0.6 };
  for (const y of [0.12, h * 0.55, h]) m.cyl([0, y, 0], y === h ? 0.05 : 0.028, y === h ? 0.05 : 0.028, hz * 2, 'z', steel, 6);
  const n = Math.max(1, Math.round(hz));
  for (let i = 0; i <= n; i++) m.box([0, h / 2, -hz + (i * hz * 2) / n], [0.07, h, 0.07], steel, undefined, 0);
  const bars = Math.round((hz * 2) / 0.3);
  for (let i = 1; i < bars; i++) m.box([0, (h * 0.55 + 0.12) / 2, -hz + (i * hz * 2) / bars], [0.022, h * 0.55 - 0.12, 0.022], steel, undefined, 0);
  return finish(m);
}
