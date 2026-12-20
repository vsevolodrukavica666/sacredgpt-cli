// The CLI's own settings, changed from /settings: one JSON file next to pi's settings.json.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname} from "node:path";

export type Prefs = {check?: boolean; panel?: boolean; showCommands?: boolean; notify?: boolean; updateCheck?: boolean; subagentModel?: string; language?: "en" | "ru"; thinking?: "off" | "low" | "medium" | "high"};

/** The settings in `file`; a missing or broken file is no settings. */
export function readPrefs(file: string): Prefs {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Sets one setting and keeps the rest; undefined removes it. */
export function writePref<K extends keyof Prefs>(file: string, key: K, value: Prefs[K]): void {
  mkdirSync(dirname(file), {recursive: true});
  writeFileSync(file, JSON.stringify({...readPrefs(file), [key]: value}, null, 2));
}
