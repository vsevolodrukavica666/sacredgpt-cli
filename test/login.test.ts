process.env.LC_ALL = "en_US.UTF-8";
import assert from "node:assert/strict";
import {existsSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";
import {after, test} from "node:test";
import {runCli, tempDir} from "./helpers.ts";
import {GOOD_KEY, startStub} from "./stub.ts";

const stub = await startStub();
process.env.SACREDGPT_BASE_URL = stub.url;
const {login} = await import("../src/login.ts");
after(() => stub.close());

/** Runs the flow with the "user" approving as soon as the code is on screen. */
async function flow(approve = true) {
  const said: string[] = [];
  const saved: string[] = [];
  const opened: string[] = [];
  const lines = await login({
    say: (line) => {
      said.push(line);
      if (approve) stub.approve();
    },
    save: async (key) => void saved.push(key),
    open: (url) => void opened.push(url),
  });
  return {said: said.join("\n"), saved, opened, lines: lines.join("\n")};
}

test("shows the code and the link, saves the key once, names the account and the bonus", async () => {
  const r = await flow();
  assert.match(r.said, /KMRV-WZ3\d/);
  assert.match(r.said, new RegExp(`${stub.origin}/cli\\?code=KMRV-WZ3\\d`));
  assert.deepEqual(r.opened, [`${stub.origin}/cli?code=${/KMRV-WZ3\d/.exec(r.said)![0]}`]);
  assert.deepEqual(r.saved, [GOOD_KEY]);
  assert.match(r.lines, /Signed in as user@example\.com\./);
  assert.match(r.lines, /Bonus until 4 Jan/);
  assert.doesNotMatch(r.said + r.lines, new RegExp(GOOD_KEY), "the key is never printed");
});

test("no bonus line when the server gave none", async () => {
  stub.login.bonus = {granted: false, expiresAt: null};
  const r = await flow();
  assert.equal(r.lines, "Signed in as user@example.com.");
  stub.login.bonus = {granted: true, expiresAt: "2030-01-04T00:00:00.000Z"};
});

test("the code expires by the CLI's own clock when the server keeps saying pending", async () => {
  stub.login.expiresIn = 0.3;
  const before = stub.seen.length;
  await assert.rejects(flow(false), /code has expired/);
  assert.ok(stub.seen.length - before >= 3, "it polled while waiting");
  stub.login.expiresIn = 600;
});

test("a rate-limited start says so", async () => {
  stub.login.rateLimited = true;
  await assert.rejects(flow(), /Too many login attempts/);
  stub.login.rateLimited = false;
});

test("a refused code fails at once with the server's reason, and approval without a key is not a login", async () => {
  stub.login.poll = {status: 410, body: {error: {message: "Code revoked", code: "cli_code_revoked"}}};
  await assert.rejects(flow(false), /Login failed: \[410 cli_code_revoked\] Code revoked/);
  stub.login.poll = {status: 200, body: {status: "approved", email: "user@example.com"}};
  const saved: string[] = [];
  await assert.rejects(login({say() {}, open() {}, save: async (key) => void saved.push(key)}), /Login failed/);
  assert.deepEqual(saved, []);
  stub.login.poll = undefined;
});

test("sacredgpt login stores the key for the user only, sacredgpt logout removes it", async () => {
  const home = tempDir("login");
  const env = {SACREDGPT_BASE_URL: stub.url};
  const approving = setInterval(() => stub.approve(), 50);
  const r = await runCli(["login"], {home, env});
  clearInterval(approving);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /confirm the code: KMRV-WZ3\d[\s\S]*Signed in as user@example\.com/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(GOOD_KEY));

  const authPath = join(home, ".sacredgpt", "agent", "auth.json");
  assert.deepEqual(JSON.parse(readFileSync(authPath, "utf8")), {sacredgpt: {type: "api_key", key: GOOD_KEY}});
  if (process.platform !== "win32") assert.equal(statSync(authPath).mode & 0o777, 0o600);
  // The account in the stub is paid, so the first model is Apostate.
  assert.equal(JSON.parse(readFileSync(join(home, ".sacredgpt", "agent", "settings.json"), "utf8")).defaultModel, "sacredai-apostate");
  assert.ok(!existsSync(join(home, ".pi")));

  const chat = await runCli(["-p", "hi"], {home, env});
  assert.equal(chat.stdout.trim(), "pong", "the stored key works without SACREDGPT_API_KEY");

  const out = await runCli(["logout"], {home, env});
  assert.match(out.stdout, /removed from this computer/);
  assert.equal(JSON.parse(readFileSync(authPath, "utf8")).sacredgpt, undefined);
  assert.match((await runCli(["logout"], {home, env})).stdout, /no saved key/);
});
