import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../shared/data';
import type { TwinEvent } from '../shared/events';
import { TERMINAL_PHASES } from '../shared/events';
import { startPlatform, DEFAULT_CLIENT_ID, DEFAULT_CLIENT_SECRET } from '../platform/platform';
import { VirtualGate, type Faults, type PassengerSpec } from '../platform/backends/virtual';
import { TwinHub, type Replay } from '../twin-server/hub';

export type GatePlatform = 'skydev' | 'cuss2';

export interface PassengerExpect {
  decision: 'ACCEPT' | 'REJECT' | 'NONE';
  reason?: string;
  outcome: string;
}

export interface Scenario {
  id: string;
  title: string;
  tickets?: string[];
  faults?: Faults;
  passengers: Array<Partial<PassengerSpec> & { ref: string; expect: PassengerExpect }>;
  expect: {
    alarms?: string[];
    alarmsCleared?: boolean;
    tailgater?: string;
    finalGateState?: string;
    breaches?: number;
    notices?: string[];
    entryDoorNeverOpened?: boolean;
    exitDoorNeverOpened?: boolean;
  };
}

export interface Check {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

export type Status = 'PASS' | 'FAIL' | 'PENDING';

export interface ScenarioResult {
  id: string;
  title: string;
  platform: GatePlatform;
  tickets: string[];
  pendingTickets: string[];
  passed: boolean;
  status: Status;
  checks: Check[];
  durationMs: number;
  fatal?: string;
  replay: Replay;
}

export const SCENARIO_DIR = join(ROOT, 'scenarios');
export const GATE_CLOCK = '2026-03-14T09:30:00Z';

export function loadScenarios(only?: string[]): Scenario[] {
  return readdirSync(SCENARIO_DIR)
    .filter((f) => /^\d+-.*\.json$/.test(f))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(SCENARIO_DIR, f), 'utf8')) as Scenario)
    .filter((s) => !only?.length || only.some((o) => s.id.startsWith(o)));
}

export function loadPendingTickets(): string[] {
  return Object.keys(JSON.parse(readFileSync(join(SCENARIO_DIR, 'pending-tickets.json'), 'utf8')).pending ?? {});
}

