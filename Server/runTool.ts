import { execFile } from "node:child_process";

/**
 * Absolute paths of the hardware tools on Alpine (libgpiod 2.x, i2c-tools).
 * Fixed paths, so a changed PATH can never swap in a different binary.
 * Can be overridden per tool from config.json ("tools": { ... }), absolute paths only.
 */
export const DEFAULT_TOOL_PATHS = {
  gpioset: "/usr/bin/gpioset",
  gpioget: "/usr/bin/gpioget",
  i2cset: "/usr/sbin/i2cset",
} as const;

export type ToolPaths = { -readonly [K in keyof typeof DEFAULT_TOOL_PATHS]: string };

export const TOOL_TIMEOUT_MS = 5000;

/**
 * Runs a short-lived hardware tool with execFile (never a shell) and resolves with its stdout.
 * Callers must build `args` only from validated config numbers, never from request text.
 * stderr is always logged; a non-zero exit, a spawn error or the timeout rejects.
 */
export function runTool(
  cmd: string,
  args: string[],
  timeoutMs: number = TOOL_TIMEOUT_MS
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, killSignal: "SIGKILL", windowsHide: true, shell: false },
      (error, stdout, stderr) => {
        const errText = String(stderr ?? "").trim();
        if (errText) console.warn(`[tool] ${cmd} ${args.join(" ")}: ${errText}`);
        if (error) {
          reject(new Error(`${cmd} ${args.join(" ")} failed: ${error.message}`));
          return;
        }
        resolve(String(stdout ?? ""));
      }
    );
  });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
