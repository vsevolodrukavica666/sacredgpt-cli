// Code navigation: framed messages are split right, a symbol is found near the line the model gave, the project's
// tsserver answers, an LSP server is spoken to properly, and a server that runs project code waits for a yes.
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {test} from "node:test";
import {fileURLToPath} from "node:url";

const {formatPlaces, locate, registerLsp, startLsp, unframe} = await import("../src/lsp.ts");
const {gate} = await import("../src/gate.ts");

const repo = dirname(dirname(fileURLToPath(import.meta.url)));

test("framed messages are split off whole, also across chunks and with tsserver's trailing newline", () => {
  const frame = (body: string) => `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
  const both = Buffer.from(frame(`{"a":1}`) + frame(`{"b":"ж"}\n`));
  const split = unframe(both.subarray(0, both.length - 3));
  assert.deepEqual(split.messages, [{a: 1}]);
  const rest = unframe(Buffer.concat([split.rest, both.subarray(both.length - 3)]));
  assert.deepEqual([rest.messages, rest.rest.length], [[{b: "ж"}], 0]);
});

test("a symbol is found on its line, a line or two off, by the last part of a dotted name, and missing ones are explained", () => {
  const text = "const a = 1;\nfunction getUser(id) {\n  return db.users.find(id);\n}\n";
  assert.deepEqual(locate(text, 2, "getUser"), {line: 1, col: 9});
  assert.deepEqual(locate(text, 4, "getUser"), {line: 1, col: 9});
  assert.deepEqual(locate(text, 3, "db.users"), {line: 2, col: 12});
  assert.deepEqual(locate(text, 3, "id"), {line: 2, col: 23}, "a whole word, not the id inside another name");
  assert.deepEqual(locate(text, 3), {line: 2, col: 2});
  assert.match(locate(text, 9, "x") as string, /not in the file/);
  assert.match(locate(text, 1, "nope") as string, /not on line 1/);
});

test("places are listed relative to the folder with their line, without repeats", () => {
  const dir = mkdtempSync(join(tmpdir(), "lsp-places-"));
  writeFileSync(join(dir, "a.ts"), "one\n  two\n");
  const text = formatPlaces([{file: join(dir, "a.ts"), line: 2, col: 3}, {file: join(dir, "a.ts"), line: 2, col: 3}], dir);
  assert.equal(text, "a.ts:2:3: two");
  assert.equal(formatPlaces([], dir), "Nothing found.");
});

/** The tool as registered, with `allow` answering the consent question and `readable` the gate's read rule. */
function lspTool(allow: () => boolean | Promise<boolean> = () => true, readable: (path: string) => boolean = () => true) {
  let tool: any;
  const handlers = new Map<string, () => void>();
  const asked: string[] = [];
  registerLsp({registerTool: (definition: unknown) => (tool = definition), on: (name: string, handler: () => void) => handlers.set(name, handler)} as never, {
    allow: async (_ctx, server) => (asked.push(server), allow()),
    resolvePath: (path, cwd) => join(cwd, path),
    readable,
  });
  const run = async (params: object, cwd = repo, hasUI = true) => (await tool.execute("id", params, undefined, undefined, {cwd, hasUI})).content[0].text as string;
  return {run, asked, stop: () => handlers.get("session_shutdown")?.()};
}

test("the project's own tsserver finds a definition, its references, its type and a file's outline", {timeout: 120_000}, async () => {
  const lsp = lspTool();
  try {
    const i18n = readFileSync(join(repo, "src", "i18n.ts"), "utf8").split(/\r?\n/);
    const line = i18n.findIndex((text) => text.includes("readPrefs(join(")) + 1;
    assert.ok(line > 0);
    assert.match(await lsp.run({action: "definition", path: "src/i18n.ts", line, symbol: "readPrefs"}), /^src\/prefs\.ts:\d+:\d+: export function readPrefs/m);
    const references = await lsp.run({action: "references", path: "src/i18n.ts", line, symbol: "readPrefs"});
    assert.match(references, /src\/i18n\.ts:/);
    assert.match(references, /src\/extension\.ts:/);
    assert.match(await lsp.run({action: "hover", path: "src/i18n.ts", line, symbol: "readPrefs"}), /readPrefs\(file: string\): Prefs/);
    assert.match(await lsp.run({action: "symbols", path: "src/prefs.ts"}), /function readPrefs :\d+/);
    assert.deepEqual(lsp.asked, ["tsserver"], "asked once, before the server started");
  } finally {
    lsp.stop();
  }
});

test("places in files that are not shown are left out, and no type is shown for a symbol defined in one", {timeout: 120_000}, async () => {
  const lsp = lspTool(() => true, (path) => !path.replace(/\\/g, "/").endsWith("src/prefs.ts"));
  try {
    const i18n = readFileSync(join(repo, "src", "i18n.ts"), "utf8").split(/\r?\n/);
    const line = i18n.findIndex((text) => text.includes("readPrefs(join(")) + 1;
    const definition = await lsp.run({action: "definition", path: "src/i18n.ts", line, symbol: "readPrefs"});
    assert.ok(!definition.includes("prefs.ts:"), definition);
    assert.match(definition, /1 more in files that are not shown/);
    assert.match(await lsp.run({action: "hover", path: "src/i18n.ts", line, symbol: "readPrefs"}), /defined in a file that is not shown/);
  } finally {
    lsp.stop();
  }
});

test("two calls at once ask one question, and a run with no screen says nobody can be asked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lsp-once-"));
  mkdirSync(join(dir, "node_modules", "typescript", "lib"), {recursive: true});
  writeFileSync(join(dir, "node_modules", "typescript", "lib", "tsserver.js"), "");
  writeFileSync(join(dir, "a.ts"), "export const a = 1;\n");
  let answer: (yes: boolean) => void = () => {};
  const lsp = lspTool(() => new Promise<boolean>((resolve) => (answer = resolve)));
  const both = Promise.all([lsp.run({action: "symbols", path: "a.ts"}, dir), lsp.run({action: "hover", path: "a.ts", line: 1, symbol: "a"}, dir)]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  answer(false);
  for (const text of await both) assert.match(text, /did not allow starting tsserver/);
  assert.deepEqual(lsp.asked, ["tsserver"]);
  assert.match(await lspTool(() => false).run({action: "symbols", path: "a.ts"}, dir, false), /nobody can be asked/);
  mkdirSync(join(dir, "folder.ts"));
  assert.match(await lsp.run({action: "symbols", path: "folder.ts"}, dir), /not a source file/);
});

test("an LSP server gets initialize, its own questions answered, the file opened, and its locations read back", {timeout: 30_000}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "lsp-fake-"));
  const server = join(dir, "server.mjs");
  writeFileSync(server, `
let buf = Buffer.alloc(0), init, configured, opened;
const send = (o) => { const j = JSON.stringify({jsonrpc: "2.0", ...o}); process.stdout.write("Content-Length: " + Buffer.byteLength(j) + "\\r\\n\\r\\n" + j); };
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const end = buf.indexOf("\\r\\n\\r\\n");
    if (end < 0) return;
    const n = Number(/Content-Length: (\\d+)/i.exec(buf.subarray(0, end).toString())[1]);
    if (buf.length < end + 4 + n) return;
    const m = JSON.parse(buf.subarray(end + 4, end + 4 + n).toString());
    buf = buf.subarray(end + 4 + n);
    if (m.method === "initialize") { init = m.id; send({id: 900, method: "workspace/configuration", params: {items: [{}, {}]}}); }
    else if (m.id === 900) { configured = m.result; send({id: init, result: {capabilities: {}}}); }
    else if (m.method === "textDocument/didOpen") opened = m.params.textDocument.text;
    else if (m.method === "textDocument/definition") send({id: m.id, result: [{targetUri: m.params.textDocument.uri, targetRange: {}, targetSelectionRange: {start: m.params.position}}]});
    else if (m.method === "textDocument/hover") send({id: m.id, result: {contents: {kind: "markdown", value: "configured " + JSON.stringify(configured) + ", opened " + JSON.stringify(opened)}}});
  }
});`);
  const file = join(dir, "a.py");
  writeFileSync(file, "x = 1\nprint(x)\n");
  const client = await startLsp(process.execPath, [server], dir, "python");
  try {
    const places = (await client.ask("definition", file, {line: 1, col: 6}, "x = 1\nprint(x)\n")).places!;
    assert.deepEqual(places.map((place) => [place.line, place.col]), [[2, 7]]);
    assert.equal(places[0].file.toLowerCase(), file.toLowerCase());
    assert.equal((await client.ask("hover", file, {line: 0, col: 0}, "x = 1\nprint(x)\n")).text, `configured [null,null], opened "x = 1\\nprint(x)\\n"`);
  } finally {
    client.conn.stop();
  }
});

test("a server that runs project code waits for a yes, and a missing one points to grep", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lsp-consent-"));
  writeFileSync(join(dir, "main.rs"), "fn main() {}\n");
  writeFileSync(join(dir, "a.py"), "x = 1\n");
  writeFileSync(join(dir, process.platform === "win32" ? "rust-analyzer.exe" : "rust-analyzer"), "");
  const path = process.env.PATH;
  process.env.PATH = dir;
  try {
    const lsp = lspTool(() => false);
    assert.match(await lsp.run({action: "symbols", path: "main.rs"}, dir), /did not allow starting rust-analyzer/);
    assert.deepEqual(lsp.asked, ["rust-analyzer"]);
    assert.match(await lsp.run({action: "symbols", path: "a.py"}, dir), /No language server for python is installed/);
    assert.match(await lsp.run({action: "symbols", path: "a.txt"}, dir), /No language server for .txt files/);
    assert.match(await lsp.run({action: "hover", path: "main.rs", line: 1, symbol: "y"}, dir), /"y" is not on line 1/);
  } finally {
    process.env.PATH = path;
  }
});

test("the gate lets lsp read without asking, in plan mode too, but never inside the CLI's own folder", async () => {
  const secret = mkdtempSync(join(tmpdir(), "lsp-secret-"));
  const never = async () => assert.fail("the gate asked");
  assert.equal(await gate("lsp", {action: "symbols", path: "src/a.ts"}, {bypass: false, plan: true, allowed: new Set<string>(), secretDir: secret}, never, repo), undefined);
  assert.ok(await gate("lsp", {action: "symbols", path: join(secret, "agent", "auth.json")}, {bypass: true, allowed: new Set<string>(), secretDir: secret}, never, repo));
  let asked = 0;
  await gate("lsp", {action: "symbols", path: ".env.js"}, {bypass: false, allowed: new Set<string>(), secretDir: secret}, async () => (asked++, false), repo);
  assert.equal(asked, 1, "a secret file asks, as it would for read");
});
