import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type { DoorName } from '../../shared/events';
import type { GateHardware, HardwareEvent, RecordLite } from '../hardware';
import { GATE_COMPONENTS, componentById, componentFor } from './components';

/**
 * A CUSS 2 platform: OAuth2 client-credentials token endpoint, the /platform/subscribe
 * WebSocket used by CUSS 2 applications, and the sandbox-style REST endpoints
 * (/app/components...) used to inject reads and events, mirroring the public
 * Elevation AI CUSS 2 cloud sandbox so the same test scripts work against both.
 */
export interface Cuss2ServerOptions {
  port: number;
  host?: string;
  clientId: string;
  clientSecret: string;
  deviceId: string;
  location: { airportCode: string; terminal: string; area: string };
  /** Extra HTTP routes (e.g. the emulator's /sim API). Return true when handled. */
  extraRoutes?: (req: IncomingMessage, res: ServerResponse, body: unknown) => Promise<boolean> | boolean;
  onLog?: (msg: string, data?: Record<string, unknown>) => void;
}

type AppState = 'STOPPED' | 'INITIALIZE' | 'UNAVAILABLE' | 'AVAILABLE' | 'ACTIVE';

interface Session {
  socket: WebSocket;
  state: AppState;
  sessionId: string;
}

export async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  if ((req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const DOOR_OF: Record<string, DoorName> = { entryDoor: 'entry', exitDoor: 'exit' };

export class Cuss2Server {
  readonly http: Server;
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly tokens = new Map<string, number>();
  private readonly sessions = new Set<Session>();
  private readonly unsubscribe: () => void;

  constructor(private readonly hw: GateHardware, private readonly opts: Cuss2ServerOptions) {
    this.http = createServer((req, res) => void this.route(req, res));
    this.http.on('upgrade', (req, socket, head) => {
      if (!req.url?.startsWith('/platform/subscribe')) return socket.destroy();
      this.wss.handleUpgrade(req, socket, head, (ws) => this.attach(ws));
    });
    this.unsubscribe = hw.on((e) => this.onHardware(e));
  }

  listen(): Promise<number> {
    return new Promise((resolve) => {
      this.http.listen(this.opts.port, this.opts.host ?? '127.0.0.1', () => {
        const addr = this.http.address();
        resolve(typeof addr === 'object' && addr ? addr.port : this.opts.port);
      });
    });
  }

  async close(): Promise<void> {
    this.unsubscribe();
    for (const s of this.sessions) s.socket.terminate();
    await new Promise<void>((r) => this.http.close(() => r()));
  }

  private components() {
    return GATE_COMPONENTS.filter((c) => this.hw.devices.includes(c.device)).map(({ device: _d, ...c }) => c);
  }

  activeSessions(): number {
    return this.sessions.size;
  }

  private log(msg: string, data?: Record<string, unknown>): void {
    this.opts.onLog?.(msg, data);
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-methods': 'GET,POST,PATCH', 'access-control-allow-headers': 'content-type' });
      return void res.end();
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const body = (await readBody(req)) as Record<string, any>;
    try {
      if (req.method === 'POST' && url.pathname === '/oauth/token') return this.token(res, body);
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { ok: true, sessions: this.sessions.size, hardware: this.hw.snapshot() });
      if (url.pathname.startsWith('/app/')) return this.sandboxApi(req.method ?? 'GET', url.pathname, body, res);
      if (this.opts.extraRoutes && (await this.opts.extraRoutes(req, res, body))) return;
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
  }

  private token(res: ServerResponse, body: Record<string, string>): void {
    if (body.grant_type && body.grant_type !== 'client_credentials') return sendJson(res, 400, { error: 'unsupported_grant_type' });
    if (body.client_id !== this.opts.clientId || body.client_secret !== this.opts.clientSecret) {
      return sendJson(res, 401, { error: 'invalid_client' });
    }
    const token = randomBytes(24).toString('hex');
    this.tokens.set(token, Date.now() + 3600_000);
    sendJson(res, 200, { access_token: token, token_type: 'Bearer', expires_in: 3600 });
  }

  private sandboxApi(method: string, path: string, body: Record<string, any>, res: ServerResponse): void {
    if (body.client_secret !== this.opts.clientSecret) return sendJson(res, 401, { error: 'invalid client_secret' });
    if (method === 'POST' && path === '/app/components') {
      return sendJson(res, 200, this.components());
    }
    if (method === 'POST' && path === '/app/context') return sendJson(res, 200, { current: 'gate-boarding', available: ['gate-boarding'] });
    if (method === 'POST' && path === '/app/activate') return sendJson(res, 200, { ok: true });
    const m = /^\/app\/components\/(\d+)(\/payload)?$/.exec(path);
    const comp = m ? componentById(Number(m[1])) : undefined;
    if (method === 'PATCH' && comp) {
      if (m![2]) {
        const records = (body.dataRecords ?? []) as RecordLite[];
        if (!Array.isArray(records) || !records.length) return sendJson(res, 400, { error: 'dataRecords required' });
        this.hw.injectRead(comp.device, records);
      } else {
        if (!body.message_code) return sendJson(res, 400, { error: 'message_code required' });
        this.hw.injectStatus(comp.device, String(body.message_code));
      }
      return sendJson(res, 200, { ok: true, componentID: comp.componentID });
    }
    sendJson(res, 404, { error: 'not found' });
  }

  private attach(socket: WebSocket): void {
    const session: Session = { socket, state: 'STOPPED', sessionId: randomUUID() };
    this.sessions.add(session);
    this.log('cuss2.connect', { sessions: this.sessions.size });
    socket.on('message', (raw) => void this.onApplicationData(session, raw.toString()));
    socket.on('close', () => {
      this.sessions.delete(session);
      this.log('cuss2.disconnect', { sessions: this.sessions.size });
    });
  }

  private platformData(session: Session, meta: Record<string, unknown>, payload: Record<string, unknown> = {}) {
    return {
      meta: {
        deviceID: this.opts.deviceId,
        timeStamp: new Date().toISOString(),
        passengerSessionID: session.sessionId,
        applicationID: { companyCode: 'ZZ', applicationName: 'EGATE' },
        currentApplicationState: { applicationStateCode: session.state, accessibleMode: false, applicationStateChangeReasonCode: 'NOT_APPLICABLE' },
        messageCode: 'OK',
        ...meta,
      },
      payload,
    };
  }

  private send(session: Session, msg: unknown): void {
    if (session.socket.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(msg));
  }

  private setState(session: Session, state: AppState): void {
    session.state = state;
    this.log('cuss2.app-state', { state });
  }

  private async onApplicationData(session: Session, text: string): Promise<void> {
    let ad: any;
    try {
      ad = JSON.parse(text);
    } catch {
      return;
    }
    if (ad?.pong) return;
    const meta = ad?.meta ?? {};
    const directive: string = meta.directive;
    const requestID: string = meta.requestID;
    const expiry = this.tokens.get(meta.oauthToken);
    if (!expiry || expiry < Date.now()) {
      this.send(session, this.platformData(session, { requestID, platformDirective: directive, messageCode: 'WRONG_APPLICATION_STATE' }));
      return session.socket.close(4401, 'invalid oauth token');
    }
    const reply = (m: Record<string, unknown>, payload?: Record<string, unknown>) =>
      this.send(session, this.platformData(session, { requestID, platformDirective: directive, ...m }, payload));
    const componentID: number | undefined = meta.componentID ?? undefined;
    const comp = componentID !== undefined ? componentById(componentID) : undefined;
    const compMeta = comp ? { componentID: comp.componentID, componentState: this.componentState(comp.device) } : {};

    switch (directive) {
      case 'platform_environment':
        return reply({}, {
          environmentLevel: {
            sessionTimeout: 300, killTimeout: 30, initTimeout: 60, expectedAckTime: 3, maxCacheTime: 10,
            deviceModelName: this.hw.model, deviceID: this.opts.deviceId, deviceLocation: this.opts.location,
            cussVersions: ['2.0.0', '2.1.0'], osName: process.platform, osVersion: process.version,
          },
        });
      case 'platform_components':
        return reply({}, { componentList: this.components() });
      case 'platform_applications_staterequest': {
        const requested = ad.payload?.applicationState?.applicationStateCode as AppState;
        this.setState(session, requested);
        reply({});
        if (requested === 'AVAILABLE') {
          setTimeout(() => {
            if (session.state !== 'AVAILABLE') return;
            this.setState(session, 'ACTIVE');
            this.send(session, this.platformData(session, {}, {
              applicationActivation: { executionMode: 'DSAM', accessibleMode: false, languageID: 'en-GB', applicationBrand: 'EGATE' },
            }));
          }, 150);
        }
        return;
      }
      case 'peripherals_query':
        if (!comp) return reply({ messageCode: 'FORMAT_ERROR' });
        return reply({ ...compMeta, messageCode: this.hw.deviceStatus(comp.device) });
      case 'peripherals_userpresent_enable':
        if (!comp) return reply({ messageCode: 'FORMAT_ERROR' });
        this.hw.enable(comp.device);
        return reply({ ...compMeta });
      case 'peripherals_userpresent_disable':
        if (!comp) return reply({ messageCode: 'FORMAT_ERROR' });
        this.hw.disable(comp.device);
        return reply({ ...compMeta });
      case 'peripherals_send': {
        if (!comp) return reply({ messageCode: 'FORMAT_ERROR' });
        if (comp.device === 'light') {
          const ill = ad.payload?.illuminationData;
          const name: string = ill?.lightColor?.name ?? 'CLR_OFF';
          const color = name === 'CLR_GREEN' ? 'green' : name === 'CLR_RED' ? 'red' : name === 'CLR_AMBER' || name === 'CLR_YELLOW' ? 'amber' : 'off';
          this.hw.setLight(color, Boolean(ill?.blinkRate));
          return reply({ ...compMeta });
        }
        const door = DOOR_OF[comp.device];
        if (door) {
          const cmd = String(ad.payload?.dataRecords?.[0]?.data ?? '').toUpperCase();
          if (cmd !== 'OPEN' && cmd !== 'CLOSE') return reply({ ...compMeta, messageCode: 'FORMAT_ERROR' });
          const result = await this.hw.doorCommand(door, cmd);
          return reply({
            componentID: comp.componentID,
            componentState: this.componentState(comp.device),
            messageCode: result === 'OK' ? 'OK' : result === 'BUSY' ? 'OUT_OF_SEQUENCE' : 'HARDWARE_ERROR',
          }, { dataRecords: [{ dsTypes: [], data: this.hw.doorState(door), dataStatus: 'DS_OK', encoding: 'TEXT' }] });
        }
        return reply({ ...compMeta });
      }
      case 'peripherals_setup':
      case 'peripherals_cancel':
      case 'peripherals_userpresent_offer':
      case 'platform_applications_acknowledge_accessible':
        return reply({ ...compMeta });
      default:
        return reply({ messageCode: 'FORMAT_ERROR' });
    }
  }

  private componentState(device: string): 'READY' | 'UNAVAILABLE' {
    const status = this.hw.deviceStatus(device as never);
    return status === 'HARDWARE_ERROR' || status === 'NOT_REACHABLE' ? 'UNAVAILABLE' : 'READY';
  }

  private broadcast(meta: Record<string, unknown>, payload: Record<string, unknown> = {}): void {
    for (const s of this.sessions) if (s.state !== 'STOPPED') this.send(s, this.platformData(s, meta, payload));
  }

  private onHardware(e: HardwareEvent): void {
    if (e.kind === 'read') {
      const c = componentFor(e.device);
      this.broadcast({ componentID: c.componentID, componentState: 'READY', messageCode: 'DATA_PRESENT' }, { dataRecords: e.records });
    } else if (e.kind === 'status') {
      const c = componentFor(e.device);
      this.broadcast({ componentID: c.componentID, componentState: this.componentState(e.device), messageCode: e.code });
    } else if (e.kind === 'presence') {
      const c = componentFor('presence');
      this.broadcast({ componentID: c.componentID, componentState: 'READY', messageCode: 'DATA_PRESENT' },
        { dataRecords: [{ dsTypes: [], data: JSON.stringify({ count: e.count }), dataStatus: 'DS_OK', encoding: 'TEXT' }] });
    } else if (e.kind === 'door' && e.state === 'JAMMED') {
      const c = componentFor(e.door === 'entry' ? 'entryDoor' : 'exitDoor');
      this.broadcast({ componentID: c.componentID, componentState: 'UNAVAILABLE', messageCode: 'HARDWARE_ERROR' },
        { dataRecords: [{ dsTypes: [], data: 'JAMMED', dataStatus: 'DS_OK', encoding: 'TEXT' }] });
    }
  }
}
