// Builds the game and puts it on the server: npm run deploy
// The first time, or after a change to deploy/setup.sh: npm run deploy -- --setup
// After a change to game.config.json, to switch only the addresses: npm run deploy -- --address
// Where to connect is kept out of the repository, in a file named .env.deploy:
//   TANKS_SSH=root@the-server
//   TANKS_KEY=~/.ssh/the-key          (optional)
//   TANKS_SSH_OPTIONS=-o Name=value   (optional)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';

const { address, also = [] } = JSON.parse(readFileSync('game.config.json', 'utf8'));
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
  const r = spawnSync('ssh', [...options, target, command], { input, stdio: [input === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit'] });
  if (r.status !== 0) {
    console.error(`The server refused or failed: ${command.slice(0, 120)}`);
    process.exit(1);
  }
};

if (process.argv.includes('--setup')) {
  console.log('Preparing the server');
  ssh(`bash -s -- ${[address, ...also].join(' ')}`, readFileSync('deploy/setup.sh', 'utf8').replaceAll('\r\n', '\n'));
}
if (process.argv.includes('--address')) {
  // Matches go on: only the web server in front of the game learns its new names.
  ssh(`bash -s -- ${[address, ...also].join(' ')}`, readFileSync('deploy/address.sh', 'utf8').replaceAll('\r\n', '\n'));
  process.exit(0);
}
console.log('Building');
for (const [file, ...args] of [['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'warn'], ['tools/build-server.mjs']]) execFileSync(process.execPath, [file, ...args], { stdio: 'inherit' });
const name = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`;
const pack = 'dist/release.tgz';
execFileSync('tar', ['-czf', pack, '-C', 'dist', 'server.mjs', 'maker.mjs', 'landmarks.mjs', 'client'], { stdio: 'inherit' });
console.log(`Sending ${(readFileSync(pack).length / 1024).toFixed(0)} KB`);
const dir = `/opt/tanks/releases/${name}`;
ssh(`set -e; mkdir -p ${dir}; tar -xzf - -C ${dir} --no-same-owner; chmod -R a+rX ${dir}`, readFileSync(pack));
rmSync(pack);
// Switch over, check, and go back by itself when the new release does not answer.
ssh(`set -e
cd /opt/tanks
old=$(readlink current || true)
ln -sfn releases/${name} next && mv -Tf next current
systemctl restart tanks
for i in $(seq 1 20); do
  sleep 0.5
  if curl -fsS -m 2 http://127.0.0.1:8080/healthz; then
    echo
    ls -1d releases/* | sort | head -n -4 | xargs -r rm -rf
    exit 0
  fi
done
echo "The new release does not answer. Going back." >&2
journalctl -u tanks -n 20 --no-pager >&2
if [ -n "$old" ]; then ln -sfn "$old" next && mv -Tf next current && systemctl restart tanks; fi
exit 1`);
console.log(`Running. Play at https://${address}`);
