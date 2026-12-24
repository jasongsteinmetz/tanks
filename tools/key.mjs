// Saves the Claude API key for the map maker on the server. Run it yourself, in your own terminal:
//   node tools/key.mjs            asks for the key without showing it, tries it out, and saves it
//   node tools/key.mjs --check    says if a key is there, without showing it
//   node tools/key.mjs --remove   deletes it from the server
// The key goes from the keyboard to Anthropic (one free question: which models are there?) and through
// SSH to the server. It is never printed, written to this computer, or put into a command line.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const env = fileURLToPath(new URL('../.env.deploy', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);
const target = process.env.TANKS_SSH;
if (!target) stop('Create the file .env.deploy with a line TANKS_SSH=user@server. See the README.');
const options = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];
if (process.env.TANKS_KEY) options.push('-i', process.env.TANKS_KEY.replace(/^~/, homedir()), '-o', 'IdentitiesOnly=yes');
if (process.env.TANKS_SSH_OPTIONS) options.push(...process.env.TANKS_SSH_OPTIONS.split(/\s+/).filter(Boolean));

// Only root can open the folder and the file. The game's service gets the key from systemd when it needs it.
const file = '/etc/tanks/anthropic-api-key';

function stop(text) {
  console.error(text);
  process.exit(1);
}

function server(command, input) {
  const r = spawnSync('ssh', [...options, target, command], { input, stdio: [input === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit'] });
  if (r.status !== 0) stop('The server could not be reached, or it refused. Nothing was changed.');
}

/** Reads a line without showing it. */
function ask(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) stop('Run this in a terminal window, so that you can type the key.');
  stdout.write(question);
  return new Promise((done) => {
    let text = '';
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    const end = (result) => {
      stdin.off('data', read);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      done(result);
    };
    const read = (data) => {
      for (const c of data) {
        if (c === '\x03') return end('');
        if (c === '\r' || c === '\n') return end(text.replace(/\x1b\[20[01]~/g, '')); // some terminals wrap pasted text in markers
        text = c === '\x7f' || c === '\b' ? text.slice(0, -1) : text + c;
      }
    };
    stdin.on('data', read);
  });
}

if (process.argv.includes('--check')) {
  server(`if [ -s ${file} ]; then echo "A key is saved, since $(date -u -r ${file} '+%Y-%m-%d %H:%M') UTC."; else echo "No key is saved."; fi`);
} else if (process.argv.includes('--remove')) {
  server(`rm -f ${file} && echo "The key is gone from the server."`);
} else {
  const key = (await ask('Paste the API key and press Enter. Nothing will appear while you paste: ')).trim();
  if (!key) stop('No key was entered. Nothing was changed.');
  if (key.startsWith('sk-ant-admin')) stop('This is an admin key, which can manage the whole account. Please make a normal API key. Nothing was changed.');
  if (!/^sk-ant-[\w-]{20,}$/.test(key)) stop('This does not look like a Claude API key, which starts with sk-ant-. Nothing was changed.');
  console.log('Trying the key');
  const answer = await fetch('https://api.anthropic.com/v1/models?limit=1', {
    headers: { 'x-api-key': key, 'anthropic-version': '2026-10-21' },
    signal: AbortSignal.timeout(20000),
  }).catch(() => null);
  if (!answer) stop('Anthropic could not be reached. Nothing was changed, so please try again.');
  if (answer.status === 401) stop('Anthropic does not accept this key. Nothing was changed.');
  if (!answer.ok) stop(`Anthropic answered with an error (${answer.status}). Nothing was changed.`);
  server(`set -e; umask 077; install -d -m 700 /etc/tanks; cat > ${file}.new; mv -f ${file}.new ${file}`, key);
  console.log('The key works and is saved on the server. You can close this window.');
  process.exit(0);
}
