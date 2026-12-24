// Serves the game page and runs online matches on one address.

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Maker } from './maker.ts';
import { Hub, type HubOptions } from './lobby.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};
const MAX_SOCKETS = 64;
const MAX_PER_ADDRESS = 16;

export interface ServeOptions extends HubOptions {
  port: number;
  host?: string;
  /** Folder with the built page. Leave out to serve matches only. */
  root?: string;
  dev?: boolean;
  /** Other sites that may connect, when the page is hosted elsewhere. */
  origins?: string[];
  /** Header that carries the visitor's address when a proxy sits in front. */
  addressHeader?: string;
  /** The map maker, which is switched on only where it has a folder and a code. */
  maker?: Maker | undefined;
}

export async function serve(opt: ServeOptions): Promise<{ port: number; hub: Hub; close: () => Promise<void> }> {
  const hub = new Hub(opt);
  let page: (req: IncomingMessage, res: ServerResponse) => void = (_, res) => void res.writeHead(404).end();
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/healthz') {
      const memory = Math.round(process.memoryUsage().rss / 1048576);
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      return void res.end(JSON.stringify({ ok: true, uptime: Math.round(process.uptime()), memoryMb: memory, ...hub.stats() }));
    }
    // The page of the map maker is called /maker. Old links to the file lead there and keep their code.
    if (path === '/maker.html') return void res.writeHead(302, { location: '/maker' }).end();
    if (path === '/maker') req.url = '/maker.html';
    if (opt.maker?.serve(req, res, path)) return;
    page(req, res);
  });

  let closeDev = async (): Promise<void> => {};
  if (opt.dev) {
    const vite = await (await import('vite')).createServer({ server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
    page = (req, res) => vite.middlewares(req, res);
    closeDev = () => vite.close();
  } else if (opt.root) {
    page = files(resolve(opt.root));
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const perAddress = new Map<string, number>();
  server.on('upgrade', (req, socket, head) => {
    if ((req.url ?? '').split('?')[0] !== '/ws') {
      if (!opt.dev) socket.destroy();
      return;
    }
    const header = opt.addressHeader ? req.headers[opt.addressHeader] : undefined;
    const address = (Array.isArray(header) ? header[0] : header) ?? req.socket.remoteAddress ?? '';
    const count = perAddress.get(address) ?? 0;
    if (!allowed(req, opt.origins ?? []) || wss.clients.size >= MAX_SOCKETS || count >= MAX_PER_ADDRESS) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      perAddress.set(address, (perAddress.get(address) ?? 0) + 1);
      ws.on('close', () => {
        const left = (perAddress.get(address) ?? 1) - 1;
        if (left > 0) perAddress.set(address, left);
        else perAddress.delete(address);
      });
      req.socket.setNoDelay(true);
      hub.connect(ws);
    });
  });

  // Finds connections that died without saying so.
  const alive = new WeakSet<object>();
  wss.on('connection', () => {});
  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.has(ws)) {
        alive.delete(ws);
      } else if ((ws as { asked?: boolean }).asked) {
        ws.terminate();
        continue;
      }
      if (!(ws as { asked?: boolean }).asked) {
        (ws as { asked?: boolean }).asked = true;
        ws.on('pong', () => alive.add(ws));
        alive.add(ws);
      }
      ws.ping();
    }
  }, 5000);

  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(opt.port, opt.host ?? '0.0.0.0', done);
  });
  hub.start();
  return {
    port: (server.address() as AddressInfo).port,
    hub,
    close: async () => {
      clearInterval(beat);
      hub.stop();
      for (const ws of wss.clients) ws.terminate();
      await closeDev();
      await new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      });
    },
  };
}

/** Pages from other sites may not connect unless they are listed. */
function allowed(req: IncomingMessage, origins: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (origins.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function files(root: string): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end();
    let path: string;
    try {
      path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!));
    } catch {
      return void res.writeHead(400).end();
    }
    let file = join(root, path);
    if (!file.startsWith(root)) return void res.writeHead(403).end();
    if (!existsSync(file) || statSync(file).isDirectory()) file = extname(path) ? '' : join(root, 'index.html');
    if (!file || !existsSync(file)) return void res.writeHead(404).end();
    const headers: Record<string, string> = {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': path.includes('assets') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      vary: 'accept-encoding',
    };
    // The build leaves a compressed copy beside each text file.
    if (existsSync(`${file}.br`) && /\bbr\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
      headers['content-encoding'] = 'br';
      file += '.br';
    }
    headers['content-length'] = String(statSync(file).size);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dev = process.argv.includes('--dev');
  const here = fileURLToPath(new URL('.', import.meta.url));
  const log = (text: string): void => console.log(`${new Date().toISOString()} ${text}`);
  const maker = Maker.fromEnv(log);
  const running = await serve({
    maker,
    port: Number(process.env.PORT ?? 8080), host: process.env.HOST, dev, root: process.env.PAGE_ROOT ?? join(here, 'client'), log,
    origins: (process.env.PAGE_ORIGINS ?? '').split(',').filter(Boolean), addressHeader: process.env.ADDRESS_HEADER?.toLowerCase(),
    matchSeconds: process.env.MATCH_SECONDS ? Number(process.env.MATCH_SECONDS) : undefined,
  });
  if (maker) log('The map maker is on');
  log(`Tanks is running at http://localhost:${running.port}`);
  if (dev) {
    for (const list of Object.values(networkInterfaces())) {
      for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) log(`On this network: http://${a.address}:${running.port}`);
    }
  }
  const end = (): void => void running.close().then(() => process.exit(0));
  process.on('SIGTERM', end);
  process.on('SIGINT', end);
}
