import assert from "node:assert/strict";
import {readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {tempDir} from "./helpers.ts";
import {promptTopic, sessionLabels, tabTitle} from "../src/session-titles.ts";

test("the topic starts at the task, not the greeting, CLI boilerplate, a pasted path or secrets", () => {
  assert.equal(promptTopic("Привет!"), undefined);
  assert.equal(promptTopic("Давай продолжай"), undefined);
  assert.equal(promptTopic("Привет! Можешь, пожалуйста, почини авторизацию Telegram, чтобы пускало по коду"), "Починить авторизацию Telegram");
  assert.equal(promptTopic("Please fix Docker builds on Windows. The logs are below."), "Fix Docker builds on Windows");
  assert.equal(promptTopic("Call web_search once with query 'TypeScript 5.9 release notes' and limit 3"), "TypeScript 5.9 release notes");
  assert.equal(promptTopic('"C:\\Users\\someone\\Downloads\\Folder Name\\billing.csv" Проверь суммы заказов'), "Проверить суммы заказов");
  assert.equal(promptTopic("API_KEY=notForTheTab\nИсправь сборку npm"), "Исправить сборку npm");
  assert.equal(promptTopic("Fix signup for a@b.test https://example.com/token?secret=1234"), "Fix signup");
  assert.equal(promptTopic("Привет, посмотри весь проект и давай добавим вход по коду"), "Добавить вход по коду");
  assert.equal(promptTopic("Проверь вход, пароль: abcdef"), "Проверить вход");
  assert.equal(promptTopic("Hello!\n> quoted old task\nFix the sidebar"), "Fix the sidebar");
  assert.ok(visibleWidth(promptTopic("修正 " + "資料".repeat(80))!) <= 46);
});

test("old unnamed chats use a later user request, with no writes, and manual names always win", async t => {
  const home = tempDir("session-labels");
  t.after(() => rmSync(home, {recursive: true, force: true}));
  process.env.HOME = process.env.USERPROFILE = home;
  const {SessionManager} = await import("@earendil-works/pi-coding-agent");
  const manager = SessionManager.create(home, join(home, "sessions"));
  const user = (text: string) => manager.appendMessage({role: "user", content: [{type: "text", text}], timestamp: Date.now()});
  user("привет");
  user("Пожалуйста, настрой сборку Docker");
  const path = manager.getSessionFile()!;
  const before = readFileSync(path, "utf8");
  const sessions = await SessionManager.list(home, join(home, "sessions"));
  const labels = sessionLabels();
  const [preview] = labels(sessions);
  assert.equal(preview.firstMessage, "Настроить сборку Docker");
  assert.match(preview.allMessagesText, /привет/);
  assert.match(preview.allMessagesText, /Настроить сборку Docker/);
  assert.equal(sessions[0].firstMessage, "привет");
  assert.equal(sessions[0].name, undefined);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.equal(tabTitle(manager), "Настроить сборку Docker · " + home.split(/[\\/]/).at(-1) + " · SacredGPT");
  manager.appendSessionInfo("My build");
  user("передумал, давай исправлять тесты");
  assert.match(tabTitle(manager, "⠋"), /^⠋ My build · /);
  assert.equal(labels(await SessionManager.list(home, join(home, "sessions")))[0].name, "My build");
  manager.appendSessionInfo("Safe\x07\x1b]0;bad\x07\u202e");
  assert.doesNotMatch(tabTitle(manager), /[\p{Cc}\p{Cf}]/u);
  manager.newSession();
  assert.doesNotMatch(tabTitle(manager), /Safe|My build|Docker/);
});

test("duplicate labels are distinguishable, corrupt or missing history does not break the list", () => {
  const home = tempDir("session-labels-old");
  try {
    const path = join(home, "old.jsonl");
    writeFileSync(path, "broken\n" + JSON.stringify({type:"message", message:{role:"assistant", content:"Not the task"}}) + "\n");
    const a = {path, id:"1", cwd:home, created:new Date(1000), modified:new Date(), messageCount:2, firstMessage:"hello", allMessagesText:"hello"};
    const b = {...a, path:join(home,"missing"), id:"2", created:new Date(120000)};
    const [one,two] = sessionLabels()([a,b]);
    assert.notEqual(one.firstMessage, two.firstMessage);
    assert.doesNotMatch(one.firstMessage, /Not the task/);
  } finally { rmSync(home, {recursive:true, force:true}); }
});
