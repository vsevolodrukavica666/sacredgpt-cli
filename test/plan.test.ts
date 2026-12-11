// plan_ready: what the user picks decides plan mode and quiet edits, whatever was allowed before.
import assert from "node:assert/strict";
import {test} from "node:test";

const {registerPlanReady} = await import("../src/plan.ts");
const {t} = await import("../src/i18n.ts");
const {todos} = await import("../src/todo.ts");
const SPEC = {spec: "## Goal\nA health check.", steps: ["Add the route", "Add a test"]};

function tool(state: {plan?: boolean; bypass: boolean; allowed: Set<string>}, picks: (string | undefined)[], hasUI = true) {
  let registered: any;
  let rendered = 0;
  registerPlanReady({registerTool: (definition: unknown) => (registered = definition), on: () => {}} as any, state, (_ctx, question) => question, () => rendered++);
  const shown: string[][] = [];
  const ui = {
    select: async (_title: string, options: string[]) => (shown.push(options), picks.shift()),
    input: async () => picks.shift(),
  };
  const run = async (params: object = SPEC) => (await registered.execute("id", params, undefined, undefined, {hasUI, ui})).content[0].text as string;
  return {run, shown, rendered: () => rendered};
}

test("approving with quiet edits leaves plan mode and allows project file changes", async () => {
  const state = {plan: true, bypass: false, allowed: new Set<string>()};
  const plan = tool(state, [t("planGoEdits")]);
  assert.match(await plan.run(), /no longer ask/);
  assert.deepEqual([state.plan, state.allowed.has("files"), plan.rendered()], [false, true, 1]);
  assert.deepEqual(todos.map((todo) => `${todo.status} ${todo.text}`), ["pending Add the route", "pending Add a test"], "the spec's steps are the todo list");
});

test("a spec without steps, or steps without a spec, is sent back without asking", async () => {
  const state = {plan: true, bypass: false, allowed: new Set<string>()};
  const plan = tool(state, []);
  assert.match(await plan.run({spec: "x", steps: []}), /both the spec and its steps/);
  assert.match(await plan.run({steps: ["a"]}), /both the spec and its steps/);
  assert.deepEqual([plan.shown.length, state.plan], [0, true]);
});

test("approving with every change asking takes back quiet edits allowed before plan mode", async () => {
  const state = {plan: true, bypass: false, allowed: new Set<string>(["files", "shell"])};
  assert.match(await tool(state, [t("planGoAsk")]).run(), /every change asks/);
  assert.deepEqual([state.plan, state.allowed.has("files"), state.allowed.has("shell")], [false, false, true]);
});

test("with bypass on there is one way to start, and the model is told nothing asks", async () => {
  const state = {plan: true, bypass: true, allowed: new Set<string>()};
  const plan = tool(state, [t("planGo")]);
  assert.match(await plan.run(), /bypass is on/);
  assert.deepEqual(plan.shown[0], [t("planGo"), t("planKeep")]);
  assert.equal(state.plan, false);
});

test("keeping the plan stays in plan mode, with or without a change request", async () => {
  const state = {plan: true, bypass: false, allowed: new Set<string>()};
  assert.match(await tool(state, [t("planKeep"), "add tests first"]).run(), /plan changed: add tests first/);
  assert.match(await tool(state, [t("planKeep"), ""]).run(), /did not approve/);
  assert.match(await tool(state, [undefined]).run(), /did not approve/);
  assert.deepEqual([state.plan, state.allowed.size], [true, 0]);
});

test("out of plan mode or with no screen nothing is asked and nothing changes", async () => {
  const off = {plan: false, bypass: false, allowed: new Set<string>()};
  const offRun = tool(off, []);
  assert.match(await offRun.run(), /already off/);
  const headless = {plan: true, bypass: false, allowed: new Set<string>()};
  const headlessRun = tool(headless, [], false);
  assert.match(await headlessRun.run(), /No one can approve/);
  assert.deepEqual([offRun.shown.length, headlessRun.shown.length, headless.plan], [0, 0, true]);
});
