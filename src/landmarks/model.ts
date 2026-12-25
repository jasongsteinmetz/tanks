// Asks Claude which famous buildings deserve a model of their own, and to build them. A model is plain
// data (src/shared/shapes.ts). It is checked, drawn and shown to Claude again next to a photo.

import Anthropic, { APIError } from '@anthropic-ai/sdk';
import { build, mistakes, type Model } from '../shared/shapes.ts';
import { sheet } from './draw.ts';
import { AGENT, type Candidate, type Site } from './find.ts';
import type { Verdict } from './library.ts';
import { PICTURES } from './paints.ts';
import { type Firm, solids } from './solids.ts';

const MODEL = 'claude-opus-5-6';
/** Dollars for a million tokens: fresh input, kept for five minutes, read again, output. */
const PRICE = { input: 4, write: 5, read: 0.2, output: 20 };
type Beta = Anthropic.Beta.Messages.BetaMessage;
type Param = Anthropic.Beta.Messages.BetaMessageParam;
type Block = Anthropic.Beta.Messages.BetaContentBlockParam;

const costOf = ({ usage: u }: Beta): number =>
  (u.input_tokens * PRICE.input + (u.cache_creation_input_tokens ?? 0) * PRICE.write + (u.cache_read_input_tokens ?? 0) * PRICE.read + u.output_tokens * PRICE.output) / 1e6;
const said = (m: Beta): string => m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');

/** The service is out of reach or busy, which says nothing about the landmark. */
export function passing(e: unknown): boolean {
  return e instanceof APIError && (e.status === undefined || e.status === 429 || e.status >= 500);
}

/** The account has no money left for this, so nothing else should be tried for a while. */
export function broke(e: unknown): boolean {
  return e instanceof APIError && (e.status === 402 || /credit balance|billing|spend(ing)? limit|usage limit/i.test(e.message));
}

const CHOICE = `You help a tank game that lets players drive through real places. Buildings on its maps are plain blocks with facade pictures. A few famous ones per map get a detailed model of their own, which costs money, so only those that are worth it.

Score each candidate from 0 to 10: how much would a player who drives past look for this building and recognize its outside?
- 9 to 10: known around the world by its shape, such as the Eiffel Tower or the Colosseum.
- 6 to 8: a landmark of its city or country with an outside of its own, such as a state capitol, a cathedral, an old city hall, a stadium that everybody there knows, or a tall column, obelisk or grand monument in the middle of a main square.
- 1 to 5: ordinary to look at, whatever happened inside: usual office towers, museums in plain buildings, most hotels and schools.
- 0: not a building or monument standing there today, not visible from the street, only a foundation or low ruins, a bridge, a street, a square, a park, or part of or the same as another candidate that you score higher.
- Also 0: sculptures, statues and other works of art, unless the artist certainly died more than 70 years ago.

Answer for every candidate, in the order given.`;

export async function choose(list: readonly Candidate[], place: string, client: Anthropic): Promise<{ verdicts: Record<string, Verdict>; usd: number }> {
  const text = { type: 'string' } as const;
  const r = await client.beta.messages.create({
    model: MODEL, max_tokens: 8000, system: CHOICE, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: {
      effort: 'low',
      format: { type: 'json_schema', schema: { type: 'object', additionalProperties: false, required: ['scores'], properties: { scores: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'score', 'why'], properties: { id: text, score: { type: 'integer' }, why: { type: 'string', description: 'at most ten words' } } } } } } },
    },
    messages: [{ role: 'user', content: `Around ${place}:\n${list.map((c) => JSON.stringify({ id: c.id, name: c.name, about: c.about, kinds: c.kinds, year: c.year, height: c.tall, wikipedias: c.links })).join('\n')}` }],
  });
  const usd = costOf(r);
  if (r.stop_reason !== 'end_turn') throw Object.assign(new Error(`No choice (${r.stop_reason})`), { usd });
  const { scores } = JSON.parse(said(r)) as { scores: { id: string; score: number; why: string }[] };
  return { usd, verdicts: Object.fromEntries(list.flatMap((c) => scores.filter((s) => s.id === c.id).slice(0, 1).map((s) => [c.id, { name: c.name, score: Math.max(0, Math.min(10, Number(s.score) || 0)), why: String(s.why).slice(0, 120) }]))) };
}

