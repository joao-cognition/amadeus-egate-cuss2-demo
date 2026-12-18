import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../../../shared/data';
import type { DoorName, LightColor } from '../../../shared/events';
import { type DeviceName, type DoorResult, GateHardware } from '../../hardware';
import { type Gpio, MockGpio, openPigpio } from './gpio';
import { findScannerDevice, HidScanner } from './hid-scanner';
import { StatusLeds } from './leds';
import { PresenceZone, type ZoneConfig } from './ultrasonic';
import { ServoDoor } from './servo-door';

export interface RpiPins {
  entryServo: number;
  exitServo: number;
  servo: { closedUs: number; openUs: number; travelMs: number };
  entryEndstop?: number;
  exitEndstop?: number;
  ledGreen: number;
  ledAmber: number;
  ledRed: number;
  buzzer?: number;
  zones: ZoneConfig[];
  zoneSampleMs: number;
  scannerDevice: string;
  camera: { enabled: boolean; command: string; args: string[] };
}

export function loadPins(): RpiPins {
  const file = process.env.RPI_PINS_FILE ?? join(ROOT, 'config', 'rpi-pins.json');
  return JSON.parse(readFileSync(file, 'utf8')) as RpiPins;
}

/**
 * Raspberry Pi e-gate lane: USB HID 2D scanner, two servo doors, RGB status LEDs + buzzer,
 * two HC-SR04 ultrasonic presence zones and an optional Pi camera. Exposed through the same
 * CUSS 2 platform server as the emulator.
 */
export class RaspberryPiGate extends GateHardware {
  readonly backend = 'rpi' as const;
  readonly model = 'Raspberry Pi e-gate lane';
  readonly devices: DeviceName[];
  private readonly doorDrives: Record<DoorName, ServoDoor>;
  private readonly leds: StatusLeds;
  private readonly zones: PresenceZone[];
  private scanner?: HidScanner;
  private sampler?: NodeJS.Timeout;

  static async create(opts: { gpio?: Gpio; pins?: RpiPins; scannerPath?: string | null } = {}): Promise<RaspberryPiGate> {
    const gpio = opts.gpio ?? (process.env.RPI_MOCK === '1' ? new MockGpio() : await openPigpio());
    return new RaspberryPiGate(gpio, opts.pins ?? loadPins(), opts.scannerPath);
  }

  constructor(private readonly gpio: Gpio, private readonly pins: RpiPins, scannerPath?: string | null) {
    super();
    const servo = pins.servo;
    this.doorDrives = {
      entry: new ServoDoor(gpio, { pin: pins.entryServo, ...servo, endstopPin: pins.entryEndstop }, (s) => this.setDoor('entry', s)),
      exit: new ServoDoor(gpio, { pin: pins.exitServo, ...servo, endstopPin: pins.exitEndstop }, (s) => this.setDoor('exit', s)),
    };
    this.leds = new StatusLeds(gpio, pins);
    this.zones = pins.zones.map((z) => new PresenceZone(gpio, z));
    this.devices = ['scanner', 'light', 'entryDoor', 'exitDoor', 'presence', ...(pins.camera.enabled ? (['camera'] as DeviceName[]) : [])];

    const path = scannerPath === null ? undefined : scannerPath ?? (pins.scannerDevice === 'auto' ? findScannerDevice() : pins.scannerDevice);
    if (path) {
      this.scanner = new HidScanner(path, (text) => {
        if (this.isEnabled('scanner')) this.injectRead('scanner', [{ dsTypes: ['DS_TYPES_SCAN_PDF417'], data: text, dataStatus: 'DS_OK', encoding: 'TEXT' }]);
      });
      this.scanner.start();
    } else if (scannerPath !== null) {
      this.status.scanner = 'NOT_REACHABLE';
      console.warn('[rpi] no USB HID barcode scanner found under /dev/input/by-id');
    }
    if (this.zones.length) this.sampler = setInterval(() => void this.sampleZones(), pins.zoneSampleMs);
  }

  async sampleZones(): Promise<void> {
    for (const z of this.zones) await z.sample();
    this.setPresence(this.zones.filter((z) => z.occupied).length);
  }

  zoneReadings(): Array<{ name: string; mm: number; occupied: boolean }> {
    return this.zones.map((z) => ({ name: z.cfg.name, mm: z.lastMm, occupied: z.occupied }));
  }

  async doorCommand(door: DoorName, cmd: 'OPEN' | 'CLOSE'): Promise<DoorResult> {
    const result = await this.doorDrives[door].move(cmd);
    if (result === 'JAMMED') this.status[door === 'entry' ? 'entryDoor' : 'exitDoor'] = 'HARDWARE_ERROR';
    return result;
  }

  protected applyLight(color: LightColor, blink: boolean): void {
    this.leds.set(color, blink);
  }

  enable(device: DeviceName): void {
    super.enable(device);
    if (device === 'camera' && this.pins.camera.enabled) {
      execFile(this.pins.camera.command, this.pins.camera.args, { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        if (err) return this.injectStatus('camera', 'HARDWARE_ERROR');
        this.injectRead('camera', [{ dsTypes: ['DS_TYPES_IMAGE_JPG'], data: stdout.toString('base64'), dataStatus: 'DS_OK', encoding: 'BASE64' }]);
      });
    }
  }

  async close(): Promise<void> {
    clearInterval(this.sampler);
    this.scanner?.stop();
    this.leds.close();
    this.gpio.close();
  }
}
