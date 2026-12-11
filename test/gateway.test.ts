process.env.LC_ALL = "en_US.UTF-8";
import assert from "node:assert/strict";
import {test} from "node:test";
import {FREE_USAGE, PAID_USAGE, usageWith} from "./stub.ts";

const g = await import("../src/gateway.ts");
const usage = (u: unknown) => u as import("../src/gateway.ts").Usage;

test("a failed request as pi reports it is parsed into status, code and message", () => {
  const raw = '401: {"message":"Invalid API key","type":"authentication_error","param":null,"code":"invalid_api_key"}';
  assert.deepEqual(g.parseGatewayError(raw), {status: 401, code: "invalid_api_key", message: "Invalid API key"});
  assert.equal(g.parseGatewayError("fetch failed"), undefined);
  assert.equal(g.parseGatewayError("500: not json"), undefined);
  assert.equal(g.parseGatewayError(undefined), undefined);
});

test("the gateway's code and message are shown as they are, with a hint that fits", () => {
  const shown = (status: number, code: string) => g.formatGatewayError({status, code, message: "msg"});
  assert.match(shown(401, "invalid_api_key"), /^\[401 invalid_api_key\] msg\n.*sacredgpt login/);
  assert.match(shown(403, "archon_plan_required"), /^\[403 archon_plan_required\] msg\n.*sacredgpt\.pro\/pricing/);
  assert.match(shown(429, "apostate_limit_reached"), /limit for this model is used up.*sacredgpt\.pro\/pricing/);
  assert.match(shown(429, "rate_limit_exceeded"), /Too many requests/);
  assert.doesNotMatch(shown(429, "rate_limit_exceeded"), /pricing/);
  assert.match(shown(502, "provider_error"), /sacredgpt doctor/);
  assert.equal(shown(404, "model_not_found"), "[404 model_not_found] msg");
});

test("the first model follows the plan", () => {
  assert.equal(g.pickDefaultModel(usage(PAID_USAGE)), "sacredai-apostate");
  assert.equal(g.pickDefaultModel(usage(FREE_USAGE)), "sacredgpt-auto");
  // The CLI bonus gives a free account a rolling Apostate window.
  const bonus = {quotas: FREE_USAGE.quotas.map((q) => (q.model === "sacredai-apostate" ? PAID_USAGE.quotas[2] : q))};
  assert.equal(g.pickDefaultModel(usage(bonus)), "sacredai-apostate");
});

test("a used-up model falls back to Apostate, then SacredAI, never to a trial or an empty one", () => {
  assert.equal(g.pickFallback(usage(PAID_USAGE), "sacredai-archon"), "sacredai-apostate");
  assert.equal(g.pickFallback(usage(PAID_USAGE), "sacredai-apostate"), "sacredgpt-auto");
  assert.equal(g.pickFallback(usage(usageWith("sacredai-apostate", 0)), "sacredai-heretic"), "sacredgpt-auto");
  assert.equal(g.pickFallback(usage(FREE_USAGE), "sacredai-heretic"), "sacredgpt-auto");
  assert.equal(g.pickFallback(usage(PAID_USAGE), "sacredgpt-auto"), "sacredai-apostate");
  assert.equal(g.pickFallback(usage(usageWith("sacredgpt-auto", 0)), "sacredai-apostate"), undefined);
  assert.equal(g.pickFallback(undefined, "sacredai-apostate"), undefined);
});

test("the footer says how much is left and when the window frees up", () => {
  const now = new Date("2030-01-01T08:00:00.000Z");
  assert.match(g.quotaLine(usage(PAID_USAGE), "sacredai-apostate", now), /^5h: 90% left · 7d: 98% left · frees up from \d\d:\d\d$/);
  assert.equal(g.quotaLine(usage(FREE_USAGE), "sacredai-apostate", now), "trial: 10 of 10 requests left");
  assert.equal(g.quotaLine(usage(FREE_USAGE), "sacredai-archon", now), "not in your plan");
  assert.match(g.quotaLine(usage(usageWith("sacredai-apostate", 0)), "sacredai-apostate", now), /^5h: 0% left/);
  assert.equal(g.quotaLine(undefined, "sacredai-apostate", now), "quota unknown");
  assert.equal(g.exhausted(usage(usageWith("sacredai-apostate", 0)).quotas[2]), true);
  assert.equal(g.exhausted(usage(PAID_USAGE).quotas[2]), false);
});

test("with both windows used up the model is back when the later one frees up", () => {
  const q = usage(usageWith("sacredai-apostate", 0)).quotas[2];
  q.sevenDay!.available = 0;
  assert.equal(g.recoveryAt(q)?.toISOString(), "2030-01-05T10:00:00.000Z");
  assert.equal(g.recoveryAt(usage(usageWith("sacredai-apostate", 0)).quotas[2])?.toISOString(), "2030-01-01T10:00:00.000Z");
});
