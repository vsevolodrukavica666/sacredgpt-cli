// A newer release on npm, looked up at most once a day so a start never waits on the network twice.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";

const REGISTRY = "https://registry.npmjs.org/sacredgpt/latest";
const DAY = 24 * 60 * 60 * 1000;

/** True when `a` is a later x.y.z than `b`, or the release of the pre-release `b`; pre-releases are never offered. */
export function isNewer(a: string, b: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(a)) return false;
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).slice(0, 3).map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > (y[i] || 0);
  return b.includes("-");
}

/** The latest published version when it is newer than `current`, otherwise undefined. Never throws. */
export async function newerVersion(current: string, cacheFile: string, now = Date.now(), get: typeof fetch = fetch): Promise<string | undefined> {
  if (process.env.SACREDGPT_NO_UPDATE_CHECK) return undefined;
  let cache: {at?: number; latest?: string} = {};
  try {
    cache = JSON.parse(readFileSync(cacheFile, "utf8"));
  } catch {}
  if (typeof cache.at !== "number" || now - cache.at > DAY || now < cache.at) {
    cache = {at: now};
    try {
      const response = await get(REGISTRY, {signal: AbortSignal.timeout(3000)});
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
