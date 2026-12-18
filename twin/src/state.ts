export interface TwinEvent {
  ts: number;
  src: string;
  type: string;
  [k: string]: any;
}

export type Phase = string;
export const STEPS = ['bcbp', 'flight', 'boarded', 'passport', 'face', 'doors'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<Step, string> = {
  bcbp: 'Boarding pass (IATA BCBP)',
  flight: 'Flight, date & gate',
  boarded: 'Not already boarded',
  passport: 'Passport (ICAO 9303 MRZ)',
  face: 'Face match',
  doors: 'Exit door & clearance',
};

export interface Person {
  id: string;
  name: string;
  label: string;
  phase: Phase;
  tailgater: boolean;
  breach?: boolean;
  present?: string;
  presentAt?: number;
  arrived: number;
  changed: number;
}

export interface Banner {
  kind: 'accept' | 'reject' | 'alarm' | 'oos' | 'offline' | 'notice' | 'breach';
  title: string;
  subtitle: string;
  at: number;
  sticky?: boolean;
}

export interface LogLine {
  ts: number;
  src: string;
  level: 'info' | 'ok' | 'warn' | 'err';
  text: string;
}

export interface TwinState {
  checks?: { typecheck?: boolean; test?: boolean; title: string };
  gateState: string;
  platform?: string;
  sdk?: string;
  fatal?: string;
  doors: { entry: string; exit: string };
  light: { color: string; blink: boolean };
  presence: number;
  steps: Record<Step, { status: string; detail: string }>;
  txn: number;
  current: { raw?: string; mrz?: string; passenger?: any; decision?: any };
  banner?: Banner;
  people: Map<string, Person>;
  log: LogLine[];
  decisions: Array<{ ts: number; result: string; reason?: string; ms?: number }>;
  alarms: Record<string, boolean>;
  alarmCount: number;
  enabled: Set<string>;
  flash: { scanner?: number; camera?: number; docreader?: number };
  scenario?: { id: string; title: string; passed?: boolean; checks?: any[] };
  hasWorld: boolean;
  breaches?: number;
  appState?: string;
  lastTs: number;
}

export function initialState(): TwinState {
  return {
    gateState: 'STARTING',
    doors: { entry: 'CLOSED', exit: 'CLOSED' },
    light: { color: 'off', blink: false },
    presence: 0,
    steps: Object.fromEntries(STEPS.map((s) => [s, { status: 'idle', detail: '' }])) as TwinState['steps'],
    txn: 0,
    current: {},
    people: new Map(),
    log: [],
    decisions: [],
    alarms: {},
    alarmCount: 0,
    breaches: 0,
    enabled: new Set(),
    flash: {},
    hasWorld: false,
    lastTs: 0,
  };
}

const REASON_TITLE: Record<string, string> = {
  WRONG_DATE: 'Wrong date', WRONG_GATE: 'Wrong gate', WRONG_FLIGHT: 'Flight not found', WRONG_AIRPORT: 'Wrong airport',
  ALREADY_BOARDED: 'Already boarded', PASSPORT_EXPIRED: 'Passport expired', PASSPORT_INVALID: 'Passport unreadable',
  NAME_MISMATCH: 'Name mismatch', PASSPORT_NOT_PRESENTED: 'No passport', FACE_MISMATCH: 'Face does not match',
  FACE_NOT_CAPTURED: 'Face not captured', BCBP_INVALID: 'Boarding pass not recognised',
};

function log(s: TwinState, e: TwinEvent, level: LogLine['level'], text: string) {
  s.log.unshift({ ts: e.ts, src: e.src, level, text });
  if (s.log.length > 120) s.log.length = 120;
}

const titleCase = (name: string) => (name ?? '').split('/').reverse().map((p) => p.charAt(0) + p.slice(1).toLowerCase()).join(' ');

/** Synthesises a passenger from gate events when the platform has no world model (Pi, sandbox). */
function synth(s: TwinState, e: TwinEvent, phase: Phase, name?: string) {
  if (s.hasWorld) return;
  const id = `txn-${s.txn}`;
  const p = s.people.get(id) ?? { id, name: name ?? 'PASSENGER', label: name ?? '', phase, tailgater: false, arrived: e.ts, changed: e.ts };
  if (name) p.name = name;
  p.phase = phase;
  p.changed = e.ts;
  s.people.set(id, p);
}

export function apply(s: TwinState, e: TwinEvent): void {
  s.lastTs = e.ts;
  switch (e.type) {
    case 'lab.start':
      Object.assign(s, initialState(), { platform: e.platform, checks: { title: e.title }, scenario: undefined, banner: undefined, fatal: undefined, appState: undefined, sdk: undefined });
      log(s, e, 'info', `Validation started · ${e.title}`);
      break;
    case 'lab.check':
      if (s.checks) s.checks[e.script as 'typecheck' | 'test'] = e.passed;
      log(s, e, e.passed ? 'ok' : 'err', `${e.script} ${e.passed ? 'passed' : 'failed'}`);
      break;
    case 'twin.reset':
      Object.assign(s, initialState(), { platform: s.platform, sdk: s.sdk, gateState: s.gateState, lastTs: e.ts });
      log(s, e, 'info', 'Simulation reset');
      break;
    case 'gate.state':
      s.gateState = e.state;
      if (e.platform) s.platform = e.platform;
      if (e.sdk) s.sdk = e.sdk;
      if (e.state === 'READY') {
        if (s.banner && (s.banner.kind === 'alarm' || s.banner.kind === 'oos' || s.banner.kind === 'offline')) s.banner = undefined;
        s.fatal = undefined;
      }
      if (e.state === 'OUT_OF_SERVICE') s.banner = { kind: 'oos', title: 'Out of service', subtitle: e.reason === 'DOOR_JAM' ? 'Door jam - staff assistance requested' : String(e.reason ?? ''), at: e.ts, sticky: true };
      if (e.state === 'OFFLINE') s.banner = { kind: 'offline', title: 'Gate offline', subtitle: e.error ?? 'Device link lost', at: e.ts, sticky: true };
      log(s, e, e.state === 'READY' ? 'ok' : e.state === 'OUT_OF_SERVICE' || e.state === 'OFFLINE' ? 'err' : 'info', `Gate ${e.state}${e.platform ? ` on ${e.platform === 'cuss2' ? 'CUSS 2' : 'SkyDev SDK v1'}` : ''}`);
      break;
    case 'gate.fatal':
      s.fatal = e.error;
      s.gateState = 'OFFLINE';
      if (e.platform) s.platform = e.platform;
      s.banner = { kind: 'offline', title: 'Gate cannot start', subtitle: e.error, at: e.ts, sticky: true };
      log(s, e, 'err', `FATAL ${e.error}`);
      break;
    case 'gate.txn.start':
      s.txn = e.txn;
      s.current = { raw: e.raw };
      for (const st of STEPS) s.steps[st] = { status: 'idle', detail: '' };
      synth(s, e, 'scanning');
      log(s, e, 'info', `Boarding pass read (${String(e.raw ?? '').length} chars)`);
      break;
    case 'gate.step':
      s.steps[e.step as Step] = { status: e.status, detail: e.detail ?? '' };
      if (e.status === 'ok' || e.status === 'fail') log(s, e, e.status === 'ok' ? 'ok' : 'err', `${STEP_LABEL[e.step as Step] ?? e.step}: ${e.detail}`);
      break;
    case 'gate.decision': {
      s.current.decision = e;
      s.current.passenger = e.passenger;
      s.decisions.push({ ts: e.ts, result: e.result, reason: e.reason, ms: e.ms });
      const who = e.passenger ? titleCase(e.passenger.name) : 'Passenger';
      if (e.result === 'ACCEPT') {
        s.banner = { kind: 'accept', title: 'Welcome aboard', subtitle: `${who} · ${e.passenger?.flight ?? ''} · seat ${e.passenger?.seat ?? ''}`, at: e.ts };
        log(s, e, 'ok', `ACCEPT ${who} ${e.passenger?.flight ?? ''} (${e.ms ?? '?'} ms)`);
      } else {
        s.banner = { kind: 'reject', title: 'Please see an agent', subtitle: `${REASON_TITLE[e.reason] ?? e.reason} · ${e.detail ?? ''}`, at: e.ts };
        log(s, e, 'err', `REJECT ${who}: ${e.reason} - ${e.detail ?? ''}`);
        if (e.stage === 'entry') synth(s, e, 'turned_away', e.passenger?.name);
      }
      break;
    }
    case 'gate.notice':
      s.banner = { kind: 'notice', title: e.code === 'TIMEOUT' ? 'Scan timed out' : 'Please scan again', subtitle: e.message, at: e.ts };
      log(s, e, 'warn', `${e.code}: ${e.message}`);
      break;
    case 'gate.alarm':
      s.alarms[e.kind] = Boolean(e.active);
      if (e.active) {
        s.alarmCount++;
        s.banner = e.kind === 'TAILGATING'
          ? { kind: 'alarm', title: 'Tailgating detected', subtitle: e.detail ?? 'One passenger at a time - please step back', at: e.ts, sticky: true }
          : { kind: 'oos', title: 'Out of service', subtitle: e.detail ?? e.kind, at: e.ts, sticky: true };
      } else if (s.banner?.kind === 'alarm') {
        s.banner = undefined;
      }
      log(s, e, e.active ? 'err' : 'ok', `ALARM ${e.kind} ${e.active ? 'RAISED' : 'cleared'}${e.detail ? ` - ${e.detail}` : ''}`);
      break;
    case 'gate.light':
    case 'light.state':
      s.light = { color: e.color, blink: Boolean(e.blink) };
      break;
    case 'door.state':
      s.doors[e.door as 'entry' | 'exit'] = e.state;
      if (e.state === 'OPEN' || e.state === 'CLOSED' || e.state === 'JAMMED') log(s, e, e.state === 'JAMMED' ? 'err' : 'info', `${e.door === 'entry' ? 'Entry' : 'Exit'} door ${e.state}`);
      if (!s.hasWorld && e.state === 'OPEN') synth(s, e, e.door === 'entry' ? (s.people.get(`txn-${s.txn}`)?.phase === 'mantrap' ? 'returned' : 'mantrap') : 'passed');
      break;
    case 'presence':
      s.presence = e.count;
      log(s, e, e.count >= 2 ? 'warn' : 'info', `Mantrap presence: ${e.count}`);
      break;
    case 'device.enabled':
      if (e.enabled) s.enabled.add(e.device);
      else s.enabled.delete(e.device);
      break;
    case 'device.read':
      s.flash[e.device as 'scanner'] = e.ts;
      break;
    case 'device.status':
      log(s, e, e.code === 'OK' ? 'info' : 'warn', `${e.device} reports ${e.code}`);
      break;
    case 'world.passenger': {
      s.hasWorld = true;
      const prev = s.people.get(e.id);
      const p: Person = prev ?? { id: e.id, name: e.name, label: e.label, phase: e.phase, tailgater: Boolean(e.tailgater), arrived: e.ts, changed: e.ts };
      p.phase = e.phase;
      p.changed = e.ts;
      if (e.breach) {
        p.breach = true;
        s.breaches = (s.breaches ?? 0) + 1;
        s.banner = { kind: 'breach', title: 'Undetected tailgater', subtitle: 'A second person walked airside - the gate raised no alarm', at: e.ts };
        log(s, e, 'err', 'Tailgater walked airside unchallenged');
      }
      if (!prev && e.tailgater) log(s, e, 'warn', 'Second person following into the lane');
      s.people.set(e.id, p);
      break;
    }
    case 'world.present': {
      const p = s.people.get(e.id);
      if (p) {
        p.present = e.document;
        p.presentAt = e.ts;
      }
      if (e.document === 'passport') s.current.mrz = e.raw;
      break;
    }
    case 'scenario.start':
      s.scenario = { id: e.id, title: e.title };
      log(s, e, 'info', `Scenario ${e.id}: ${e.title}`);
      break;
    case 'scenario.end':
      if (s.scenario) {
        s.scenario.passed = e.passed;
        s.scenario.checks = e.checks;
      }
      log(s, e, e.passed ? 'ok' : 'err', `Scenario ${e.passed ? 'PASSED' : 'FAILED'}`);
      break;
    case 'cuss2.app-state':
      s.appState = e.state;
      log(s, e, 'info', `CUSS 2 application state ${e.state}`);
      break;
    case 'cuss2.connect':
      log(s, e, 'info', 'CUSS 2 application connected (OAuth2 + WebSocket)');
      break;
    case 'platform.up':
      log(s, e, 'info', `Platform up: ${e.model}`);
      break;
    case 'gate.log':
      log(s, e, e.level === 'error' ? 'err' : e.level === 'warn' ? 'warn' : 'info', e.msg);
      break;
  }
}
