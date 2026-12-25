// Finds famous buildings in a square with Wikidata, and the building on the map that belongs to each.

import { type Area, placeAt, projector } from '../mapdata/area.ts';
import { squareOn } from '../mapdata/make.ts';
import { metres } from '../client/templates/styles.ts';
import { LANDMARKS } from '../shared/landmarks.ts';
import { within } from './library.ts';

export interface Candidate {
  id: string;
  name: string;
  about: string;
  kinds: string;
  lat: number;
  lon: number;
  links: number;
  /** A column, an obelisk or another monument, and not a building. */
  monument?: true;
  year?: number;
  /** Height in metres as Wikidata has it. */
  tall?: number;
  /** Address of a photo, and of one from the air. */
  photo?: string;
  above?: string;
}

/** Things that have a place but no walls of their own to look at. */
const NOTHING = /\b(city|town|village|commune|municipality|county|district|neighbou?rhood|quarter|street|avenue|road|boulevard|square|park|garden|river|lake|hill|island|bridge|viaduct|tunnel|metro|subway|underground station|tram stop|event|festival|fair|massacre|attack|bombing|fire|conflagration|crash|accident|incident|protest|battle|company|business|enterprise|orchestra|team|club|organi[sz]ation|association|newspaper|award|discipline|competition|games|destroyed|demolished|former building|street gang|language|episode|film|album|painting)\b/i;
const THING = /\b(building|tower|skyscraper|church|cathedral|basilica|chapel|mosque|temple|synagogue|shrine|pagoda|palace|castle|fort|fortress|house|museum|theat(re|er)|opera|stadium|arena|amphitheatre|ballpark|monument|memorial|arch|obelisk|column|gate|statue|sculpture|lighthouse|library|station|hall|capitol|courthouse|hotel|ferris wheel|roller coaster|windmill|mausoleum|pyramid|ruins|archaeological site|monastery|abbey|university|observatory|structure|landmark|school|hospital|prison|mill|aquarium|fountain)\b/i;
/** Works of art belong to whoever made them for 70 years after the artist's death. */
const ART = /\b(sculpture|statue|public art|installation|artwork|work of art|art work|mural|fountain|relief)\b/i;

/** Stands on open ground, where the map data has no building that could be shown instead. */
const MONUMENT = /\b(monument|memorial|column|obelisk|statue|sculpture|triumphal arch|cenotaph|victory column|war memorial)\b/i;
const HOUSE = /\b(museum|church|cathedral|chapel|basilica|palace|castle|house|library|theat(re|er)|school|station|hotel|hall|cemetery|prison|temple|mosque|synagogue|mausoleum|skyscraper|office|ruins|archaeological site|cultural|protected|heritage)\b/i;
export const monument = (kinds: string): boolean => MONUMENT.test(kinds) && !HOUSE.test(kinds);
/** So many languages of Wikipedia write about a building that is worth a look, and about a monument. */
const KNOWN = [4, 2] as const;

/** Why a place cannot be shown, whatever anybody thinks of it. */
export function barred(kinds: string, about: string, year: number | undefined, died: number | undefined, ended: boolean, now = new Date().getFullYear()): string | null {
  if (ended) return 'gone';
  if (ART.test(kinds) || /\b(sculpture|statue|public art|installation)\b/i.test(about)) {
    // The dates of old columns are often those of a repair. Claude knows better, and is asked about the artist too.
    const old = /\b(column|obelisk|triumphal arch)\b/i.test(kinds) ? 120 : 140;
    if (died !== undefined ? died > now - 71 : !(year !== undefined && year < now - old)) return 'art that may still be protected';
  }
  if (NOTHING.test(kinds) && !THING.test(kinds)) return 'not a building';
  return THING.test(kinds) || THING.test(about) ? null : 'not a building';
}

