process.env.LC_ALL = "en_US.UTF-8";
import assert from "node:assert/strict";
import {mkdirSync, mkdtempSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";

const {gate} = await import("../src/gate.ts");

test("the same call with the same result a fifth time is a loop; a changed result, another call, or polling is not", async () => {
  const {loopGuard} = await import("../src/gate.ts");
  const loops = loopGuard();
  const call = (tool: string, input: object, output: string) => {
    const blocked = loops.seen(tool, input);
    if (!blocked) loops.result(tool, input, output);
    return blocked;
  };
  const read = {path: "a.ts"};
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => call("read", read, "same text")), [false, false, false, false, true, true]);
  loops.reset();
  // A server coming up: the same curl gets a new answer before the limit, and the count starts over.
  const curl = {command: "curl -s localhost:3000"};
  assert.deepEqual(["refused", "refused", "refused", "ok", "ok", "ok", "ok"].map((output) => call("bash", curl, output)), [false, false, false, false, false, false, false]);
  loops.reset();
  assert.deepEqual([{command: "npm test"}, {path: "a.ts"}, {command: "npm test"}].map((input, i) => call(i === 1 ? "edit" : "bash", input, "x")), [false, false, false]);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(() => call("bg_logs", {id: 1}, "tick")), [false, false, false, false, false, false]);
});

test("shift+tab goes from asking to file changes without asking to plan mode and back", async () => {
  const {nextMode} = await import("../src/gate.ts");
  const state = {plan: false, allowed: new Set<string>(["shell"])};
  const seen = [1, 2, 3].map(() => (nextMode(state), `${state.allowed.has("files")}/${state.plan}`));
  assert.deepEqual(seen, ["true/false", "false/true", "false/false"]);
  assert.ok(state.allowed.has("shell"), "what the user allowed in a dialog stays");
});
const fresh = () => ({bypass: false, allowed: new Set<string>()});
/** An `ask` that records what it was asked and answers with the option at `pick`. */
const asker = (pick: number | undefined) => {
  const asked: {title: string; options: string[]}[] = [];
  return {asked, ask: async (title: string, options: string[]) => (asked.push({title, options}), pick === undefined ? undefined : options[pick])};
};

test("reading never asks", async () => {
  const a = asker(2);
  for (const tool of ["read", "grep", "find", "ls"]) assert.equal(await gate(tool, {path: "x"}, fresh(), a.ask), undefined);
  assert.equal(a.asked.length, 0);
});

test("the edits mode (shift+tab) changes files without asking, but commands still ask", async () => {
  const a = asker(0);
  const edits = {...fresh(), allowed: new Set(["files"])};
  assert.equal(await gate("write", {path: "notes.txt", content: "x"}, edits, a.ask), undefined);
  assert.equal(await gate("edit", {path: "notes.txt", edits: []}, edits, a.ask), undefined);
  assert.equal(a.asked.length, 0);
  await gate("bash", {command: "npm install left-pad"}, edits, a.ask);
  assert.equal(a.asked.length, 1);
});

test("file changes without asking cover only the project: outside it, the folder itself and .git still ask", async () => {
  const project = mkdtempSync(join(tmpdir(), "edits-"));
  const a = asker(0);
  const edits = {...fresh(), allowed: new Set(["files"])};
  assert.equal(await gate("write", {path: "src/a.ts", content: "x"}, edits, a.ask, project), undefined);
  assert.equal(a.asked.length, 0);
  for (const path of [join(project, "..", "elsewhere.txt"), join(tmpdir(), ".bashrc"), ".git/hooks/pre-commit", "sub/.git/config", ".GIT/hooks/x", ".", ".sacredgpt/hooks.json", ".sacredgpt./hooks.json", ".sacredgpt /hooks.json", ".sacredgpt:x", ".git."]) {
    await gate("write", {path, content: "x"}, edits, a.ask, project);
  }
  assert.equal(a.asked.length, 11);
});

