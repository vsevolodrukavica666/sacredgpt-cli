// The edit card's changed-line diff, through pi's own renderer with our word diff in place.
import assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {exactWordDiff} from "../src/brand.ts";

test("a one-line edit keeps the removed row as it was", async () => {
  exactWordDiff();
  const pi = join(import.meta.dirname, "..", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "modes", "interactive");
  const {initTheme} = await import(pathToFileURL(join(pi, "theme", "theme.js")).href);
  const {renderDiff} = await import(pathToFileURL(join(pi, "components", "diff.js")).href);
  initTheme("dark");
  const rows = stripTerminalSequences(renderDiff("-3   return subtotal(items) * TAX;\n+3   return Math.round(subtotal(items) * TAX * 100) / 100;")).split("\n");
  assert.equal(rows[0], "-3   return subtotal(items) * TAX;");
  assert.equal(rows[1], "+3   return Math.round(subtotal(items) * TAX * 100) / 100;");
});
