// Command confirmation: every tool that can change something or reach an address the model chose asks first, unless bypass mode is on.
import {existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from "node:fs";
import {basename, dirname, isAbsolute, join, resolve, sep} from "node:path";
import {t} from "./i18n.ts";

/**
 * Tools that only look. Everything else, including tools we have never heard of, asks. `codemode` runs a script
 * in a sandbox with no files or network: every tool the script calls comes through this gate on its own.
 */
const READ_ONLY = new Set(["read", "grep", "find", "ls", "tool_search", "web_search", "agents", "todo", "codemode", "bg_logs", "bg_stop", "ask_user", "plan_ready", "lsp"]);

/**
 * Files that usually hold passwords and keys. Reading one sends it to the model, so it asks even though
 * reading never does. Templates such as .env.example stay open.
 */
const SECRET_FILE = /^(\.env(\..+)?|.+\.(pem|key|p12|pfx)|id_(rsa|dsa|ecdsa|ed25519)|\.netrc|\.pgpass|\.npmrc|\.git-credentials|\.?credentials(\.json)?)$/i;
const NOT_SECRET = /^\.env\.(example|sample|template|dist|defaults)$/i;
export const isSecretFile = (path: string) => SECRET_FILE.test(basename(path)) && !NOT_SECRET.test(basename(path));
// shortcut: a grep over a whole folder can still show lines of a secret file that .gitignore does not hide; ask per match if that matters.
/** Whether a read, a grep or an lsp call opens a secret file, judged by the file it really opens: "@.env", a link to it, ".env." or ".env::$DATA" on Windows. */
function secretRead(tool: string, input: Record<string, unknown>, state: GateState, cwd: string): boolean {
  if ((tool !== "read" && tool !== "grep" && tool !== "lsp") || typeof input.path !== "string") return false;
  const target = real((state.resolve ?? ((p, base) => resolve(base, p)))(input.path, cwd, tool));
  // Windows drops trailing dots and spaces and reads a stream name after a colon as the same file.
  return isSecretFile(basename(target).replace(/:.*$/, "").replace(/[. ]+$/, "")) || isSecretFile(input.path);
}

/** Whether a file may be shown without asking, as the read tool would: not in the CLI's own folder, not a secret file. */
export const quietRead = (path: string, state: GateState, cwd: string): boolean => !closed("read", {path}, state, cwd) && !secretRead("read", {path}, state, cwd);

const SHELL = new Set(["bash", "powershell", "bg_start"]);
/** Recursive, and both look into hidden folders. */
const SEARCH = new Set(["grep", "find"]);
/** Tools that work on the current directory when no path is given. */
const CWD_DEFAULT = new Set(["grep", "find", "ls"]);

/**
 * `secretDir` is the folder with the API key and the session history: closed to every file tool, bypass or not.
 * `resolve` turns a tool's path argument into the absolute path the tool will open (pi's own rules in production).
 */
/**
 * `plan`: plan mode, where only looking and planning tools run and nothing asks.
 * `commands`: the file with shell commands the user allowed for good, per project folder; absent, nobody can allow for good.
 */
export type GateState = {bypass: boolean; plan?: boolean; commands?: string; allowed: Set<string>; secretDir?: string; resolve?: (path: string, cwd: string, tool?: string) => string};
export type Ask = (title: string, options: string[]) => Promise<string | undefined>;

// These go to the model as the tool result, so they stay in English.
const DENIED = "The user denied this action. Do not retry it; ask the user what to do instead.";
export const NO_UI =
  "Blocked: this run cannot ask the user for confirmation. Do not retry; answer from what you already have, and tell the user to run with --bypass-confirmations to allow commands, file changes and web pages.";
const CLOSED = "Refused: sacredgpt's own settings folder holds the API key and the session history and is closed to the agent. Do not look for another way in; if the user needs something from there, tell them to open it themselves.";
export const PLANNING =
  "Blocked: plan mode is on, so nothing can be changed or run yet. Keep investigating with the read-only tools and read-only shell commands (ls, cat, grep, rg, find), ask the user what is theirs to decide with ask_user, then call plan_ready with the spec and its steps.";
const CLOSED_SEARCH = "Refused: this search would also go through sacredgpt's own settings folder, which is closed to the agent. Search a narrower directory.";
/** How many identical calls in a row, each with the same result as the one before, are let through. */
const LOOP_LIMIT = 4;
export const LOOP =
  `Blocked: this exact call has returned the same result ${LOOP_LIMIT} times in a row. Do not repeat it unchanged; change the approach (other arguments, another tool, fix what made it fail). If you are waiting for something to finish, start it with bg_start or wait inside the command (sleep 10 && ...). Otherwise stop and tell the user what is in the way.`;
/** Tools that are rightly called the same way again and again: polling a server's output, updating the plan. */
const REPEATABLE = new Set(["bg_logs", "todo"]);

/**
 * Notices a model stuck on one call: `seen` answers true when the call is the same as the last LOOP_LIMIT ones and
 * they all got the same result. A changed result (a server that came up, a CI run that ended) starts the count over.
 */
export function loopGuard(): {seen: (tool: string, input: unknown) => boolean; result: (tool: string, input: unknown, output: string) => void; reset: () => void} {
  let last = "";
  let lastOutput: string | undefined;
  let count = 0;
  const key = (tool: string, input: unknown) => `${tool}\0${JSON.stringify(input)}`;
  return {
    seen(tool, input) {
      const call = key(tool, input);
      if (call !== last) lastOutput = undefined;
      count = call === last ? count + 1 : 1;
      last = call;
      return count > LOOP_LIMIT && !REPEATABLE.has(tool);
    },
    result(tool, input, output) {
      if (key(tool, input) !== last) return;
      if (lastOutput !== undefined && output !== lastOutput) count = 1;
      lastOutput = output;
    },
    reset() {
      last = "";
      lastOutput = undefined;
      count = 0;
    },
  };
}

export type Modes = Pick<GateState, "plan" | "allowed">;
/** Shift+tab: ask about everything, then file changes in the project without asking, then plan mode, then back. */
export function nextMode(state: Modes): void {
  if (state.plan) state.plan = false;
  else if (state.allowed.has("files")) {
    state.allowed.delete("files");
    state.plan = true;
  } else state.allowed.add("files");
}

/** Where a path really is: symlinks and junctions followed as far as the path exists, case ignored on Windows. */
function real(path: string): string {
  let rest = "";
  let at = resolve(path);
  for (;;) {
    try {
      at = realpathSync.native(at);
      break;
    } catch {
      // A dangling symlink is taken as written: questions ask about the path as given, and projectFile refuses one.
      const up = dirname(at);
      if (up === at) break;
      rest = join(basename(at), rest);
      at = up;
    }
  }
  const found = join(at, rest).normalize("NFC");
  return process.platform === "win32" ? found.toLowerCase() : found;
}
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

/** Why a file tool may not touch its target, or undefined. Shell commands are not looked at here: they ask the user. */
function closed(tool: string, input: Record<string, unknown>, state: GateState, cwd: string): string | undefined {
  if (!state.secretDir || SHELL.has(tool)) return undefined;
  const path = typeof input.path === "string" && input.path ? input.path : CWD_DEFAULT.has(tool) ? "." : undefined;
  if (path === undefined) return undefined;
  const target = real((state.resolve ?? ((p, base) => resolve(base, p)))(path, cwd, tool));
  const secret = real(state.secretDir);
  // User skills live inside the folder and are read with the ordinary read tool; they hold no secrets.
  if (inside(target, secret) && !inside(target, real(join(state.secretDir, "agent", "skills")))) return CLOSED;
  // A search started above the folder would walk into it.
  if (SEARCH.has(tool) && inside(secret, target)) return CLOSED_SEARCH;
  return undefined;
}

/**
 * Programs that only read, so a shell command made of them runs without a question, in plan mode too. Only the
 * options listed run; any other option asks, since GNU tools take abbreviations of long options and some options
 * write files or run programs (sort --compress-program, rg --pre). Left out on purpose: git (a repository's own
 * config can make even "git status" run a program), grep -r (it reads .env and keys; rg skips hidden and ignored
 * files), sort and tree (options that write).
 * shortcut: rg over a folder can still print matching lines of a key file that is neither hidden nor ignored, or one a
 * repository's own .ignore whitelists; pi's grep tool runs rg the same way without asking. Drop rg from here, or pass
 * it a glob that leaves secret files out, if that matters.
 *   flags: short options that take nothing and can be joined (-la);
 *   numbers: short options followed by a number (-n 5, -n5), and -5 for head and tail;
 *   values: short options followed by a word that is not a file (cut -d, -f1);
 *   long: long options allowed exactly as written.
 */
type SafeSpec = {flags?: string; numbers?: string; values?: string; long?: string[]};
const SAFE_PROGRAMS: Record<string, SafeSpec> = {
  ls: {flags: "laAhRtrS1dFGip"},
  pwd: {},
  cat: {flags: "nbsAvET"},
  head: {numbers: "nc"},
  tail: {numbers: "nc"},
  wc: {flags: "lwcmL"},
  grep: {flags: "nivwcloHhsFExq", numbers: "ABCm"},
  rg: {flags: "nNivwcloHSsFUx", numbers: "ABCm", long: ["--files"]},
  find: {},
  du: {flags: "shac", numbers: "d"},
  stat: {},
  cut: {values: "dfc"},
  basename: {},
  dirname: {},
  echo: {},
  which: {flags: "a"},
};
/** Programs that walk folders, so a path above the settings folder would walk into it. They start at "." by default. */
const SAFE_SEARCH = new Set(["rg", "find", "du", "ls"]);
/** The find expression without -exec, -delete, -fprint and the like; these take the word after them. */
const FIND_TESTS = new Set(["-name", "-iname", "-path", "-ipath", "-type", "-maxdepth", "-mindepth", "-size", "-mtime", "-mmin", "-newer"]);
const FIND_WORDS = new Set(["-not", "-and", "-or", "-a", "-o", "-print", "-empty", "-readable", "-writable"]);

/** The paths of one command, or undefined when it uses an option that is not on its list. */
function safeArgs(program: string, args: string[]): string[] | undefined {
  const paths: string[] = [];
  if (program === "find") {
    const start = args.findIndex((arg) => arg.startsWith("-"));
    const expression = start < 0 ? [] : args.slice(start);
    for (let i = 0; i < expression.length; i++) {
      if (FIND_TESTS.has(expression[i]) && i + 1 < expression.length) i++;
      else if (!FIND_WORDS.has(expression[i])) return undefined;
    }
    return start < 0 ? args : args.slice(0, start);
  }
  const spec = SAFE_PROGRAMS[program];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") return [...paths, ...args.slice(i + 1)];
    if (arg.startsWith("--")) {
      if (!spec.long?.includes(arg)) return undefined;
    } else if (arg.length > 1 && arg.startsWith("-")) {
      if ((program === "head" || program === "tail") && /^-\d+$/.test(arg)) continue;
      for (let j = 1; j < arg.length; j++) {
        const c = arg[j];
        if (spec.flags?.includes(c)) continue;
        if (!spec.numbers?.includes(c) && !spec.values?.includes(c)) return undefined;
        const value = arg.slice(j + 1) || args[++i];
        if (value === undefined || (spec.numbers?.includes(c) && !/^\d+$/.test(value))) return undefined;
        break;
      }
    } else {
      paths.push(arg);
    }
  }
  return paths;
}

