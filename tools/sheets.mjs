// Collects the measurements of all template pictures into src/client/templates/sheets.json, so
// that buildings can be put up before their pictures are drawn. Run it after changing an SVG.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readSheet } from '../src/client/templates/sheet.ts';

const dir = 'src/client/templates/svg';
const lines = readdirSync(dir).filter((f) => f.endsWith('.svg')).sort().map((f) => `  ${JSON.stringify(f.slice(0, -4))}: ${JSON.stringify(readSheet(readFileSync(`${dir}/${f}`, 'utf8')))}`);
writeFileSync('src/client/templates/sheets.json', `{\n${lines.join(',\n')}\n}\n`);
console.log(`${lines.length} pictures`);
