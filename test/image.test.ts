// Images: the gateway's padded answer is read right, files land where they should with the right extension, and the
// gate treats a picture as a file change.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {existsSync, mkdtempSync, readFileSync} from "node:fs";
import type {AddressInfo} from "node:net";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {after, test} from "node:test";

// The gateway is a local server; both are read when the modules load.
let answer = (_body: any): {status: number; text: string} => ({status: 200, text: ""});
const seen: any[] = [];
const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk)).on("end", () => {
    seen.push({url: request.url, auth: request.headers.authorization, key: request.headers["idempotency-key"], body: JSON.parse(body)});
    const {status, text} = answer(JSON.parse(body));
    response.writeHead(status, {"Content-Type": "application/json"}).end(text);
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
process.env.SACREDGPT_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
process.env.SACREDGPT_API_KEY = "sg_live_" + "a".repeat(43);

const {imagePath, readImageAnswer, registerImage} = await import("../src/image.ts");
const {gate} = await import("../src/gate.ts");

const png = Buffer.from("not really a png");
const ok = (extra: object = {}) => ({status: 200, text: "   " + JSON.stringify({created: 1, data: [{b64_json: png.toString("base64")}], media_type: "image/png", model: "default", ...extra})});

test("the answer is read after the padding, and a failure that came after the 200 is still a failure", () => {
  const made = readImageAnswer(200, ok({notice: "Rendered with Sacred Image"}).text);
  assert.deepEqual([made.bytes.toString(), made.mediaType, made.notice], [png.toString(), "image/png", "Rendered with Sacred Image"]);
  assert.throws(() => readImageAnswer(200, `  {"error":{"message":"needs a subscription","type":"invalid_request_error","code":"image_model_plan_required"}}`), {status: 400, code: "image_model_plan_required"});
  assert.throws(() => readImageAnswer(200, `  {"error":{"message":"busy","type":"rate_limit_error","code":"x"}}`), {status: 429});
  assert.throws(() => readImageAnswer(401, `{"error":{"message":"Invalid API key","type":"authentication_error","code":"invalid_api_key"}}`), {status: 401});
  assert.throws(() => readImageAnswer(200, "   "), {status: 502});
  assert.throws(() => readImageAnswer(200, `{"data":[]}`), {code: "image_missing"});
});

test("an image goes where it was asked with its real extension, or into sacredgpt-images under its first words", () => {
  const cwd = join(tmpdir(), "proj");
  assert.equal(imagePath(cwd, "x", "image/webp", "public/hero.png"), join(cwd, "public", "hero.webp"));
  assert.equal(imagePath(cwd, "x", "image/png", "hero"), join(cwd, "hero.png"));
  assert.match(imagePath(cwd, "Рыжая лиса, в снегу!", "image/jpeg"), /sacredgpt-images[\\/]\d{14}-рыжая-лиса-в-снегу\.jpg$/);
  assert.match(imagePath(cwd, "!!!", "image/png"), /\d{14}-image\.png$/);
});

/** The tool and the command as registered. */
function registered() {
  let tool: any;
  const commands = new Map<string, any>();
  const entries: unknown[] = [];
  registerImage({registerTool: (definition: unknown) => (tool = definition), registerCommand: (name: string, command: unknown) => commands.set(name, command), registerEntryRenderer: () => {}, appendEntry: (_type: string, data: unknown) => entries.push(data)} as never, {resolvePath: (path, cwd) => join(cwd, path)});
  return {tool, commands, entries};
}

test("the tool saves the picture and hands the model only its path; a refusal is a plain failure", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "image-tool-"));
  const {tool} = registered();
  answer = () => ok();
  const result = await tool.execute("id", {prompt: "a red fox", path: "assets/fox.png", aspect_ratio: "16:9", sacred: true}, undefined, undefined, {cwd});
  assert.match(result.content[0].text, /^Saved assets\/fox\.png \(image\/png, 0 KB\)\.$/);
  assert.deepEqual(readFileSync(join(cwd, "assets", "fox.png")), png);
  assert.deepEqual(seen.at(-1).body, {prompt: "a red fox", aspect_ratio: "16:9", model: "sacred-image"});
  assert.match(seen.at(-1).auth, /^Bearer sg_live_/);
  assert.match(seen.at(-1).key, /^[0-9a-f-]{36}$/);
  answer = () => ({status: 200, text: `  {"error":{"message":"This image model requires an active chat subscription","type":"invalid_request_error","code":"image_model_plan_required"}}`});
  assert.match((await tool.execute("id", {prompt: "a red fox"}, undefined, undefined, {cwd})).content[0].text, /^Failed: .*subscription/);
  assert.match((await tool.execute("id", {prompt: " "}, undefined, undefined, {cwd})).content[0].text, /too short/);
});

test("/image saves into sacredgpt-images and shows it as an entry the model never sees", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "image-cmd-"));
  const {commands, entries} = registered();
  answer = () => ok();
  const notes: string[] = [];
  await commands.get("image").handler("--wide a quiet harbour at dawn", {cwd, ui: {notify: (line: string) => notes.push(line)}});
  assert.equal(seen.at(-1).body.aspect_ratio, "16:9");
  assert.equal(seen.at(-1).body.prompt, "a quiet harbour at dawn");
  const saved = entries[0] as {path: string};
  assert.match(saved.path, /sacredgpt-images[\\/]\d{14}-a-quiet-harbour-at-dawn\.png$/);
  assert.ok(existsSync(saved.path));
  await commands.get("image").handler("--tall", {cwd, ui: {notify: (line: string) => notes.push(line)}});
  assert.equal(entries.length, 1, "nothing to draw, nothing sent");
});

test("the gate asks for an image like for a file, lets it through once file changes are allowed, and blocks it in plan mode", async () => {
  const project = mkdtempSync(join(tmpdir(), "image-gate-"));
  const asked: string[] = [];
  const ask = async (title: string) => (asked.push(title), undefined);
  assert.ok(await gate("image", {prompt: "a fox"}, {bypass: false, allowed: new Set<string>()}, ask, project));
  assert.match(asked[0], /image: sacredgpt-images\/image\.png/);
  assert.equal(await gate("image", {prompt: "a fox", path: "public/fox.png"}, {bypass: false, allowed: new Set(["files"])}, ask, project), undefined);
  assert.ok(await gate("image", {prompt: "a fox"}, {bypass: false, plan: true, allowed: new Set(["files"])}, ask, project));
  assert.equal(asked.length, 1);
});