function git(cmd: string): string | undefined {
  try {
    return execSync(`git ${cmd}`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function startGate(platform: GatePlatform, env: Record<string, string>): ChildProcess {
  const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'src', 'gate', 'index.ts')], {
    cwd: ROOT,
    env: { ...process.env, ...env, GATE_PLATFORM: platform, TELEMETRY_ECHO: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.resume();
  child.stderr?.resume();
  return child;
}

export async function runScenario(s: Scenario, platform: GatePlatform, opts: { speed: number; pending: string[]; publish?: (event: TwinEvent) => void }): Promise<ScenarioResult> {
  const started = Date.now();
  process.env.GATE_CLOCK = GATE_CLOCK;
  const events: TwinEvent[] = [];
  const hub = new TwinHub({ port: 0, host: '127.0.0.1', mode: 'test' });
  hub.onEvent((e) => {
    events.push(e);
    opts.publish?.(e);
  });
  const hubPort = await hub.listen();
  const hw = new VirtualGate(opts.speed);
  hw.faults = s.faults ?? {};
  const plat = await startPlatform({ hardware: hw, cuss2Port: 0, skydevPort: platform === 'skydev' ? 0 : null, telemetrySink: (e) => hub.ingest(e) });
  hub.ingest({ ts: Date.now(), src: 'runner', type: 'scenario.start', id: s.id, title: s.title, platform });

  let exitCode: number | null = null;
  const gate = startGate(platform, {
    SKYDEV_AGENT: `127.0.0.1:${plat.skydevPort}`,
    CUSS2_URL: `http://127.0.0.1:${plat.cuss2Port}`,
    CUSS2_CLIENT_ID: DEFAULT_CLIENT_ID,
    CUSS2_CLIENT_SECRET: DEFAULT_CLIENT_SECRET,
    TWIN_HUB: `ws://127.0.0.1:${hubPort}/ingest`,
    GATE_CLOCK,
  });
  gate.on('exit', (code) => (exitCode = code ?? -1));

  const checks: Check[] = [];
  const check = (name: string, expected: unknown, actual: unknown) => {
    const e = String(expected);
    const a = String(actual);
    checks.push({ name, expected: e, actual: a, ok: e === a });
  };

  const deadline = Date.now() + 15000;
  const isReady = () => events.some((e) => e.type === 'gate.state' && e.state === 'READY');
  const fatalEvent = () => events.find((e) => e.type === 'gate.fatal');
  while (!isReady() && exitCode === null && !fatalEvent() && Date.now() < deadline) await sleep(50);
  await sleep(150);
  let fatal = fatalEvent()?.error as string | undefined;
  if (!isReady()) {
    fatal ??= exitCode !== null ? `gate process exited with code ${exitCode}` : 'gate did not reach READY within 15 s';
    check('gate reaches READY', 'READY', 'NOT READY');
  } else {
    const runs = s.passengers.map(({ expect: _x, ...spec }) => hw.spawn(spec));
    const timeout = sleep(90000 / opts.speed).then(() => 'timeout');
    await Promise.race([Promise.all(runs.map((r) => r.done)), timeout]);
    await sleep(2600);
  }

  const decisions = events.filter((e) => e.type === 'gate.decision');
  const people = new Map<string, TwinEvent>();
  for (const e of events.filter((e) => e.type === 'world.passenger')) people.set(e.id as string, e);
  const mains = [...people.values()].filter((p) => !p.tailgater);
  const used = new Set<TwinEvent>();
  s.passengers.forEach((p, i) => {
    const person = mains[i];
    const label = `#${i + 1} ${p.ref}`;
    const name = person?.name as string | undefined;
    const d = name ? decisions.find((x) => !used.has(x) && (x.passenger as { name?: string } | null)?.name === name) : undefined;
    if (d) used.add(d);
    if (fatal && !isReady()) return;
    check(`${label} decision`, p.expect.reason ? `${p.expect.decision}:${p.expect.reason}` : p.expect.decision, d ? (d.reason ? `${d.result}:${d.reason}` : d.result) : 'NONE');
    check(`${label} outcome`, p.expect.outcome, person?.phase ?? 'not seen');
  });

  if (!fatal || isReady()) {
    const x = s.expect;
    const alarms = [...new Set(events.filter((e) => e.type === 'gate.alarm' && e.active).map((e) => e.kind as string))].sort();
    if (x.alarms) check('alarms raised', [...x.alarms].sort().join(',') || 'none', alarms.join(',') || 'none');
    if (x.alarmsCleared) {
      const open = new Map<string, boolean>();
      for (const e of events.filter((e) => e.type === 'gate.alarm')) open.set(e.kind as string, Boolean(e.active));
      check('alarms cleared', 'yes', [...open.values()].some(Boolean) ? 'no' : 'yes');
    }
    if (x.tailgater) {
      const t = [...people.values()].find((p) => p.tailgater);
      check('tailgater outcome', x.tailgater, t?.phase ?? 'not seen');
    }
    if (x.tailgater === 'stepped_back') {
      // Check the independent lane observations, including the interval before
      // the controller receives its next sensor poll.
      const double = events.findIndex(e => e.type === 'presence' && Number(e.count) > 1);
      const single = events.findIndex((e, i) => i > double && e.type === 'presence' && e.count === 1);
      const closed = events.findIndex((e, i) => i > single && e.type === 'door.state' && e.door === 'entry' && e.state === 'CLOSED');
      const held = events.slice(double, closed);
      const alarm = events.filter(e => e.type === 'gate.alarm' && e.kind === 'TAILGATING');
      check('alarm raised then cleared', 'true,false', alarm.map(e => e.active).join(','));
      check('alarm cleared after single occupancy and entry closure', true,
        double >= 0 && single > double && closed > single && events.indexOf(alarm[1]) > closed);
      check('red light flashing during hold', true,
        held.some(e => e.type === 'light.state' && e.color === 'red' && e.blink));
      check('exit held until entry reclosed', true,
        !held.some(e => e.door === 'exit' && (e.cmd === 'OPEN' || e.state === 'OPENING' || e.state === 'OPEN')));
      check('identity checks paused during hold', true,
        !held.some(e => e.type === 'device.enabled' && e.enabled && (e.device === 'docreader' || e.device === 'camera')));
      check('boarding decisions', s.passengers.filter(p => p.expect.decision === 'ACCEPT').length,
        decisions.filter(e => e.result === 'ACCEPT').length);
    }
    if (x.breaches !== undefined) {
      check('tailgating breaches', x.breaches, events.filter((e) => e.type === 'world.passenger' && e.breach).length);
    }
    if (x.notices) {
      const notices = new Set(events.filter((e) => e.type === 'gate.notice').map((e) => e.code as string));
      for (const n of x.notices) check(`notice ${n} shown`, 'yes', notices.has(n) ? 'yes' : 'no');
    }
    if (x.entryDoorNeverOpened) check('entry door stayed closed', 'yes', events.some((e) => e.type === 'door.state' && e.door === 'entry' && e.state === 'OPEN') ? 'no' : 'yes');
    if (x.exitDoorNeverOpened) check('exit door stayed closed', 'yes', events.some((e) => e.type === 'door.state' && e.door === 'exit' && e.state === 'OPEN') ? 'no' : 'yes');
    if (x.finalGateState) {
      const last = [...events].reverse().find((e) => e.type === 'gate.state');
      check('final gate state', x.finalGateState, last?.state ?? 'unknown');
    }
    const stuck = [...people.values()].filter((p) => !TERMINAL_PHASES.includes(p.phase as never));
    check('all passengers finished', 'yes', stuck.length ? `no (${stuck.map((p) => p.phase).join(',')})` : 'yes');
  }

  const passed = checks.length > 0 && checks.every((c) => c.ok);
  hub.ingest({ ts: Date.now(), src: 'runner', type: 'scenario.end', id: s.id, passed, fatal: fatal ?? null, checks });
  gate.kill('SIGTERM');
  await sleep(200);
  if (exitCode === null) gate.kill('SIGKILL');
  await plat.close();
  await hub.close();

  const tickets = [...new Set([...(s.tickets ?? []), ...(platform === 'cuss2' ? ['SKY-101'] : [])])];
  const pendingTickets = tickets.filter((t) => opts.pending.includes(t));
  const status: Status = pendingTickets.length ? 'PENDING' : passed ? 'PASS' : 'FAIL';
  return {
    id: s.id,
    title: s.title,
    platform,
    tickets,
    pendingTickets,
    passed,
    status,
    checks,
    durationMs: Date.now() - started,
    fatal,
    replay: {
      format: 'egate-twin-replay/1',
      title: `${s.title} (${platform}) - ${passed ? 'PASS' : 'FAIL'}`,
      scenario: s.id,
      platform,
      result: passed ? 'PASS' : 'FAIL',
      createdAt: new Date().toISOString(),
      git: { branch: process.env.GITHUB_HEAD_REF || git('rev-parse --abbrev-ref HEAD'), commit: process.env.GITHUB_SHA || git('rev-parse --short HEAD') },
      events: [...events].sort((a, b) => a.ts - b.ts),
    },
  };
}
