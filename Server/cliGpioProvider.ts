import { ChildProcess, spawn } from "node:child_process";
import { isGpioPin } from "./config";
import { invert, pinState, provider } from "./provider";
import { runTool } from "./runTool";

/** The Pi's main GPIO controller under libgpiod 2.x. */
export const GPIO_CHIP = "gpiochip0";

/** gpioset must survive this long after spawn to count as "holding the line". */
const SPAWN_SETTLE_MS = 200;
/** How long to wait for a killed gpioset to exit before SIGKILL. */
const KILL_TIMEOUT_MS = 2000;
/** Minimum gap between automatic restarts of an output that died on its own. */
const RESTART_DELAY_MS = 2000;
/** Consecutive failed automatic restarts before we stop retrying on our own. */
const MAX_RESTART_FAILURES = 5;
/** Input reads within this window share one gpioget run (three doors share GPIO 17). */
const INPUT_CACHE_MS = 300;

type Output = {
  value: pinState;
  /** The "off" level for this output; driven before release on shutdown. */
  offValue: pinState;
  child: ChildProcess | null;
  /** Serialises changes so two set() calls never race on the same line. */
  queue: Promise<void>;
  restartTimer: NodeJS.Timeout | null;
  restartFailures: number;
};

type InputCache = { at: number; value: Promise<pinState> };

/**
 * GPIO through the libgpiod 2.x command-line tools.
 *
 * Outputs: v2 `gpioset` holds a line only while it runs, so each output pin has one long-running
 * `gpioset -c gpiochip0 <pin>=<v>` child. Changing the value kills that child and starts a new one.
 * Inputs: `gpioget -c gpiochip0 <pin>` on demand, with a short cache.
 */
export class cliGpioProvider implements provider {
  private outputs = new Map<number, Output>();
  private inputs = new Set<number>();
  private inputCache = new Map<number, InputCache>();
  private closing = false;

  constructor(
    private gpiosetPath: string,
    private gpiogetPath: string
  ) {}

  async open(): Promise<void> {}

  async close(): Promise<void> {
    this.closing = true;
    await Promise.all(
      [...this.outputs.entries()].map(async ([pin, out]) => {
        if (out.restartTimer) clearTimeout(out.restartTimer);
        await out.queue.catch(() => {});
        await this.stopChild(out);
        // A released line can stay at its last level, so drive it off briefly before letting go.
        if (out.value !== out.offValue) {
          out.value = out.offValue;
          try {
            await this.startChild(pin, out);
          } catch (err) {
            console.error(`[gpio] could not switch GPIO ${pin} off on shutdown: ${(err as Error).message}`);
          }
          await this.stopChild(out);
        }
      })
    );
    this.outputs.clear();
  }

  async enable_write_pin(pin: number, onState: pinState): Promise<void> {
    this.checkPin(pin);
    if (this.inputs.has(pin)) throw new Error(`GPIO ${pin} is already an input`);
    if (this.outputs.has(pin)) return;
    const out: Output = { value: invert(onState), offValue: invert(onState), child: null, queue: Promise.resolve(), restartTimer: null, restartFailures: 0 };
    this.outputs.set(pin, out);
    await this.enqueue(pin, out, () => this.startChild(pin, out));
  }

  async enable_read_pin(pin: number, _onState: pinState): Promise<void> {
    this.checkPin(pin);
    if (this.outputs.has(pin)) throw new Error(`GPIO ${pin} is already an output`);
    this.inputs.add(pin);
  }

  async set(pin: number, value: pinState): Promise<void> {
    const out = this.outputs.get(pin);
    if (!out) throw new Error(`GPIO ${pin} is not an enabled output`);
    await this.enqueue(pin, out, async () => {
      if (out.value === value && out.child) return;
      await this.stopChild(out);
      const previous = out.value;
      out.value = value;
      try {
        await this.startChild(pin, out);
      } catch (err) {
        // Keep reporting the old value and try to hold it again.
        out.value = previous;
        this.scheduleRestart(pin, out);
        throw err;
      }
    });
  }

