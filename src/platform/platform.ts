import type { IncomingMessage, ServerResponse } from 'node:http';
import { Telemetry } from '../shared/telemetry';
import { loadGateConfig } from '../shared/data';
import type { TwinEvent } from '../shared/events';
import type { GateHardware } from './hardware';
import { Cuss2Server, sendJson } from './cuss2/server';
import { SkyDevAgent } from './skydev/agent';
import { VirtualGate, type Faults, type PassengerSpec } from './backends/virtual';

export interface PlatformOptions {
  backend?: 'virtual' | 'rpi';
  hardware?: GateHardware;
  cuss2Port?: number;
  skydevPort?: number | null;
  twinHub?: string;
  telemetrySink?: (e: TwinEvent) => void;
  clientId?: string;
  clientSecret?: string;
}

export interface RunningPlatform {
  hw: GateHardware;
  cuss2Port: number;
  skydevPort?: number;
  telemetry: Telemetry;
  close(): Promise<void>;
}

export const DEFAULT_CLIENT_ID = 'egate-local';
/** Emulator-only credential; real platforms and the sandbox read theirs from the environment. */
export const DEFAULT_CLIENT_SECRET = 'emulator-not-a-secret';

function bridgeTelemetry(hw: GateHardware, t: Telemetry): void {
  hw.on((e) => {
    switch (e.kind) {
      case 'door': t.emit('door.state', { door: e.door, state: e.state }); break;
      case 'light': t.emit('light.state', { color: e.color, blink: e.blink }); break;
      case 'presence': t.emit('presence', { count: e.count }); break;
      case 'status': t.emit('device.status', { device: e.device, code: e.code }); break;
      case 'enabled': t.emit('device.enabled', { device: e.device, enabled: e.enabled }); break;
      case 'read': t.emit('device.read', { device: e.device, dsType: e.records[0]?.dsTypes?.[0], bytes: e.records[0]?.data?.length ?? 0 }); break;
    }
  });
  if (hw instanceof VirtualGate) {
    hw.world.on('passenger', (p) => t.emit('world.passenger', p));
    hw.world.on('present', (p) => t.emit('world.present', p));
    hw.world.on('reset', () => t.emit('world.reset'));
  }
}

function simRoutes(hw: GateHardware) {
  return async (req: IncomingMessage, res: ServerResponse, body: any): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/sim/')) return false;
    if (!(hw instanceof VirtualGate)) {
      sendJson(res, 409, { error: 'simulation API is only available on the virtual backend' });
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/sim/state') {
      sendJson(res, 200, { hardware: hw.snapshot(), people: hw.people_(), faults: hw.faults });
    } else if (req.method === 'POST' && url.pathname === '/sim/passengers') {
      const list: Array<Partial<PassengerSpec>> = Array.isArray(body) ? body : [body];
      const ids = list.map((p) => hw.spawn(p).id);
      sendJson(res, 200, { ids });
    } else if (req.method === 'POST' && url.pathname === '/sim/faults') {
      hw.faults = body as Faults;
      sendJson(res, 200, { faults: hw.faults });
    } else if (req.method === 'POST' && url.pathname === '/sim/reset') {
      hw.reset();
      sendJson(res, 200, { ok: true });
    } else {
      sendJson(res, 404, { error: 'not found' });
    }
    return true;
  };
}

export async function startPlatform(opts: PlatformOptions = {}): Promise<RunningPlatform> {
  if ((opts.backend === 'rpi' || opts.hardware?.backend === 'rpi') && (!opts.clientId || !opts.clientSecret)) throw new Error('Pi requires CUSS2_CLIENT_ID and CUSS2_CLIENT_SECRET');
  const gate = loadGateConfig();
  let created = opts.hardware;
  if (!created && opts.backend === 'rpi') {
    const { RaspberryPiGate } = await import('./backends/rpi/rpi-gate');
    created = await RaspberryPiGate.create();
  }
  const hw: GateHardware = created ?? new VirtualGate();
  const telemetry = new Telemetry('platform', opts.twinHub);
  if (opts.telemetrySink) telemetry.addSink(opts.telemetrySink);
  bridgeTelemetry(hw, telemetry);

  const cuss2 = new Cuss2Server(hw, {
    port: opts.cuss2Port ?? 7700,
    clientId: opts.clientId ?? DEFAULT_CLIENT_ID,
    clientSecret: opts.clientSecret ?? DEFAULT_CLIENT_SECRET,
    deviceId: gate.deviceId,
    location: { airportCode: gate.airport, terminal: gate.terminal, area: `Gate ${gate.gateId}` },
    extraRoutes: simRoutes(hw),
    onLog: (msg, data) => telemetry.emit(msg, data ?? {}),
  });
  const cuss2Port = await cuss2.listen();
  let agent: SkyDevAgent | undefined;
  let skydevPort: number | undefined;
  if (opts.skydevPort !== null && hw.backend === 'virtual') {
    agent = new SkyDevAgent(hw, opts.skydevPort ?? 7701);
    skydevPort = await agent.listen();
  }
  telemetry.emit('platform.up', { backend: hw.backend, model: hw.model, cuss2Port, skydevPort: skydevPort ?? null });
  return {
    hw,
    cuss2Port,
    skydevPort,
    telemetry,
    async close() {
      await agent?.close();
      await cuss2.close();
      await hw.close();
      telemetry.close();
    },
  };
}
