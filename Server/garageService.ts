import { Configuration } from "./config";
import { pinState, IProviderDictionary } from "./provider";
const rpio = require("rpio");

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

/**
 * Hardware-facing logic for doors and lights, independent of HTTP.
 * Signed /api/* routes will call into this in a later step.
 */
export class GarageService {
  constructor(
    private config: Configuration,
    private providers: IProviderDictionary
  ) {}

  getDoors(): DoorStatus[] {
    return this.config.garageDoors.map((door) => ({
      type: "door",
      name: door.doorName,
      description: door.doorDescription,
      isOpen:
        this.providers[door.inputProvider]?.get(door.inputPin) ===
        door.inputOpenDoorState,
    }));
  }

  getLights(): LightStatus[] {
    return this.config.lights.map((light) => ({
      type: "light",
      name: light.lightName,
      description: light.lightDescription,
      isOn:
        this.providers[light.provider]?.get(light.pin) === light.triggerState,
    }));
  }

  getStatus(): (DoorStatus | LightStatus)[] {
    return [...this.getDoors(), ...this.getLights()];
  }

  /** Pulses the door's output pin (set -> 1000 ms -> reset). Returns false if no such door. */
  triggerDoor(name: string): boolean {
    const door = this.config.garageDoors.find(
      (door) => door.doorName.toLowerCase() === name.toLowerCase()
    );
    if (!door) return false;

    this.providers[door.outputProvider]?.set(
      door.outputPin,
      door.outputTriggerState
    );
    rpio.msleep(1000);
    this.providers[door.outputProvider]?.set(
      door.outputPin,
      door.outputTriggerState == pinState.HIGH ? pinState.LOW : pinState.HIGH
    );
    return true;
  }

  /** Flips the light's output pin. Returns false if no such light. */
  toggleLight(name: string): boolean {
    const light = this.config.lights.find(
      (light) => light.lightName.toLowerCase() === name.toLowerCase()
    );
    if (!light) return false;

    const newVal =
      this.providers[light.provider]?.get(light.pin) == pinState.LOW
        ? pinState.HIGH
        : pinState.LOW;
    this.providers[light.provider]?.set(light.pin, newVal);
    return true;
  }
}
