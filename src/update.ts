// A newer release on npm, looked up at most once a day so a start never waits on the network twice.
import {execFile} from "node:child_process";
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, relative, sep} from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

const REGISTRY = "https://registry.npmjs.org/sacredgpt/latest";
const DAY = 24 * 60 * 60 * 1000;
const run = promisify(execFile);
const INSTALL_TIMEOUT = 120_000;

function stable(version: string): boolean {
  return typeof version === "string" && /^(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,15})\.(0|[1-9]\d{0,15})$/.test(version)
    && version.split(".").every((part) => Number.isSafeInteger(Number(part)));
}

/** True when `a` is a later x.y.z than `b`, or the release of the pre-release `b`; pre-releases are never offered. */
export function isNewer(a: string, b: string): boolean {
  if (!stable(a)) return false;
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > (y[i] || 0);
  return b.includes("-");
}

/** The latest published version when it is newer than `current`, otherwise undefined. Never throws. */
export async function newerVersion(current: string, cacheFile: string, now = Date.now(), get: typeof fetch = fetch): Promise<string | undefined> {
  if (process.env.SACREDGPT_NO_UPDATE_CHECK) return undefined;
  let cache: {at?: number; latest?: string} = {};
  try {
    cache = JSON.parse(readFileSync(cacheFile, "utf8")) ?? {};
  } catch {}
  if (typeof cache.at !== "number" || now - cache.at > DAY || now < cache.at) {
    cache = {at: now};
    try {
      const response = await get(REGISTRY, {signal: AbortSignal.timeout(3000), redirect: "error"});
      const latest = response.ok ? ((await response.json()) as {version?: unknown}).version : undefined;
      if (typeof latest === "string") cache.latest = latest;
    } catch {}
    try {
      // A failed lookup is kept too: an offline machine should not try again on every start.
      mkdirSync(dirname(cacheFile), {recursive: true});
      writeFileSync(cacheFile, JSON.stringify(cache));
    } catch {}
  }
  return typeof cache.latest === "string" && isNewer(cache.latest, current) ? cache.latest : undefined;
}

// Publish an already-populated directory atomically. Cleanup can only remove its owner's marker,
// so two sessions recovering a stale lock can't accidentally release a newer session's lock.
function release(lock: string, marker: string): void {
  try { unlinkSync(join(lock, marker)); } catch {}
  try { rmdirSync(lock); } catch {}
}

function claim(cacheDir: string): (() => void) | undefined {
  mkdirSync(cacheDir, {recursive: true});
  const lock = join(cacheDir, "update.lock");
  const staging = mkdtempSync(join(cacheDir, ".update-"));
  const marker = basename(staging);
  try {
    writeFileSync(join(staging, marker), "");
    try {
      renameSync(staging, lock);
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      let old: string | undefined;
      try { [old] = readdirSync(lock); } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code === "ENOENT") return;
        throw readError;
      }
      if (old) {
        const stamp = statSync(join(lock, old), {throwIfNoEntry: false})?.mtimeMs;
        if (!/^\.update-[\w-]+$/.test(old) || stamp === undefined || Date.now() - stamp < 2 * INSTALL_TIMEOUT) return;
        release(lock, old);
      } else {
        try { rmdirSync(lock); } catch { return; }
      }
      try { renameSync(staging, lock); } catch { return; }
    }
    return () => release(lock, marker);
  } finally {
    release(staging, marker);
  }
}

/** Update the running global npm installation. Other installation methods keep their own updater. */
export async function installUpdate(latest: string, cacheDir: string): Promise<"installed" | "manual" | "busy"> {
  if (process.env.SACREDGPT_NO_UPDATE_CHECK || !stable(latest)) return "manual";
  let unlock: (() => void) | undefined;
  try {
    const pkg = dirname(dirname(fileURLToPath(import.meta.url)));
    if (basename(pkg) !== "sacredgpt" || basename(dirname(pkg)) !== "node_modules" || pkg.split(sep).includes("_npx") || existsSync(join(pkg, ".git"))) return "manual";
    const nodeDir = dirname(process.execPath);
    // npm.cmd needs a shell on Windows. Run Node's own npm JS entry directly on both platforms.
    const win = process.platform === "win32";
    const npm = realpathSync(win ? join(nodeDir, "node_modules/npm/bin/npm-cli.js") : join(nodeDir, "npm"));
    if (basename(npm) !== "npm-cli.js") return "manual";
    const env = {...process.env};
    for (const key of Object.keys(env)) if (/^node_(options|path)$/i.test(key)) delete env[key];
    const opts = {cwd: nodeDir, env, windowsHide: true, maxBuffer: 512 * 1024};
    const {stdout} = await run(process.execPath, [npm, "prefix", "-g"], {...opts, timeout: 5000});
    const prefix = stdout.trim();
    if (!isAbsolute(prefix)) return "manual";
    const target = join(prefix, win ? "node_modules" : "lib/node_modules", "sacredgpt");
    if (!lstatSync(target).isDirectory() || relative(realpathSync(target), realpathSync(pkg)) !== "") return "manual";

    unlock = claim(cacheDir);
    if (!unlock) return "busy";
    const manifest = () => JSON.parse(readFileSync(join(target, "package.json"), "utf8"));
    const current = manifest();
    if (current.name !== "sacredgpt" || !stable(current.version) || existsSync(join(target, "src/update.ts"))) return "manual";
    if (current._resolved && current._resolved !== `https://registry.npmjs.org/sacredgpt/-/sacredgpt-${current.version}.tgz`) return "manual";
    if (!isNewer(latest, current.version)) return "installed"; // Another tab already updated it.
    const attemptFile = join(cacheDir, "update-attempt.json");
    const now = Date.now();
    try {
      const last = JSON.parse(readFileSync(attemptFile, "utf8"));
      if (last.prefix === prefix && last.latest === latest && now >= last.at && now - last.at < DAY) return "manual";
    } catch {}
    writeFileSync(attemptFile, JSON.stringify({prefix, latest, at: now}));
    // The global prefix may be customized. Keep that target, but use clean npm configuration
    // for the install so workspace/user scoped registries cannot redirect transitive dependencies.
    for (const key of Object.keys(env)) if (/^npm_config_/i.test(key)) delete env[key];
    const lock = join(cacheDir, "update.lock");
    await run(process.execPath, [npm, "install", "--global", "--prefix", prefix,
      "--userconfig", join(lock, "user.npmrc"), "--globalconfig", join(lock, "global.npmrc"),
      "--registry=https://registry.npmjs.org/", "--replace-registry-host=always", "--ignore-scripts",
      "--allow-git=none", "--allow-remote=none", "--allow-file=none", "--allow-directory=none", "--no-audit", "--no-fund", "--no-update-notifier",
      `sacredgpt@${latest}`], {...opts, timeout: INSTALL_TIMEOUT});
    return manifest().version === latest ? "installed" : "manual";
  } catch {
    return "manual";
  } finally {
    unlock?.();
  }
}