const QUERY = (lat: number, lon: number, km: number): string => `SELECT ?i ?n ?d (SAMPLE(?at) AS ?c) ?links (MIN(?y) AS ?year) (MAX(?h) AS ?tall) (SAMPLE(?p) AS ?photo) (SAMPLE(?a) AS ?above) (SAMPLE(?e) AS ?ended) (MAX(?dead) AS ?died) (GROUP_CONCAT(DISTINCT ?kn;separator="; ") AS ?kinds) WHERE {
  SERVICE wikibase:around { ?i wdt:P625 ?at. bd:serviceParam wikibase:center "Point(${lon.toFixed(5)} ${lat.toFixed(5)})"^^geo:wktLiteral; wikibase:radius "${km.toFixed(2)}". }
  ?i wikibase:sitelinks ?links. FILTER(?links >= ${KNOWN[1]})
  OPTIONAL { ?i rdfs:label ?en. FILTER(LANG(?en) = "en") } OPTIONAL { ?i rdfs:label ?mul. FILTER(LANG(?mul) = "mul") } OPTIONAL { ?i wdt:P1705 ?own }
  BIND(STR(COALESCE(?en, ?mul, ?own)) AS ?n) FILTER(BOUND(?n))
  OPTIONAL { ?i schema:description ?d. FILTER(LANG(?d) = "en") }
  OPTIONAL { ?i wdt:P31 ?k. ?k rdfs:label ?kn. FILTER(LANG(?kn) = "en") }
  OPTIONAL { ?i wdt:P571 ?y } OPTIONAL { ?i wdt:P18 ?p } OPTIONAL { ?i wdt:P8592 ?a } OPTIONAL { ?i wdt:P576 ?e } OPTIONAL { ?i wdt:P170/wdt:P570 ?dead }
  OPTIONAL { ?i p:P2048/psn:P2048/wikibase:quantityAmount ?h }
} GROUP BY ?i ?n ?d ?links ORDER BY DESC(?links) LIMIT 250`;

/** Whoever asks Wikimedia has to say what program it is. */
export const AGENT = { 'user-agent': 'tank-map-tool/1.0' };

/** Best known first. Without an answer from Wikidata this fails. */
export async function famous(lat: number, lon: number, half: number, turn = 0): Promise<Candidate[]> {
  const ask = (): Promise<Response> => fetch('https://query.wikidata.org/sparql', {
    method: 'POST', headers: { ...AGENT, accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query: QUERY(lat, lon, (half * Math.SQRT2) / 1000) }), signal: AbortSignal.timeout(25_000),
  });
  let r = await ask();
  // It is busy at times, and well again a moment later.
  if (r.status >= 500) r = await new Promise((next) => setTimeout(next, 2000)).then(ask);
  if (!r.ok) throw new Error(`Wikidata answered ${r.status}`);
  const rows = ((await r.json()) as { results: { bindings: Record<string, { value: string }>[] } }).results.bindings;
  return rows.flatMap((b) => {
    const text = (k: string): string => b[k]?.value ?? '';
    const year = (k: string): number | undefined => (/^-?\d{4}/.test(text(k)) ? Number(/^-?\d{4}/.exec(text(k))![0]) : undefined);
    const at = /Point\((\S+) (\S+)\)/.exec(text('c'));
    if (!at) return [];
    const p = { lat: Number(at[2]), lon: Number(at[1]) };
    const stands = monument(text('kinds'));
    // The building itself may lie a little beside the point, so its place is looked at later.
    if (Number(text('links')) < KNOWN[stands ? 1 : 0] || !within(p, lat, lon, half + 100, turn) || barred(text('kinds'), text('d'), year('year'), year('died'), !!b.ended)) return [];
    const [born, tall] = [year('year'), Number(text('tall'))];
    return [{
      id: text('i').split('/').at(-1)!, name: text('n'), about: text('d'), kinds: text('kinds'), ...p, links: Number(text('links')), ...(stands && { monument: true as const }),
      ...(born !== undefined && { year: born }), ...(tall > 0 && { tall }), ...(b.photo && { photo: b.photo.value }), ...(b.above && { above: b.above.value }),
    }];
  });
}

