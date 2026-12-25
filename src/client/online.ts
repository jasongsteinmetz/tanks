// The connection to the match server: lobbies, starting matches and coming back after a break.

import config from '../../game.config.json' with { type: 'json' };
import { RECONNECT_SECONDS } from '../shared/config.ts';
import { type ClientMessage, type LobbySummary, type MatchStart, PROTOCOL, type ServerMessage } from '../shared/protocol.ts';
import { type Link, SocketLink } from './link.ts';
import { settings } from './settings.ts';

export type LobbyState = Extract<ServerMessage, { t: 'lobby' }>;

/** Addresses at which a match server on the same machine or home network serves the page itself. */
const nearby = (host: string): boolean => host === 'localhost' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100)\./.test(host) || host === '[::1]' || host.endsWith('.local') || !host.includes('.');

export function serverUrl(): string {
  const { protocol, host, hostname } = location;
  if (hostname === config.address || config.also.includes(hostname) || nearby(hostname)) return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`;
  return `wss://${config.address}/ws`;
}

const TOKEN = 'tanks.token';

export class Online {
  state: 'closed' | 'connecting' | 'on' | 'off' = 'closed';
  lobbies: LobbySummary[] = [];
  lobby: LobbyState | null = null;
  id = 0;
  link: Link | null = null;
  /** True while a match goes on and the line is down. */
  lost = false;
  onChange: () => void = () => {};
  onStart: (m: MatchStart, link: Link) => void = () => {};
  onEvents: (m: Extract<ServerMessage, { t: 'ev' | 'lag' }>) => void = () => {};
  onState: (d: ArrayBuffer) => void = () => {};
  onError: (text: string) => void = () => {};
  /** The place in a match could not be kept. */
  onGone: () => void = () => {};
  private name = '';
  private retry = 0;
  private lostAt = 0;
  private wanted: string | null = null;
  private fatal = false;

  private get token(): string | undefined {
    try {
      return sessionStorage.getItem(TOKEN) ?? undefined;
    } catch {
      return undefined;
    }
  }

  private set token(v: string | undefined) {
    try {
      if (v) sessionStorage.setItem(TOKEN, v);
      else sessionStorage.removeItem(TOKEN);
    } catch {
      // Without storage a reload cannot return to a match. Everything else works.
    }
  }

  /** Connects and keeps trying until `close`. `code` joins a lobby at once. */
  open(name: string, code: string | null = null): void {
    if (name !== this.name) this.token = this.name ? undefined : this.token;
    this.name = name;
    this.wanted = code;
    this.fatal = false;
    if (this.state === 'on') {
      this.joinWanted();
      return;
    }
    if (this.state !== 'connecting') this.connect();
  }

  private connect(): void {
    clearTimeout(this.retry);
    this.state = this.state === 'off' ? 'off' : 'connecting';
    this.onChange();
    let link: SocketLink;
    const give = setTimeout(() => link.fail(), 6000);
    link = new SocketLink(serverUrl(), () => {
      clearTimeout(give);
      link.send({ t: 'hello', v: PROTOCOL, name: this.name, token: this.token });
    });
    this.link = link;
    link.onMessage = (data) => {
      if (this.link !== link) return;
      if (typeof data === 'string') this.receive(JSON.parse(data) as ServerMessage, link);
      else this.onState(data);
    };
    link.onClose = () => {
      clearTimeout(give);
      if (this.link !== link) return;
      this.link = null;
      if (this.state === 'closed' || this.fatal) return;
      const playing = this.lobby?.playing ?? false;
      if (!this.lost && this.lobby) {
        this.lost = true;
        this.lostAt = performance.now();
      }
      if (this.lost && performance.now() - this.lostAt > (playing ? RECONNECT_SECONDS : 12) * 1000) {
        this.lost = false;
        this.lobby = null;
        if (playing) this.onGone();
      }
      this.state = 'off';
      this.onChange();
      this.retry = window.setTimeout(() => this.connect(), this.lost ? 800 : 4000);
    };
  }

  private joinWanted(): void {
    if (!this.wanted || this.lobby) return;
    this.send({ t: 'join', code: this.wanted, tank: settings.tank });
    this.wanted = null;
  }

  private receive(msg: ServerMessage, link: Link): void {
    switch (msg.t) {
      case 'welcome':
        this.state = 'on';
        this.id = msg.id;
        // A new token means that the server no longer knows the old place.
        if (this.lost && msg.token !== this.token) {
          const playing = this.lobby?.playing;
          this.lobby = null;
          if (playing) this.onGone();
        }
        this.lost = false;
        this.token = msg.token;
        this.name = msg.name;
        this.joinWanted();
        break;
      case 'lobbies':
        this.lobbies = msg.list;
        break;
      case 'lobby':
        this.lobby = msg;
        break;
      case 'left':
        this.lobby = null;
        break;
      case 'error':
        this.onError(msg.text);
        break;
      case 'start':
        this.onStart(msg, link);
        return;
      default:
        this.onEvents(msg);
        return;
    }
    this.onChange();
  }

  send(msg: ClientMessage): void {
    this.link?.send(msg);
  }

  close(): void {
    clearTimeout(this.retry);
    if (this.lobby) this.send({ t: 'leave' });
    const { link } = this;
    this.state = 'closed';
    this.link = null;
    this.lobby = null;
    this.lost = false;
    setTimeout(() => link?.close(), 60);
  }
}
