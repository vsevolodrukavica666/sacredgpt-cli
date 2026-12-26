// pi's own modules with our swaps in place: the edit card's changed-line diff, and pi's words in Russian.
import assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {localLinks, piSwap, swapPiImports} from "../src/brand.ts";
import {PI_WORDS_RU} from "../src/i18n.ts";

const dist = join(import.meta.dirname, "..", "node_modules", "@earendil-works", "pi-coding-agent", "dist");
const url = (...path: string[]) => pathToFileURL(join(dist, ...path)).href;
/** The module a pi file gets for `specifier` when the interface is in Russian. */
const swapped = (parent: string[], specifier: string, real: string[]) =>
  import(`data:text/javascript,${encodeURIComponent(piSwap(url(...parent), specifier, url(...real), PI_WORDS_RU)!)}`);

test("a one-line edit keeps the removed row as it was", async () => {
  swapPiImports();
  const {initTheme} = await import(url("modes", "interactive", "theme", "theme.js"));
  const {renderDiff} = await import(url("modes", "interactive", "components", "diff.js"));
  initTheme("dark");
  const rows = stripTerminalSequences(renderDiff("-3   return subtotal(items) * TAX;\n+3   return Math.round(subtotal(items) * TAX * 100) / 100;")).split("\n");
  assert.equal(rows[0], "-3   return subtotal(items) * TAX;");
  assert.equal(rows[1], "+3   return Math.round(subtotal(items) * TAX * 100) / 100;");
});

test("pi's timer line and dialog hint come in Russian, and nothing else is swapped", async () => {
  const timer = await swapped(["core", "tools", "renderers", "bash.js"], "../render-utils.js", ["core", "tools", "render-utils.js"]);
  assert.equal(timer.toolTimerText({state: {}, durationMs: 1000}, false), "Заняло 1.0s");
  assert.equal(typeof timer.formatToolDuration, "function");
  const hints = await swapped(["modes", "interactive", "components", "extension-selector.js"], "./keybinding-hints.js", ["modes", "interactive", "components", "keybinding-hints.js"]);
  const {initTheme} = await import(url("modes", "interactive", "theme", "theme.js"));
  initTheme("dark");
  assert.match(stripTerminalSequences(hints.rawKeyHint("↑↓", "navigate") + " " + hints.keyHint("tui.select.cancel", "cancel")), /↑↓ выбор .*отмена/);
  assert.equal(piSwap(url("core", "tools", "renderers", "read.js"), "../render-utils.js", "file:///x", PI_WORDS_RU), undefined);
  assert.equal(piSwap(url("core", "tools", "renderers", "bash.js"), "../render-utils.js", "file:///x"), undefined);
});

test("a link to a network path is never looked up on the disk", () => {
  const asked: string[] = [];
  const links = localLinks((href) => (asked.push(href), "file:///x"));
  for (const href of ["//host/share/a.txt", "\\\\host\\share\\a.txt", "/\\host/share", "\\/host/share", "\\\\?\\UNC\\host\\share"]) assert.equal(links(href), undefined, href);
  assert.deepEqual(asked, []);
  for (const href of ["src/a.ts:12", "/home/me/a.ts", "C:/work/a.ts", "https://example.com//a"]) assert.equal(links(href), "file:///x", href);
});
