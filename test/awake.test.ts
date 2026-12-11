import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {test} from "node:test";
import {awakeCommand} from "../src/awake.ts";

test("the Windows helper starts and keeps running instead of failing on its script", {skip: process.platform !== "win32"}, async () => {
  const [command, args] = awakeCommand(process.pid)!;
  const child = spawn(command, args, {stdio: ["ignore", "ignore", "pipe"], windowsHide: true});
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const exited = await Promise.race([once(child, "exit").then(() => true), new Promise((resolve) => setTimeout(resolve, 5000, false))]);
  child.kill();
  assert.equal(exited, false, errors);
});

test("each system gets a helper that ends with this process", () => {
  assert.match(awakeCommand(42, "darwin")!.join(" "), /caffeinate.*-w,42/);
  assert.match(awakeCommand(42, "linux")!.join(" "), /systemd-inhibit.*--pid=42/);
  assert.match(awakeCommand(42, "win32")![1].join(" "), /Get-Process -Id 42/);
  assert.equal(awakeCommand(42, "aix"), undefined);
});
