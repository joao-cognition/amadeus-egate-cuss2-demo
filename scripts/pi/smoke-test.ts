/**
 * Hardware smoke test for the Raspberry Pi lane. On the Pi: sudo npx tsx scripts/pi/smoke-test.ts
 * Anywhere else: RPI_MOCK=1 npx tsx scripts/pi/smoke-test.ts --mock (mocked GPIO, scripted scan).
 */
import { decodeBoardingPass } from '../../src/gate/domain/boarding-pass';
import { MockGpio } from '../../src/platform/backends/rpi/gpio';
import { RaspberryPiGate, loadPins } from '../../src/platform/backends/rpi/rpi-gate';

const mock = process.argv.includes('--mock');
const results: Array<[string, boolean, string]> = [];
const record = (name: string, ok: boolean, detail = '') => {
  results.push([name, ok, detail]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  - ${detail}` : ''}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const gpio = mock ? new MockGpio() : undefined;
if (gpio) {
  gpio.echoUs.set(6, 1500);
  gpio.echoUs.set(26, 6000);
}
const pins = loadPins();
if (mock) {
  pins.entryEndstop = undefined;
  pins.exitEndstop = undefined;
  pins.servo.travelMs = 24;
}
const gate = await RaspberryPiGate.create({ gpio, pins, scannerPath: mock ? null : undefined });

for (const color of ['green', 'amber', 'red'] as const) {
  gate.setLight(color, false);
  await sleep(mock ? 10 : 600);
}
gate.setLight('red', true);
await sleep(mock ? 10 : 1200);
gate.setLight('off', false);
record('status LEDs + buzzer cycled', true, mock ? 'mock' : 'check visually: green, amber, red, red blinking with buzzer');

for (const door of ['entry', 'exit'] as const) {
  const open = await gate.doorCommand(door, 'OPEN');
  await sleep(mock ? 10 : 800);
  const close = await gate.doorCommand(door, 'CLOSE');
  record(`${door} door servo open/close`, open === 'OK' && close === 'OK', `${open}/${close}`);
}

for (let i = 0; i < 3; i++) await gate.sampleZones();
const zones = gate.zoneReadings();
record('ultrasonic presence zones respond', zones.every((z) => Number.isFinite(z.mm)), zones.map((z) => `${z.name}=${z.mm}mm${z.occupied ? ' (occupied)' : ''}`).join(', '));

gate.enable('scanner');
const scan = new Promise<string>((resolve, reject) => {
  const off = gate.on((e) => {
    if (e.kind === 'read' && e.device === 'scanner') {
      off();
      resolve(e.records[0].data);
    }
  });
  setTimeout(() => reject(new Error('no scan within 30 s')), 30000);
});
if (mock) gate.injectRead('scanner', [{ dsTypes: ['DS_TYPES_SCAN_PDF417'], data: 'M1OKAFOR/AMARA        EXK7Q2M LHRNCEZZ 1042 073Y014C0042 106>60000' }]);
else console.log('Scan any IATA boarding pass (PDF417/Aztec/QR) within 30 s...');
try {
  const raw = await scan;
  const bp = decodeBoardingPass(raw, new Date().getUTCFullYear());
  record('USB HID scanner reads a BCBP', true, `${bp.passengerName} ${bp.flight} ${bp.flightDate}`);
} catch (err) {
  record('USB HID scanner reads a BCBP', false, (err as Error).message);
}

await gate.close();
const failed = results.filter((r) => !r[1]).length;
console.log(`\n${results.length - failed}/${results.length} checks passed${mock ? ' (MOCKED GPIO - not a hardware result)' : ''}`);
process.exit(failed ? 1 : 0);
