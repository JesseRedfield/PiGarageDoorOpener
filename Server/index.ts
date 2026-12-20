import express from "express";
import { Configuration } from "./config";
import { pinState, providerType, IProviderDictionary } from "./provider";
import { i2cProvider } from "./i2cProvider";
import { gpioProvider } from "./gpioProvider";
import { GarageService } from "./garageService";
const rpio = require("rpio");
const cors = require("cors");

async function main() {
  /// LOAD CONFIGURATION
  const config = new Configuration();
  config.load("config.json");

  /// CONFIGURE RPIO
  rpio.init({
    gpiomem: false /* Use /dev/gpiomem */,
    mapping: "gpio" /* Use the gpio numbering scheme */,
    mock: undefined /* Emulate specific hardware in mock mode */,
    close_on_exit: true /* On node process exit automatically close rpio */,
  });

  var providers = {} as IProviderDictionary;

  providers[providerType.i2c] = new i2cProvider();
  providers[providerType.i2c].open();
  providers[providerType.gpio] = new gpioProvider();
  providers[providerType.gpio].open();

  config.garageDoors.forEach((door) => {
    providers[door.outputProvider]?.enable_write_pin(
      door.outputPin,
      door.outputTriggerState
    );
    providers[door.outputProvider]?.enable_read_pin(
      door.inputPin,
      door.inputOpenDoorState
    );
  });

  config.lights.forEach((light) => {
    providers[light.provider]?.enable_write_pin(light.pin, light.triggerState);
  });

  // Hardware logic (doors/lights); wired to signed routes in a later step.
  const garage = new GarageService(config, providers);
  void garage;

  /// STARTUP EXPRESS
  var app = express();
  app.use(cors());

  // No routes yet: signed per-device /api/* routes and the /admin panel
  // are added in later steps. Everything else is 404.
  app.use((req, res) => {
    res.status(404).send("Not Found");
  });

  console.log(`Listening on Port ${config.port}`);

  app.listen(config.port, () => {});

  var intervalID = setInterval(() => {
    config.lights.forEach((light) => {
      const currentTime = new Date().getHours() * 60 + new Date().getMinutes();
      const onDate = new Date("1970-01-01T" + light.scheduleOn);
      const offDate = new Date("1970-01-01T" + light.scheduleOff);

      if (onDate.getHours() && offDate.getHours()) {
        const onTime = onDate.getHours() * 60 + onDate.getMinutes();
        const offTime = offDate.getHours() * 60 + offDate.getMinutes();

        if (onTime < currentTime && offTime > currentTime) {
          if (!light.timerOn) {
            providers[light.provider]?.set(light.pin, light.triggerState);
            light.timerOn = true;
          }
        } else {
          if (light.timerOn) {
            providers[light.provider]?.set(
              light.pin,
              light.triggerState == pinState.HIGH ? pinState.LOW : pinState.HIGH
            );
            light.timerOn = false;
          }
        }
      }
    });
  }, 60 * 1000);

  process.on("SIGTERM", () => {
    console.log("Exiting");
    providers[providerType.i2c].close();
    providers[providerType.gpio].close();
  });
}

main();
