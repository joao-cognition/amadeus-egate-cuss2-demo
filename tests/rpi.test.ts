import { describe, expect, it } from 'vitest';
import { encodeAsKeyEvents, KeyboardDecoder, parseInputEvents } from '../src/platform/backends/rpi/hid-scanner';
import { echoToMm } from '../src/platform/backends/rpi/ultrasonic';
import { MockGpio } from '../src/platform/backends/rpi/gpio';
import { RaspberryPiGate, loadPins } from '../src/platform/backends/rpi/rpi-gate';

describe('Raspberry Pi backend (mocked GPIO)', () => {
  it('decodes a BCBP typed by a USB HID scanner', () => {
    const bcbp = 'M1OKAFOR/AMARA        EXK7Q2M LHRNCEZZ 1042 073Y014C0042 106>60000';
    const scans: string[] = [];
    new KeyboardDecoder((s) => scans.push(s)).feed(parseInputEvents(encodeAsKeyEvents(bcbp)));
    expect(scans).toEqual([bcbp]);
  });
  it('converts HC-SR04 echo time to millimetres', () => {
    expect(echoToMm(2915)).toBe(500);
    expect(echoToMm(0)).toBe(Infinity);
  });
  it('drives servos, LEDs and counts people from two presence zones', async () => {
    const gpio = new MockGpio();
    const pins = { ...loadPins(), servo: { closedUs: 1000, openUs: 2000, travelMs: 24 } };
    const gate = await RaspberryPiGate.create({ gpio, pins, scannerPath: null });
    expect(await gate.doorCommand('entry', 'OPEN')).toBe('OK');
    expect(gpio.calls).toContain('servo 12=2000');
    gate.setLight('red', false);
    expect(gpio.levels.get(22)).toBe(1);
    gpio.echoUs.set(6, 1000);
    gpio.echoUs.set(26, 1000);
    await gate.sampleZones();
    await gate.sampleZones();
    expect(gate.presenceCount()).toBe(2);
    gpio.levels.set(16, 0);
    expect(await gate.doorCommand('entry', 'CLOSE')).toBe('OK');
    expect(await gate.doorCommand('entry', 'OPEN')).toBe('JAMMED');
    await gate.close();
  });
});
