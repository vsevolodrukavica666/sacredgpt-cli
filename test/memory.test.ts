import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {rememberNote} from "../src/memory.ts";

test("a note goes into the instructions file pi reads, as a list item on its own line", () => {
  const dir = mkdtempSync(join(tmpdir(), "remember-"));
  assert.equal(rememberNote(dir, "use pnpm"), join(dir, "AGENTS.md"));
  assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), "- use pnpm\n");
  rememberNote(dir, "no tabs");
  assert.equal(readFileSync(join(dir, "AGENTS.md"), "utf8"), "- use pnpm\n- no tabs\n");

  const other = mkdtempSync(join(tmpdir(), "remember-"));
  writeFileSync(join(other, "CLAUDE.md"), "# Rules\nno tabs");
  assert.equal(rememberNote(other, "tests need\n  redis"), join(other, "CLAUDE.md"));
  assert.equal(readFileSync(join(other, "CLAUDE.md"), "utf8"), "# Rules\nno tabs\n\n- tests need redis\n");
});
