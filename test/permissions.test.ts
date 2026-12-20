import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {tempDir} from "./helpers.ts";

test("the chat and settings menus require a deliberate choice and control the actual tool gate", async () => {
  const home = tempDir("permissions");
  Object.assign(process.env, {HOME: home, USERPROFILE: home, LC_ALL: "en_US.UTF-8"});
  const {ownSettings, prepare} = await import("../src/brand.ts");
  prepare();
  const {default: extension} = await import("../src/extension.ts");
  const factory = await extension([], false);
  const {initTheme} = await import("@earendil-works/pi-coding-agent");
  initTheme("dark");
  const handlers = new Map<string, Function>();
  const noop = () => {};
  factory({
    registerCommand: (key: string, cmd: any) => handlers.set(key, cmd.handler),
    registerShortcut: (key: string, cmd: any) => handlers.set(key, cmd.handler),
    on: (key: string, fn: Function) => handlers.set(key, fn),
    registerTool: noop, registerProvider: noop, registerEntryRenderer: noop, registerMessageRenderer: noop,
  } as never);
  const run = (name: string, args = "", pick?: number) => handlers.get(name)!(args, {
    hasUI: true, ui: {notify: noop, select: async (title: string, options: string[]) => {
      assert.match(title, /commands.*delete files.*\.env.*web pages/);
      assert.deepEqual(options, ["Ask for confirmation", "Bypass permissions"]);
      return pick === undefined ? undefined : options[pick];
    }},
  });
  const call = (toolName: string, input: object) => handlers.get("tool_call")!({toolName, input}, {cwd: home, hasUI: false});
  const write = () => call("write", {path: "note.txt", content: "x"});
  const row = () => ownSettings.rows().find((item) => item.id === "sacredgpt-permissions")!;
  assert.ok((await write()).block);
  await run("permissions", "", 0);
  await run("bypass", "on"); // Escape
  await run("bypass", "typo", 1);
  assert.ok((await write()).block);
  await run("shift+tab"); // project edits were already allowed
  await run("permissions", "", 1);
  assert.equal(row().currentValue, "Bypass permissions");
  await run("bypass"); // Escape while enabled
  assert.equal(await write(), undefined);
  assert.equal(await call("bash", {command: "npm test"}), undefined);
  assert.equal(await call("read", {path: ".env"}), undefined);
  assert.equal(await call("web_fetch", {url: "https://example.com"}), undefined);
  await run("plan", "on");
  assert.match((await write()).reason, /plan mode/);
  await run("plan", "off");
  await run("bypass", "off");
  assert.ok((await write()).block, "off also restores prompts for temporary grants");
  assert.ok((await call("bash", {command: "npm test"})).block);

  const setting = row();
  const menu = setting.submenu!(setting.currentValue, (value) => {
    if (value !== undefined) ownSettings.change(setting.id, value);
  });
  const text = stripTerminalSequences(menu.render(80).join("\n"));
  assert.match(text, /\.env/);
  assert.match(text, /→ Ask for confirmation/);
  menu.handleInput!("\x1b[B");
  menu.handleInput!("\r");
  assert.equal(await write(), undefined);
  assert.ok(!existsSync(join(home, ".sacredgpt", "agent", "prefs.json")));
  await run("shift+tab");
  assert.ok((await write()).block);
});
