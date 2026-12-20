import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {copyFileSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {installUpdate, isNewer, newerVersion} from "../src/update.ts";

test("only a later plain release counts as newer", () => {
  assert.equal(isNewer("0.2.0", "0.1.9"), true);
  assert.equal(isNewer("0.10.0", "0.9.0"), true);
  assert.equal(isNewer("0.1.0", "0.1.0"), false);
  assert.equal(isNewer("0.0.9", "0.1.0"), false);
  assert.equal(isNewer("0.2.0-beta.1", "0.1.0"), false);
  assert.equal(isNewer("0.1.0", "0.1.0-beta.1"), true);
  assert.equal(isNewer("0.1.0-beta.2", "0.1.0-beta.1"), false);
  for (const invalid of ["01.1.1", "1.1.1 --force", "1.1.1\n", "9007199254740992.0.0", "latest"])
    assert.equal(isNewer(invalid, "0.0.1"), false);
});

test("a development checkout leaves npm alone", async () => {
  assert.equal(await installUpdate("12.0.0", tmpdir()), "manual");
});

test("a global npm install updates exactly once across two sessions, with an isolated prefix", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "sacredgpt-updater-"));
  t.after(() => rmSync(tmp, {recursive: true, force: true}));
  const win = process.platform === "win32";
  const nodeDir = join(tmp, "runtime");
  const node = join(nodeDir, win ? "node.exe" : "node");
  const npm = join(nodeDir, "node_modules/npm/bin/npm-cli.js");
  mkdirSync(dirname(npm), {recursive: true});
  try { linkSync(process.execPath, node); } catch { copyFileSync(process.execPath, node); }
  if (!win) symlinkSync(npm, join(nodeDir, "npm"));
  const prefix = join(tmp, "global prefix");
  const pkg = join(prefix, win ? "node_modules" : "lib/node_modules", "sacredgpt");
  const cache = join(tmp, "config");
  mkdirSync(join(pkg, "dist"), {recursive: true});
  copyFileSync(new URL("../dist/update.js", import.meta.url), join(pkg, "dist/update.js"));
  const manifest = join(pkg, "package.json");
  const reset = () => writeFileSync(manifest, JSON.stringify({name: "sacredgpt", version: "1.0.0", type: "module"}));
  reset();
  const log = join(tmp, "installs");
  writeFileSync(npm, `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const args = process.argv.slice(2);
    assert.equal(process.cwd(), ${JSON.stringify(nodeDir)});
    if (args[0] === "prefix") {
      assert.deepEqual(args, ["prefix", "-g"]);
      console.log(process.env.TEST_PREFIX);
    } else {
      assert.equal(args[0], "install");
      assert.equal(args.at(-1), "sacredgpt@1.2.3");
      assert.equal(args[args.indexOf("--prefix") + 1], ${JSON.stringify(prefix)});
      for (const flag of ["--global", "--ignore-scripts", "--registry=https://registry.npmjs.org/", "--no-audit"]) assert.ok(args.includes(flag));
      assert.equal(process.env.npm_config_registry, undefined);
      fs.appendFileSync(${JSON.stringify(log)}, "install\\n");
      if (process.env.TEST_FAIL) process.exit(1);
      setTimeout(() => fs.writeFileSync(${JSON.stringify(manifest)}, JSON.stringify({name: "sacredgpt", version: "1.2.3", type: "module"})), 700);
    }
  `);
  const launch = async (version: string, extra: NodeJS.ProcessEnv = {}) => {
    const {stdout} = await promisify(execFile)(node, ["--input-type=module", "-e",
      `import {installUpdate} from "./dist/update.js"; console.log(await installUpdate(process.argv[1], process.argv[2]));`, version, cache],
    {cwd: pkg, env: {...process.env, SACREDGPT_NO_UPDATE_CHECK: "", npm_config_registry: "https://invalid.example", TEST_PREFIX: prefix, ...extra}});
    return stdout.trim();
  };
  assert.equal(await launch("1.2.3", {SACREDGPT_NO_UPDATE_CHECK: "1"}), "manual");
  assert.equal(await launch("1.2.3 --force"), "manual");
  assert.equal(await launch("1.2.3", {TEST_PREFIX: tmp}), "manual");
  const stale = join(cache, "update.lock", ".update-old");
  mkdirSync(dirname(stale), {recursive: true});
  writeFileSync(stale, "");
  utimesSync(stale, 1, 1);
  assert.deepEqual((await Promise.all([launch("1.2.3"), launch("1.2.3")])).sort(), ["busy", "installed"]);
  assert.equal(await launch("1.2.3"), "installed");
  assert.equal(readFileSync(log, "utf8"), "install\n");
  reset();
  rmSync(join(cache, "update-attempt.json"));
  assert.equal(await launch("1.2.3", {TEST_FAIL: "1"}), "manual");
  assert.equal(await launch("1.2.3"), "manual");
  assert.equal(readFileSync(log, "utf8"), "install\ninstall\n");
});

test("each launch checks npm again, even straight after an offline launch", async (t) => {
  const previous = process.env.SACREDGPT_NO_UPDATE_CHECK;
  t.after(() => {
    if (previous === undefined) delete process.env.SACREDGPT_NO_UPDATE_CHECK;
    else process.env.SACREDGPT_NO_UPDATE_CHECK = previous;
  });
  delete process.env.SACREDGPT_NO_UPDATE_CHECK;
  let calls = 0;
  const registry = async () => {
    calls++;
    if (calls === 3) throw new Error("offline");
    return Response.json({version: `0.1.${calls}`});
  };
  assert.equal(await newerVersion("0.1.1", registry), undefined);
  assert.equal(await newerVersion("0.1.1", registry), "0.1.2");
  assert.equal(await newerVersion("0.1.1", registry), undefined);
  assert.equal(await newerVersion("0.1.1", registry), "0.1.4");
  assert.equal(await newerVersion("0.1.1", async () => new Response(null, {status: 404})), undefined);
  assert.equal(await newerVersion("0.1.1", async () => new Response("bad json")), undefined);
  process.env.SACREDGPT_NO_UPDATE_CHECK = "1";
  assert.equal(await newerVersion("0.1.1", registry), undefined);
  assert.equal(calls, 4);
});
