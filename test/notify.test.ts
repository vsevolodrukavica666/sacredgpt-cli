import assert from "node:assert/strict";
import {test} from "node:test";
import {toastScript} from "../src/notify.ts";

test("a toast keeps any quote in a folder name inside its string", () => {
  const script = toastScript("SacredGPT TUI", "Done in it’s 'odd'\nfolder");
  assert.ok(script.includes("'Done in it’’s ''odd'' folder'"), script);
});
