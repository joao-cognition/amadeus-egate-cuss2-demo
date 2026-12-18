import type { DoorState } from '../../../shared/events';
import type { Gpio } from './gpio';

export interface ServoDoorConfig {
  pin: number;
  closedUs: number;
  openUs: number;
  travelMs: number;
  /** Optional end-stop microswitch, closed (0) when the door is shut. */
  endstopPin?: number;
}

/**
 * Hobby servo acting as a door leaf. Without an end-stop there is no position feedback, so
 * jams can only be detected when the optional microswitch is fitted.
 */
export class ServoDoor {
  state: DoorState = 'CLOSED';
  constructor(private readonly gpio: Gpio, private readonly cfg: ServoDoorConfig, private readonly onState: (s: DoorState) => void) {
    gpio.servo(cfg.pin, cfg.closedUs);
  }

  private set(s: DoorState) {
    this.state = s;
    this.onState(s);
  }

  async move(cmd: 'OPEN' | 'CLOSE'): Promise<'OK' | 'JAMMED'> {
    if (this.state === (cmd === 'OPEN' ? 'OPEN' : 'CLOSED')) return 'OK';
    const target = cmd === 'OPEN' ? this.cfg.openUs : this.cfg.closedUs;
    const from = cmd === 'OPEN' ? this.cfg.closedUs : this.cfg.openUs;
    this.set(cmd === 'OPEN' ? 'OPENING' : 'CLOSING');
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      this.gpio.servo(this.cfg.pin, from + ((target - from) * i) / steps);
      await new Promise((r) => setTimeout(r, this.cfg.travelMs / steps));
    }
    if (this.cfg.endstopPin !== undefined) {
      const shut = this.gpio.input(this.cfg.endstopPin, true) === 0;
      if ((cmd === 'OPEN' && shut) || (cmd === 'CLOSE' && !shut)) {
        this.set('JAMMED');
        return 'JAMMED';
      }
    }
    this.set(cmd === 'OPEN' ? 'OPEN' : 'CLOSED');
    return 'OK';
  }
}
