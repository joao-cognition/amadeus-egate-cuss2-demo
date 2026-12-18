import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startPlatform, type RunningPlatform } from '../src/platform/platform';
import { VirtualGate } from '../src/platform/backends/virtual';
import { Telemetry } from '../src/shared/telemetry';
import { loadPassengers } from '../src/shared/data';
import { boardingPassFor, faceCaptureFor, mrzFor } from '../src/shared/documents';
import { now } from '../src/shared/clock';
import type { TwinEvent } from '../src/shared/events';

process.env.GATE_CLOCK = '2026-03-14T09:30:00Z';

/** Virtual lane whose PIR count the test sets directly instead of simulated walkers. */
class TestLane extends VirtualGate {
  pir(count: number): void {
    this.setPresence(count);
  }
}

const seed = (ref: string) => loadPassengers().find((p) => p.ref === ref)!;
const lane = new TestLane(4);
const events: TwinEvent[] = [];
let plat: RunningPlatform;
let gate: typeof import('../src/gate/legacy/gate-skydev');

async function until(what: string, pred: () => boolean, ms = 8000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const since = (mark: number) => events.slice(mark);
const doorCmds = (mark: number, door: string) => since(mark).filter((e) => e.type === 'gate.door' && e.door === door).map((e) => e.cmd);
const alarms = (mark: number) => since(mark).filter((e) => e.type === 'gate.alarm' && e.kind === 'TAILGATING').map((e) => e.active);
const lastState = () => [...events].reverse().find((e) => e.type === 'gate.state')?.state;

async function admit(ref: string): Promise<void> {
  await until('scanner ready', () => lastState() === 'READY' && lane.isEnabled('scanner'));
  lane.injectRead('scanner', [{ dsTypes: ['DS_TYPES_SCAN_PDF417'], data: boardingPassFor(seed(ref), now()), dataStatus: 'DS_OK', encoding: 'TEXT' }]);
  await until('entry door open', () => lane.doorState('entry') === 'OPEN');
  lane.pir(1);
  await until('passport requested', () => lane.isEnabled('docreader'));
}

beforeAll(async () => {
  plat = await startPlatform({ hardware: lane, cuss2Port: 0, skydevPort: 0 });
  process.env.SKYDEV_AGENT = `127.0.0.1:${plat.skydevPort}`;
  gate = await import('../src/gate/legacy/gate-skydev');
  const telemetry = new Telemetry('gate');
  telemetry.addSink((e) => events.push(e));
  gate.start(telemetry);
});

afterAll(async () => {
  gate.stop();
  await plat.close();
});

describe('SkyDev lane - SKY-102 tailgating', () => {
  it('holds the exit while two people are in the mantrap and boards only the traveller', async () => {
    const mark = events.length;
    await admit('brennan');

    lane.pir(2);
    await until('TAILGATING alarm', () => alarms(mark).includes(true));
    await until('red blinking light', () => lane.lightState().color === 'red' && lane.lightState().blink);
    await until('entry reopened for the follower', () => lane.doorState('entry') === 'OPEN');
    // the traveller's passport is read but not checked while the follower is inside
    const p = seed('brennan');
    lane.injectRead('docreader', [{ dsTypes: ['DS_TYPES_CODELINE'], data: mrzFor(p, now())!, dataStatus: 'DS_OK', encoding: 'TEXT' }]);
    await new Promise((r) => setTimeout(r, 400));
    expect(doorCmds(mark, 'exit')).toEqual([]);
    expect(lane.doorState('exit')).toBe('CLOSED');
    expect(alarms(mark)).toEqual([true]);
    expect(since(mark).some((e) => e.type === 'gate.step' && e.step === 'passport' && e.status === 'ok')).toBe(false);

    lane.pir(1);
    await until('alarm cleared', () => alarms(mark).includes(false));
    expect(lane.doorState('entry')).toBe('CLOSED');
    expect(doorCmds(mark, 'exit')).toEqual([]);
    await until('face requested', () => lane.isEnabled('camera'));
    lane.injectRead('camera', [{ dsTypes: ['DS_TYPES_IMAGE_JPG'], data: faceCaptureFor(p), dataStatus: 'DS_OK', encoding: 'BASE64' }]);
    await until('exit open', () => lane.doorState('exit') === 'OPEN');

    lane.pir(0);
    await until('transaction end', () => since(mark).some((e) => e.type === 'gate.txn.end'));
    expect(since(mark).find((e) => e.type === 'gate.txn.end')?.outcome).toBe('BOARDED');
    expect(doorCmds(mark, 'exit')).toEqual(['OPEN', 'CLOSE']);
    expect(since(mark).filter((e) => e.type === 'gate.decision').map((e) => e.result)).toEqual(['ACCEPT']);
    expect(alarms(mark)).toEqual([true, false]);
    await until('READY', () => lastState() === 'READY');
  });

  it('keeps the exit closed and the alarm active until the follower leaves', async () => {
    const mark = events.length;
    await admit('okafor');

    lane.pir(2);
    await until('TAILGATING alarm', () => alarms(mark).includes(true));
    await new Promise((r) => setTimeout(r, 1500));
    expect(alarms(mark)).toEqual([true]);
    expect(lastState()).toBe('ALARM');
    expect(doorCmds(mark, 'exit')).toEqual([]);

    // both walk back out through the entry: nobody boards and the lane resets
    lane.pir(0);
    await until('transaction end', () => since(mark).some((e) => e.type === 'gate.txn.end'));
    expect(since(mark).find((e) => e.type === 'gate.txn.end')?.outcome).toBe('ABANDONED');
    expect(alarms(mark)).toEqual([true, false]);
    expect(doorCmds(mark, 'exit')).toEqual([]);
    await until('READY', () => lastState() === 'READY');
  });
});
