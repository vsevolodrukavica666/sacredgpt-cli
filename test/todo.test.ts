import assert from "node:assert/strict";
import {after, test} from "node:test";
import {runCli, tempDir} from "./helpers.ts";
import {GOOD_KEY, startStub, toolThenText} from "./stub.ts";

const stub = await startStub();
after(() => stub.close());

test("the model can keep its plan in a one-shot run without being asked for a confirmation", async () => {
  stub.seen.length = 0;
  stub.reply = toolThenText("todo", {items: [{text: "look around", status: "in_progress"}, {text: "answer", status: "pending"}]}, "all done");
  const r = await runCli(["-p", "plan it"], {home: tempDir("todo"), env: {SACREDGPT_BASE_URL: stub.url, SACREDGPT_API_KEY: GOOD_KEY}});
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /all done/);
  const chats = stub.seen.filter((s) => s.path === "/v1/chat/completions");
  assert.match(JSON.stringify(chats.at(-1)!.body.messages.at(-1)), /Plan shown: 0 of 2 steps done/);
});