/** Whether a path argument of a safe command may be read without a question. */
function safePath(path: string, search: boolean, state: GateState, cwd: string): boolean {
  // "//host/share" and "\\host\share" are network paths and "\\.\pipe\x" a pipe that never ends on Windows, and
  // checking them would already reach out; Git Bash on Windows reads "/c/..." as drive C:, which Node reads as a
  // folder of the current drive. A backslash has no business in a path the model writes for bash.
  if (path.startsWith("//") || path.includes("\\") || (process.platform === "win32" && path.startsWith("/"))) return false;
  // On Windows a colon is a drive ("C:/x") and nothing else: "C:x" is read relative to another folder, "a:b" is a stream.
  if (process.platform === "win32" && /:/.test(path.replace(/^[a-zA-Z]:\//, ""))) return false;
  // ".." after a folder name: the system follows a link in that folder before it goes up, a check of the string
  // does not ("s/../../auth.json" with s a link into the settings folder).
  if (/(^|\/)(?!\.\.?(\/|$))[^/]+\/\.\.(\/|$)/.test(path)) return false;
  // Climbing out of the drive ("D:" counts as a folder here) lands in Git Bash's own root and its /dev on Windows.
  let depth = isAbsolute(path) ? 0 : resolve(cwd).split(sep).filter(Boolean).length;
  const floor = process.platform === "win32" && !isAbsolute(path) ? 1 : 0;
  for (const part of path.split(/[\\/]/)) {
    depth += part === ".." ? -1 : part && part !== "." ? 1 : 0;
    if (depth < floor) return false;
  }
  // A device file never ends (/dev/zero) or tells secrets (/proc/self/environ), however the path is spelled.
  if (process.platform !== "win32" && /^\/(dev|proc|sys)(\/|$)/.test(real(resolve(cwd, path)))) return false;
  // Read like the read tool would: never a secret file, never the settings folder, no search through it.
  return !closed(search ? "grep" : "read", {path}, state, cwd) && !secretRead("read", {path}, state, cwd);
}

/**
 * The words of a command, split into the commands of a pipeline or an && / || chain, read left to right the
 * way the shell reads them. Undefined for anything the shell would expand, redirect or run in another way:
 * $, backquotes, < >, ( ), { }, ;, a lone &, backslashes, ~, globs, ! and # outside quotes. Single quotes keep
 * everything; double quotes are fine as long as they hold none of $, backquote, backslash and !.
 */
function segmentsOf(command: string): string[][] | undefined {
  const segments: string[][] = [[]];
  let word: string | undefined;
  const close = () => {
    if (word !== undefined) segments.at(-1)!.push(word);
    word = undefined;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "'" || c === '"') {
      const end = command.indexOf(c, i + 1);
      const inner = command.slice(i + 1, end);
      if (end < 0 || (c === '"' && /[$`\\!]/.test(inner))) return undefined;
      word = (word ?? "") + inner;
      i = end;
    } else if (c === " " || c === "\t") {
      close();
    } else if (c === "|" || c === "&") {
      const pair = command[i + 1] === c;
      if (c === "&" && !pair) return undefined;
      close();
      if (!segments.at(-1)!.length) return undefined;
      segments.push([]);
      if (pair) i++;
    } else if (/[\x00-\x1f\x7f$`<>(){};\\~*?[\]!%^#]/.test(c)) {
      return undefined;
    } else {
      word = (word ?? "") + c;
    }
  }
  close();
  return segments;
}

/**
 * Whether a bash command only reads, so it may run without a question. Anything unusual is "no", and the user is
 * asked as before: see segmentsOf for the shell side, SAFE_PROGRAMS for the programs and their options, and
 * safePath for the files.
 */
export function safeCommand(command: string, state: GateState, cwd: string): boolean {
  const segments = command.length <= 500 ? segmentsOf(command) : undefined;
  return Boolean(segments) && segments!.every(([program, ...args]) => {
    if (!program || !Object.hasOwn(SAFE_PROGRAMS, program)) return false;
    const paths = safeArgs(program, args);
    if (!paths) return false;
    // rg's first word is the pattern, so with one word it searches the current folder.
    if (SAFE_SEARCH.has(program) && paths.length < (program === "rg" && !args.includes("--files") ? 2 : 1)) paths.push(".");
    return paths.every((path) => safePath(path, SAFE_SEARCH.has(program), state, cwd));
  });
}

/** Lines of a diff in the confirmation start with these, so the dialog can colour them. */
export const DIFF_ADD = "  + ";
export const DIFF_DEL = "  - ";
const DIFF_LINES = 40;
const cap = (lines: string[]) => (lines.length > DIFF_LINES ? [...lines.slice(0, DIFF_LINES), t("diffMore", lines.length - DIFF_LINES)] : lines);

/** What changes between two texts: "-" and "+" lines for the part between the common start and end. */
export function diffLines(before: string, after: string): string[] {
  const [gone, come] = middle(before, after);
  return cap([...gone.map((line) => DIFF_DEL + line), ...come.map((line) => DIFF_ADD + line)]);
}

/** The lines that go and the lines that come between the common start and the common end of two texts. */
function middle(before: string, after: string): [string[], string[]] {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return [a.slice(head, a.length - tail), b.slice(head, b.length - tail)];
}

/** The file a tool's path argument points at, as text, or undefined when it cannot be read. */
export function readTarget(tool: string, state: GateState, input: Record<string, unknown>, cwd: string): string | undefined {
  if (typeof input.path !== "string") return undefined;
  try {
    return readFileSync((state.resolve ?? ((p, base) => resolve(base, p)))(input.path, cwd, tool), "utf8");
  } catch {
    return undefined;
  }
}

/** How many lines an edit or a write takes away and adds; read before the change is made. */
export function changeSize(tool: string, input: Record<string, unknown>, before: string | undefined): {added: number; removed: number} {
  const count = ([gone, come]: [string[], string[]]) => ({added: come.length, removed: gone.length});
  if (tool === "edit") {
    return edits(input).map((e) => count(middle(e.oldText, e.newText))).reduce((a, b) => ({added: a.added + b.added, removed: a.removed + b.removed}), {added: 0, removed: 0});
  }
  const content = typeof input.content === "string" ? input.content : "";
  if (before === undefined) return {added: content.replace(/\r?\n$/, "").split(/\r?\n/).length, removed: 0};
  return count(middle(before, content));
}

/** The replacements of an edit call, in any of the shapes models send them. */
function edits(input: Record<string, unknown>): {oldText: string; newText: string}[] {
  let list: unknown = input.edits;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      list = undefined;
    }
  }
  if (list && !Array.isArray(list)) list = [list];
  if (!list && typeof input.oldText === "string") list = [{oldText: input.oldText, newText: input.newText}];
  return ((list as any[]) ?? []).filter((e) => typeof e?.oldText === "string").map((e) => ({oldText: e.oldText, newText: String(e.newText ?? "")}));
}

/** The diff shown above the buttons: an edit's replacements, or a write against the file as it is now. */
function fileDiff(tool: string, input: Record<string, unknown>, current: () => string | undefined): string[] {
  if (tool === "edit") return cap(edits(input).flatMap((e, i) => [...(i ? [""] : []), ...diffLines(e.oldText, e.newText)]));
  const content = typeof input.content === "string" ? input.content : "";
  const before = current();
  if (before === undefined) {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    return [t("diffNew"), ...lines.slice(0, 12).map((line) => DIFF_ADD + line), ...(lines.length > 12 ? [t("diffMore", lines.length - 12)] : [])];
  }
  return before === content ? [t("diffSame")] : diffLines(before, content);
}

function describe(tool: string, input: Record<string, unknown>, current: () => string | undefined, secret: boolean): {group: string; title: string; session: string} {
  const text = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value) ?? "");
  // The user must see what they approve, but a megabyte heredoc would bury the buttons.
  // Both ends stay visible, so nothing can hide behind padding at the end of a long command.
  const clip = (s: string) => (s.length > 2000 ? `${s.slice(0, 1400)}\n... (${s.length - 2000} characters not shown) ...\n${s.slice(-600)}` : s);
  if (secret) return {group: "secrets", title: `${t("askSecret")}\n\n${tool}: ${text(input.path)}\n`, session: t("allowSessionSecret")};
  if (SHELL.has(tool)) return {group: "shell", title: `${t("askBash")}\n\n${clip(text(input.command))}\n`, session: t("allowSessionBash")};
  if (tool === "edit" || tool === "write") {
    // Long lines are cut so the buttons stay on screen; the full text is in the tool call itself.
    const diff = fileDiff(tool, input, current).map((line) => (line.length > 300 ? line.slice(0, 300) + "…" : line));
    const shown = diff.length ? "\n" + diff.join("\n") + "\n" : "";
    return {group: "files", title: t("askFile") + "\n\n" + tool + ": " + text(input.path) + "\n" + shown, session: t("allowSessionFile")};
  }
  if (tool === "image") {
    return {group: "files", title: `${t("askImage")}\n\nimage: ${text(input.path)}${input.sacred === true ? " (Sacred Image)" : ""}\n${clip(text(input.prompt))}\n`, session: t("allowSessionFile")};
  }
  if (tool === "web_fetch") {
    // An address the model chose: asked once per site. An address that is not a URL never matches another.
    const url = text(input.url);
    const host = URL.canParse(url) ? new URL(url).host : url;
    return {group: `web:${host}`, title: `${t("askFetch")}\n\n${clip(url)}\n`, session: t("allowSessionHost", clip(host))};
  }
  return {group: tool, title: `${t("askTool", tool)}\n\n${clip(text(input))}\n`, session: t("allowSessionTool")};
}

type Remembered = Record<string, string[]>;
const remembered = (file: string): Remembered => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
};
/** Whether this command was allowed for good in this folder. */
export const isRemembered = (state: GateState, cwd: string, command: string) => Boolean(state.commands && remembered(state.commands)[real(cwd)]?.includes(command));
/** Allows a command for good in this folder; nothing is kept where there is no file for it (a subagent). */
export function remember(state: GateState, cwd: string, command: string): void {
  if (!state.commands) return;
  const all = remembered(state.commands);
  all[real(cwd)] = [...new Set([...(all[real(cwd)] ?? []), command])];
  mkdirSync(dirname(state.commands), {recursive: true});
  writeFileSync(state.commands, JSON.stringify(all, null, 2));
}
/**
 * The one command that can be allowed for good: exactly this text, one line, in this folder. A prefix would let
 * "npm test && anything" through as "npm test".
 */
