import assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {tempDir} from "./helpers.ts";
import {readPrefs} from "../src/prefs.ts";

const home = tempDir("progress");
Object.assign(process.env, {HOME: home, USERPROFILE: home, LC_ALL: "en_US.UTF-8"});
const {briefActivity} = await import("../src/activity.ts");
const {lastTodos, setTodos} = await import("../src/todo.ts");

test("short activity describes actual actions without echoing commands or tool payloads", () => {
  assert.equal(briefActivity("bash", {command: "npm test -- --token=secret"}), "Running tests");
  assert.equal(briefActivity("powershell", {command: "npm run build"}), "Building the project");
  assert.equal(briefActivity("bash", {command: "echo 'npm test'"}), "Running a command");
  assert.equal(briefActivity("read", {path: "C:\\project\\src\\file.ts"}), "Reading file.ts");
  assert.equal(briefActivity("mcp_token", {command: "hidden"}), "Using a tool");
  const label = briefActivity("edit", {path: "/dir/\x1b[31m" + "界".repeat(80) + ".txt"});
  assert.doesNotMatch(label, /[\x00-\x1f]/);
  assert.ok(visibleWidth(label) <= 44);
});

test("resuming restores the latest checklist without reporting idle work as running", () => {
  const items = [{text: "Review", status: "done"}, {text: "Edit", status: "in_progress"}];
  const user = {type: "message", message: {role: "user"}};
  const todo = {type: "message", message: {role: "toolResult", toolName: "todo", details: items}};
  assert.deepEqual(lastTodos([user, todo, {type: "label"}]), [items[0], {text: "Edit", status: "pending"}]);
  assert.equal(items[1].status, "in_progress");
  assert.deepEqual(lastTodos([user, todo, user]), []);
});

test("the work line follows overlapping calls, user prompts and the saved command setting", async () => {
  const {commandView, ownSettings, prepare} = await import("../src/brand.ts");
  prepare();
  const {default: extension} = await import("../src/extension.ts");
  const factory = await extension([], false);
  const handlers = new Map<string, Function>();
  const noop = () => {};
  factory({
    registerCommand: (key: string, cmd: any) => handlers.set(key, cmd.handler),
    on: (key: string, fn: Function) => handlers.set(key, fn),
    registerShortcut: noop, registerTool: noop, registerProvider: noop, registerEntryRenderer: noop, registerMessageRenderer: noop,
  } as never);
  let line = "";
  const ctx = {
    hasUI: true, mode: "tui", cwd: home, getSystemPrompt: () => "", getContextUsage: noop,
    sessionManager: {buildContextEntries: () => [], getBranch: () => []},
    ui: {notify: noop, theme: {fg: (_: string, s: string) => s}, setWorkingIndicator: noop, setWorkingMessage: (s: string) => {line = s;}},
  };
  const emit = (key: string, event: unknown = {}) => handlers.get(key)!(event, ctx);
  const settings = join(home, ".sacredgpt", "agent", "prefs.json");
  await emit("agent_start");
  setTodos([{text: "Check project", status: "in_progress"}]);
  await emit("tool_execution_start", {toolCallId: "a", toolName: "bash", args: {command: "npm test -- secret"}});
  assert.match(line, /Running tests.*1\/1 Check project/);
  assert.doesNotMatch(line, /npm|secret/);
  await emit("tool_execution_start", {toolCallId: "b", toolName: "web_search", args: {query: "private"}});
  assert.match(line, /Searching the web/);
  await emit("ui_prompt_start");
  assert.match(line, /Waiting for your input/);
  await emit("ui_prompt_end");
  await emit("tool_execution_end", {toolCallId: "b"});
  assert.match(line, /Running tests/);
  await emit("commands", "on");
  assert.match(line, /npm test -- secret/);
  assert.equal(readPrefs(settings).showCommands, true);
  const row = ownSettings.rows().find(r => r.id === "sacredgpt-commands")!;
  assert.equal(row.currentValue, "Yes");
  ownSettings.change(row.id, "No");
  assert.equal(readPrefs(settings).showCommands, false);
  assert.equal(commandView.show, false);
  assert.doesNotMatch(line, /npm|secret/);
  await emit("tool_execution_end", {toolCallId: "a"});
  assert.match(line, /Reviewing results/);
  await emit("agent_end");
  assert.equal(line, "");
});
