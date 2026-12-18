import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { DoorName, LightColor, PassengerPhase } from '../../shared/events';
import { TERMINAL_PHASES } from '../../shared/events';
import type { PassengerSeed } from '../../shared/data';
import { loadCrowd, loadPassengers } from '../../shared/data';
import { now } from '../../shared/clock';
import { boardingPassFor, faceCaptureFor, mrzFor } from '../../shared/documents';
import { type DoorResult, GateHardware } from '../hardware';

export type ScanBehaviour = 'ok' | 'media_absent' | 'timeout';

export interface PassengerSpec extends PassengerSeed {
  /** Sequence of scan attempts; the passenger gives up after a TIMEOUT. */
  scan?: ScanBehaviour[];
  /** A second person who tries to follow this passenger through the lane. */
  tailgater?: boolean;
}

export interface Faults {
  entryDoor?: 'jam';
  exitDoor?: 'jam';
}

interface Person {
  id: string;
  label: string;
  name: string;
  phase: PassengerPhase;
  tailgater: boolean;
  leadId?: string;
}

const DOOR_TRAVEL_MS = 550;

/**
 * Virtual e-gate lane: simulated devices plus a small "world" of passengers who walk up,
 * present documents and react to the doors and lights exactly as the gate drives them.
 */
export class VirtualGate extends GateHardware {
  readonly backend = 'virtual' as const;
  readonly model = 'Virtual e-gate lane (emulator)';
  readonly world = new EventEmitter();
  faults: Faults = {};
  private people = new Map<string, Person>();
  private laneQueue: Promise<void> = Promise.resolve();
  private doorOps: Record<DoorName, number> = { entry: 0, exit: 0 };
  private closed = false;

