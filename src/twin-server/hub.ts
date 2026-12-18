import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import type { TwinEvent } from '../shared/events';
import { readBody, sendJson } from '../platform/cuss2/server';
import { loadFlights, loadGateConfig, loadJson } from '../shared/data';

export type TwinMode = 'emulator' | 'sandbox' | 'pi' | 'replay' | 'test';

export interface HubOptions {
  port: number;
  host?: string;
  mode: TwinMode;
  /** Platform base URL (CUSS 2 REST), used for passenger spawning and event injection. */
  platformUrl?: string;
  platformSecret?: string;
  staticDir?: string;
  replayDirs?: string[];
  label?: string;
}

export interface Replay {
  format: 'egate-twin-replay/1';
  title: string;
  scenario?: string;
  platform?: string;
  result?: string;
  createdAt: string;
  git?: { branch?: string; commit?: string };
  events: TwinEvent[];
}

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
const HISTORY_LIMIT = 4000;

/** Telemetry hub for the digital twin: ingests events, fans them out to dashboards, serves replays. */
export class TwinHub {
  readonly http: Server;
  readonly events: TwinEvent[] = [];
  private readonly ingestWss = new WebSocketServer({ noServer: true });
  private readonly liveWss = new WebSocketServer({ noServer: true });
  private listeners: Array<(e: TwinEvent) => void> = [];

  constructor(readonly opts: HubOptions) {
    this.http = createServer((req, res) => void this.route(req, res));
    this.http.on('upgrade', (req, socket, head) => {
      const path = (req.url ?? '').split('?')[0];
      if (path === '/ingest') this.ingestWss.handleUpgrade(req, socket, head, (ws) => this.attachIngest(ws));
      else if (path === '/live') this.liveWss.handleUpgrade(req, socket, head, (ws) => this.attachLive(ws));
      else socket.destroy();
    });
  }

  listen(): Promise<number> {
    return new Promise((r) => this.http.listen(this.opts.port, this.opts.host ?? '127.0.0.1', () => {
      const a = this.http.address();
      r(typeof a === 'object' && a ? a.port : this.opts.port);
    }));
  }

  async close(): Promise<void> {
    for (const c of [...this.ingestWss.clients, ...this.liveWss.clients]) c.terminate();
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  onEvent(fn: (e: TwinEvent) => void): () => void {
    this.listeners.push(fn);
    return () => (this.listeners = this.listeners.filter((l) => l !== fn));
  }

  ingest(e: TwinEvent): void {
    this.events.push(e);
    if (this.events.length > HISTORY_LIMIT) this.events.splice(0, this.events.length - HISTORY_LIMIT);
    for (const l of this.listeners) l(e);
    const line = JSON.stringify({ kind: 'event', event: e });
    for (const c of this.liveWss.clients) if (c.readyState === WebSocket.OPEN) c.send(line);
  }

  config() {
    return {
      mode: this.opts.mode,
      label: this.opts.label ?? this.opts.mode,
      platformUrl: this.opts.platformUrl ?? null,
      canSpawn: this.opts.mode === 'emulator',
      canInject: Boolean(this.opts.platformUrl && this.opts.platformSecret),
    };
  }

  private attachIngest(ws: WebSocket): void {
    ws.on('message', (raw) => {
      try {
        this.ingest(JSON.parse(raw.toString()) as TwinEvent);
      } catch {
        /* ignore malformed telemetry */
      }
    });
  }

  private attachLive(ws: WebSocket): void {
    ws.send(JSON.stringify({ kind: 'hello', config: this.config(), history: this.events.slice(-1500) }));
  }

  private listReplays(): Array<{ name: string; title: string; result?: string; platform?: string; dir: string }> {
    const out: Array<{ name: string; title: string; result?: string; platform?: string; dir: string }> = [];
    for (const dir of this.opts.replayDirs ?? []) {
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir).filter((f) => f.endsWith('.replay.json')).sort()) {
        try {
          const r = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Replay;
          out.push({ name: f, title: r.title, result: r.result, platform: r.platform, dir });
        } catch {
          /* skip unreadable replay */
        }
      }
    }
    return out;
  }

  private async proxy(path: string, method: string, body: unknown): Promise<{ status: number; body: unknown }> {
    if (!this.opts.platformUrl) return { status: 409, body: { error: 'no platform configured' } };
    const r = await fetch(new URL(path, this.opts.platformUrl), {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const p = url.pathname;
    try {
      if (p === '/api/config') return sendJson(res, 200, this.config());
      if (p === '/api/events') return sendJson(res, 200, this.events);
      if (p === '/api/site') return sendJson(res, 200, { brand: loadJson('brand.json'), gate: loadGateConfig(), flights: loadFlights() });
      if (p === '/api/replays') return sendJson(res, 200, this.listReplays());
      if (p.startsWith('/api/replays/')) {
        const name = decodeURIComponent(p.slice('/api/replays/'.length));
        const hit = this.listReplays().find((r) => r.name === name);
        if (!hit) return sendJson(res, 404, { error: 'replay not found' });
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end(readFileSync(join(hit.dir, hit.name)));
      }
      if (p === '/api/export') {
        const replay: Replay = { format: 'egate-twin-replay/1', title: `Live session (${this.opts.mode})`, platform: this.opts.mode, createdAt: new Date().toISOString(), events: this.events };
        res.writeHead(200, { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="egate-session.replay.json"' });
        return void res.end(JSON.stringify(replay));
      }
      if (req.method === 'POST' && p === '/api/spawn') {
        const r = await this.proxy('/sim/passengers', 'POST', await readBody(req));
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && (p === '/api/reset' || p === '/api/faults')) {
        const r = await this.proxy(p === '/api/reset' ? '/sim/reset' : '/sim/faults', 'POST', await readBody(req));
        this.ingest({ ts: Date.now(), src: 'twin', type: p === '/api/reset' ? 'twin.reset' : 'twin.faults', ...(r.body as object) });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && p === '/api/inject') {
        const body = (await readBody(req)) as { componentID: number; message_code?: string; dataRecords?: unknown[] };
        const path = body.dataRecords ? `/app/components/${body.componentID}/payload` : `/app/components/${body.componentID}`;
        const r = await this.proxy(path, 'PATCH', { ...body, client_secret: this.opts.platformSecret });
        return sendJson(res, r.status, r.body);
      }
      if (this.opts.staticDir) return this.serveStatic(p, res);
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 502, { error: (err as Error).message });
    }
  }

  private serveStatic(p: string, res: ServerResponse): void {
    const root = resolve(this.opts.staticDir!);
    let file = resolve(join(root, p));
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
    if (!existsSync(file)) return sendJson(res, 404, { error: 'dashboard not built: run npm run twin:build' });
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  }
}