const lasting = (tool: string, input: Record<string, unknown>) => {
  const command = SHELL.has(tool) && typeof input.command === "string" ? input.command.trim() : "";
  return command && command.length <= 200 && !/[\r\n]/.test(command) ? command : undefined;
};

/**
 * Whether a file change stays inside the project and out of .git and .sacredgpt, the only place "file changes without
 * asking" covers: elsewhere a quiet write could land in ~/.ssh or ~/.bashrc, a git hook runs on the next commit, and
 * .sacredgpt/hooks.json runs commands of its own.
 */
function projectFile(tool: string, input: Record<string, unknown>, state: GateState, cwd: string): boolean {
  if (typeof input.path !== "string" || !input.path) return false;
  const root = real(cwd);
  const written = (state.resolve ?? ((p, base) => resolve(base, p)))(input.path, cwd, tool);
  const target = real(written);
  // Windows drops trailing dots and spaces from a name and reads a colon as a stream: ".sacredgpt. " is ".sacredgpt".
  if (!inside(target, root) || target === root || /(^|[\\/])\.(git|sacredgpt)[. ]*([\\/:]|$)/i.test(target.slice(root.length))) return false;
  // A symlink on the way that leads nowhere yet (a cloned repository can bring one): where the write lands is unknown.
  for (let at = resolve(written); at.length > resolve(cwd).length && dirname(at) !== at; at = dirname(at)) {
    if (lstatSync(at, {throwIfNoEntry: false})?.isSymbolicLink() && !existsSync(at)) return false;
  }
  return true;
}

