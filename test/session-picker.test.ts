import assert from "node:assert/strict";
import {existsSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {setImmediate as tick} from "node:timers/promises";
import {setKeybindings, stripTerminalSequences, visibleWidth} from "@earendil-works/pi-tui";
import {tempDir} from "./helpers.ts";

for (const ru of [true, false]) {
  test(`session picker (${ru ? "ru" : "en"}) confirms only the selected session and keeps Delete editable in text fields`, async t => {
    const home = tempDir("picker");
    t.after(() => rmSync(home, {recursive: true, force: true}));
    Object.assign(process.env, {HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: home});
    const {SessionSelectorComponent, initTheme} = await import("@earendil-works/pi-coding-agent");
    const {installSessionPicker} = await import("../src/session-picker.ts");
    initTheme("dark");
    class Selector extends SessionSelectorComponent {}
    installSessionPicker(Selector, ru);
    const active = join(home, "current.jsonl");
    const old = join(home, "old.jsonl");
    for (const path of [active, old]) writeFileSync(path, "{}\n");
    const load = async () => [active, old].filter(existsSync).map((path, i) => ({
      path, id: path, cwd: home, name: i === 0 ? "Current" : "Draft", firstMessage: "hello", allMessagesText: "hello",
      created: new Date(2000 - i), modified: new Date(2000 - i), messageCount: 1,
    }));
    const noop = () => {};
    let renamed: string | undefined;
    const picker = new Selector(load, load, noop, noop, noop, noop, {
      renameSession: async (_path, value) => { renamed = value; },
    }, active);
    setKeybindings(picker.keybindings);
    await tick();
    const screen = (width = 80) => picker.render(width).map(stripTerminalSequences).join("\n");
    const question = ru ? "Удалить сессию «Draft»?" : "Delete session “Draft”?";
    const del = "\x1b[3~";
    assert.match(screen(), /Delete \/ Ctrl\+D/);
    assert.match(screen(), ru ? /Ctrl\+R — переименовать/ : /Ctrl\+R — rename/);
    picker.handleInput(del);
    assert.match(screen(), ru ? /Текущую сессию удалить нельзя/ : /Cannot delete the currently active session/);
    picker.handleInput("\x1b[B");
    picker.handleInput(del);
    assert.ok(screen().includes(question));
    assert.match(screen(24), ru ? /Esc.* — отмена/ : /Esc.* — cancel/);
    assert.ok(picker.render(24).every(line => visibleWidth(line) <= 24));
    picker.handleInput("y");
    picker.handleInput("\x1b[B");
    assert.ok(screen().includes(question));
    picker.handleInput("\x1b");
    assert.ok(!screen().includes(question));
    assert.ok(existsSync(old));
    picker.handleInput("\x12"); // Ctrl+R
    picker.handleInput("\x01"); // Home (Ctrl+A)
    picker.handleInput(del);
    picker.handleInput("\r");
    await tick();
    assert.equal(renamed, "raft");
    for (const char of "Drx") picker.handleInput(char);
    picker.handleInput("\x1b[D");
    picker.handleInput(del);
    assert.match(screen(), /Draft/);
    assert.ok(!screen().includes(question));
    picker.handleInput("\x04"); // Ctrl+D is also available on filtered results.
    assert.ok(screen().includes(question));
    picker.handleInput("\r");
    const deleted = ru ? /Сессия (удалена|перемещена в корзину)/ : /Session (deleted|moved to trash)/;
    await t.waitFor(() => !existsSync(old) && deleted.test(screen()), {timeout: 3000});
    assert.ok(existsSync(active));
    picker.handleInput("\x1b");
  });
}