const GUIDE = `You build detailed 3D models of famous buildings for a tank game that plays in real places. Players drive around the building at street level and look up at it, so its outline, proportions, main openings and colours must be right, and the parts near the ground need the most detail. A model is JSON: simple solids in groups. A program checks it, draws it, and shows you the pictures.

# Axes
Metres. y is up and y = 0 is the ground. x points right and z points towards somebody who stands in front of the +z side. Turning by a positive angle turns z towards x. The middle of the building is x = 0, z = 0. The task says which way the axes look in the real world and what outline the map has.

# Form
{"paints": {"stone": "wall-limestone", "iron": {"color": "#6b5644", "rough": 0.6, "metal": 0.3}}, "groups": {"main": [parts], "window": [parts]}}
"main" is what gets drawn. Other groups are drawn where a part uses them. A paint is a colour, or the name of a picture that tiles over the surface at its real size:
${Object.keys(PICTURES).join(', ')}.
Prefer pictures for large walls and roofs, and colours for trim, metal, glass and doors.

# Parts
Each part has exactly one of these, and "paint":
- "box": [width, height, depth]. It stands on its "at", which is the middle of its bottom.
- "round": [[radius, y], ...] turned about the y axis, from bottom to top: columns, drums, spires, domes, balusters. "sides" (default 24; use 6 to 12 for small things, 4 or 8 for square and eight-sided spires; corners of a 4-sided one point along x and z, so turn it by 45). "hollow": true makes a ring from a closed outline, such as a round wall or a stand of seats: [[20,0],[24,0],[24,10],[20,10]]. "squash": [x, z] makes it oval.
- "dome": [radius, height].
- "prism": [[x, z], ...] an outline seen from above, standing up to "h". "top": 0 makes a pyramid, a number scales the top, and a list of as many corners is the outline at the top, for hipped and gabled roofs (two corners may coincide).
- "wall": [[x, y], ...] an outline seen from the front, "thick" metres deep around z = 0, for gables, arches, pediments and tracery. "openings": [{"at": [x, y of its foot], "size": [w, h], "top": "flat" | "round" | "pointed", "row": {"n": 5, "step": [3, 0]}}] are cut right through. They must lie inside the outline and not touch each other or its edge, so a door begins at y = 0.05. Put a thin dark box behind openings that should look like windows or deep doors.
- "beam": [[x, y, z], ...] a bar along points, "size": thickness or [width, height], "sides": 4 or more.
- "lattice": [[y, x, z, width, depth], ...] a four-sided open truss through square rings from bottom to top. "bar" is the thickness of its corner posts, "bays" the number of crosses between two rings.
- "use": "name of a group". "scale": number or [x, y, z].
Corners of prisms and walls may be arcs: {"arc": [middle x, middle y, radius x, radius y, first angle, last angle]}, in degrees counter-clockwise from the right.

Every part may have:
- "at": [x, y, z], "turn": degrees about y, "tilt": [about x, about z] in degrees, done before the turn.
- "row": {"n": 7, "step": [4, 0, 0]}, or a list of such rows for a grid. The first copy stands at "at".
- "ring": {"n": 12} copies around the y axis of its group. Give "at" a z equal to the radius, since copy 0 looks along +z. "from" and "to" limit the angles in degrees, both ends included. With "rx" and "rz", copies stand evenly on an oval of that size and look outwards, and "at" is then relative to that spot, with z outwards.
- "mirror": "x" (also a copy with x negated), "z" or "xz" (all four).
- "solid": false for what should not stop tanks or shells: railings, flags, cables, thin trim. Everything else stops them, where it stands on the ground.
- "note": a few words for yourself.

# What makes a good model
- Real measurements. Use what you know about this building: its overall size, storeys, number of bays, columns and arches. The outline on the map is reliable for length and width.
- Build walls as solid boxes or prisms, and add depth on them: plinth, pilasters, cornices, window frames with dark glass set 0.1 to 0.3 m in front of or behind the wall, doors, steps. Flat faces must not lie in the same plane as others, or they flicker: let one stand out by at least 0.05 m.
- Repeat with groups, rows, rings and mirrors. A window group used 60 times costs you one line.
- Nothing floats, nothing is missing at the back. All sides can be seen.
- Where people can walk or drive through below, leave it open: gaps higher than 3.2 m stay free for tanks.
- At most 60,000 triangles, and good models have 8,000 to 45,000. A box has 12, a round thing 2 x sides x steps, a wall with 5 round openings about 300, a lattice 192 per bay. Things used hundreds of times must be simple.
- Leave out people, cars, trees, streets, neighbouring buildings, writing and logos.

# Answers
Answer with one JSON object and no other text. The first answer is the whole model. Later answers contain only what changes: {"paints": {...}, "groups": {...}} where each group you give replaces the old one entirely, and null removes one. When the model is good, answer {"done": true}.`;

