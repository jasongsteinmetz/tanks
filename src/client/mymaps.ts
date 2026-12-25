// The made maps that this browser knows: those that were opened here, and those that the map maker lists.
// Nobody else can see the list.

export interface Mine {
  id: string;
  place: string;
}

const KEY = 'tanks.maps';
const MOST = 60;

/** The number of a map in what somebody typed or pasted: the number alone, or a link with it. */
export function idIn(text: string): string | null {
  const t = text.trim();
  return /[?&]made=([a-z0-9]{4,20})\b/i.exec(t)?.[1]?.toLowerCase() ?? /^[a-z0-9]{4,20}$/i.exec(t)?.[0].toLowerCase() ?? null;
}

export function mine(): Mine[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? (list as Mine[]).filter((m) => typeof m?.place === 'string' && idIn(String(m.id)) === m.id).slice(0, MOST) : [];
  } catch {
    return [];
  }
}

function save(list: Mine[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MOST)));
  } catch {
    // Private windows may refuse storage.
  }
}

/** Puts a map at the top of the list. */
export const remember = (m: Mine): void => save([m, ...mine().filter((o) => o.id !== m.id)]);
export const forget = (id: string): void => save(mine().filter((o) => o.id !== id));

/** What the map maker remembers of a request. */
export interface Made {
  id?: string;
  place?: string;
  ok?: boolean;
  gone?: boolean;
}

/** Adds the maps of the map maker below those that were opened here, and drops the deleted ones. */
export function merge(made: readonly Made[]): void {
  const old = mine().filter((m) => !made.some((e) => e.gone && e.id === m.id));
  const seen = new Set(old.map((m) => m.id));
  const add: Mine[] = [];
  for (const { id, place, ok, gone } of made) {
    if (!ok || gone || !id || !place || seen.has(id)) continue;
    seen.add(id);
    add.push({ id, place });
  }
  save([...old, ...add]);
}

const CODE = 'maker.code';

/** Whether this browser knows the code of the map maker. Its own page keeps it in the same place. */
export function hasCode(): boolean {
  try {
    return !!localStorage.getItem(CODE);
  } catch {
    return false;
  }
}

/** Asks the map maker for its maps. Returns what went wrong, or nothing. */
export async function gather(code?: string): Promise<string> {
  try {
    const r = await fetch('./api/maker', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code ?? localStorage.getItem(CODE) ?? '', t: 'record' }) });
    const s = (await r.json()) as { last?: Made[]; error?: string };
    if (!r.ok || !s.last) return s.error ?? 'The map maker did not answer.';
    if (code) localStorage.setItem(CODE, code);
    merge(s.last);
    return '';
  } catch {
    return 'The map maker cannot be reached right now.';
  }
}
