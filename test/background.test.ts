import assert from "node:assert/strict";
import {test} from "node:test";
import {jobs, registerBackground, stopAll} from "../src/background.ts";

test("a background process starts at once, shows its output, and stops with everything it started", async () => {
  const tools = new Map<string, {execute: (...args: unknown[]) => Promise<{content: {text: string}[]}>}>();
  registerBackground({registerTool: (tool: {name: string}) => tools.set(tool.name, tool as never), registerCommand: () => {}} as never);
  const call = async (name: string, params: object) => (await tools.get(name)!.execute("id", params, undefined, undefined, {cwd: process.cwd()})).content[0].text;

  const started = await call("bg_start", {command: `node -e "let i = 0; setInterval(() => console.log('tick ' + i++), 100)"`});
  assert.match(started, /#1 running/);
  assert.match(started, /tick 0/);
  assert.match(await call("bg_logs", {}), /#1 running/);
  assert.match(await call("bg_logs", {id: 1, lines: 2}), /tick \d+\ntick \d+$/);

  assert.match(await call("bg_stop", {id: 1}), /#1 exited \(stopped\)/);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const before = (await call("bg_logs", {id: 1, lines: 1})).split("\n").at(-1);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal((await call("bg_logs", {id: 1, lines: 1})).split("\n").at(-1), before, "the process kept printing after bg_stop");

  assert.match(await call("bg_logs", {id: 9}), /No background process #9/);
  stopAll();
  assert.equal(jobs.length, 1);
});
