import { Configuration } from "./config";
import { invert, pinState, IProviderDictionary } from "./provider";
import { sleep } from "./runTool";

export type DoorStatus = {
  type: "door";
  name: string;
  description: string;
  isOpen: boolean;
};

export type LightStatus = {
  type: "light";
  name: string;
  description: string;
  isOn: boolean;
};

export type TriggerResult = "triggered" | "debounced" | "not_found";

/** How long the relay is held, like pressing the wall button. */
export const DOOR_PRESS_MS = 1000;
/** A second press of the same door within this window is an accidental double tap and is ignored. */
export const DOOR_DEBOUNCE_MS = 2000;

/**
 * Hardware-facing logic for doors and lights, independent of HTTP.
 * Signed /api/* routes will call into this in a later step.
 */
export class GarageService {
  /** Door name (lower case) → time of the last accepted press. */
  private lastPress = new Map<string, number>();

  constructor(
    private config: Configuration,
    private providers: IProviderDictionary
  ) {}

  async getDoors(): Promise<DoorStatus[]> {
    return Promise.all(
      this.config.garageDoors.map(async (door) => ({
        type: "door" as const,
        name: door.doorName,
        description: door.doorDescription,
        isOpen:
          (await this.providers[door.inputProvider].get(door.inputPin)) ===
          door.inputOpenDoorState,
      }))
    );
  }

  async getLights(): Promise<LightStatus[]> {
    return Promise.all(
      this.config.lights.map(async (light) => ({
        type: "light" as const,
        name: light.lightName,
        description: light.lightDescription,
        isOn: (await this.providers[light.provider].get(light.pin)) === light.triggerState,
      }))
    );
  }

  async getStatus(): Promise<(DoorStatus | LightStatus)[]> {
    const [doors, lights] = await Promise.all([this.getDoors(), this.getLights()]);
    return [...doors, ...lights];
  }

  /**
   * Presses the door's relay for DOOR_PRESS_MS, then releases it (non-blocking).
   * A repeat press within DOOR_DEBOUNCE_MS of the last accepted one is ignored.
   */
  async triggerDoor(name: string): Promise<TriggerResult> {
    const door = this.config.garageDoors.find(
      (door) => door.doorName.toLowerCase() === name.toLowerCase()
    );
    if (!door) return "not_found";

    const key = door.doorName.toLowerCase();
    const now = Date.now();
    const last = this.lastPress.get(key);
    if (last !== undefined && now - last < DOOR_DEBOUNCE_MS) return "debounced";
    this.lastPress.set(key, now);

    const output = this.providers[door.outputProvider];
    try {
      await output.set(door.outputPin, door.outputTriggerState);
      await sleep(DOOR_PRESS_MS);
    } finally {
      // Always try to release, even if the press failed half way.
      await output.set(door.outputPin, invert(door.outputTriggerState));
    }
    return "triggered";
  }

  /** Flips the light's output pin. Returns false if no such light. */
  async toggleLight(name: string): Promise<boolean> {
    const light = this.config.lights.find(
      (light) => light.lightName.toLowerCase() === name.toLowerCase()
    );
    if (!light) return false;

    const output = this.providers[light.provider];
    const current = await output.get(light.pin);
    await output.set(light.pin, current === pinState.LOW ? pinState.HIGH : pinState.LOW);
    return true;
  }
}
