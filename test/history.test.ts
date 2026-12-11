import assert from "node:assert/strict";
import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {pastPrompts} from "../src/history.ts";

test("past prompts come newest first, each once, without answers or skipped ones", () => {
  const dir = mkdtempSync(join(tmpdir(), "history-"));
  const say = (role: string, content: unknown) => JSON.stringify({type: "message", message: {role, content}});
  const newer = join(dir, "b.jsonl");
  const older = join(dir, "a.jsonl");
  writeFileSync(newer, [JSON.stringify({type: "session"}), say("user", [{type: "text", text: "fix the test"}]), say("assistant", [{type: "text", text: "done"}]), say("user", "run it again"), "not json"].join("\n"));
  writeFileSync(older, [say("user", "fix the test"), say("user", [{type: "image"}, {type: "text", text: "what is on this screenshot"}]), say("user", "INTERNAL prompt")].join("\n"));
  assert.deepEqual(pastPrompts([newer, older, join(dir, "gone.jsonl")], (text) => text.startsWith("INTERNAL")), ["run it again", "fix the test", "what is on this screenshot"]);
  assert.deepEqual(pastPrompts([newer, older], () => false, 2), ["run it again", "fix the test"]);
});
