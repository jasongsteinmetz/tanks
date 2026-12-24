// The private page that makes maps of real places.
//   node tools/maker.mjs           shows its address with the code that opens it. Keep it to yourself.
//   node tools/maker.mjs --owner   shows the owner's address, which can also delete maps. Never share it
//   node tools/maker.mjs --on      switches the map maker on, once the game is deployed
//   node tools/maker.mjs --off     switches it off again. The maps and the record stay.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const { address } = JSON.parse(readFileSync('game.config.json', 'utf8'));
if (existsSync('.env.deploy')) process.loadEnvFile('.env.deploy');
const target = process.env.TANKS_SSH;
if (!target) throw new Error('Create the file .env.deploy with a line TANKS_SSH=user@server. See the README.');
const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];
if (process.env.TANKS_KEY) options.push('-i', process.env.TANKS_KEY.replace(/^~/, homedir()), '-o', 'IdentitiesOnly=yes');
if (process.env.TANKS_SSH_OPTIONS) options.push(...process.env.TANKS_SSH_OPTIONS.split(/\s+/).filter(Boolean));
const ssh = (command, input = '') => {
  const r = spawnSync('ssh', [...options, target, command], { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] });
  if (r.status !== 0) process.exit(1);
  return r.stdout.trim();
};

if (process.argv.includes('--on')) {
  ssh('bash -s', readFileSync('deploy/maker.sh', 'utf8').replaceAll('\r\n', '\n'));
  console.log('The map maker is on. For its address: node tools/maker.mjs');
} else if (process.argv.includes('--off')) {
  ssh('rm -f /etc/systemd/system/tanks.service.d/maker.conf && systemctl daemon-reload && systemctl restart tanks');
  console.log('The map maker is off.');
} else console.log(`https://${address}/maker#${ssh(process.argv.includes('--owner') ? 'cat /etc/tanks/maker-owner' : 'cat /etc/tanks/maker-code')}`);
