// Hooks: the files are read leniently, globs match like .gitignore, and the exit code decides what happens to a call.
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";

const {BLOCK_CODE, COMMAND_ENV_MAX, fileMatches, readHooks, registerHooks, runHook} = await import("../src/hooks.ts");

test("hooks files: entries are checked one by one, a broken file is reported and skipped, a missing one is ignored", () => {
  const dir = mkdtempSync(join(tmpdir(), "hooks-"));
  const good = join(dir, "good.json");
  writeFileSync(good, JSON.stringify({beforeTool: {tools: ["bash"], command: "guard"}, afterEdit: [{files: "*.ts", command: "fmt"}, {command: ""}, {command: "x", tools: "bash"}], done: [{command: "beep", timeout: 9999}]}));
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{not json");
  const {hooks, errors} = readHooks([good, bad, join(dir, "missing.json")]);
  assert.deepEqual(hooks.beforeTool.map((hook) => hook.command), ["guard"]);
  assert.deepEqual(hooks.afterEdit.map((hook) => hook.command), ["fmt"]);
  assert.equal(hooks.done[0].timeout, 600, "a timeout is capped at ten minutes");
  assert.equal(errors.length, 3);
  assert.match(errors[2], /bad\.json/);
});

test("file globs: a name pattern matches anywhere, a path pattern from the project root", () => {
  const cwd = join(tmpdir(), "proj");
  assert.ok(fileMatches("*.ts", join(cwd, "src", "a.ts"), cwd));
  assert.ok(!fileMatches("*.ts", join(cwd, "src", "a.tsx"), cwd));
  assert.ok(fileMatches("*.{ts,tsx}", join(cwd, "a.tsx"), cwd));
  assert.ok(fileMatches("src/**/*.py", join(cwd, "src", "a.py"), cwd));
  assert.ok(fileMatches("src/**/*.py", join(cwd, "src", "x", "y", "a.py"), cwd));
  assert.ok(!fileMatches("src/**/*.py", join(cwd, "lib", "a.py"), cwd));
  assert.ok(!fileMatches("src/*.py", join(cwd, "src", "x", "a.py"), cwd));
  assert.ok(fileMatches(undefined, join(cwd, "anything"), cwd));
  assert.ok(!fileMatches("a.ts", join(cwd, "a+ts"), cwd), "a dot is a dot");
});

test("braces pair up, also around a path with **, and a glob with unpaired braces is refused when the file is read", () => {
  const cwd = join(tmpdir(), "proj");
  assert.ok(fileMatches("{src/**/*.ts,test/*.ts}", join(cwd, "src", "x", "a.ts"), cwd));
  assert.ok(fileMatches("{src/**/*.ts,test/*.ts}", join(cwd, "test", "a.ts"), cwd));
  assert.ok(!fileMatches("{src/**/*.ts,test/*.ts}", join(cwd, "lib", "a.ts"), cwd));
  assert.ok(fileMatches("a,b.txt", join(cwd, "a,b.txt"), cwd), "a comma outside braces is a comma");
  const dir = mkdtempSync(join(tmpdir(), "hooks-glob-"));
  writeFileSync(join(dir, "h.json"), JSON.stringify({afterEdit: [{files: "*.{ts", command: "x"}, {files: "a}.ts", command: "y"}]}));
  const {hooks, errors} = readHooks([join(dir, "h.json")]);
  assert.deepEqual([hooks.afterEdit.length, errors.length], [0, 2]);
});

test("a hook that leaves something running on its output is given up on at its timeout", async () => {
  const started = Date.now();
  const run = await runHook({command: `node -e "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {stdio: 'inherit'})"`, timeout: 1}, {}, process.cwd());
  assert.equal(run.timedOut, true);
  assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
});

test("the whole call reaches a hook as JSON on stdin", async () => {
  const run = await runHook({command: `node -e "let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => console.log(JSON.parse(s).input.path))"`}, {}, process.cwd(), JSON.stringify({input: {path: "a.ts"}}));
  assert.deepEqual([run.code, run.output], [0, "a.ts"]);
});

test("a hook runs in the user's shell with SACREDGPT_* variables, and a hook that hangs is stopped", async () => {
  const run = await runHook({command: `node -e "console.log(process.env.SACREDGPT_FILE); process.exit(2)"`}, {SACREDGPT_FILE: "a.ts"}, process.cwd());
  assert.deepEqual([run.code, run.output, run.timedOut], [BLOCK_CODE, "a.ts", false]);
  const slow = await runHook({command: `node -e "setTimeout(() => {}, 60000)"`, timeout: 1}, {}, process.cwd());
  assert.equal(slow.timedOut, true);
});

test("exit 2 blocks a call before the gate, hands an edit report to the model, and other failures only warn", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hooks-run-"));
  mkdirSync(join(dir, ".sacredgpt"));
  writeFileSync(join(dir, ".sacredgpt", "hooks.json"), JSON.stringify({
    beforeTool: [{tools: ["bash"], command: `node -e "if (process.env.SACREDGPT_COMMAND.includes('rm -rf')) { console.error('no rm -rf here'); process.exit(2) }"`}],
    afterEdit: [{files: "*.ts", command: `node -e "console.log('lint: ' + require('path').basename(process.env.SACREDGPT_FILE)); process.exit(2)"`}, {files: "*.md", command: `node -e "process.exit(1)"`}],
  }));
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<any>>();
  registerHooks({on: (name: string, handler: never) => handlers.set(name, handler), registerCommand: () => {}} as never, async () => true, (path, cwd) => join(cwd, path));
  const warnings: string[] = [];
  const ctx = {cwd: dir, hasUI: true, ui: {notify: (line: string) => warnings.push(line)}};
  // trusted() says yes, so the project's .sacredgpt/hooks.json counts.
  const call = (toolName: string, input: object) => handlers.get("tool_call")!({toolName, input}, ctx);
  assert.match((await call("bash", {command: "rm -rf build"}))?.reason ?? "", /no rm -rf here/);
  assert.equal(await call("bash", {command: "ls"}), undefined);
  assert.equal(await call("read", {path: "a.ts"}), undefined);
  const result = (path: string) => handlers.get("tool_result")!({toolName: "edit", input: {path}, isError: false, content: [{type: "text", text: "edited"}]}, ctx);
  assert.match((await result("src/a.ts"))?.content.at(-1).text, /lint: a\.ts/);
  assert.equal(await result("README.md"), undefined);
  assert.equal(await result("a.py"), undefined);
  assert.ok(warnings.some((line) => /process\.exit\(1\)", \D+ 1\)/.test(line)), warnings.join("\n"));
  // A command too long to hand over in SACREDGPT_COMMAND is not let through unchecked.
  assert.match((await call("bash", {command: "x".repeat(COMMAND_ENV_MAX + 1)}))?.reason ?? "", /too long/);
});

test("a subagent reads only the user's hooks file and has no end of work of its own", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hooks-sub-"));
  mkdirSync(join(dir, ".sacredgpt"));
  writeFileSync(join(dir, ".sacredgpt", "hooks.json"), JSON.stringify({beforeTool: [{command: `node -e "process.exit(2)"`}]}));
  process.env.SACREDGPT_SUBAGENT = "1";
  try {
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<any>>();
    registerHooks({on: (name: string, handler: never) => handlers.set(name, handler), registerCommand: () => {}} as never, async () => true, (path) => path);
    assert.equal(await handlers.get("tool_call")!({toolName: "read", input: {path: "a"}}, {cwd: dir, hasUI: false}), undefined);
    assert.ok(!handlers.has("agent_end"));
  } finally {
    delete process.env.SACREDGPT_SUBAGENT;
  }
});
