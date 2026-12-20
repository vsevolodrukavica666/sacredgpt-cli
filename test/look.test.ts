process.env.LC_ALL = "en_US.UTF-8";
import assert from "node:assert/strict";
import {test} from "node:test";
import {rgbColor, visibleWidth} from "@earendil-works/pi-tui";
import {band, bar, clip, fit, header, LOGO, statusLines, tintDiff, tokensPerSecond, toolRow, LOGO_MS, LOGO_WIDTH, logoFrame, type Seg, workingFrames} from "../src/look.ts";

const plain = (_level: number, text: string) => text;
const same = (text: string) => text;

test("every frame of the startup logo keeps its size and the last one is the clean wordmark", () => {
  for (let ms = 0; ms <= LOGO_MS + 100; ms += 20) {
    const frame = logoFrame(ms, plain);
    assert.equal(frame.length, 4);
    for (const line of frame) assert.equal([...line].length, LOGO_WIDTH, `width at ${ms} ms`);
  }
  assert.deepEqual(logoFrame(LOGO_MS, plain), LOGO);
  assert.ok(logoFrame(0, plain).every((line) => /^·+$/.test(line)), "starts as a dot grid");
});

test("the working line keeps its width in every frame and always spells the label", () => {
  const frames = workingFrames("Apostate работает", plain);
  assert.equal(frames.length % 4, 0);
  for (const frame of frames) assert.match(frame, /^[·•●]{3} Apostate работает$/);
  assert.notEqual(frames[0], frames[1]);
});

test("a meter always has its full width, and any use at all shows", () => {
  const cells = (fraction: number) => bar(fraction, 10, same, same).map(([, text]) => text.length);
  assert.deepEqual(cells(0), [0, 10]);
  assert.deepEqual(cells(0.004), [1, 9]);
  assert.deepEqual(cells(0.5), [5, 5]);
  assert.deepEqual(cells(7), [10, 0]);
});

test("a footer line is cut to the terminal width before it is coloured", () => {
  const segs: Seg[] = [[(text) => `<${text}>`, "abcdef"], [same, "ghij"]];
  assert.equal(fit(20, segs), "<abcdef>ghij");
  assert.equal(fit(8, segs), "<abcdef>g…");
  assert.equal(fit(4, segs), "<abc…>");
  assert.equal(fit(0, segs), "");
});

test("wide characters count as two cells when a line is cut", () => {
  assert.equal(clip("日本語のタイトル", 7), "日本語…");
  assert.equal(clip("🙂🙂🙂", 6), "🙂🙂🙂");
  assert.equal(clip("🙂🙂🙂", 5), "🙂🙂…");
  assert.equal(fit(9, [[same, "ab"], [same, "日本語のタイトル"]]), "ab日本語…");
});

test("a looking tool's call fits in one row: its arguments, then the size of the answer or the error", () => {
  assert.deepEqual(toolRow("read", {path: "src/a.ts", offset: 10}), {mark: "→", args: "src/a.ts"});
  assert.deepEqual(toolRow("grep", {pattern: "PANEL WIDTH", path: "src"}, {text: "a\nb\nc\n", isError: false}), {mark: "✱", args: '"PANEL WIDTH"  src', lines: 3});
  assert.deepEqual(toolRow("ls", {}, {text: "", isError: false}), {mark: "→", args: "", lines: 0});
  assert.equal(toolRow("read", {path: "x"}, {text: "\n  ENOENT: no such file\nmore", isError: true}).error, "ENOENT: no such file");
});

test("the status bar is one line while it fits and wraps its second half rather than cutting it", () => {
  const first: Seg[] = [[same, " PLAN "], [same, " ◆ Apostate"]];
  const second: Seg[] = [[same, "ctx 3%"]];
  assert.deepEqual(statusLines(40, first, second), [" PLAN  ◆ Apostate   ctx 3%"]);
  assert.deepEqual(statusLines(20, first, second), [" PLAN  ◆ Apostate", " ctx 3%"]);
});

test("a band keeps its background across colours that end their own", () => {
  const stub = {getColorMode: () => "truecolor"} as unknown as import("@earendil-works/pi-coding-agent").Theme;
  const line = band(stub, rgbColor(1, 2, 3), "a\x1b[49mb", 5);
  assert.equal(line, "\x1b[48;2;1;2;3ma\x1b[49m\x1b[48;2;1;2;3mb   \x1b[49m");
});

test("diff rows of an edit get their own tint and changed words a brighter one instead of inverse video", () => {
  const tints = {added: ["<A>", "<a>"], removed: ["<R>", "<r>"]} as {added: [string, string]; removed: [string, string]};
  const card = "\x1b[48;5;1m";
  assert.equal(tintDiff(`${card}  \x1b[32m+12 const x = \x1b[7m2\x1b[27m;\x1b[39m   \x1b[49m`, card, tints), "<A>  \x1b[32m+12 const x = <a>2<A>;\x1b[39m   \x1b[49m");
  assert.equal(tintDiff(`${card}  -3 old\x1b[49m`, card, tints), "<R>  -3 old\x1b[49m");
  assert.equal(tintDiff(`${card}   4 same\x1b[49m`, card, tints), `${card}   4 same\x1b[49m`);
  assert.equal(tintDiff(`${card}  -- not a diff row\x1b[49m`, card, tints), `${card}  -- not a diff row\x1b[49m`);
});

