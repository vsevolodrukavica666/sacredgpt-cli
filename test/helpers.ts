import {spawn} from "node:child_process";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

// SACREDGPT_BIN points the same tests at an installed copy (see scripts/smoke.mjs).
export const BIN = process.env.SACREDGPT_BIN ?? fileURLToPath(new URL("../bin/sacredgpt.js", import.meta.url));
export const tempDir = (name: string) => mkdtempSync(join(tmpdir(), `sacredgpt-${name}-`));

/** Runs the CLI with an empty home and English strings, stdin closed. `bin` can point at an installed copy. */
export function runCli(args: string[], opts: {home: string; env?: Record<string, string | undefined>; cwd?: string; bin?: string}) {
  return new Promise<{code: number | null; stdout: string; stderr: string}>((resolve) => {
    const child = spawn(process.execPath, [opts.bin ?? BIN, ...args], {
      cwd: opts.cwd ?? opts.home,
      env: {
        ...process.env, SACREDGPT_API_KEY: undefined, OPENAI_API_KEY: undefined, ANTHROPIC_API_KEY: undefined,
        HOME: opts.home, USERPROFILE: opts.home, LC_ALL: "en_US.UTF-8", SACREDGPT_NO_BROWSER: "1", ...opts.env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({code, stdout, stderr}));
  });
}