  async get(pin: number): Promise<pinState> {
    const out = this.outputs.get(pin);
    // A line held by gpioset can't be read with gpioget (busy); report what we're driving.
    if (out) return out.value;
    if (!this.inputs.has(pin)) throw new Error(`GPIO ${pin} is not an enabled input`);

    const cached = this.inputCache.get(pin);
    if (cached && Date.now() - cached.at < INPUT_CACHE_MS) return cached.value;
    const value = this.readInput(pin);
    this.inputCache.set(pin, { at: Date.now(), value });
    value.catch(() => this.inputCache.delete(pin));
    return value;
  }

  private async readInput(pin: number): Promise<pinState> {
    const stdout = (await runTool(this.gpiogetPath, ["-c", GPIO_CHIP, String(pin)])).trim();
    // libgpiod 2.x prints `"17"=active` / `"17"=inactive`; with --numeric just `1` / `0`.
    if (/=\s*active$/.test(stdout) || stdout === "1") return pinState.HIGH;
    if (/=\s*inactive$/.test(stdout) || stdout === "0") return pinState.LOW;
    throw new Error(`unexpected gpioget output for GPIO ${pin}: ${JSON.stringify(stdout)}`);
  }

  private checkPin(pin: number) {
    if (!isGpioPin(pin)) throw new Error(`invalid GPIO pin ${pin}`);
  }

  private enqueue(pin: number, out: Output, task: () => Promise<void>): Promise<void> {
    const run = out.queue.catch(() => {}).then(() => {
      if (this.closing) throw new Error(`GPIO ${pin}: provider is shutting down`);
      return task();
    });
    out.queue = run.catch(() => {});
    return run;
  }

  /** Spawns `gpioset` for the output's current value and waits until it's clearly holding the line. */
  private startChild(pin: number, out: Output): Promise<void> {
    const arg = `${pin}=${out.value}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let stderr = "";
      const child = spawn(this.gpiosetPath, ["-c", GPIO_CHIP, arg], {
        stdio: ["ignore", "ignore", "pipe"],
        windowsHide: true,
        shell: false,
      });
      out.child = child;

      child.stderr?.on("data", (chunk: Buffer) => {
        const text = chunk.toString().trim();
        stderr += text;
        if (text) console.warn(`[gpioset ${arg}] ${text}`);
      });

      const settle = setTimeout(() => {
        settled = true;
        console.log(`[gpio] GPIO ${pin} = ${out.value} (gpioset pid ${child.pid})`);
        resolve();
      }, SPAWN_SETTLE_MS);

      child.on("error", (err) => {
        clearTimeout(settle);
        if (out.child === child) out.child = null;
        if (!settled) {
          settled = true;
          reject(new Error(`gpioset ${arg}: ${err.message}`));
        } else console.error(`[gpio] gpioset ${arg} error: ${err.message}`);
      });

      child.on("exit", (code, signal) => {
        clearTimeout(settle);
        const expected = out.child !== child; // stopChild() clears out.child before killing
        if (out.child === child) out.child = null;
        if (!settled) {
          settled = true;
          reject(new Error(`gpioset ${arg} exited early (code ${code}, signal ${signal}) ${stderr}`.trim()));
          return;
        }
        if (expected || this.closing) return;
        console.error(`[gpio] gpioset ${arg} exited unexpectedly (code ${code}, signal ${signal}); restarting`);
        this.scheduleRestart(pin, out);
      });
    });
  }

  private scheduleRestart(pin: number, out: Output) {
    if (out.restartTimer || this.closing) return;
    if (out.restartFailures >= MAX_RESTART_FAILURES) {
      console.error(`[gpio] GPIO ${pin}: giving up after ${out.restartFailures} failed restarts (next set() retries)`);
      out.restartFailures = 0;
      return;
    }
    out.restartTimer = setTimeout(() => {
      out.restartTimer = null;
      this.enqueue(pin, out, async () => {
        if (!out.child) await this.startChild(pin, out);
        out.restartFailures = 0;
      }).catch((err) => {
        out.restartFailures++;
        console.error(`[gpio] restart of GPIO ${pin} failed: ${err.message}`);
        this.scheduleRestart(pin, out);
      });
    }, RESTART_DELAY_MS);
  }

  /** Kills the output's gpioset (releasing the line) and waits for it to exit. */
  private stopChild(out: Output): Promise<void> {
    const child = out.child;
    out.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const force = setTimeout(() => child.kill("SIGKILL"), KILL_TIMEOUT_MS);
      child.once("exit", () => {
        clearTimeout(force);
        resolve();
      });
      child.kill("SIGTERM");
    });
  }
}
