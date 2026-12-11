process.env.LC_ALL = "en_US.UTF-8";
import assert from "node:assert/strict";
import {test} from "node:test";

// Imported after the locale is set: the labels are in the interface language.
const {stripOldReasoning, thinkingLabel} = await import("../src/thinking.ts");

test("collapsed reasoning reads as one row: time and title when done, spinner and latest line while it streams", () => {
  const thought = "**Reading the request**\nThe user wants a plain answer.\n\nI will answer in two lines.";
  assert.equal(thinkingLabel(thought, {active: false, seconds: 4.23}, 80), "▸ Thought for 4.2s · Reading the request");
  assert.equal(thinkingLabel(thought, {active: false}, 80), "▸ Thought · Reading the request");
  assert.equal(thinkingLabel("no title here", {active: false, seconds: 1}, 80), "▸ Thought for 1.0s");
  assert.equal(thinkingLabel(thought, {active: true, seconds: 3.9, frame: "⠹"}, 80), "⠹ Thinking · 3s · I will answer in two lines.");
  assert.equal(thinkingLabel("**Только начал**", {active: true, frame: "⠋"}, 80), "⠋ Thinking · Только начал");
  // A title in a wide script is cut by cells, not characters.
  assert.equal(thinkingLabel("**調査する長いタイトル**", {active: false, seconds: 2}, 26), "▸ Thought for 2.0s · 調査…");
});

test("reasoning of finished turns leaves the request, the current turn keeps its own", () => {
  const payload = {
    model: "m",
    messages: [
      {role: "system", content: "s"},
      {role: "user", content: "first"},
      {role: "assistant", content: "a", reasoning_content: "old", reasoning: "old", reasoning_details: [{}]},
      {role: "user", content: "second"},
      {role: "assistant", content: null, reasoning_content: "mine", tool_calls: []},
      {role: "tool", content: "r"},
    ],
  };
  const out = stripOldReasoning(payload) as typeof payload;
  assert.deepEqual(out.messages[2], {role: "assistant", content: "a"});
  assert.equal(out.messages[4].reasoning_content, "mine");
  assert.equal(payload.messages[2].reasoning_content, "old", "the original is not changed");
  assert.equal(out.model, "m");
  const single = {messages: [{role: "user", content: "x"}]};
  assert.equal(stripOldReasoning(single), single);
  assert.equal(stripOldReasoning("not json"), "not json");
});