export interface Site {
  /** Where the middle of the model will be, and the angle of its axes in 1/1024 with north at the top. */
  lat: number;
  lon: number;
  yaw: number;
  osm?: string;
  /** Outline of the building in the axes of the model. */
  outline?: [number, number][];
  tall?: number;
  /** Has been modelled by hand. */
  done: boolean;
}

const size = (o: readonly (readonly [number, number])[]): number => Math.abs(o.reduce((s, p, i) => s + p[0] * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * p[1], 0) / 2);
const holds = (o: readonly (readonly [number, number])[], x: number, z: number): boolean => o.reduce((is, a, i) => {
  const b = o[(i + 1) % o.length]!;
  return a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0] ? !is : is;
}, false);
const words = (t: string): string[] => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !/^(the|and|tower|building|church|center|centre|house|hotel|museum|hall|saint)$/.test(w));

/** The building that belongs to a famous place: the largest around its point, or one with its name close by. */
export function siteOf(c: Candidate, area: Area): Site {
  const [x, z] = projector(area.lat, area.lon)([c.lon, c.lat]);
  const own = words(c.name);
  // Only a small building can be a monument itself. A museum beside it is not.
  const best = area.buildings.filter((b) => !c.monument || size(b.outline) < 900 || holds(b.outline, x, z)).map((b) => {
    const near = Math.min(...b.outline.map((p) => Math.hypot(p[0] - x, p[1] - z)));
    const on = holds(b.outline, x, z);
    const said = words(b.tags.name ?? '');
    const shared = own.filter((w) => said.includes(w)).length;
    // A name with many more words belongs to a part of something, such as one college of a university.
    const same = shared > 0 && shared / own.length >= 0.6 && shared / said.length >= 0.5;
    const high = metres(b.tags.height);
    const fits = !c.tall || !high ? 0 : high / c.tall > 0.75 && high / c.tall < 1.3 ? 1 : high / c.tall < 0.4 ? -0.8 : 0;
    const cars = /parking|garage/i.test(`${b.tags.building ?? ''} ${b.tags.amenity ?? ''} ${b.tags.name ?? ''}`) ? -2 : 0;
    return { b, on, worth: (on ? 1 : 0) + cars + (near < 80 || on ? fits : 0) + (same && near < 150 ? 2 : 0) + (near < 12 ? 0.3 : 0) + Math.min(0.5, size(b.outline) / 40_000) };
  }).filter((e) => e.worth >= 1).sort((p, q) => q.worth - p.worth)[0]?.b;
  if (!best) {
    // A monument in a square lines up with the large building beside it.
    const beside = c.monument ? area.buildings.filter((b) => size(b.outline) > 400).map((b) => ({ b, near: Math.min(...b.outline.map((p) => Math.hypot(p[0] - x, p[1] - z))) })).filter((e) => e.near < 200)
      .sort((p, q) => size(q.b.outline) / (q.near + 30) - size(p.b.outline) / (p.near + 30))[0]?.b : undefined;
    return { lat: c.lat, lon: c.lon, yaw: beside ? squareOn(beside.outline) : 0, done: false };
  }
  const yaw = squareOn(best.outline);
  const [s, k] = [Math.sin(yaw / 1024), Math.cos(yaw / 1024)];
  const flat = best.outline.map(([a, b]): [number, number] => [a * k - b * s, a * s + b * k]);
  const [xs, zs] = [flat.map((p) => p[0]), flat.map((p) => p[1])];
  const [mx, mz] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const tall = metres(best.tags.height);
  return {
    ...placeAt(area.lat, area.lon, mx * k + mz * s, -mx * s + mz * k), yaw, ...(best.osm && { osm: best.osm }),
    outline: flat.map(([a, b]): [number, number] => [Math.round((a - mx) * 10) / 10, Math.round((b - mz) * 10) / 10]), ...(tall && { tall }), done: !!LANDMARKS[best.osm ?? ''],
  };
}
