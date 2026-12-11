import assert from "node:assert/strict";
import {symlinkSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {after, test} from "node:test";
import {fileURLToPath} from "node:url";
import {checkFiles, linesFor} from "../src/check.ts";
import {runCli, tempDir} from "./helpers.ts";
import {GOOD_KEY, startStub} from "./stub.ts";

const modules = fileURLToPath(new URL("../node_modules", import.meta.url));
/** A TypeScript project with one broken file and one that is fine; node_modules is ours, linked. */
function project() {
  const dir = tempDir("check");
  symlinkSync(modules, join(dir, "node_modules"), "junction");
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({compilerOptions: {strict: true, noEmit: true, types: []}, include: ["*.ts"]}));
  writeFileSync(join(dir, "ok.ts"), "export const ok: number = 1;\n");
  writeFileSync(join(dir, "old.ts"), "export const old: string = 1;\n");
  return dir;
}

test("a checker's report is cut down to the changed files", () => {
  const report = "src/a.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'.\n  more about a\nsrc/b.ts(2,1): error TS1005: ';' expected.\n  more about b\n";
  assert.deepEqual(linesFor(report, ["src\\a.ts"]), ["src/a.ts(1,7): error TS2322: Type 'number' is not assignable to type 'string'.", "  more about a"]);
  assert.deepEqual(linesFor("x.py:3:1: F821 Undefined name `foo`\n", ["x.py"]), ["x.py:3:1: F821 Undefined name `foo`"]);
  assert.deepEqual(linesFor(report, ["src/c.ts"]), []);
});

test("tsc finds an error in a changed file and keeps quiet about files nobody changed", async () => {
  const dir = project();
  assert.equal(await checkFiles(dir, [join(dir, "ok.ts")]), undefined, "old.ts is broken but was not changed");
  writeFileSync(join(dir, "new.ts"), "export const n: number = 'text';\n");
  const found = await checkFiles(dir, [join(dir, "new.ts"), join(dir, "ok.ts")]);
  assert.equal(found?.tool, "tsc --noEmit");
  assert.equal(found?.lines.length, 1);
  assert.match(found!.lines[0], /^new\.ts\(1,14\): error TS2322/);
  let asked = 0;
  assert.equal(await checkFiles(dir, [join(dir, "new.ts")], undefined, async () => (asked++, false)), undefined, "no yes, no tsc of the project");
  assert.equal(asked, 1);
  assert.equal(await checkFiles(dir, [join(dir, "notes.md")], undefined, async () => (asked++, false)), undefined);
  assert.equal(asked, 1, "nothing to check, nothing asked");
});

const stub = await startStub();
after(() => stub.close());

test("a one-shot run does not check: there is nobody watching and every round costs quota", async () => {
  const dir = project();
  stub.seen.length = 0;
  stub.reply = (body) => (body.messages.at(-1)?.role === "tool" ? {text: "done"} : {tool: {name: "write", args: {path: "bad.ts", content: "export const b: number = 'x';\n"}}});
  const r = await runCli(["-p", "--bypass-confirmations", "write it"], {home: tempDir("check-home"), cwd: dir, env: {SACREDGPT_BASE_URL: stub.url, SACREDGPT_API_KEY: GOOD_KEY}});
  assert.equal(r.code, 0, r.stderr);
  assert.equal(stub.seen.filter((s) => s.path === "/v1/chat/completions").length, 2);
});
