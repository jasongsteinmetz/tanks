// Puts the landing page in site/ on the server: npm run deploy:site
// It connects the same way as tools/deploy.mjs, with the file .env.deploy, and does not touch the game.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const { site } = JSON.parse(readFileSync('game.config.json', 'utf8'));
if (existsSync('.env.deploy')) process.loadEnvFile('.env.deploy');
const target = process.env.TANKS_SSH;
if (!target) {
  console.error('Create the file .env.deploy with a line TANKS_SSH=user@server. See the README.');
  process.exit(1);
}
const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];
if (process.env.TANKS_KEY) options.push('-i', process.env.TANKS_KEY.replace(/^~/, homedir()), '-o', 'IdentitiesOnly=yes');
if (process.env.TANKS_SSH_OPTIONS) options.push(...process.env.TANKS_SSH_OPTIONS.split(/\s+/).filter(Boolean));
const ssh = (command, input) => {
  const r = spawnSync('ssh', [...options, target, command], { input, stdio: ['pipe', 'inherit', 'inherit'] });
  if (r.status !== 0) {
    console.error(`The server refused or failed: ${command.slice(0, 120)}`);
    process.exit(1);
  }
};

const name = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
const dir = `/srv/${site}/releases/${name}`;
const pack = execFileSync('tar', ['-czf', '-', '-C', 'site', '.'], { maxBuffer: 2 ** 26 });
console.log(`Sending ${(pack.length / 1024).toFixed(0)} KB`);
ssh(`set -e; mkdir -p ${dir}; tar -xzf - -C ${dir} --no-same-owner; chmod -R a+rX /srv/${site}`, pack);
ssh(`bash -s -- ${site} ${name}`, readFileSync('deploy/site.sh', 'utf8').replaceAll('\r\n', '\n'));
console.log(`Done. See https://www.${site}`);
