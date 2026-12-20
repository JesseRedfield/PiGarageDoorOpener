import express, { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { Configuration } from "./config";
import { HardwareMode, invert, providerType, IProviderDictionary } from "./provider";
import { cliI2cProvider } from "./cliI2cProvider";
import { cliGpioProvider } from "./cliGpioProvider";
import { mockProvider } from "./mockProvider";
import { GarageService } from "./garageService";

/** `--mock` flag > GARAGE_HARDWARE env var > config.json "hardware" > "cli". */
function resolveHardware(config: Configuration): HardwareMode {
  if (process.argv.includes("--mock")) return "mock";
  const env = process.env.GARAGE_HARDWARE;
  if (env !== undefined && env !== "") {
    if (env !== "cli" && env !== "mock") throw new Error(`GARAGE_HARDWARE must be "cli" or "mock", got "${env}"`);
    return env;
  }
  return config.hardware;
}

function makeProviders(config: Configuration, hardware: HardwareMode): IProviderDictionary {
  if (hardware === "mock") {
    return {
      [providerType.gpio]: new mockProvider(providerType.gpio),
      [providerType.i2c]: new mockProvider(providerType.i2c),
    };
  }
  return {
    [providerType.gpio]: new cliGpioProvider(config.tools.gpioset, config.tools.gpioget),
    [providerType.i2c]: new cliI2cProvider(config.tools.i2cset, config.i2c.bus, config.i2c.address),
  };
}

/** Logs and carries on, so one bad line doesn't keep the rest of the server down. */
async function tryStep(what: string, step: () => Promise<void>) {
  try {
    await step();
  } catch (err) {
    console.error(`[startup] ${what} failed: ${(err as Error).message}`);
  }
}

async function main() {
  /// LOAD CONFIGURATION
  const config = new Configuration();
  config.load(process.env.GARAGE_CONFIG || "config.json");
  const hardware = resolveHardware(config);
  console.log(`Hardware: ${hardware}`);

  /// HARDWARE
  const providers = makeProviders(config, hardware);
  await providers[providerType.i2c].open();
  await providers[providerType.gpio].open();

  for (const door of config.garageDoors) {
    await tryStep(`door ${door.doorName} output`, () =>
      providers[door.outputProvider].enable_write_pin(door.outputPin, door.outputTriggerState)
    );
    await tryStep(`door ${door.doorName} input`, () =>
      providers[door.inputProvider].enable_read_pin(door.inputPin, door.inputOpenDoorState)
    );
  }
  for (const light of config.lights) {
    await tryStep(`light ${light.lightName}`, () =>
      providers[light.provider].enable_write_pin(light.pin, light.triggerState)
    );
  }

  const garage = new GarageService(config, providers);

  /// EXPRESS
  const app = express();
  app.use(helmet());
  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    })
  );
  app.use(express.json({ limit: "1kb" }));

  // Unsigned API routes: mock hardware only, or explicitly opted in for hand tests on the LAN
  // (GARAGE_UNSIGNED_API=1). Request signing (step 3) replaces this gate.
  const unsignedApi = hardware === "mock" || process.env.GARAGE_UNSIGNED_API === "1";
  if (unsignedApi) {
    console.warn("WARNING: unsigned /api routes are enabled (no auth). Dev / LAN testing only.");

    app.get("/api/status", async (_req, res) => {
      res.json(await garage.getStatus());
    });

    app.post("/api/doors/:name/trigger", async (req: Request<{ name: string }>, res) => {
      const result = await garage.triggerDoor(req.params.name);
      if (result === "not_found") res.status(404).json({ error: "No such door" });
      else res.json({ result });
    });

    app.post("/api/lights/:name/toggle", async (req: Request<{ name: string }>, res) => {
      if (await garage.toggleLight(req.params.name)) res.json({ result: "toggled" });
      else res.status(404).json({ error: "No such light" });
    });
  }

  // Everything else is 404.
  app.use((_req, res) => {
    res.status(404).send("Not Found");
  });

  // Express 5 forwards rejected promises from async handlers here. Details to the log only.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error(`[http] ${req.method} ${req.path} failed:`, err);
    if (!res.headersSent) res.status(500).json({ error: "Internal error" });
  });

  const server = app.listen(config.port, (err?: Error) => {
    if (err) {
      console.error(`Could not listen on port ${config.port}: ${err.message}`);
      process.exit(1);
    }
    console.log(`Listening on Port ${config.port}`);
  });

  /// LIGHT SCHEDULE (unchanged logic; sunset scheduling replaces it in step 6)
  const intervalID = setInterval(() => {
    config.lights.forEach((light) => {
      const currentTime = new Date().getHours() * 60 + new Date().getMinutes();
      const onDate = new Date("1970-01-01T" + light.scheduleOn);
      const offDate = new Date("1970-01-01T" + light.scheduleOff);

      if (onDate.getHours() && offDate.getHours()) {
        const onTime = onDate.getHours() * 60 + onDate.getMinutes();
        const offTime = offDate.getHours() * 60 + offDate.getMinutes();
        const output = providers[light.provider];
        const report = (err: Error) =>
          console.error(`[schedule] light ${light.lightName} failed: ${err.message}`);

        if (onTime < currentTime && offTime > currentTime) {
          if (!light.timerOn) {
            light.timerOn = true;
            output.set(light.pin, light.triggerState).catch(report);
          }
        } else {
          if (light.timerOn) {
            light.timerOn = false;
            output.set(light.pin, invert(light.triggerState)).catch(report);
          }
        }
      }
    });
  }, 60 * 1000);

  /// SHUTDOWN: release every GPIO line and relay, then exit.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Exiting (${signal})`);
    clearInterval(intervalID);
    server.close();
    await Promise.allSettled([
      providers[providerType.i2c].close(),
      providers[providerType.gpio].close(),
    ]);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
