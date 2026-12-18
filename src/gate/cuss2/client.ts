import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import WebSocket from 'ws';
import {
  type ApplicationData, type ApplicationDataPayload, type PlatformData,
  ApplicationStateCodes as State, ApplicationStateChangeReasonCodes as Reason,
  PlatformDirectives as Directive, MessageCodes,
} from 'cuss2-typescript-models';

type Pending = {
  resolve: (data: PlatformData) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

export class Cuss2Client {
  private socket?: WebSocket;
  private token = '';
  private pending = new Map<string, Pending>();
  private activation?: NodeJS.Timeout;
  private closed = false;

  constructor(
    private readonly deviceID: string,
    private readonly onEvent: (data: PlatformData) => void,
    private readonly onFailure: (reason: string) => void,
  ) {}

  async connect() {
    const { CUSS2_URL, CUSS2_CLIENT_ID, CUSS2_CLIENT_SECRET } = process.env;
    if (!CUSS2_URL || !CUSS2_CLIENT_ID || !CUSS2_CLIENT_SECRET) {
      throw new Error('Set CUSS2_URL, CUSS2_CLIENT_ID and CUSS2_CLIENT_SECRET');
    }
    const url = new URL(CUSS2_URL);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
      throw new Error('Use HTTPS for remote CUSS 2 platforms and supply credentials via the environment');
    }
    const response = await fetch(new URL('/oauth/token', url), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({
        grant_type: 'client_credentials', client_id: CUSS2_CLIENT_ID, client_secret: CUSS2_CLIENT_SECRET,
      }),
    });
    if (!response.ok) throw new Error('CUSS 2 authentication failed (HTTP ' + response.status + ')');
    const body = await response.json().catch(() => null);
    if (typeof body?.access_token !== 'string' || !body.access_token) throw new Error('Missing CUSS 2 access token');
    this.token = body.access_token;

    const endpoint = new URL('/platform/subscribe', url);
    endpoint.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = this.socket = new WebSocket(endpoint, { handshakeTimeout: 8000 });
    socket.on('error', () => this.fail('CUSS 2 connection failed'));
    socket.on('close', () => this.fail('CUSS 2 connection closed'));
    socket.on('message', raw => {
      try {
        this.receive(JSON.parse(raw.toString()));
      } catch {
        this.fail('Invalid CUSS 2 platform data');
      }
    });
    await once(socket, 'open');
  }

  private receive(frame: PlatformData & { ping?: string }) {
    if (frame.ping) {
      this.socket?.send(JSON.stringify({ pong: new Date().toISOString() }));
      return;
    }
    const { requestID } = frame.meta;
    const pending = this.pending.get(String(requestID));
    if (pending) {
      this.pending.delete(String(requestID));
      clearTimeout(pending.timer);
      pending.resolve(frame);
    } else if (!frame.meta.platformDirective) {
      if (frame.meta.currentApplicationState?.applicationStateCode === State.ACTIVE) {
        clearTimeout(this.activation);
      }
      this.onEvent(frame);
    }
  }

  async request(directive: Directive, componentID?: number, payload?: ApplicationDataPayload) {
    const socket = this.socket;
    if (this.closed || socket?.readyState !== WebSocket.OPEN) throw new Error('CUSS 2 offline');
    const requestID = randomUUID();
    const frame: ApplicationData = {
      meta: { deviceID: this.deviceID, requestID, oauthToken: this.token, directive, componentID },
      payload,
    };
    const reply = await new Promise<PlatformData>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestID);
        reject(new Error(directive + ' timed out'));
      }, 8000);
      this.pending.set(requestID, { resolve, reject, timer });
      socket.send(JSON.stringify(frame));
    });
    const { messageCode, platformDirective } = reply.meta;
    if (platformDirective && platformDirective !== directive) throw new Error('Unexpected CUSS 2 reply');
    if (componentID !== undefined && reply.meta.componentID !== componentID) throw new Error('Unexpected component ID');
    if (messageCode !== MessageCodes.OK && !(directive === Directive.PeripheralsSend && payload?.dataRecords)) {
      throw new Error(directive + ' failed: ' + messageCode);
    }
    return reply;
  }

  async state(applicationStateCode: State) {
    if (applicationStateCode === State.AVAILABLE) {
      this.activation = setTimeout(() => this.fail('CUSS 2 activation timed out'), 10000);
    }
    await this.request(Directive.PlatformApplicationsStaterequest, undefined, {
      applicationState: { applicationStateCode, accessibleMode: false, applicationStateChangeReasonCode: Reason.NOTAPPLICABLE },
    });
  }

  fail(reason: string) {
    if (this.closed) return;
    this.close();
    this.onFailure(reason);
  }

  close() {
    this.closed = true;
    clearTimeout(this.activation);
    this.socket?.close();
    this.token = '';
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('CUSS 2 disconnected'));
    }
    this.pending.clear();
  }
}