interface Outcome {
  model: Model;
  firm: Firm;
  looks: number;
}

export interface Worked extends Outcome {
  usd: number;
  notes: string[];
}

/** Dollars after which a model is taken as it is. */
const ENOUGH = 2;
const LOOKS = 2;

const compass = (x: number, z: number): string => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round((((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360) / 45) % 8]!;

/** A photo from Wikimedia for Claude to look at. It is read once and kept nowhere. */
async function photo(address: string): Promise<Block | null> {
  const name = decodeURIComponent(address.split('/').at(-1)!).replace(/_/g, ' ');
  if (!/\.(jpe?g|png|webp)$/i.test(name)) return null;
  const q = new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', titles: `File:${name}`, prop: 'imageinfo', iiprop: 'url', iiurlwidth: '960' });
  const r = await fetch(`https://commons.wikimedia.org/w/api.php?${q}`, { headers: AGENT, signal: AbortSignal.timeout(15_000) }).then((a) => a.json() as Promise<{ query?: { pages?: { imageinfo?: { thumburl?: string }[] }[] } }>).catch(() => null);
  const url = r?.query?.pages?.[0]?.imageinfo?.[0]?.thumburl;
  if (!url) return null;
  const picture = await fetch(url, { headers: AGENT, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  const type = picture?.headers.get('content-type')?.split(';')[0];
  if (!picture?.ok || (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp')) return null;
  const data = Buffer.from(await picture.arrayBuffer());
  return data.length < 3_000_000 ? { type: 'image', source: { type: 'base64', media_type: type, data: data.toString('base64') } } : null;
}

function task(c: Candidate, s: Site): string {
  const [sin, cos] = [Math.sin(s.yaw / 1024), Math.cos(s.yaw / 1024)];
  const lines = [
    `Build ${c.name}: ${c.about || c.kinds}.`,
    `It stands at ${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}.${c.year === undefined ? '' : ` Built from ${c.year}.`} Kinds: ${c.kinds}.`,
    `Axes: +z looks ${compass(sin, cos)} (${Math.round(((Math.atan2(sin, -cos) * 180) / Math.PI + 360) % 360)} degrees on the compass), +x looks ${compass(cos, -sin)}.`,
  ];
  if (c.tall) lines.push(`Height according to Wikidata: ${Math.round(c.tall * 10) / 10} m.`);
  if (s.outline) lines.push(`Its outline on the map, [x, z] in metres: ${JSON.stringify(s.outline)}.${s.tall ? ` The map gives a height of ${Math.round(s.tall * 10) / 10} m, which may leave out towers.` : ''} If you know that the building is only a part of this outline, or larger, trust what you know.`);
  else lines.push('The map has no outline of it. Its middle is the given point. Turn it so that it stands on these axes as it does in reality.');
  return lines.join('\n');
}

/** Cuts the JSON out of an answer. */
export function parse(answer: string): Record<string, unknown> {
  const [a, b] = [answer.indexOf('{'), answer.lastIndexOf('}')];
  if (a < 0 || b < a) throw new Error('There was no JSON in the answer');
  return JSON.parse(answer.slice(a, b + 1)) as Record<string, unknown>;
}

const apply = (old: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> => {
  const join = (a: unknown, b: unknown): Record<string, unknown> => Object.fromEntries(Object.entries({ ...(a as object), ...(b as object) }).filter(([, v]) => v !== null));
  return { paints: join(old.paints, next.paints), groups: join(old.groups, next.groups) };
};

/** Notes that only the program needs are left out of the game. */
const tidy = (m: Model): Model => JSON.parse(JSON.stringify(m, (k, v: unknown) => (k === 'note' ? undefined : v))) as Model;

/**
 * Builds one landmark. `keep` gets every version that works, so that nothing is lost when a later step
 * fails. It never costs more than `most` dollars. An error carries what was spent in `usd`.
 */
export async function make(c: Candidate, s: Site, client: Anthropic, say: (step: string) => void, keep: (o: Outcome, usd: number) => Promise<void>, most = Infinity): Promise<Worked> {
  let usd = 0;
  const notes: string[] = [];
  say('photos');
  const pictures = (await Promise.all([c.photo, c.above].map((p) => (p ? photo(p) : null)))).filter((p) => p !== null);
  notes.push(`${pictures.length} photos`);
  const first: Block[] = [
    ...pictures,
    { type: 'text', text: `${task(c, s)}\n${pictures.length ? 'The photos show the real building. They may be cropped or show only one side.' : 'There is no photo, so rely on what you know.'}` },
  ];
  const talk: Param[] = [{ role: 'user', content: first }];
  const known = new Set(Object.keys(PICTURES));
  let good: Outcome | null = null;
  const ask = async (): Promise<string> => {
    // Everything so far is kept for the next question, which makes it 20 times cheaper to read again.
    const messages = talk.map((m, i): Param => (i < talk.length - 1 ? m : { role: 'user', content: (m.content as Block[]).map((b, k, l) => (k === l.length - 1 ? { ...b, cache_control: { type: 'ephemeral' } } as Block : b)) }));
    // The answer gets as much room as the money that is left can pay for, after what the question itself costs.
    const room = Math.min(64_000, Math.floor(((most - usd - (good ? 0.25 : 0.05)) * 1e6) / PRICE.output));
    if (room < 6000) throw new Error('There is no money left for another answer');
    const r = await client.beta.messages.stream({
      model: MODEL, max_tokens: room, system: [{ type: 'text', text: GUIDE, cache_control: { type: 'ephemeral' } }],
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', output_config: { effort: 'medium' }, messages,
    }).finalMessage();
    usd += costOf(r);
    notes.push(`${r.usage.output_tokens} tokens`);
    if (r.stop_reason !== 'end_turn') throw new Error(`The answer ended early (${r.stop_reason})`);
    talk.push({ role: 'assistant', content: r.content as Block[] });
    return said(r);
  };
  let looks = 0;
  try {
    let draft: Record<string, unknown> = {};
    for (let slips = 0; ;) {
      say(good ? 'improve' : 'model');
      const answer = await ask();
      let bad: string[];
      try {
        const next = parse(answer);
        if (next.done && good) break;
        const merged = apply(draft, next);
        bad = mistakes(merged, known);
        draft = merged;
      } catch (e) {
        bad = [(e as Error).message];
      }
      if (bad.length) {
        if (++slips > 2 || usd > ENOUGH) {
          if (good) break;
          throw new Error(`Still mistakes: ${bad.slice(0, 3).join('; ')}`);
        }
        notes.push(`${bad.length} mistakes such as ${bad[0]!.slice(0, 100)}`);
        talk.push({ role: 'user', content: [{ type: 'text', text: `The program cannot draw this yet:\n${bad.join('\n')}\nAnswer with corrected paints and groups only.` }] });
        continue;
      }
      const model = tidy(draft as unknown as Model);
      const firm = solids(model);
      good = { model, firm, looks };
      await keep(good, usd);
      if (looks >= LOOKS || usd > ENOUGH) break;
      looks++;
      const [w, d] = size(model);
      talk.push({
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: sheet(model).toString('base64') } },
          { type: 'text', text: `This is your model: from the front (+z), from the right (+x), from the front left above, and as a tank driver sees it. The small red thing is a tank, 3.4 m wide and 6.8 m long. It measures ${w} m along x, ${d} m along z and ${firm.height} m in height, with ${build(model).triangles} triangles. Pictures are shown here as one colour.\nCompare it with the photos and with what you know. Look for wrong proportions, missing or floating parts, sides that are too plain, and colours that are off. Answer with the paints and groups that you change, or {"done": true} if a player would recognize it at once and nothing looks wrong.` },
        ],
      });
    }
  } catch (e) {
    // What works already is worth keeping.
    if (!good || broke(e)) throw Object.assign(e as Error, { usd, notes, good });
    notes.push(`stopped early: ${(e as Error).message.slice(0, 120)}`);
  }
  return { ...good!, looks, usd, notes };
}

function size(model: Model): [number, number] {
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { at } of build(model).seen.values()) for (let i = 0; i < at.length; i += 3) {
    [x0, x1] = [Math.min(x0, at[i]!), Math.max(x1, at[i]!)];
    [z0, z1] = [Math.min(z0, at[i + 2]!), Math.max(z1, at[i + 2]!)];
  }
  return [Math.round(x1 - x0), Math.round(z1 - z0)];
}
