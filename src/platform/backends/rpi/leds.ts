import type { LightColor } from '../../../shared/events';
import type { Gpio } from './gpio';

export interface LedPins {
  ledGreen: number;
  ledAmber: number;
  ledRed: number;
  buzzer?: number;
}

/** Three-colour lane light plus an alarm buzzer that sounds while red is blinking. */
export class StatusLeds {
  private blinkTimer?: NodeJS.Timeout;
  constructor(private readonly gpio: Gpio, private readonly pins: LedPins) {
    this.set('off', false);
  }

  set(color: LightColor, blink: boolean): void {
    clearInterval(this.blinkTimer);
    const write = (on: boolean) => {
      this.gpio.output(this.pins.ledGreen, on && color === 'green' ? 1 : 0);
      this.gpio.output(this.pins.ledAmber, on && color === 'amber' ? 1 : 0);
      this.gpio.output(this.pins.ledRed, on && color === 'red' ? 1 : 0);
      if (this.pins.buzzer !== undefined) this.gpio.output(this.pins.buzzer, on && blink && color === 'red' ? 1 : 0);
    };
    write(true);
    if (blink) {
      let on = true;
      this.blinkTimer = setInterval(() => write((on = !on)), 250);
    }
  }

  close(): void {
    clearInterval(this.blinkTimer);
  }
}
