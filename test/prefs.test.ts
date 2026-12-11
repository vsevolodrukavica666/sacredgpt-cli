// The CLI's own settings file: read leniently, one key changed at a time.
import assert from "node:assert/strict";
import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {readPrefs, writePref} from "../src/prefs.ts";
import {runCli, tempDir} from "./helpers.ts";

test("a missing or broken prefs file is no settings, and a change keeps the other keys or removes its own", () => {
  const dir = mkdtempSync(join(tmpdir(), "prefs-"));
  const file = join(dir, "agent", "prefs.json");
  assert.deepEqual(readPrefs(file), {});
  writePref(file, "panel", false);
  writePref(file, "subagentModel", "sacredai-archon");
  assert.deepEqual(readPrefs(file), {panel: false, subagentModel: "sacredai-archon"});
  writePref(file, "subagentModel", undefined);
  assert.deepEqual(readPrefs(file), {panel: false});
  writeFileSync(file, "[1, 2]");
  assert.deepEqual(readPrefs(file), {});
  writeFileSync(file, "{broken");
  assert.deepEqual(readPrefs(file), {});
});

test("the language picked in prefs.json beats the system locale, both ways", async () => {
  const home = tempDir("lang");
  const file = join(home, ".sacredgpt", "agent", "prefs.json");
  writePref(file, "language", "ru");
  assert.match((await runCli(["--help"], {home})).stdout, /В чате:/);
  writePref(file, "language", "en");
  assert.match((await runCli(["--help"], {home, env: {LC_ALL: "ru_RU.UTF-8"}})).stdout, /In the chat:/);
});