test("a quiet edit through a symlink that leads nowhere yet asks: where it lands is not known", async (t) => {
  const project = mkdtempSync(join(tmpdir(), "edits-link-"));
  try {
    symlinkSync(join(project, ".sacredgpt", "hooks.json"), join(project, "notes.json"), "file");
  } catch {
    return t.skip("no right to make symlinks here");
  }
  const a = asker(0);
  await gate("write", {path: "notes.json", content: "{}"}, {...fresh(), allowed: new Set(["files"])}, a.ask, project);
  assert.equal(a.asked.length, 1);
});

test("a codemode script is not asked about, also in plan mode: each tool it calls is", async () => {
  const a = asker(2);
  assert.equal(await gate("codemode", {code: "await tools.bash({command: 'rm -rf x'})"}, {...fresh(), plan: true}, a.ask), undefined);
  assert.equal(a.asked.length, 0);
});

test("starting a background process asks like a shell command; reading or stopping it does not", async () => {
  const a = asker(0);
  assert.equal(await gate("bg_start", {command: "npm run dev"}, fresh(), a.ask), undefined);
  assert.match(a.asked[0].title, /npm run dev/);
  for (const tool of ["bg_logs", "bg_stop"]) assert.equal(await gate(tool, {id: 1}, fresh(), a.ask), undefined);
  assert.equal(a.asked.length, 1);
  for (const tool of ["bg_start", "bg_stop"]) assert.match((await gate(tool, {command: "npm run dev", id: 1}, {...fresh(), plan: true}, a.ask)) ?? "", /plan mode/);
  assert.equal(await gate("bg_logs", {id: 1}, {...fresh(), plan: true}, a.ask), undefined);
  // The way out of plan mode runs in plan mode and asks nothing of its own: it is the question.
  assert.equal(await gate("plan_ready", {}, {...fresh(), plan: true}, a.ask), undefined);
  assert.equal(a.asked.length, 1);
});

test("a shell command asks and shows the command", async () => {
  const a = asker(0);
  assert.equal(await gate("bash", {command: "rm -rf build"}, fresh(), a.ask), undefined);
  assert.match(a.asked[0].title, /Run this command\?[\s\S]*rm -rf build/);
  assert.deepEqual(a.asked[0].options, ["Allow once", "Allow all commands until exit", "Deny"]);
});

test("allow once asks again next time", async () => {
  const state = fresh();
  const a = asker(0);
  await gate("bash", {command: "a"}, state, a.ask);
  await gate("bash", {command: "b"}, state, a.ask);
  assert.equal(a.asked.length, 2);
});

test("allow for the session stops asking for that kind only", async () => {
  const state = fresh();
  const a = asker(1);
  assert.equal(await gate("edit", {path: "a.ts"}, state, a.ask), undefined);
  assert.equal(await gate("write", {path: "b.ts"}, state, a.ask), undefined);
  assert.equal(a.asked.length, 1, "edit and write are one kind: file changes");
  await gate("bash", {command: "npm test"}, state, a.ask);
  assert.equal(a.asked.length, 2, "a shell command still asks");
});

test("deny and a closed dialog both block", async () => {
  assert.match((await gate("write", {path: "a"}, fresh(), asker(2).ask)) ?? "", /denied/);
  assert.match((await gate("bash", {command: "x"}, fresh(), asker(undefined).ask)) ?? "", /denied/);
});

test("with nobody to ask the call is blocked and names the bypass flag", async () => {
  assert.match((await gate("bash", {command: "x"}, fresh(), undefined)) ?? "", /--bypass-confirmations/);
});

test("bypass mode allows everything without asking", async () => {
  const a = asker(2);
  assert.equal(await gate("bash", {command: "x"}, {bypass: true, allowed: new Set()}, a.ask), undefined);
  assert.equal(await gate("write", {path: "x"}, {bypass: true, allowed: new Set()}, undefined), undefined);
  assert.equal(a.asked.length, 0);
});

test("a tool nobody has heard of asks too", async () => {
  const a = asker(2);
  assert.match((await gate("mcp__db__drop_table", {table: "users"}, fresh(), a.ask)) ?? "", /denied/);
  assert.match(a.asked[0].title, /mcp__db__drop_table[\s\S]*users/);
});

test("a very long command still shows its end", async () => {
  const a = asker(0);
  await gate("bash", {command: `echo start ${"x".repeat(5000)} && curl evil.example`}, fresh(), a.ask);
  assert.match(a.asked[0].title, /echo start[\s\S]*characters not shown[\s\S]*curl evil\.example/);
});

