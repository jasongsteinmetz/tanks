// Reads the measurements of an SVG facade, and fits it to a wall. Every sheet shows a small
// building in centimetres: a cornice, one or more storeys and the ground floor, a few bays wide.

export interface Sheet {
  /** Size of the picture in metres. */
  width: number;
  height: number;
  /** Bays side by side, or 0 for roofs and gables. */
  bays: number;
  cap: number;
  floors: number;
  floor: number;
  ground: number;
  /** Width of plain wall around the line between two bays. */
  pier: number;
  /** Colour the painted parts are drawn in. */
  paint: string | null;
}

export function readSheet(svg: string): Sheet {
  const head = /<svg[^>]*>/.exec(svg)?.[0] ?? '';
  const text = (name: string): string | null => new RegExp(`${name}="([^"]*)"`).exec(head)?.[1] ?? null;
  const cm = (name: string): number => Number(text(`data-${name}`) ?? 0) / 100;
  const box = (text('viewBox') ?? '').split(' ').map(Number);
  if (box.length !== 4 || !(box[2]! > 0) || !(box[3]! > 0)) throw new Error('A template needs a viewBox');
  return { width: box[2]! / 100, height: box[3]! / 100, bays: Number(text('data-bays') ?? 0), cap: cm('cap'), floors: Number(text('data-floors') ?? 0), floor: cm('floor'), ground: cm('ground'), pier: cm('pier'), paint: text('data-paint') };
}

/** Horizontal strip of a wall: where it is in metres above the ground, and in the picture from its top, 0 to 1. */
export interface Band {
  y0: number;
  y1: number;
  /** Picture at the lower and upper edge. */
  v0: number;
  v1: number;
  storey: number;
}

/** Height of the walls for a number of storeys at the drawn size. */
export const wallHeight = (s: Sheet, storeys: number): number => s.ground + (storeys - 1) * s.floor + s.cap;

/** Storeys that suit a wall best. */
export const storeysFor = (s: Sheet, height: number): number => Math.max(1, Math.round((height - s.cap - s.ground) / s.floor) + 1);

/** Stacks storeys up to the given height, stretching each a little so that whole ones fit. */
export function bands(s: Sheet, height: number, storeys: number): Band[] {
  const scale = height / wallHeight(s, storeys);
  const out: Band[] = [];
  const top = s.height;
  let y = 0;
  const add = (from: number, size: number, storey: number): void => {
    // Pictures run from the top down.
    out.push({ y0: y, y1: y + size * scale, v0: (from + size) / top, v1: from / top, storey });
    y += size * scale;
  };
  add(s.cap + s.floors * s.floor, s.ground, 0);
  for (let i = 1; i < storeys; i++) add(s.cap + (s.floors - 1 - ((i - 1) % s.floors)) * s.floor, s.floor, i);
  if (s.cap) add(0, s.cap, storeys);
  return out;
}

/** Part of the picture across a wall, counted in bays. Walls too narrow for a window show plain wall. */
export function across(s: Sheet, width: number, shift: number): { from: number; to: number; plain: boolean } {
  const bay = s.width / s.bays;
  const start = shift % s.bays;
  if (width < bay * 0.6) {
    const half = Math.min(width, s.pier) / bay / 2;
    return { from: start - half, to: start + half, plain: true };
  }
  return { from: start, to: start + Math.max(1, Math.round(width / bay)), plain: false };
}
