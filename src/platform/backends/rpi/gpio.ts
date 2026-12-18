/** Minimal GPIO surface used by the Raspberry Pi backend; pigpio on the Pi, a mock everywhere else. */
export interface Gpio {
  output(pin: number, level: 0 | 1): void;
  servo(pin: number, pulseUs: number): void;
  input(pin: number, pullUp?: boolean): 0 | 1;
  /** Sends a trigger pulse and resolves with the echo high time in microseconds (0 = no echo). */
  pulseIn(trigPin: number, echoPin: number, timeoutMs?: number): Promise<number>;
  close(): void;
}

export async function openPigpio(): Promise<Gpio> {
  let pigpio: any;
  try {
    pigpio = await import(/* @vite-ignore */ 'pigpio' as string);
  } catch {
    throw new Error("The 'pigpio' module is not installed. On the Pi run: npm install pigpio (needs the pigpio C library, Raspberry Pi 4 or earlier).");
  }
  const { Gpio: PGpio } = pigpio.default ?? pigpio;
  const pins = new Map<string, any>();
  const pin = (n: number, mode: 'out' | 'in' | 'echo') => {
    const key = `${n}:${mode}`;
    if (!pins.has(key)) {
      const opts = mode === 'out' ? { mode: PGpio.OUTPUT } : mode === 'echo' ? { mode: PGpio.INPUT, alert: true } : { mode: PGpio.INPUT, pullUpDown: PGpio.PUD_UP };
      pins.set(key, new PGpio(n, opts));
    }
    return pins.get(key);
  };
  return {
    output: (n, level) => pin(n, 'out').digitalWrite(level),
    servo: (n, us) => pin(n, 'out').servoWrite(Math.round(us)),
    input: (n) => pin(n, 'in').digitalRead() as 0 | 1,
    pulseIn: (trig, echo, timeoutMs = 60) =>
      new Promise((resolve) => {
        const e = pin(echo, 'echo');
        let start = 0;
        const done = (us: number) => {
          e.removeListener('alert', onAlert);
          clearTimeout(timer);
          resolve(us);
        };
        const onAlert = (level: number, tick: number) => {
          if (level === 1) start = tick;
          else if (start) done((tick >>> 0) - (start >>> 0));
        };
        e.on('alert', onAlert);
        const timer = setTimeout(() => done(0), timeoutMs);
        pin(trig, 'out').trigger(10, 1);
      }),
    close: () => {
      for (const p of pins.values()) p.removeAllListeners?.('alert');
      pigpio.terminate?.();
    },
  };
}

/** Records every call; distances per echo pin can be scripted for tests and --mock runs. */
export class MockGpio implements Gpio {
  readonly calls: string[] = [];
  readonly levels = new Map<number, 0 | 1>();
  readonly echoUs = new Map<number, number>();
  output(pin: number, level: 0 | 1): void {
    this.levels.set(pin, level);
    this.calls.push(`out ${pin}=${level}`);
  }
  servo(pin: number, pulseUs: number): void {
    this.calls.push(`servo ${pin}=${pulseUs}`);
  }
  input(pin: number): 0 | 1 {
    return this.levels.get(pin) ?? 1;
  }
  async pulseIn(_trig: number, echo: number): Promise<number> {
    return this.echoUs.get(echo) ?? 0;
  }
  close(): void {
    this.calls.push('close');
  }
}