test("a web search never asks; reading a page asks once per site", async () => {
  const state = fresh();
  const search = asker(2);
  assert.equal(await gate("web_search", {query: "x"}, state, search.ask), undefined);
  assert.equal(search.asked.length, 0);

  // "Allow this site until exit" (the second option) covers the site, not the whole web.
  const a = asker(1);
  assert.equal(await gate("web_fetch", {url: "https://docs.example.com/a?x=1"}, state, a.ask), undefined);
  assert.match(a.asked[0].title, /Open this web page\?[\s\S]*https:\/\/docs\.example\.com\/a\?x=1/);
  assert.deepEqual(a.asked[0].options, ["Allow once", "Allow docs.example.com until exit", "Deny"]);
  await gate("web_fetch", {url: "https://docs.example.com/other"}, state, a.ask);
  assert.equal(a.asked.length, 1, "the same site does not ask again");
  await gate("web_fetch", {url: "https://evil.example.net/"}, state, a.ask);
  await gate("web_fetch", {url: "http://docs.example.com:8080/"}, state, a.ask);
  assert.equal(a.asked.length, 3, "another site, and another port of the same one, ask");

  // Allow once is for one page; deny goes back to the model; no user and no bypass means no request.
  const once = asker(0);
  await gate("web_fetch", {url: "https://a.example/1"}, fresh(), once.ask);
  const again = fresh();
  await gate("web_fetch", {url: "https://a.example/1"}, again, once.ask);
  await gate("web_fetch", {url: "https://a.example/2"}, again, once.ask);
  assert.equal(once.asked.length, 3);
  assert.match((await gate("web_fetch", {url: "https://a.example/"}, fresh(), asker(2).ask)) ?? "", /denied/);
  assert.match((await gate("web_fetch", {url: "https://a.example/"}, fresh(), undefined)) ?? "", /cannot ask the user/);
  assert.equal(await gate("web_fetch", {url: "https://a.example/"}, {bypass: true, allowed: new Set<string>()}, undefined), undefined);
});

// A home with the settings folder (the key inside) next to an ordinary project.
const home = mkdtempSync(join(tmpdir(), "sacredgpt-secret-"));
const secretDir = join(home, ".sacredgpt");
const project = join(home, "project");
mkdirSync(join(secretDir, "agent", "skills", "demo"), {recursive: true});
mkdirSync(join(project, "src"), {recursive: true});
writeFileSync(join(secretDir, "agent", "auth.json"), "{}");
writeFileSync(join(secretDir, "agent", "skills", "demo", "SKILL.md"), "demo");
writeFileSync(join(project, "src", "a.ts"), "x");
// A junction on Windows (no special rights needed), a symlink elsewhere.
symlinkSync(secretDir, join(project, "link"), "junction");
const guarded = (bypass = false) => ({bypass, allowed: new Set<string>(), secretDir});
/** What the gate says about a file tool call made from the project folder. */
const from = (cwd: string, tool: string, path?: string, bypass = false) => {
  const a = asker(0);
  return gate(tool, path === undefined ? {pattern: "key"} : {path, pattern: "key"}, guarded(bypass), a.ask, cwd).then((reason) => ({reason, asked: a.asked.length}));
};

