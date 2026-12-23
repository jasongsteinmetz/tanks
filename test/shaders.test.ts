import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

// Words that WebGPU's shader language keeps for itself. An attribute with such a name works
// in WebGL and breaks in WebGPU, where the thing it belongs to is not drawn at all.
const RESERVED = new Set(
  `alias break case const const_assert continue continuing default diagnostic discard else enable false fn for if let loop override requires return struct switch true var while
  NULL Self abstract active alignas alignof as asm asm_fragment async attribute auto await become cast catch class co_await co_return co_yield coherent column_major common compile compile_fragment concept const_cast consteval constexpr constinit crate debugger decltype delete demote demote_to_helper do dynamic_cast enum explicit export extends extern external fallthrough filter final finally friend from fxgroup get goto groupshared highp impl implements import inline instanceof interface layout lowp macro macro_rules match mediump meta mod module move mut mutable namespace new nil noexcept noinline nointerpolation non_coherent noncoherent noperspective null nullptr of operator package packoffset pass patch pixelfragment precise precision premerge priv protected pub public readonly ref regardless register reinterpret_cast require resource restrict self set shared sizeof smooth snorm static static_assert static_cast std subroutine super target template this thread_local throw trait try type typedef typeid typename typeof union unless unorm unsafe unsized use using varying virtual volatile wgsl where with writeonly yield`.split(/\s+/),
);

test('no shader input is named after a reserved word', () => {
  const bad: string[] = [];
  let seen = 0;
  for (const file of readdirSync('src/client/gfx')) {
    const text = readFileSync(`src/client/gfx/${file}`, 'utf8');
    const names = [...text.matchAll(/(?:attribute(?:<[^>]*>)?|setAttribute|setName)\(\s*'(\w+)'/g)].map((m) => m[1]!);
    // Attribute names are also passed around in lists.
    for (const list of text.matchAll(/\[((?:'\w+',\s*)+'\w+')\]/g)) names.push(...[...list[1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]!));
    seen += names.length;
    for (const n of names) if (RESERVED.has(n)) bad.push(`${file}: ${n}`);
  }
  assert.ok(seen > 40, 'the names were found');
  assert.deepEqual(bad, []);
});
