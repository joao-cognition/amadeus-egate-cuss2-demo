import { createReadStream, readdirSync, type ReadStream } from 'node:fs';

/**
 * USB HID 2D barcode scanners enumerate as keyboards. We read raw evdev input_event records
 * from /dev/input (64-bit layout: 16-byte timeval, u16 type, u16 code, s32 value) and decode
 * key presses with a US layout; ENTER terminates a scan.
 */
export const INPUT_EVENT_SIZE = 24;
const EV_KEY = 1;

const KEYS: Record<number, [string, string]> = {
  2: ['1', '!'], 3: ['2', '@'], 4: ['3', '#'], 5: ['4', '$'], 6: ['5', '%'], 7: ['6', '^'], 8: ['7', '&'], 9: ['8', '*'], 10: ['9', '('], 11: ['0', ')'],
  12: ['-', '_'], 13: ['=', '+'], 16: ['q', 'Q'], 17: ['w', 'W'], 18: ['e', 'E'], 19: ['r', 'R'], 20: ['t', 'T'], 21: ['y', 'Y'], 22: ['u', 'U'],
  23: ['i', 'I'], 24: ['o', 'O'], 25: ['p', 'P'], 26: ['[', '{'], 27: [']', '}'], 30: ['a', 'A'], 31: ['s', 'S'], 32: ['d', 'D'], 33: ['f', 'F'],
  34: ['g', 'G'], 35: ['h', 'H'], 36: ['j', 'J'], 37: ['k', 'K'], 38: ['l', 'L'], 39: [';', ':'], 40: ["'", '"'], 41: ['`', '~'], 43: ['\\', '|'],
  44: ['z', 'Z'], 45: ['x', 'X'], 46: ['c', 'C'], 47: ['v', 'V'], 48: ['b', 'B'], 49: ['n', 'N'], 50: ['m', 'M'], 51: [',', '<'], 52: ['.', '>'],
  53: ['/', '?'], 57: [' ', ' '],
};
const KEY_ENTER = 28;
const KEY_KPENTER = 96;
const SHIFTS = new Set([42, 54]);

export interface KeyEvent {
  type: number;
  code: number;
  value: number;
}

export function parseInputEvents(buf: Buffer): KeyEvent[] {
  const out: KeyEvent[] = [];
  for (let off = 0; off + INPUT_EVENT_SIZE <= buf.length; off += INPUT_EVENT_SIZE) {
    out.push({ type: buf.readUInt16LE(off + 16), code: buf.readUInt16LE(off + 18), value: buf.readInt32LE(off + 20) });
  }
  return out;
}

/** Turns key events into complete scans. */
export class KeyboardDecoder {
  private shift = false;
  private line = '';
  constructor(private readonly onScan: (text: string) => void) {}

  feed(events: KeyEvent[]): void {
    for (const e of events) {
      if (e.type !== EV_KEY) continue;
      if (SHIFTS.has(e.code)) {
        this.shift = e.value !== 0;
        continue;
      }
      if (e.value !== 1) continue;
      if (e.code === KEY_ENTER || e.code === KEY_KPENTER) {
        if (this.line) this.onScan(this.line);
        this.line = '';
        continue;
      }
      const k = KEYS[e.code];
      if (k) this.line += k[this.shift ? 1 : 0];
    }
  }
}

/** Builds evdev bytes for a string (used by tests and the mock smoke test). */
export function encodeAsKeyEvents(text: string): Buffer {
  const rev = new Map<string, [number, boolean]>();
  for (const [code, [lo, hi]] of Object.entries(KEYS)) {
    if (!rev.has(lo)) rev.set(lo, [Number(code), false]);
    if (!rev.has(hi)) rev.set(hi, [Number(code), true]);
  }
  const evs: KeyEvent[] = [];
  for (const ch of text) {
    const k = rev.get(ch);
    if (!k) continue;
    if (k[1]) evs.push({ type: EV_KEY, code: 42, value: 1 });
    evs.push({ type: EV_KEY, code: k[0], value: 1 }, { type: EV_KEY, code: k[0], value: 0 });
    if (k[1]) evs.push({ type: EV_KEY, code: 42, value: 0 });
  }
  evs.push({ type: EV_KEY, code: KEY_ENTER, value: 1 }, { type: EV_KEY, code: KEY_ENTER, value: 0 });
  const buf = Buffer.alloc(evs.length * INPUT_EVENT_SIZE);
  evs.forEach((e, i) => {
    buf.writeUInt16LE(e.type, i * INPUT_EVENT_SIZE + 16);
    buf.writeUInt16LE(e.code, i * INPUT_EVENT_SIZE + 18);
    buf.writeInt32LE(e.value, i * INPUT_EVENT_SIZE + 20);
  });
  return buf;
}

export function findScannerDevice(dir = '/dev/input/by-id'): string | undefined {
  try {
    const entries = readdirSync(dir).filter((f) => f.endsWith('-event-kbd'));
    const preferred = entries.find((f) => /barcode|scanner|scan|honeywell|zebra|datalogic|newland|netum|eyoyo/i.test(f));
    const pick = preferred;
    return pick ? `${dir}/${pick}` : undefined;
  } catch {
    return undefined;
  }
}

export class HidScanner {
  private stream?: ReadStream;
  private pending = Buffer.alloc(0);
  constructor(private readonly path: string, private readonly onScan: (text: string) => void) {}

  start(): void {
    const decoder = new KeyboardDecoder(this.onScan);
    this.stream = createReadStream(this.path);
    this.stream.on('data', (chunk) => {
      this.pending = Buffer.concat([this.pending, chunk as Buffer]);
      const whole = this.pending.length - (this.pending.length % INPUT_EVENT_SIZE);
      decoder.feed(parseInputEvents(this.pending.subarray(0, whole)));
      this.pending = this.pending.subarray(whole);
    });
    this.stream.on('error', (err) => console.error(`[rpi] scanner ${this.path}: ${err.message}`));
  }

  stop(): void {
    this.stream?.destroy();
  }
}
