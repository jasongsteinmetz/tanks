// Packs the match server into one file and compresses the page's files beside themselves.
import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { build } from 'esbuild';

for (const [from, to] of [['server', 'server'], ['maker', 'maker'], ['landmarks', 'landmarks']]) await build({
  entryPoints: [`src/${from}/main.ts`], outfile: `dist/${to}.mjs`, bundle: true, platform: 'node', target: 'node24', format: 'esm', legalComments: 'none',
  // Vite is only loaded when developing.
  external: ['vite'],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
rmSync('dist/client', { recursive: true, force: true });
renameSync('dist/page', 'dist/client');
let before = 0;
let after = 0;
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const file = join(dir, name);
    if (statSync(file).isDirectory()) walk(file);
    else if (/\.(js|css|html|json|svg|txt)$/.test(name)) {
      const data = readFileSync(file);
      const small = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } });
      before += data.length;
      after += small.length;
      writeFileSync(`${file}.br`, small);
    }
  }
};
walk('dist/client');
console.log(`server ${(statSync('dist/server.mjs').size / 1024).toFixed(0)} KB, page ${(before / 1024).toFixed(0)} KB, compressed ${(after / 1024).toFixed(0)} KB`);
