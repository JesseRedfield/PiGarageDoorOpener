import * as fs from "node:fs";
import { HardwareMode, pinState, providerType } from "./provider";
import { DEFAULT_TOOL_PATHS, ToolPaths } from "./runTool";

export type Light = {
  lightName: string;
  lightDescription: string;
  pin: number;
  provider: providerType;
  triggerState: pinState;
  scheduleOn: string;
  scheduleOff: string;
  timerOn: boolean;
};

export type GarageDoor = {
  doorName: string;
  doorDescription: string;
  inputPin: number;
  inputProvider: providerType;
  inputOpenDoorState: pinState;
  outputPin: number;
  outputProvider: providerType;
  outputTriggerState: pinState;
};

export type I2cSettings = {
  /** I2C bus number (`/dev/i2c-<bus>`). */
  bus: number;
  /** 7-bit device address of the EP-0099 relay board (0x10 = 16 with both jumpers at 0). */
  address: number;
};

/** BCM GPIO numbers exposed on gpiochip0 of a Pi (0–53). */
export const MAX_GPIO = 53;
/** EP-0099 relays 1–4 (registers 0x01–0x04). */
export const MIN_RELAY = 1;
export const MAX_RELAY = 4;

export function isGpioPin(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= 0 && (n as number) <= MAX_GPIO;
}

export function isRelay(n: unknown): n is number {
  return Number.isInteger(n) && (n as number) >= MIN_RELAY && (n as number) <= MAX_RELAY;
}

function isState(n: unknown): n is pinState {
  return n === pinState.LOW || n === pinState.HIGH;
}

function isProvider(p: unknown): p is providerType {
  return p === providerType.gpio || p === providerType.i2c;
}

export class Configuration {
  garageDoors: GarageDoor[] = [];
  lights: Light[] = [];
  port: number = 80;
  /** "cli" (real tools, the default) or "mock". Overridden by `--mock` or GARAGE_HARDWARE. */
  hardware: HardwareMode = "cli";
  i2c: I2cSettings = { bus: 1, address: 0x10 };
  tools: ToolPaths = { ...DEFAULT_TOOL_PATHS };

  save(path: string): void {
    fs.writeFileSync(path, JSON.stringify(this), "utf-8");
  }

  load(path: string): void {
    const data = fs.readFileSync(path, "utf-8");
    const configuration = JSON.parse(data) as Partial<Configuration>;

    this.garageDoors = configuration.garageDoors ?? [];
    this.lights = configuration.lights ?? [];
    this.lights.forEach((light) => (light.timerOn = false));
    this.port = configuration.port ?? this.port;
    this.hardware = configuration.hardware ?? "cli";
    this.i2c = { ...this.i2c, ...(configuration.i2c ?? {}) };
    this.tools = { ...DEFAULT_TOOL_PATHS, ...(configuration.tools ?? {}) };

    this.validate();
  }

  /** Throws on anything that would later end up as a tool argument and isn't a sane number. */
  validate(): void {
    const errors: string[] = [];
    const checkPin = (where: string, prov: unknown, pin: unknown) => {
      if (!isProvider(prov)) errors.push(`${where}: provider must be "gpio" or "i2c"`);
      else if (prov === providerType.gpio && !isGpioPin(pin))
        errors.push(`${where}: GPIO pin must be an integer 0-${MAX_GPIO}`);
      else if (prov === providerType.i2c && !isRelay(pin))
        errors.push(`${where}: I2C relay must be an integer ${MIN_RELAY}-${MAX_RELAY}`);
    };

    if (!Number.isInteger(this.port) || this.port < 1 || this.port > 65535)
      errors.push("port must be an integer 1-65535");
    if (this.hardware !== "cli" && this.hardware !== "mock")
      errors.push(`hardware must be "cli" or "mock"`);
    if (!Number.isInteger(this.i2c.bus) || this.i2c.bus < 0 || this.i2c.bus > 255)
      errors.push("i2c.bus must be an integer 0-255");
    if (!Number.isInteger(this.i2c.address) || this.i2c.address < 0x03 || this.i2c.address > 0x77)
      errors.push("i2c.address must be a 7-bit address 0x03-0x77");
    for (const [tool, path] of Object.entries(this.tools)) {
      if (typeof path !== "string" || !path.startsWith("/"))
        errors.push(`tools.${tool} must be an absolute path`);
    }

    const names = new Set<string>();
    const checkName = (where: string, name: unknown) => {
      if (typeof name !== "string" || !/^[A-Za-z0-9_-]{1,32}$/.test(name))
        errors.push(`${where}: name must be 1-32 letters, digits, _ or -`);
      else if (names.has(name.toLowerCase())) errors.push(`${where}: duplicate name "${name}"`);
      else names.add(name.toLowerCase());
    };

    this.garageDoors.forEach((door, i) => {
      const where = `garageDoors[${i}]`;
      checkName(where, door.doorName);
      checkPin(`${where} input`, door.inputProvider, door.inputPin);
      checkPin(`${where} output`, door.outputProvider, door.outputPin);
      if (door.inputProvider === providerType.i2c)
        errors.push(`${where}: the I2C relay board has no inputs`);
      if (!isState(door.inputOpenDoorState)) errors.push(`${where}: inputOpenDoorState must be 0 or 1`);
      if (!isState(door.outputTriggerState)) errors.push(`${where}: outputTriggerState must be 0 or 1`);
    });

    this.lights.forEach((light, i) => {
      const where = `lights[${i}]`;
      checkName(where, light.lightName);
      checkPin(where, light.provider, light.pin);
      if (!isState(light.triggerState)) errors.push(`${where}: triggerState must be 0 or 1`);
    });

    if (errors.length) throw new Error("Invalid config:\n  " + errors.join("\n  "));
  }
}