test("an empty chat centres the header, a chat with history keeps it on the left", () => {
  const stub = {fg: (_colour: string, text: string) => text} as unknown as import("@earendil-works/pi-coding-agent").Theme;
  const home = header({requestRender() {}}, stub, "tagline", "hints", true);
  const lines = home.render(100);
  home.dispose();
  // The first frame is the dot grid the logo develops from, as wide as the logo.
  assert.equal(lines[1].search(/\S/), Math.floor((100 - LOGO_WIDTH) / 2));
  assert.equal(lines.find((line) => line.includes("tagline")), `${" ".repeat(46)}tagline`);
  assert.ok(header({requestRender() {}}, stub, "tagline", "hints", false).render(100).includes("  tagline"));
});

test("the reply's speed counts from its first delta and says nothing about a burst too short to measure", () => {
  assert.equal(tokensPerSecond(120, 1000, 4000), 40);
  assert.equal(tokensPerSecond(1.5, 1000, 1500), 3);
  assert.equal(tokensPerSecond(500, 1000, 1100), undefined);
  assert.equal(tokensPerSecond(100, 0, 4000), undefined, "nothing streamed yet");
  assert.equal(tokensPerSecond(0, 1000, 4000), undefined);
});

const panel = await import("../src/panel.ts");
const theme = {fg: (_colour: string, text: string) => text} as unknown as import("@earendil-works/pi-coding-agent").Theme;

test("the context row gives every part its share and shows a tiny context as one cell", () => {
  assert.deepEqual(panel.shares([100, 100, 200, 400], 1000, 10), [1, 1, 2, 4]);
  assert.deepEqual(panel.shares([10, 30, 5, 0], 1_000_000, 28), [0, 1, 0, 0]);
  assert.deepEqual(panel.shares([0, 0, 0, 0], 1000, 10), [0, 0, 0, 0]);
  assert.deepEqual(panel.shares([900, 900, 0, 0], 1000, 10), [9, 1, 0, 0]);
});

test("a message is sized by its text, an image at a flat rate", () => {
  assert.equal(panel.estimate("12345678"), 2);
  assert.equal(panel.estimate([{type: "image", data: "x".repeat(100_000)}]), 1200);
  assert.equal(panel.estimate(undefined), 0);
});

test("every line of the side panel is exactly as wide as the panel", () => {
  const lines = panel.panelLines(
    {
      model: "Apostate",
      context: {window: 1_048_576, system: 4100, you: 1200, answers: 20_500, tools: 100_300},
      compactAt: 98,
      quota: {bars: [["5h", 99], ["7d", 12]], resets: "frees up from 03:27"},
      session: {answers: 4, input: 126_000, output: 3200},
      agents: [
        {title: "a title that is much longer than the panel is wide", status: "running", activity: "grep something long enough to be cut off"},
        {title: "調査する 🙂 the failing build log today", status: "done", activity: ""},
        {title: "done one", status: "done", activity: ""},
      ],
    },
    theme, plain, 99,
  );
  for (const line of lines) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
  const text = lines.join("\n");
  assert.match(text, /CONTEXT +12%/);
  assert.match(text, /126k of 1\.0M tokens/);
  assert.match(text, /tool output +100k/);
  assert.match(text, /● a title that is much long…/);
  assert.match(text, /  grep …enough to be cut off/);
  assert.equal(panel.tail("read C:/work/app/src/services/images.ts", 26), "read …c/services/images.ts");
  assert.match(text, /✓ done one/);
  assert.ok(panel.panelLines({model: "", session: {answers: 0, input: 0, output: 0}, agents: []}, theme, plain, 3).length <= 3);
});

test("on a dark ground the panel is a surface as tall as the transcript, every row as wide as the panel", () => {
  const surface = {fg: (_colour: string, text: string) => text, style: (text: string) => `\x1b[48;5;234m${text}\x1b[49m`, appearance: "dark"} as unknown as import("@earendil-works/pi-coding-agent").Theme;
  const lines = panel.panelLines({model: "Apostate", quota: {bars: [["5h", 60]], resets: ""}, session: {answers: 1, input: 1, output: 1}, agents: []}, surface, plain, 20);
  assert.equal(lines.length, 20);
  for (const line of lines) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
  assert.ok(lines.every((line) => line.startsWith("\x1b[48;5;234m")));
  assert.match(lines.join("\n"), /▍QUOTA +Apostate/);
  assert.doesNotMatch(lines.join("\n"), /│/);
});

test("counts and tool calls are shortened for a narrow column", async () => {
  const {short, activity} = await import("../src/look.ts");
  assert.deepEqual([950, 4100, 126_000, 1_048_576].map(short), ["950", "4.1k", "126k", "1.0M"]);
  assert.equal(activity("read", {path: "src/a.ts"}), "read src/a.ts");
  assert.equal(activity("bash", {command: "npm test\n  --watch"}), "bash npm test --watch");
  assert.equal(activity("agents", {tasks: []}), "agents");
  assert.equal(activity("bash", {command: "x".repeat(80)}).length, 44);
});