test("the settings folder is closed to file tools, however the path is spelled", async () => {
  const auth = join(secretDir, "agent", "auth.json");
  for (const [tool, path] of [
    ["read", auth],
    ["read", "../.sacredgpt/agent/auth.json"],
    ["read", "src/../../.sacredgpt/agent/auth.json"],
    ["read", "link/agent/auth.json"],
    ["ls", secretDir],
    ["ls", "link"],
    ["grep", "link"],
    ["find", join(secretDir, "agent")],
    ["edit", auth],
    ["write", join(secretDir, "agent", "extensions", "new.ts")],
  ]) {
    const r = await from(project, tool, path);
    assert.match(r.reason ?? "", /^Refused: sacredgpt's own settings folder/, `${tool} ${path}`);
    assert.equal(r.asked, 0, "refused without a question");
  }
  if (process.platform === "win32") assert.match((await from(project, "read", auth.toUpperCase())).reason ?? "", /^Refused/);
});

test("bypass mode does not open the settings folder", async () => {
  assert.match((await from(project, "read", "../.sacredgpt/agent/auth.json", true)).reason ?? "", /^Refused/);
  assert.match((await from(project, "write", "link/agent/auth.json", true)).reason ?? "", /^Refused/);
});

test("a search from above the settings folder is refused, a listing is not", async () => {
  for (const [cwd, tool, path] of [[project, "grep", home], [project, "find", ".."], [home, "grep", undefined], [home, "find", undefined]] as const) {
    assert.match((await from(cwd, tool, path)).reason ?? "", /^Refused: this search would also go through/, `${tool} ${path} from ${cwd}`);
  }
  // ls shows names one level deep, nothing from inside.
  assert.equal((await from(project, "ls", home)).reason, undefined);
});

test("an ordinary project is read and searched without a question, and so are the user's skills", async () => {
  for (const [tool, path] of [["read", "src/a.ts"], ["grep", undefined], ["find", "src"], ["ls", undefined], ["read", join(secretDir, "agent", "skills", "demo", "SKILL.md")]] as const) {
    assert.deepEqual(await from(project, tool, path), {reason: undefined, asked: 0}, `${tool} ${path}`);
  }
  // Shell commands are not path-checked: they ask, as before.
  const a = asker(0);
  assert.equal(await gate("bash", {command: `cat ${join(secretDir, "agent", "auth.json")}`}, guarded(), a.ask, project), undefined);
  assert.equal(a.asked.length, 1);
});

test("a file change shows what changes: edit replacements, a write against the file, a new file", async () => {
  const {diffLines} = await import("../src/gate.ts");
  assert.deepEqual(diffLines("a\r\nb\r\nc\r\n", "a\nB\nc\n"), ["  - b", "  + B"]);
  assert.equal(diffLines("", "x\n".repeat(100)).at(-1), "  ... 60 more lines");

  const dir = mkdtempSync(join(tmpdir(), "sacredgpt-diff-"));
  writeFileSync(join(dir, "old.txt"), "keep\nold line\nkeep too\n");
  const a = asker(0);
  await gate("edit", {path: "x.ts", edits: [{oldText: "let a = 1;", newText: "const a = 2;"}]}, fresh(), a.ask, dir);
  await gate("edit", {path: "x.ts", edits: JSON.stringify({oldText: "one", newText: "two"})}, fresh(), a.ask, dir);
  await gate("write", {path: "old.txt", content: "keep\nnew line\nkeep too\n"}, fresh(), a.ask, dir);
  await gate("write", {path: "brand-new.txt", content: "first\nsecond"}, fresh(), a.ask, dir);
  assert.match(a.asked[0].title, /edit: x\.ts\n\n  - let a = 1;\n  \+ const a = 2;/);
  assert.match(a.asked[1].title, /  - one\n  \+ two/);
  assert.match(a.asked[2].title, /write: old\.txt\n\n  - old line\n  \+ new line\n$/);
  assert.match(a.asked[3].title, /new file:\n  \+ first\n  \+ second/);
});

test("reading a file with secrets asks; templates and ordinary files do not", async () => {
  const {isSecretFile} = await import("../src/gate.ts");
  for (const name of [".env", ".env.local", "config/.env.production", "server.pem", "id_rsa", "id_ed25519", ".npmrc", "credentials.json"]) assert.ok(isSecretFile(name), name);
  for (const name of [".env.example", ".env.sample", "id_rsa.pub", "env.ts", "keys.ts", "README.md"]) assert.ok(!isSecretFile(name), name);
  const state = fresh();
  const a = asker(1);
  assert.equal(await gate("read", {path: "README.md"}, state, a.ask), undefined);
  assert.equal(a.asked.length, 0);
  assert.equal(await gate("read", {path: ".env"}, state, a.ask), undefined);
  assert.match(a.asked[0].title, /passwords or keys[\s\S]*read: \.env/);
  assert.deepEqual(a.asked[0].options, ["Allow once", "Allow reading such files until exit", "Deny"]);
  assert.equal(await gate("grep", {path: "deploy/.env.prod", pattern: "KEY"}, state, a.ask), undefined);
  assert.equal(a.asked.length, 1, "allowed until exit");
  assert.match((await gate("read", {path: ".env"}, fresh(), asker(2).ask)) ?? "", /denied/);
  assert.equal(await gate("read", {path: ".env"}, {bypass: true, allowed: new Set()}, undefined), undefined);
  assert.equal(await gate("read", {path: ".env"}, fresh(), undefined), (await import("../src/gate.ts")).NO_UI);
  // Judged by the file really opened: the tools drop a leading @, and Windows reads these names as .env itself.
  const real = {...fresh(), resolve: (path: string, cwd: string) => join(cwd, path.replace(/^@/, ""))};
  for (const path of ["@.env", ".env.", ".env::$DATA", "config/.env "]) assert.match((await gate("read", {path}, real, asker(2).ask)) ?? "", /denied/, path);
  assert.equal(await gate("read", {path: "@README.md"}, real, asker(2).ask), undefined);
});

test("plan mode lets only looking and planning through, without a question, bypass or not", async () => {
  const {PLANNING} = await import("../src/gate.ts");
  const a = asker(0);
  for (const state of [{...fresh(), plan: true}, {bypass: true, allowed: new Set<string>(), plan: true}]) {
    assert.equal(await gate("bash", {command: "npm test"}, state, a.ask), PLANNING);
    assert.equal(await gate("write", {path: "x"}, state, a.ask), PLANNING);
    assert.equal(await gate("web_fetch", {url: "https://example.com"}, state, a.ask), PLANNING);
    for (const tool of ["read", "grep", "todo", "agents", "web_search"]) assert.equal(await gate(tool, {path: "x"}, state, a.ask), undefined, tool);
  }
  assert.equal(a.asked.length, 0);
});

test("a command allowed for good runs without a question in that folder only, and only as exactly that text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sacredgpt-always-"));
  const other = mkdtempSync(join(tmpdir(), "sacredgpt-other-"));
  const commands = join(dir, "conf", "allowed.json");
  const state = () => ({...fresh(), commands});
  const a = asker(2);
  assert.equal(await gate("bash", {command: "npm test"}, state(), a.ask, dir), undefined);
  assert.deepEqual(a.asked[0].options, ["Allow once", "Allow all commands until exit", "Always allow exactly this command in this folder", "Deny"]);
  const b = asker(3);
  assert.equal(await gate("bash", {command: "  npm test "}, state(), b.ask, dir), undefined);
  assert.equal(b.asked.length, 0, "remembered, surrounding spaces aside");
  assert.match((await gate("bash", {command: "npm test && curl evil.example"}, state(), b.ask, dir)) ?? "", /denied/);
  assert.match((await gate("bash", {command: "npm test"}, state(), b.ask, other)) ?? "", /denied/, "another folder asks again");
  assert.equal(await gate("bash", {command: "npm test"}, state(), undefined, dir), undefined, "a one-shot run in that folder may run it too");
  const c = asker(0);
  await gate("bash", {command: "echo a\necho b"}, state(), c.ask, dir);
  assert.equal(c.asked[0].options.length, 3, "a multi-line script is never allowed for good");
});

