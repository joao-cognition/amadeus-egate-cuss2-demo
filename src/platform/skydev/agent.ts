import { createServer, type Server, type Socket } from 'node:net';
import type { DoorName, DoorState } from '../../shared/events';
import type { DeviceName, GateHardware, HardwareEvent } from '../hardware';

/**
 * Emulates the SkyDev Device Agent v1 (the legacy vendor's on-lane daemon) so the
 * pre-CUSS gate build can run against the same virtual lane. Line protocol over TCP:
 *   "<tag> <COMMAND> [args]"  ->  "<tag> RC <code> [data]"
 * Events are queued per client and only delivered when the client sends POLL.
 */
const EVT = { BCR_DATA: 0x11, BCR_ERR: 0x12, OCR_DATA: 0x21, CAM_FRAME: 0x31, PIR_COUNT: 0x41, DOOR_STATE: 0x51 };
const DOOR_ST: Record<DoorState, number> = { CLOSED: 0, OPENING: 1, OPEN: 2, CLOSING: 3, JAMMED: 0x0f };
const DEV_OF: Partial<Record<DeviceName, string>> = { scanner: 'BCR', docreader: 'OCR', camera: 'CAM', presence: 'PIR' };
const QUEUE_LIMIT = 64;

const hex = (n: number, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
const toHex = (s: string) => Buffer.from(s, 'latin1').toString('hex').toUpperCase();

interface Client {
  socket: Socket;
  queue: string[];
  enabled: Set<string>;
}

export class SkyDevAgent {
  readonly server: Server;
  private clients = new Set<Client>();
  private unsubscribe: () => void;

  constructor(private readonly hw: GateHardware, private readonly port: number) {
    this.server = createServer((s) => this.attach(s));
    this.unsubscribe = hw.on((e) => this.onHardware(e));
  }

  listen(): Promise<number> {
    return new Promise((resolve) => {
      this.server.listen(this.port, '127.0.0.1', () => {
        const a = this.server.address();
        resolve(typeof a === 'object' && a ? a.port : this.port);
      });
    });
  }

  async close(): Promise<void> {
    this.unsubscribe();
    for (const c of this.clients) c.socket.destroy();
    await new Promise<void>((r) => this.server.close(() => r()));
  }

  private push(evt: string, filter?: string): void {
    for (const c of this.clients) {
      if (filter && !c.enabled.has(filter)) continue;
      c.queue.push(evt);
      if (c.queue.length > QUEUE_LIMIT) c.queue.shift();
    }
  }

  private onHardware(e: HardwareEvent): void {
    if (e.kind === 'read') {
      const data = e.records[0]?.data ?? '';
      if (e.device === 'scanner') this.push(`${hex(EVT.BCR_DATA)},01,02${toHex(data)}03`, 'BCR');
      if (e.device === 'docreader') this.push(`${hex(EVT.OCR_DATA)},02,${toHex(data.replace(/\n/g, '\r'))}`, 'OCR');
      if (e.device === 'camera') this.push(`${hex(EVT.CAM_FRAME)},03,${toHex(Buffer.from(data, 'base64').toString('latin1'))}`, 'CAM');
    } else if (e.kind === 'status' && e.device === 'scanner') {
      const code = e.code === 'MEDIA_ABSENT' ? 0x05 : e.code === 'TIMEOUT' ? 0x09 : 0x01;
      this.push(`${hex(EVT.BCR_ERR)},01,${hex(code)}`, 'BCR');
    } else if (e.kind === 'presence') {
      this.push(`${hex(EVT.PIR_COUNT)},07,${hex(e.count)}`, 'PIR');
    } else if (e.kind === 'door') {
      this.push(`${hex(EVT.DOOR_STATE)},${e.door === 'entry' ? '01' : '02'},${hex(DOOR_ST[e.state])}`);
    }
  }

  private attach(socket: Socket): void {
    const client: Client = { socket, queue: [], enabled: new Set() };
    this.clients.add(client);
    let buf = '';
    socket.setEncoding('latin1');
    socket.on('data', (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) void this.command(client, line);
      }
    });
    socket.on('close', () => {
      this.clients.delete(client);
      for (const d of client.enabled) this.hw.disable(this.deviceFor(d));
    });
    socket.on('error', () => undefined);
  }

  private deviceFor(code: string): DeviceName {
    return (Object.entries(DEV_OF).find(([, v]) => v === code)?.[0] ?? 'scanner') as DeviceName;
  }

  private async command(c: Client, line: string): Promise<void> {
    const [tag, cmd, ...args] = line.split(/\s+/);
    const reply = (rc: number, data = ''): void => {
      c.socket.write(`${tag} RC ${rc}${data ? ' ' + data : ''}\n`);
    };
    switch (cmd) {
      case 'HELLO':
        return reply(0, 'SKYDEV-AGENT/1.9 SN=SDA-4471-B32 FW=4.2.1');
      case 'POLL': {
        const events = c.queue.splice(0);
        return reply(0, `EVQ ${events.length}${events.length ? ' ' + events.join(';') : ''}`);
      }
      case 'BCR': case 'OCR': case 'CAM': case 'PIR': {
        const on = args[0] === 'ON';
        if (on) c.enabled.add(cmd); else c.enabled.delete(cmd);
        const device = this.deviceFor(cmd);
        if (on) this.hw.enable(device); else this.hw.disable(device);
        return reply(0);
      }
      case 'DOOR': {
        const door: DoorName = args[0] === '1' ? 'entry' : 'exit';
        const result = await this.hw.doorCommand(door, args[1] === 'OPEN' ? 'OPEN' : 'CLOSE');
        return reply(result === 'OK' ? 0 : result === 'JAMMED' ? -7 : -3);
      }
      case 'LED': {
        const mask = parseInt(args[0] ?? '0', 16);
        const color = mask & 0x04 ? 'red' : mask & 0x02 ? 'amber' : mask & 0x01 ? 'green' : 'off';
        this.hw.setLight(color, Boolean(mask & 0x10));
        return reply(0);
      }
      case 'STAT':
        return reply(0, `DOOR1=${DOOR_ST[this.hw.doorState('entry')]} DOOR2=${DOOR_ST[this.hw.doorState('exit')]} PIR=${this.hw.presenceCount()}`);
      default:
        return reply(-4);
    }
  }
}
