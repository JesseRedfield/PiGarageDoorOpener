import { isRelay } from "./config";
import { pinState, provider } from "./provider";
import { runTool } from "./runTool";

// I2C provider for the 52Pi EP-0099 4-relay board, https://wiki.52pi.com/index.php?title=EP-0099
// SLAVE ADDRESS JUMPER CONFIG
// 0x10 - 1:0 2:0
// 0x11 - 1:0 2:1
// 0x12 - 1:1 2:0
// 0x13 - 1:1 2:1
//----------------------------
// REGISTERS: 0x01-0x04 = relay 1-4; write 0x00 = off (released), 0xFF = on (pressed).
// Through i2c-tools: `i2cset -y <bus> <addr> <reg> <0x00|0xff>`.

/** Relay number (1-4) → register, or null for anything that isn't a relay on this board. */
export function relayRegister(relay: number): number | null {
  return isRelay(relay) ? relay : null;
}

const hex = (n: number) => "0x" + n.toString(16).padStart(2, "0");

export class cliI2cProvider implements provider {
  /** Last value written to each relay; the board can't be read back. */
  private relays = new Map<number, pinState>();

  constructor(
    private i2csetPath: string,
    private bus: number,
    private address: number
  ) {
    if (!Number.isInteger(bus) || bus < 0 || bus > 255) throw new Error(`invalid I2C bus ${bus}`);
    if (!Number.isInteger(address) || address < 0x03 || address > 0x77)
      throw new Error(`invalid I2C address ${address}`);
  }

  async open(): Promise<void> {}

  async close(): Promise<void> {
    // Nothing is held open: each i2cset run is one write. Release any relay left on.
    for (const [relay, value] of this.relays) {
      if (value === pinState.HIGH) {
        await this.set(relay, pinState.LOW).catch((err) =>
          console.error(`[i2c] release of relay ${relay} on shutdown failed: ${err.message}`)
        );
      }
    }
  }

  /** Validates the relay and makes sure it starts released. */
  async enable_write_pin(pin: number, _onState: pinState): Promise<void> {
    this.register(pin);
    if (this.relays.has(pin)) return;
    this.relays.set(pin, pinState.LOW);
    await this.set(pin, pinState.LOW);
  }

  async enable_read_pin(pin: number, _onState: pinState): Promise<void> {
    throw new Error(`I2C relay board has no inputs (asked for relay ${pin})`);
  }

  async set(pin: number, value: pinState): Promise<void> {
    const reg = this.register(pin);
    const byte = value === pinState.HIGH ? 0xff : 0x00;
    await runTool(this.i2csetPath, ["-y", String(this.bus), hex(this.address), hex(reg), hex(byte)]);
    this.relays.set(pin, value);
    console.log(`[i2c] relay ${pin} (bus ${this.bus} ${hex(this.address)} reg ${hex(reg)}) = ${hex(byte)}`);
  }

  async get(pin: number): Promise<pinState> {
    this.register(pin);
    return this.relays.get(pin) ?? pinState.LOW;
  }

  private register(pin: number): number {
    const reg = relayRegister(pin);
    if (reg === null) throw new Error(`unknown I2C relay ${pin} (valid: 1-4)`);
    return reg;
  }
}
