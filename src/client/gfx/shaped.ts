// Draws a landmark from the library, whose model is plain data.

import * as THREE from 'three/webgpu';
import type { MarkData } from '../../shared/place.ts';
import { build } from '../../shared/shapes.ts';
import type { ShellBuilder } from '../templates/shell.ts';
import { ModelBuilder } from './geo.ts';
import type { Template } from './pieces.ts';

type V3 = readonly [number, number, number];

/** Lays the surfaces with pictures on the map, where `to` leads, and returns the rest as a model. */
export function shaped(mark: MarkData, b: ShellBuilder, to: (p: V3) => V3): Template {
  const model = mark.model!;
  const m = new ModelBuilder(true);
  b.begin(to([0, 0, 0]), mark.key, 'church-windows');
  for (const [name, { at, normals }] of build(model).seen) {
    const paint = model.paints[name]!;
    if (typeof paint === 'string') {
      const p = (i: number): V3 => to([at[i]!, at[i + 1]!, at[i + 2]!]);
      for (let i = 0; i < at.length; i += 9) b.laid([p(i), p(i + 3), p(i + 6)], paint);
      continue;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    m.add(g, [0, 0, 0], [0, 0, 0], { color: Number.parseInt(paint.color.slice(1), 16), rough: paint.rough ?? 0.8, metal: paint.metal ?? 0 });
  }
  // Foundations reach into the ground, since real ground is never quite level.
  for (const [x, z, hx, hz] of mark.foot ?? []) m.box([x! / 10, -2.02, z! / 10], [hx! / 5, 4, hz! / 5], { color: 0x7d7a73, rough: 0.95, metal: 0 }, undefined, 0);
  return { geometry: m.build(), loose: false };
}