/** Returns why the call is blocked, or undefined when it may run. `ask` is absent when there is nobody to ask. */
export async function gate(tool: string, input: Record<string, unknown>, state: GateState, ask: Ask | undefined, cwd = process.cwd()): Promise<string | undefined> {
  // An image without a path is saved in sacredgpt-images/ (image.ts): judged as a write there.
  if (tool === "image" && (typeof input.path !== "string" || !input.path)) input = {...input, path: "sacredgpt-images/image.png"};
  const refused = closed(tool, input, state, cwd);
  if (refused) return refused;
  const safe = tool === "bash" && typeof input.command === "string" && safeCommand(input.command, state, cwd);
  // bg_stop asks nobody (it stops what the agent itself started), but in plan mode nothing changes at all.
  if (state.plan && (tool === "bg_stop" || (!READ_ONLY.has(tool) && !safe))) return PLANNING;
  const secret = !state.bypass && secretRead(tool, input, state, cwd);
  if (state.bypass || safe || (READ_ONLY.has(tool) && !secret)) return undefined;
  const current = () => readTarget(tool, state, input, cwd);
  const {group, title, session} = describe(tool, input, current, secret);
  if (state.allowed.has(group) && (group !== "files" || projectFile(tool, input, state, cwd))) return undefined;
  const command = state.commands ? lasting(tool, input) : undefined;
  if (command && isRemembered(state, cwd, command)) return undefined;
  if (!ask) return NO_UI;
  const once = t("allowOnce");
  const always = t("allowAlways");
  const choice = await ask(title, command ? [once, session, always, t("deny")] : [once, session, t("deny")]);
  if (choice === session) state.allowed.add(group);
  if (choice === always && command) remember(state, cwd, command);
  // Escape or a closed dialog is a "no".
  return choice === once || choice === session || choice === always ? undefined : DENIED;
}
