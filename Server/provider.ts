export enum pinState {
  LOW = 0,
  HIGH = 1,
}

export enum providerType {
  gpio = "gpio",
  i2c = "i2c",
}

/** Which hardware backend to use: the real command-line tools, or in-memory mocks for dev. */
export type HardwareMode = "cli" | "mock";

export type IProviderDictionary = {
  [index in providerType]: provider;
};

/**
 * A hardware backend for one kind of pin (GPIO lines or I2C relays).
 * Every call is async because the real providers shell out to command-line tools.
 */
export interface provider {
  open(): Promise<void>;

  /** Releases every line/relay this provider holds. Safe to call more than once. */
  close(): Promise<void>;

  /** Claims `pin` as an output and drives it to its "off" state (the opposite of `onState`). */
  enable_write_pin(pin: number, onState: pinState): Promise<void>;

  /** Claims `pin` as an input. */
  enable_read_pin(pin: number, onState: pinState): Promise<void>;

  set(pin: number, value: pinState): Promise<void>;

  get(pin: number): Promise<pinState>;
}

/** The opposite level: used for "off"/"released"/"closed" from a configured active state. */
export function invert(state: pinState): pinState {
  return state === pinState.HIGH ? pinState.LOW : pinState.HIGH;
}