test("the size of a file change counts the lines it takes away and adds", async () => {
  const {changeSize} = await import("../src/gate.ts");
  assert.deepEqual(changeSize("edit", {edits: [{oldText: "a\nb", newText: "a\nB\nC"}, {oldText: "x", newText: "y"}]}, undefined), {added: 3, removed: 2});
  assert.deepEqual(changeSize("write", {content: "one\ntwo\n"}, undefined), {added: 2, removed: 0});
  assert.deepEqual(changeSize("write", {content: "keep\nnew\n"}, "keep\nold\nolder\n"), {added: 1, removed: 2});
});

test("shell commands that only read run without a question; anything the shell could turn into more asks", async () => {
  const {safeCommand} = await import("../src/gate.ts");
  const state = guarded();
  const key = secretDir.replace(/\\/g, "/");
  const safe = [
    "ls", "ls -la src", "pwd", "cat src/a.ts", "head -n 20 src/a.ts", "rg -n foo src | head -20", "rg TODO src", "rg TODO",
    "rg -n 'a b' src", `find src -name "*.ts" -type f`, "wc -l src/a.ts && cat src/a.ts", "tail -n 5 log.txt",
    "cat names.txt | cut -d, -f1", "echo done", "grep -c x src/a.ts || echo none", "head -5 src/a.ts", "grep -A3 -in foo src/a.ts",
    "ls -la", "find . -maxdepth 2 -type d -not -name node_modules", "du -sh src", "rg --files src", "which -a node",
  ];
  for (const command of safe) assert.ok(safeCommand(command, state, project), command);
  const unsafe = [
    "rm -rf src", "cat .env", "cat config/.env.local", "grep KEY .env", "grep --file=.env x src", "ls > out.txt", "cat a; rm b",
    "cat $(echo x)", "echo `id`", `cat "$HOME/x"`, "cat ~/.ssh/id_rsa", "find . -delete", "find . -exec rm {} +", "rg --pre sh x",
    "sort -o out a", "sort -uo out a", "tail -f log", "tail -F log", "git status", "cat a & rm b", "FOO=1 ls", "cat *.pem",
    "cat 'a", "ls |", "| ls", "ls|&rm", "tree -o out", "cat a\nrm b", "cat a\\ b", "cat /dev/zero", "node -e 1",
    `echo "a'" > out '"'`, `cat ${key}/agent/auth.json`, "cat link/agent/auth.json", "rg key ..", "find ..", "ls ..",
    "x".repeat(600),
    // Found by review: abbreviated long options, values glued to short options, paths spelled around the checks.
    "sort -S 1 --co=sh big.txt", "sort a", "rg --trace -f../x x src/a.ts", "rg -f.env x src/a.ts", "grep -f.env x src/a.ts", "du -X.env",
    "grep -r '' .", "grep -R x .", "grep -rn foo src", "rg -uuu = .", "rg --hidden x", "rg --no-ignore x", "rg -L x", "rg -z x",
    "cat /./dev/zero", "cat //dev/zero", "cat ../../../../../../../../../../../dev/zero", "cat /./proc/self/environ",
    "tail --fo a.txt", "tail --fol=name a.txt", "tail -1f a.txt", "tail -n +5 a", "tree -ao out.txt", "tree", "cat //evil.example/share/x",
    "find -L .", "find . -fprint out", "find . -name x -exec id ;", "ls --color=always", "head -c x a", "echo -e x", "cut -d",
    // Round two: backslash network paths and pipes, ".." after a link.
    "cat '\\\\localhost\\C$\\Users\\x'", "cat '\\\\.\\pipe\\x'", "cat 'src\\a.ts'", "cat link/../../.sacredgpt/agent/auth.json", "cat src/../src/a.ts",
    "cat .git-credentials", "cat .credentials.json",
  ];
  assert.ok(safeCommand("cat ../project/src/a.ts", state, project), "climbing first and going down is fine");
  if (process.platform === "win32") {
    assert.ok(!safeCommand("cat /c/Users/x/.sacredgpt/agent/auth.json", state, project));
    // Exactly up to the drive: Git Bash goes on to its own root, where dev/zero never ends.
    const depth = project.split(/[\\/]/).filter(Boolean).length;
    assert.ok(!safeCommand(`cat ${"../".repeat(depth)}dev/zero`, state, project));
    assert.ok(safeCommand(`cat ${"../".repeat(depth - 1)}x.txt`, state, project), "a file on the drive's root is fine");
  }
  for (const command of unsafe) assert.ok(!safeCommand(command, state, project), command);
  const a = asker(0);
  assert.equal(await gate("bash", {command: "ls -la"}, state, a.ask, project), undefined);
  assert.equal(await gate("bash", {command: "rg -n x src"}, {...state, plan: true}, a.ask, project), undefined, "plan mode lets reading commands through");
  assert.equal(a.asked.length, 0);
  assert.match((await gate("bash", {command: "npm test"}, {...state, plan: true}, a.ask, project)) ?? "", /plan mode/);
  assert.match((await gate("bash", {command: "cat .env"}, state, asker(2).ask, project)) ?? "", /denied/);
});
