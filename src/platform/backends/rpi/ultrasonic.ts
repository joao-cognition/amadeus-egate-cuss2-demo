import type { Gpio } from './gpio';

/** HC-SR04: distance = echo time x speed of sound / 2 (343 m/s at 20 C => 0.1715 mm/us). */
export const echoToMm = (us: number): number => (us > 0 ? Math.round(us * 0.1715) : Infinity);

export interface ZoneConfig {
  name: string;
  trig: number;
  echo: number;
  occupiedBelowMm: number;
}

/** One ultrasonic sensor watching half of the mantrap. Debounced over 2 consecutive samples. */
export class PresenceZone {
  occupied = false;
  lastMm = Infinity;
  private streak = 0;

  constructor(private readonly gpio: Gpio, readonly cfg: ZoneConfig) {}

  async sample(): Promise<boolean> {
    this.lastMm = echoToMm(await this.gpio.pulseIn(this.cfg.trig, this.cfg.echo));
    const now = this.lastMm < this.cfg.occupiedBelowMm;
    if (now !== this.occupied) {
      this.streak++;
      if (this.streak >= 2) {
        this.occupied = now;
        this.streak = 0;
        return true;
      }
    } else {
      this.streak = 0;
    }
    return false;
  }
}
