import { isGpioPin, isRelay } from "./config";
import { invert, pinState, provider, providerType } from "./provider";

/**
 * In-memory stand-in for a hardware provider, for dev on Windows.
 * Logs what the real provider would do and keeps pin state in memory.
 * Inputs start in their "inactive" state (doors report closed).
 */
export class mockProvider implements provider {
  private pins = new Map<number, pinState>();

  constructor(private kind: providerType) {}

  async open(): Promise<void> {
    this.log("open");
  }

  async close(): Promise<void> {
    this.log("close (releasing all)");
    this.pins.clear();
  }

  async enable_write_pin(pin: number, onState: pinState): Promise<void> {
    this.check(pin);
    if (!this.pins.has(pin)) this.pins.set(pin, invert(onState));
    this.log(`output ${pin} enabled, off = ${invert(onState)}`);
  }

  async enable_read_pin(pin: number, onState: pinState): Promise<void> {
    this.check(pin);
    if (this.kind === providerType.i2c) throw new Error(`I2C relay board has no inputs (asked for relay ${pin})`);
    if (!this.pins.has(pin)) this.pins.set(pin, invert(onState));
    this.log(`input ${pin} enabled`);
  }

  async set(pin: number, value: pinState): Promise<void> {
    this.check(pin);
    this.pins.set(pin, value);
    this.log(this.kind === providerType.i2c
      ? `would run: i2cset -y <bus> <addr> 0x0${pin} ${value === pinState.HIGH ? "0xff" : "0x00"}`
      : `would hold: gpioset -c gpiochip0 ${pin}=${value}`);
  }

  async get(pin: number): Promise<pinState> {
    this.check(pin);
    return this.pins.get(pin) ?? pinState.LOW;
  }

  private check(pin: number) {
    const ok = this.kind === providerType.i2c ? isRelay(pin) : isGpioPin(pin);
    if (!ok) throw new Error(`[mock ${this.kind}] invalid pin ${pin}`);
  }

  private log(msg: string) {
    console.log(`[mock ${this.kind}] ${msg}`);
  }
}
