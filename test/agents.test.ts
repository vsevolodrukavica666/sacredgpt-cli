import assert from "node:assert/strict";
import {after, test} from "node:test";
import {mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {agentTypes, childArgs, chosenModel, modelOf, readLine, registerAgents, taskModel, type Seen} from "../src/agents.ts";
import {runCli, tempDir} from "./helpers.ts";
import {GOOD_KEY, startStub} from "./stub.ts";

const line = (event: unknown) => JSON.stringify(event);

test("a child's JSON lines give an activity and the final text", () => {
  const seen: Seen = {activity: "starting", text: ""};
  readLine(seen, "not json at all");
  readLine(seen, line({type: "tool_execution_start", toolName: "grep", args: {pattern: "TODO", path: "src"}}));
  assert.equal(seen.activity, "grep src");
  readLine(seen, line({type: "tool_execution_start", toolName: "web_search", args: {query: "node 24 release"}}));
  assert.equal(seen.activity, "web_search node 24 release");
  readLine(seen, line({type: "message_update", assistantMessageEvent: {type: "text_delta", contentIndex: 0, delta: "Hi"}}));
  assert.equal(seen.activity, "writing the answer");
  readLine(seen, line({type: "message_end", message: {role: "user", content: "ignored"}}));
  readLine(seen, line({type: "message_end", message: {role: "assistant", stopReason: "stop", content: [{type: "thinking", thinking: "x"}, {type: "text", text: "Found "}, {type: "text", text: "it."}]}}));
  assert.deepEqual(seen, {activity: "writing the answer", text: "Found it.", error: undefined});
});

test("an assistant message that ended with an error is the child's error", () => {
  const seen: Seen = {activity: "", text: ""};
  readLine(seen, line({type: "message_end", message: {role: "assistant", stopReason: "error", errorMessage: "[429 sacredai_concurrency_limit] busy", content: []}}));
  assert.equal(seen.error, "[429 sacredai_concurrency_limit] busy");
});

test("a child is read-only by default and gets the bypass flag only when asked", () => {
  const plain = childArgs("sacredgpt/m", false, "-dash prompt");
  assert.ok(!plain.includes("--bypass-confirmations"));
  assert.deepEqual(plain.slice(-2), ["--", "-dash prompt"]);
  assert.match(plain[plain.indexOf("--append-system-prompt") + 1], /You can only read/);
  const open = childArgs("sacredgpt/m", true, "p");
  assert.ok(open.includes("--bypass-confirmations"));
  assert.match(open[open.indexOf("--append-system-prompt") + 1], /may change files/);
});

test("a subagent's model: its kind's, else the one /subagents keeps, else the main one; unknown names are ignored", async () => {
  assert.equal(modelOf(" Archon "), "sacredai-archon");
  assert.equal(modelOf("sacredai-heretic"), "sacredai-heretic");
  assert.equal(modelOf("gpt-5"), undefined);
  const dir = mkdtempSync(join(tmpdir(), "kinds-"));
  writeFileSync(join(dir, "fast.md"), "---\ndescription: quick looks\nmodel: \"SacredAI\"\n---\nBe quick.");
  writeFileSync(join(dir, "odd.md"), "---\nmodel: nope\n---\nWhatever.");
  const kinds = agentTypes([dir]);
  assert.deepEqual(kinds.map((kind) => [kind.name, kind.model]), [["fast", "sacredgpt-auto"], ["odd", undefined]]);

  const settings = join(dir, "subagents.json");
  const commands = new Map<string, any>();
  let tool: any;
  registerAgents({registerCommand: (name: string, command: unknown) => commands.set(name, command), registerTool: (definition: unknown) => (tool = definition)} as never, {bypass: () => false, types: async () => kinds, settings});
  const notes: string[] = [];
  const ctx = {hasUI: true, ui: {notify: (line: string) => notes.push(line), select: async () => "Apostate"}};
  await commands.get("subagents").handler("", ctx);
  assert.equal(chosenModel(settings), "sacredai-apostate");
  await commands.get("subagents").handler("gpt-5", ctx);
  assert.equal(chosenModel(settings), "sacredai-apostate", "an unknown name changes nothing");
  assert.match(notes.at(-1)!, /Archon/);

  assert.equal(taskModel(kinds[0], "sacredai-apostate", "sacredgpt/x"), "sacredgpt/sacredgpt-auto");
  assert.equal(taskModel(kinds[1], "sacredai-apostate", "sacredgpt/x"), "sacredgpt/sacredai-apostate");
  assert.equal(taskModel(undefined, undefined, "sacredgpt/x"), "sacredgpt/x");
  assert.equal(taskModel(undefined, undefined, undefined), undefined);
});

const stub = await startStub();
after(() => stub.close());

test("the model starts two subagents and gets both answers back", async () => {
  stub.seen.length = 0;
  const tasks = [{title: "First", prompt: "CHILD-A: question"}, {title: "Second", prompt: "CHILD-B: question"}];
  stub.reply = (body) => {
    const last = body.messages.at(-1)!;
    const text = JSON.stringify(last.content);
    if (last.role === "tool") return {text: "parent done"};
    if (text.includes("CHILD-A")) return {text: "answer from A"};
    if (text.includes("CHILD-B")) return {text: "answer from B"};
    return {tool: {name: "agents", args: {tasks}}};
  };
  const r = await runCli(["-p", "start them"], {home: tempDir("agents"), env: {SACREDGPT_BASE_URL: stub.url, SACREDGPT_API_KEY: GOOD_KEY}});
  assert.equal(r.code, 0, r.stderr);
  const chats = stub.seen.filter((s) => s.path === "/v1/chat/completions");
  assert.equal(chats.length, 4, "parent twice, each child once");
  const result = JSON.stringify(chats.at(-1)!.body.messages.at(-1));
  assert.match(result, /## First \(done\)\\n\\nanswer from A/);
  assert.match(result, /## Second \(done\)\\n\\nanswer from B/);
  const has = (c: (typeof chats)[number]) => (c.body.tools ?? []).some((tool: any) => tool.function?.name === "agents");
  const [parents, children] = [chats.filter((c) => JSON.stringify(c.body.messages).includes("start them")), chats.filter((c) => !JSON.stringify(c.body.messages).includes("start them"))];
  assert.ok(parents.length === 2 && parents.every(has), "the parent has the tool");
  assert.ok(children.length === 2 && !children.some(has), "a subagent cannot start subagents");
});

test("kinds of subagent come from Markdown files, a project's beating the user's, and give the child its role", async () => {
  const {agentTypes} = await import("../src/agents.ts");
  const {mkdtempSync, mkdirSync, writeFileSync} = await import("node:fs");
  const {join} = await import("node:path");
  const {tmpdir} = await import("node:os");
  const home = mkdtempSync(join(tmpdir(), "sacredgpt-kinds-"));
  const user = join(home, "user");
  const project = join(home, "project");
  mkdirSync(user);
  mkdirSync(project);
  writeFileSync(join(user, "security.md"), "---\ndescription: looks for holes\n---\nOnly report security problems.\n");
  writeFileSync(join(user, "explorer.md"), "Map the code.");
  writeFileSync(join(project, "security.md"), "---\r\ndescription: \"the team's own\"\r\n---\r\nCheck auth first.\r\n");
  writeFileSync(join(project, "empty.md"), "---\ndescription: nothing below\n---\n");
  writeFileSync(join(project, "bad name.md"), "x");
  const kinds = agentTypes([user, project, join(home, "missing")]);
  assert.deepEqual(kinds.map((kind) => [kind.name, kind.description, kind.instructions]).sort(), [
    ["explorer", "", "Map the code."],
    ["security", "the team's own", "Check auth first."],
  ]);
  const args = childArgs("sacredgpt/m", false, "task", "Check auth first.");
  assert.match(args[args.indexOf("--append-system-prompt") + 1], /You can only read[\s\S]*Your role, as the user describes it:\nCheck auth first\.$/);
});
