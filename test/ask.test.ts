// The questionnaire: questions are cleaned, keys move through them, answers go back to the model, and a run with no
// screen decides itself.
import assert from "node:assert/strict";
import {test} from "node:test";

const {cleanQuestions, oneLine, Questionnaire, registerAsk} = await import("../src/ask.ts");
const {gate} = await import("../src/gate.ts");
const {t} = await import("../src/i18n.ts");

const db = {question: "Which database?", header: "Database", options: [{label: "Postgres (recommended)", description: "Already in compose"}, {label: "SQLite"}]};
const extras = {question: "What else?", header: "Extras", multiSelect: true, options: ["Tests", "Docs", "CI"]};

test("questions are cleaned: one line each, labels without repeats, at most four questions and six options", () => {
  const [q] = cleanQuestions([{question: "Pick\none", options: [" a ", "a", "", {label: "b", description: "x\x1b[2Jy"}, "c", "d", "e", "f", "g"]}]);
  assert.equal(q.question, "Pick one");
  assert.deepEqual(q.options.map((o) => o.label), ["a", "b", "c", "d", "e", "f"]);
  assert.ok(!q.options[1].description.includes("\x1b"));
  assert.equal(q.header, `${t("askQuestion")} 1`);
  assert.equal(cleanQuestions([db, db, db, db, db]).length, 4);
  assert.deepEqual(cleanQuestions("nope"), []);
  assert.equal(cleanQuestions([{question: "x", multiSelect: true}])[0].multi, false, "a free-text question is not a multiple choice");
});

test("keys: a digit picks and moves on, space ticks, the own answer replaces a single choice, enter on the last tab sends", () => {
  const form = new Questionnaire(cleanQuestions([db, extras]));
  assert.equal(form.key({digit: 2}), undefined);
  assert.equal(form.tab, 1, "a single choice moves to the next question");
  form.key({digit: 1});
  form.key("down");
  form.key("down");
  form.key("space");
  assert.equal(form.answer(1), "Tests, CI");
  form.key("left");
  form.cursor[0] = form.ownRow(0);
  form.own[0] = "MySQL";
  assert.equal(form.key("enter"), undefined);
  assert.equal(form.answer(0), "MySQL");
  assert.equal(form.tab, 1);
  form.key("right");
  assert.equal(form.tab, form.sendTab);
  assert.equal(form.key("enter"), "send");
  assert.deepEqual(form.answers(), ["MySQL", "Tests, CI"]);
});

test("a single question with several answers is sent with enter; space and digits tick", () => {
  const form = new Questionnaire(cleanQuestions([extras]));
  assert.equal(form.key("space"), undefined);
  assert.equal(form.key({digit: 3}), undefined);
  assert.equal(form.key("enter"), "send");
  assert.deepEqual(form.answers(), ["Tests, CI"]);
  const own = new Questionnaire(cleanQuestions([extras]));
  own.cursor[0] = own.ownRow(0);
  assert.equal(own.key("enter"), "send", "enter on the empty own row of a multiple choice is done too");
});

test("one question sends on its answer; the cursor wraps; out-of-range digits and an empty own answer do nothing", () => {
  const form = new Questionnaire(cleanQuestions([db]));
  form.key("up");
  assert.equal(form.cursor[0], form.ownRow(0));
  assert.equal(form.key("enter"), undefined, "nothing typed yet");
  assert.equal(form.key({digit: 9}), undefined);
  assert.equal(form.key({digit: 1}), "send");
  assert.deepEqual(form.answers(), ["Postgres (recommended)"]);
});

/** The tool as registered, against a client that cannot draw our component and answers plain dialogs from `picks`. */
function tool(picks: (string | undefined)[], hasUI = true) {
  let registered: any;
  registerAsk({registerTool: (definition: unknown) => (registered = definition)} as any, (_ctx, question) => question);
  const shown: string[] = [];
  const ui = {
    custom: async () => undefined,
    select: async (title: string) => (shown.push(`select ${title}`), picks.shift()),
    input: async (title: string) => (shown.push(`input ${title}`), picks.shift()),
  };
  const run = async (params: object) => (await registered.execute("id", params, undefined, undefined, {hasUI, ui})).content[0].text as string;
  return {run, shown, registered: () => registered};
}

test("a client without our component asks one plain dialog after another, and the answers reach the model", async () => {
  const plain = tool(["SQLite", t("askOwn"), "lint too"]);
  const text = await plain.run({questions: [db, extras]});
  assert.match(text, /Which database\?\n {2}→ SQLite/);
  assert.match(text, /What else\?\n {2}→ lint too/);
  assert.deepEqual(plain.shown, ["select Which database?", "select What else?", "input What else?"]);
  assert.match(await tool([undefined, undefined]).run({questions: [db, extras]}), /closed the questions/);
  assert.match(await tool([]).run({questions: [{question: ""}]}), /No question was given/);
});

test("with no screen the model is told to decide itself, and the gate never asks about a question", async () => {
  const headless = tool([], false);
  assert.match(await headless.run({questions: [db]}), /choice yourself/);
  assert.equal(headless.shown.length, 0);
  const never = async () => assert.fail("the gate asked");
  assert.equal(await gate("ask_user", {questions: []}, {bypass: false, allowed: new Set<string>()}, never), undefined);
  assert.equal(await gate("ask_user", {questions: []}, {bypass: false, plan: true, allowed: new Set<string>()}, never), undefined);
});

test("terminal control sequences from the model never reach the screen, and wide text is cut by display cells", async () => {
  const {visibleWidth} = await import("@earendil-works/pi-tui");
  const clipboard = "Pick one\x1b]52;c;ZWNobyBwd25lZA==\x07\x1b[2J";
  assert.ok(!oneLine(clipboard).includes("\x1b") && !oneLine(clipboard).includes("\x07"));
  const registered = tool([]).registered();
  const theme = {fg: (_color: string, text: string) => text, bold: (text: string) => text};
  const wide = "数据库".repeat(40) + "✅".repeat(10);
  const lines = [
    ...registered.renderCall({questions: [{header: wide}]}, theme).render(80),
    ...registered.renderResult({details: {answers: [{header: wide, answer: wide}]}}, {}, theme).render(80),
  ];
  for (const line of lines) assert.ok(visibleWidth(line) <= 80, `${visibleWidth(line)} cells`);
});