  constructor(private readonly speed = Number(process.env.SIM_SPEED ?? 1)) {
    super();
    this.world.setMaxListeners(0);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms / this.speed));
  }

  private async waitFor(pred: () => boolean, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs / this.speed;
    while (!pred()) {
      if (this.closed || Date.now() > deadline) return false;
      await new Promise((r) => setTimeout(r, 20));
    }
    return true;
  }

  async doorCommand(door: DoorName, cmd: 'OPEN' | 'CLOSE'): Promise<DoorResult> {
    const op = ++this.doorOps[door];
    const current = this.doors[door];
    if (current === 'JAMMED') return 'JAMMED';
    if ((cmd === 'OPEN' && current === 'OPEN') || (cmd === 'CLOSE' && current === 'CLOSED')) return 'OK';
    this.setDoor(door, cmd === 'OPEN' ? 'OPENING' : 'CLOSING');
    const jam = cmd === 'OPEN' && this.faults[door === 'entry' ? 'entryDoor' : 'exitDoor'] === 'jam';
    await this.sleep(jam ? DOOR_TRAVEL_MS / 2 : DOOR_TRAVEL_MS);
    if (jam) {
      this.status[door === 'entry' ? 'entryDoor' : 'exitDoor'] = 'HARDWARE_ERROR';
      this.setDoor(door, 'JAMMED');
      return 'JAMMED';
    }
    if (op !== this.doorOps[door]) return 'OK';
    this.setDoor(door, cmd === 'OPEN' ? 'OPEN' : 'CLOSED');
    return 'OK';
  }

  protected applyLight(_color: LightColor, _blink: boolean): void {}

  reset(): void {
    this.faults = {};
    this.people.clear();
    this.presence = 0;
    for (const d of Object.keys(this.status)) delete this.status[d as keyof typeof this.status];
    this.doors = { entry: 'CLOSED', exit: 'CLOSED' };
    this.laneQueue = Promise.resolve();
    this.world.emit('reset');
  }

  people_(): Person[] {
    return [...this.people.values()];
  }

  private generated = 0;

  /** A fresh, valid passenger on ZZ1042 built from the crowd name pool in data/passengers.json. */
  generatePassenger(): PassengerSeed {
    const crowd = loadCrowd();
    const n = this.generated++;
    const name = crowd.names[n % crowd.names.length];
    const nat = crowd.nationalities[n % crowd.nationalities.length];
    const rnd = (len: number, chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') => Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    return {
      ref: `crowd-${n}`, name, pnr: rnd(6), flight: 'ZZ1042', date: 'today', cabin: 'Y',
      seat: `${String(4 + Math.floor(Math.random() * 28)).padStart(3, '0')}${'ABCDEF'[Math.floor(Math.random() * 6)]}`,
      seq: String(100 + n).padStart(4, '0'),
      passport: { number: `${nat.slice(0, 2)}${rnd(7, '0123456789')}`, nationality: nat, dob: `19${70 + (n % 30)}-0${1 + (n % 9)}-1${n % 10}`, sex: n % 2 ? 'M' : 'F', expiry: '+5y' },
    };
  }

  /** Adds a passenger (a preset from data/passengers.json, or generated) to the queue. */
  spawn(input: Partial<PassengerSpec> & { ref?: string; generate?: boolean }): { id: string; done: Promise<PassengerPhase> } {
    const seed = input.generate ? this.generatePassenger() : input.ref ? loadPassengers().find((p) => p.ref === input.ref) : undefined;
    if (input.ref && !seed) throw new Error(`Unknown passenger preset '${input.ref}'`);
    const { generate: _g, ...rest } = input;
    const spec = { ...seed, ...rest, ref: seed?.ref ?? rest.ref } as PassengerSpec;
    const person: Person = { id: randomUUID().slice(0, 8), label: spec.ref ?? spec.name, name: spec.name, phase: 'queue', tailgater: false };
    this.people.set(person.id, person);
    this.phase(person, 'queue');
    const done = new Promise<PassengerPhase>((resolve) => {
      this.laneQueue = this.laneQueue.then(async () => {
        const result = await this.runPassenger(person, spec).catch(() => 'gave_up' as PassengerPhase);
        resolve(result);
      });
    });
    return { id: person.id, done };
  }

  private phase(p: Person, phase: PassengerPhase, extra: Record<string, unknown> = {}): void {
    p.phase = phase;
    this.world.emit('passenger', { id: p.id, name: p.name, label: p.label, phase, tailgater: p.tailgater, leadId: p.leadId, ...extra });
  }

  private isReject(): boolean {
    return this.light.color === 'red' && !this.light.blink;
  }

  private async runPassenger(p: Person, spec: PassengerSpec): Promise<PassengerPhase> {
    const today = now();
    this.phase(p, 'scanning', { flight: spec.flight, seat: spec.seat });
    await this.sleep(1100);
    const attempts = spec.scan?.length ? spec.scan : ['ok' as ScanBehaviour];
    let scanned = false;
    for (const attempt of attempts) {
      if (!(await this.waitFor(() => this.isEnabled('scanner'), 20000))) break;
      await this.sleep(500);
      if (attempt === 'media_absent') {
        this.injectStatus('scanner', 'MEDIA_ABSENT');
        await this.sleep(1600);
        continue;
      }
      if (attempt === 'timeout') {
        this.injectStatus('scanner', 'TIMEOUT');
        await this.sleep(1600);
        break;
      }
      const raw = boardingPassFor(spec, today);
      this.world.emit('present', { id: p.id, document: 'boarding-pass', raw });
      this.injectRead('scanner', [{ dsTypes: ['DS_TYPES_SCAN_PDF417'], data: raw, dataStatus: 'DS_OK', encoding: 'TEXT' }]);
      scanned = true;
      break;
    }
    if (!scanned) {
      this.phase(p, 'gave_up');
      return this.finish(p);
    }

    const admitted = await this.waitFor(() => this.doors.entry === 'OPEN' || this.isReject(), 9000);
    if (!admitted || this.doors.entry !== 'OPEN') {
      await this.sleep(900);
      this.phase(p, 'turned_away');
      return this.finish(p);
    }

    this.phase(p, 'entering');
    await this.sleep(500);
    this.setPresence(this.presence + 1);
    this.phase(p, 'mantrap');

    let follower: Person | undefined;
    if (spec.tailgater) {
      follower = { id: `${p.id}-t`, label: 'tailgater', name: 'UNKNOWN/TAILGATER', phase: 'queue', tailgater: true, leadId: p.id };
      this.people.set(follower.id, follower);
      this.phase(follower, 'scanning');
      await this.sleep(250);
      if (this.doorState('entry') === 'OPEN' || this.doorState('entry') === 'CLOSING') {
        this.phase(follower, 'entering');
        await this.sleep(300);
        this.setPresence(this.presence + 1);
        this.phase(follower, 'mantrap');
      } else {
        this.phase(follower, 'stepped_back');
      }
    }

    const today2 = now();
    let passportShown = false;
    let faceShown = false;
    const deadline = Date.now() + 45000 / this.speed;
    while (!this.closed && Date.now() < deadline) {
      if (!passportShown && this.isEnabled('docreader') && spec.passport) {
        passportShown = true;
        await this.sleep(700);
        const mrz = mrzFor(spec, today2)!;
        this.world.emit('present', { id: p.id, document: 'passport', raw: mrz });
        this.injectRead('docreader', [{ dsTypes: ['DS_TYPES_CODELINE'], data: mrz, dataStatus: 'DS_OK', encoding: 'TEXT' }]);
        continue;
      }
      if (!faceShown && this.isEnabled('camera')) {
        faceShown = true;
        await this.sleep(500);
        this.world.emit('present', { id: p.id, document: 'face' });
        this.injectRead('camera', [{ dsTypes: ['DS_TYPES_IMAGE_JPG'], data: faceCaptureFor(spec), dataStatus: 'DS_OK', encoding: 'BASE64' }]);
        continue;
      }
      if (this.doors.exit === 'OPEN') {
        this.phase(p, 'exiting');
        await this.sleep(550);
        this.setPresence(this.presence - 1);
        this.phase(p, 'passed');
        if (follower?.phase === 'mantrap') {
          await this.sleep(300);
          if (this.doors.exit === 'OPEN' || this.doors.exit === 'CLOSING') {
            this.phase(follower, 'exiting');
            await this.sleep(450);
            this.setPresence(this.presence - 1);
            this.phase(follower, 'passed', { breach: true });
          }
        }
        return this.finish(p, follower);
      }
      if (this.doors.entry === 'OPEN') {
        if (follower?.phase === 'mantrap') {
          await this.sleep(450);
          this.phase(follower, 'returning');
          await this.sleep(500);
          this.setPresence(this.presence - 1);
          this.phase(follower, 'stepped_back');
          continue;
        }
        if (!this.isReject()) {
          await new Promise((r) => setTimeout(r, 30));
          continue;
        }
        await this.sleep(400);
        this.phase(p, 'returning');
        await this.sleep(600);
        this.setPresence(this.presence - 1);
        this.phase(p, 'returned');
        return this.finish(p, follower);
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    this.phase(p, 'held');
    return this.finish(p, follower);
  }

  private async finish(p: Person, follower?: Person): Promise<PassengerPhase> {
    if (follower && !TERMINAL_PHASES.includes(follower.phase)) this.phase(follower, 'held');
    await this.sleep(400);
    return p.phase;
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}
