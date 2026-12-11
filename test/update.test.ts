import assert from "node:assert/strict";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {isNewer, newerVersion} from "../src/update.ts";

test("only a later plain release counts as newer", () => {
  assert.equal(isNewer("0.2.0", "0.1.9"), true);
  assert.equal(isNewer("0.10.0", "0.9.0"), true);
  assert.equal(isNewer("0.1.0", "0.1.0"), false);
  assert.equal(isNewer("0.0.9", "0.1.0"), false);
  assert.equal(isNewer("0.2.0-beta.1", "0.1.0"), false);
  assert.equal(isNewer("0.1.0", "0.1.0-beta.1"), true);
  assert.equal(isNewer("0.1.0-beta.2", "0.1.0-beta.1"), false);
});

test("the registry is asked once a day, and a missing package or an error offers nothing", async () => {
  const cache = join(mkdtempSync(join(tmpdir(), "update-")), "update.json");
  let calls = 0;
  const answer = (status: number, body: unknown) => (async () => (calls++, new Response(JSON.stringify(body), {status}))) as typeof fetch;
  const now = 1_000_000_000_000;
  assert.equal(await newerVersion("0.1.0", cache, now, answer(200, {version: "0.2.0"})), "0.2.0");
  assert.equal(await newerVersion("0.1.0", cache, now + 60_000, answer(200, {version: "0.3.0"})), "0.2.0");
  assert.equal(calls, 1);
  assert.equal(await newerVersion("0.1.0", cache, now + 2 * 86_400_000, answer(404, {error: "Not found"})), undefined);
  const down = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  assert.equal(await newerVersion("0.1.0", join(tmpdir(), "nope-" + now, "u.json"), now, down), undefined);
});