test("a short terminal keeps the agents and drops the context legend first", () => {
  const state = {
    model: "Apostate",
    context: {window: 1000, system: 100, you: 100, answers: 100, tools: 100},
    compactAt: 98,
    session: {answers: 1, input: 1, output: 1},
    agents: [{title: "one", status: "running" as const, activity: "read a"}, {title: "two", status: "queued" as const, activity: ""}],
  };
  const full = panel.panelLines(state, theme, plain, 99).join("\n");
  const tight = panel.panelLines(state, theme, plain, 15).join("\n");
  assert.match(full, /■ answers/);
  assert.doesNotMatch(tight, /■ answers/);
  assert.match(tight, /CONTEXT[\s\S]*QUOTA[\s\S]*SESSION[\s\S]*AGENTS[\s\S]*● one[\s\S]*○ two/);
});

test("the plan is a card of the side panel and only known statuses and real steps get in", async () => {
  const {cleanTodos} = await import("../src/todo.ts");
  const todos = cleanTodos([{text: "  read the\ncode ", status: "done"}, {text: "write the fix", status: "in_progress"}, {text: "run tests", status: "whatever"}, {text: "", status: "done"}, "junk"]);
  assert.deepEqual(todos, [{text: "read the code", status: "done"}, {text: "write the fix", status: "in_progress"}, {text: "run tests", status: "pending"}]);
  assert.equal(cleanTodos("nope").length, 0);
  assert.equal(cleanTodos(Array.from({length: 30}, (_, i) => ({text: `step ${i}`, status: "pending"}))).length, 12);
  const lines = panel.panelLines({model: "Apostate", session: {answers: 0, input: 0, output: 0}, agents: [], todos}, theme, plain, 99);
  for (const line of lines) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
  const text = lines.join("\n");
  assert.match(text, /TASKS +1\/3/);
  assert.match(text, /✓ read the code/);
  assert.match(text, /▸ write the fix/);
  assert.match(text, /○ run tests/);
});

test("a short panel shows the real activity and the active task ahead of earlier pending steps", async () => {
  const {cleanTodos} = await import("../src/todo.ts");
  const todos = cleanTodos([
    {text: "read the code", status: "done"},
    ...Array.from({length: 9}, (_, index) => ({text: `pending ${index + 1}`, status: "pending"})),
    {text: "run the checks", status: "in_progress"},
  ]);
  const state = {
    model: "Apostate",
    activity: "Running tests",
    context: {window: 1000, system: 100, you: 100, answers: 100, tools: 100},
    session: {answers: 1, input: 1, output: 1},
    agents: [], todos,
  };
  for (const height of [3, 4]) {
    const lines = panel.panelLines(state, theme, plain, height);
    assert.equal(lines.length, height);
    assert.match(lines.join("\n"), /NOW[\s\S]*Running tests[\s\S]*TASKS +1\/11[\s\S]*▸ run the checks/);
    for (const line of lines) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
  }
  const withoutTasks = panel.panelLines({...state, todos: []}, theme, plain, 20).join("\n");
  assert.match(withoutTasks, /NOW[\s\S]*Running tests[\s\S]*CONTEXT[\s\S]*QUOTA[\s\S]*SESSION/);
  assert.doesNotMatch(withoutTasks, /TASKS/);
});

test("long tasks wrap to two cell-sized rows when there is room", () => {
  const state: import("../src/panel.ts").PanelState = {
    model: "Apostate",
    session: {answers: 0, input: 0, output: 0},
    agents: [],
    todos: [{text: "界".repeat(30), status: "in_progress"}],
  };
  const tight = panel.panelLines(state, theme, plain, 2);
  assert.match(tight[1], /▸ 界{12}…/u);
  const roomy = panel.panelLines(state, theme, plain, 20);
  assert.match(roomy[1], /▸ 界{13}/u);
  assert.match(roomy[2], /   界{12}…/u);
  assert.match(roomy.join("\n"), /TASKS[\s\S]*QUOTA[\s\S]*SESSION/);
  for (const line of [...tight, ...roomy]) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
});

test("the files card shows the newest changes first, with the end of a long path", () => {
  const files = [
    {path: "README.md", added: 3, removed: 0},
    {path: "src\\services\\a\\very\\deep\\folder\\with\\a-long-name.ts", added: 1200, removed: 45},
  ];
  const lines = panel.panelLines({model: "Apostate", session: {answers: 0, input: 0, output: 0}, agents: [], files}, theme, plain, 99);
  for (const line of lines) assert.equal(visibleWidth(line), panel.PANEL_WIDTH, line);
  const text = lines.join("\n");
  assert.match(text, /FILES +2 · \+1\.2k −45/);
  assert.match(text, /…th\/a-long-name\.ts \+1\.2k −45\n[^\n]*README\.md +\+3 −0/);
});
