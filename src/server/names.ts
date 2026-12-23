// Player names: short, printable and not offensive.

const BAD = ['fuck', 'shit', 'cunt', 'bitch', 'nigg', 'fagg', 'rape', 'nazi', 'hitler', 'whore', 'slut', 'dick', 'cock', 'pussy', 'penis', 'porn', 'asshole', 'retard'];
const SWAPS: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
export const MAX_NAME = 14;

export function cleanName(raw: unknown): string {
  const name = String(raw ?? '').normalize('NFKC').replace(/[^\p{L}\p{N} _.\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME).trim();
  if (!name) return 'Gunner';
  const plain = [...name.toLowerCase()].map((c) => SWAPS[c] ?? c).join('').replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');
  return BAD.some((w) => plain.includes(w.replace(/(.)\1+/g, '$1'))) ? 'Gunner' : name;
}
