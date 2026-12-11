// Code navigation for the model: where a symbol is defined, where it is used, its type and a file's outline, from a
// language server. TypeScript and JavaScript go through the project's own tsserver (node_modules/typescript), so
// nothing has to be installed; Python, Rust and Go use pyright or pylsp, rust-analyzer and gopls when they are on
// PATH. tsserver can load the project's plugins and rust-analyzer runs build scripts and macros: code of the project,
// so they start only after the same yes as the error check.
import {type ChildProcess, spawn, spawnSync} from "node:child_process";
import {existsSync, readFileSync, statSync} from "node:fs";
import {tmpdir} from "node:os";
import {basename, delimiter, extname, isAbsolute, join, relative, resolve} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {truncateToWidth} from "@earendil-works/pi-tui";
import {oneLine} from "./ask.ts";

export type Action = "definition" | "references" | "hover" | "symbols";
const ACTIONS: Action[] = ["definition", "references", "hover", "symbols"];
/** A place in a file; line and col count from 1. `text` is the line, when the server sent it. */
export type Place = {file: string; line: number; col: number; text?: string};
type Answer = {places?: Place[]; text?: string; lines?: string[]};
export type Client = {started: number; conn: Conn; ask: (action: Action, file: string, at: {line: number; col: number} | undefined, text: string) => Promise<Answer>};

const REQUEST_MS = 60_000;
const MAX_PLACES = 50;
const MAX_SYMBOLS = 300;
const RESULT_CAP = 20_000;
/** Right after a start a server may still be reading the project and answer with nothing. */
const WARMUP_MS = 60_000;

const TS_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);
/** `asks`: the server runs the project's own code (rust-analyzer: build scripts and macros), so it waits for a yes. */
const SERVERS: Record<string, {language: string; commands: string[][]; asks?: boolean; env?: Record<string, string>}> = {
  ".py": {language: "python", commands: [["pyright-langserver", "--stdio"], ["pylsp"]]},
  ".pyi": {language: "python", commands: [["pyright-langserver", "--stdio"], ["pylsp"]]},
  ".rs": {language: "rust", commands: [["rust-analyzer"]], asks: true},
  // gopls runs go list; a go.mod "toolchain" line would otherwise download and run another Go, as in check.ts.
  ".go": {language: "go", commands: [["gopls"]], env: {GOTOOLCHAIN: "local"}},
};
/** Bigger files are not handed to a server: a device or a dump would hang the read. */
const MAX_FILE_BYTES = 4_000_000;

/** Splits Content-Length framed messages off the front of `buffer`: the parsed bodies and what is left over. */
export function unframe(buffer: Buffer): {messages: unknown[]; rest: Buffer} {
  const messages: unknown[] = [];
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) break;
    const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString("latin1"))?.[1]);
    if (!Number.isFinite(length)) {
      buffer = buffer.subarray(end + 4); // a header without a length: skip it rather than stall
      continue;
    }
    if (buffer.length < end + 4 + length) break;
    const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
    buffer = buffer.subarray(end + 4 + length);
    try {
      messages.push(JSON.parse(body));
    } catch {}
  }
  return {messages, rest: buffer};
}

/**
 * Where `symbol` stands on 1-based `line` of `text`, as a 0-based line and UTF-16 column. Models are often a line or
 * two off, so the lines around are tried too. Of "a.b" the last part is looked for. A string is a reason it was not found.
 */
export function locate(text: string, line: number, symbol?: string): {line: number; col: number} | string {
  const lines = text.split(/\r?\n/);
  if (!Number.isInteger(line) || line < 1 || line > lines.length) return `Line ${line} is not in the file (it has ${lines.length} lines).`;
  const name = (symbol ?? "").trim().split(".").pop() ?? "";
  if (!name) return {line: line - 1, col: Math.max(lines[line - 1].search(/\S/), 0)};
  const word = new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w$])`);
  for (const delta of [0, -1, 1, -2, 2, -3, 3]) {
    const at = line - 1 + delta;
    if (at < 0 || at >= lines.length) continue;
    const index = word.exec(lines[at])?.index ?? lines[at].indexOf(name);
    if (index >= 0) return {line: at, col: index};
  }
  return `"${name}" is not on line ${line} or the lines around it.`;
}

/** A program on PATH, with Windows' extensions tried; undefined when it is not installed. */
export function onPath(name: string): string | undefined {
  const exts = process.platform === "win32" ? (process.env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    for (const ext of exts) {
      const file = join(dir, name + ext.toLowerCase());
      // A relative entry (".", node_modules\.bin) would pick a program out of the project.
      if (isAbsolute(dir) && existsSync(file) && statSync(file).isFile()) return file;
    }
  }
  return undefined;
}

/** taskkill by its full path: Windows looks for a bare name in the current folder first, and that is the project. */
export const TASKKILL = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");

/**
 * Started outside the project: cmd.exe and Windows look up a bare program name (an npm shim calls "node") in the
 * current folder first, so a project's own node.cmd would run. Servers get the project as their root instead.
 */
function launch(command: string, args: string[], env: Record<string, string> = {}): ChildProcess {
  // An npm shim on Windows (.cmd) runs only through the shell; the arguments are ours and fixed.
  const shim = /\.(cmd|bat)$/i.test(command);
  return spawn(shim ? `"${command}"` : command, args, {
    cwd: tmpdir(),
    env: {...process.env, NoDefaultCurrentDirectoryInExePath: "1", ...env},
    shell: shim,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
}

/** One server process: framed messages in, requests matched to their answers, the whole tree stopped at the end. */
export class Conn {
  proc: ChildProcess;
  stderr = "";
  dead: string | undefined;
  private buffer: Buffer = Buffer.alloc(0);
  private pending = new Map<number, {resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout}>();
  private seq = 0;
  private stopped = false;
  constructor(proc: ChildProcess, onMessage: (message: any) => void) {
    this.proc = proc;
    proc.stdout!.on("data", (chunk: Buffer) => {
      const {messages, rest} = unframe(Buffer.concat([this.buffer, chunk]));
      this.buffer = rest;
      messages.forEach(onMessage);
    });
    proc.stderr!.setEncoding("utf8").on("data", (chunk: string) => (this.stderr = (this.stderr + chunk).slice(-2000)));
    proc.stdin!.on("error", () => {});
    proc.on("error", (error) => this.fail(error.message));
    // A moment after the exit, so its last words on stderr are in.
    proc.on("exit", (code) => setTimeout(() => this.fail(`The language server exited (code ${code}).${this.said()}`), 100));
    // A server left behind when we quit would keep a whole project in memory.
    process.once("exit", this.stop);
  }
  private fail(why: string): void {
    this.dead ??= why;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error(why));
    }
    this.pending.clear();
    process.off("exit", this.stop);
  }
  /** The server's last lines on stderr, as a suffix for an error. */
  said(): string {
    const lines = this.stderr.trim().split("\n").slice(-3).join("\n");
    return lines ? `\n${lines}` : "";
  }
  next(): number {
    return ++this.seq;
  }
  write(text: string): void {
    if (!this.dead) this.proc.stdin!.write(text);
  }
  /** The answer to request `seq`; register before writing the request. */
  wait(seq: number): Promise<any> {
    if (this.dead) return Promise.reject(new Error(this.dead));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(seq);
        reject(new Error("The language server did not answer in time."));
      }, REQUEST_MS);
      this.pending.set(seq, {resolve, reject, timer});
    });
  }
  settle(seq: number, error: string | undefined, value: unknown): void {
    const waiting = this.pending.get(seq);
    if (!waiting) return;
    this.pending.delete(seq);
    clearTimeout(waiting.timer);
    if (error) waiting.reject(new Error(error));
    else waiting.resolve(value);
  }
  stop = (): void => {
    if (this.stopped) return;
    this.stopped = true;
    this.fail("The language server was stopped.");
    try {
      if (process.platform === "win32") spawnSync(TASKKILL, ["/T", "/F", "/PID", String(this.proc.pid)], {stdio: "ignore", windowsHide: true});
      else process.kill(-this.proc.pid!);
    } catch {
      this.proc.kill();
    }
  };
}

const LSP_KINDS = ["symbol", "file", "module", "namespace", "package", "class", "method", "property", "field", "constructor", "enum", "interface", "function", "variable", "constant", "string", "number", "boolean", "array", "object", "key", "null", "enum member", "struct", "event", "operator", "type parameter"];

function lspSymbols(items: unknown, depth = 0, out: string[] = []): string[] {
  for (const item of Array.isArray(items) ? items : []) {
    if (out.length >= MAX_SYMBOLS) break;
    const range = item?.selectionRange ?? item?.range ?? item?.location?.range;
    out.push(`${"  ".repeat(depth)}${LSP_KINDS[item?.kind] ?? "symbol"} ${item?.name}${range?.start ? ` :${range.start.line + 1}` : ""}`);
    lspSymbols(item?.children, depth + 1, out);
  }
  return out;
}

const hoverText = (contents: any): string =>
  Array.isArray(contents)
    ? contents.map(hoverText).filter(Boolean).join("\n\n")
    : typeof contents === "string"
      ? contents
      : typeof contents?.value === "string"
        ? contents.language ? `\`\`\`${contents.language}\n${contents.value}\n\`\`\`` : contents.value
        : "";

function lspPlaces(result: unknown): Place[] {
  const places: Place[] = [];
  for (const item of Array.isArray(result) ? result : result ? [result] : []) {
    const uri = item?.targetUri ?? item?.uri;
    const range = item?.targetSelectionRange ?? item?.range;
    if (typeof uri !== "string" || !range?.start) continue;
    try {
      places.push({file: fileURLToPath(uri), line: range.start.line + 1, col: range.start.character + 1});
    } catch {}
  }
  return places;
}

/**
 * Questions to one server run one after another: each opens the file as it is on disk and closes it after, so the
 * server never answers from a stale copy of a file the agent has since changed.
 */
function serial(ask: Client["ask"]): Client["ask"] {
  let last: Promise<unknown> = Promise.resolve();
  return (...args) => {
    const next = last.then(() => ask(...args), () => ask(...args));
    last = next.catch(() => {});
    return next;
  };
}

/** A Language Server Protocol server started with `command`; resolves once it has answered "initialize". */
export async function startLsp(command: string, args: string[], root: string, languageId: string, env: Record<string, string> = {}): Promise<Client> {
  const send = (body: object) => {
    const json = JSON.stringify({jsonrpc: "2.0", ...body});
    conn.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`);
  };
  const conn: Conn = new Conn(launch(command, args, env), (message) => {
    if (typeof message?.method === "string" && message.id !== undefined) {
      // The server asks us something: no settings for "configuration", a plain yes to the rest (progress, registrations).
      send({id: message.id, result: message.method === "workspace/configuration" ? (message.params?.items ?? []).map(() => null) : null});
    } else if (typeof message?.id === "number") conn.settle(message.id, message.error ? String(message.error.message ?? "error") : undefined, message.result);
  });
  const request = (method: string, params: object) => {
    const id = conn.next();
    const reply = conn.wait(id);
    send({id, method, params});
    return reply;
  };
  const notify = (method: string, params: object) => send({method, params});
  const uri = (file: string) => pathToFileURL(file).href;
  try {
    await request("initialize", {
      processId: process.pid,
      rootUri: uri(root),
      workspaceFolders: [{uri: uri(root), name: basename(root)}],
      capabilities: {
        textDocument: {hover: {contentFormat: ["markdown", "plaintext"]}, documentSymbol: {hierarchicalDocumentSymbolSupport: true}, definition: {linkSupport: true}},
        workspace: {configuration: true, workspaceFolders: true},
      },
    });
  } catch (error) {
    conn.stop();
    throw error;
  }
  notify("initialized", {});
  let version = 0;
  return {
    started: Date.now(),
    conn,
    ask: serial(async (action, file, at, text) => {
      const doc = {textDocument: {uri: uri(file)}};
      notify("textDocument/didOpen", {textDocument: {...doc.textDocument, languageId, version: ++version, text}});
      try {
        const position = at && {line: at.line, character: at.col};
        if (action === "symbols") return {lines: lspSymbols(await request("textDocument/documentSymbol", doc))};
        if (action === "hover") return {text: hoverText((await request("textDocument/hover", {...doc, position}))?.contents)};
        return {places: lspPlaces(await request(`textDocument/${action}`, {...doc, position, ...(action === "references" ? {context: {includeDeclaration: true}} : {})}))};
      } finally {
        notify("textDocument/didClose", doc);
      }
    }),
  };
}

function navLines(items: unknown, depth = 0, out: string[] = []): string[] {
  for (const item of Array.isArray(items) ? items : []) {
    if (out.length >= MAX_SYMBOLS) break;
    out.push(`${"  ".repeat(depth)}${item?.kind} ${item?.text}${item?.spans?.[0]?.start ? ` :${item.spans[0].start.line}` : ""}`);
    navLines(item?.childItems, depth + 1, out);
  }
  return out;
}

/** The project's own tsserver, spoken to in its own protocol; automatic type downloads are off. */
export async function startTsserver(script: string, root: string): Promise<Client> {
  const conn: Conn = new Conn(launch(process.execPath, [script, "--disableAutomaticTypingAcquisition"]), (message) => {
    if (message?.type === "response") conn.settle(message.request_seq, message.success ? undefined : String(message.message || "tsserver failed"), message.body);
  });
  const write = (seq: number, command: string, args: object) => conn.write(JSON.stringify({seq, type: "request", command, arguments: args}) + "\n");
  const request = (command: string, args: object) => {
    const seq = conn.next();
    const reply = conn.wait(seq);
    write(seq, command, args);
    return reply;
  };
  const slash = (file: string) => file.replace(/\\/g, "/");
  return {
    started: Date.now(),
    conn,
    ask: serial(async (action, path, at, text) => {
      const file = slash(path);
      // open and close get no answer.
      write(conn.next(), "open", {file, fileContent: text, projectRootPath: slash(root)});
      try {
        if (action === "symbols") return {lines: navLines((await request("navtree", {file}))?.childItems)};
        const where = {file, line: at!.line + 1, offset: at!.col + 1};
        if (action === "hover") {
          const body = await request("quickinfo", where);
          return {text: [body?.displayString ? `\`\`\`ts\n${body.displayString}\n\`\`\`` : "", typeof body?.documentation === "string" ? body.documentation : ""].filter(Boolean).join("\n\n")};
        }
        if (action === "definition") return {places: ((await request("definition", where)) ?? []).map((span: any) => ({file: resolve(span.file), line: span.start.line, col: span.start.offset}))};
        const body = await request("references", where);
        return {places: (body?.refs ?? []).map((ref: any) => ({file: resolve(ref.file), line: ref.start.line, col: ref.start.offset, text: ref.lineText}))};
      } finally {
        write(conn.next(), "close", {file});
      }
    }),
  };
}

/** Places as "path:line:col: the line", paths relative to `cwd` when inside it; repeats dropped. */
export function formatPlaces(places: Place[], cwd: string): string {
  const seen = new Set<string>();
  const unique = places.filter((place) => {
    const key = `${place.file}\0${place.line}\0${place.col}`;
    return !seen.has(key) && seen.add(key);
  });
  if (!unique.length) return "Nothing found.";
  const files = new Map<string, string[]>();
  const lineOf = (file: string, line: number) => {
    if (!files.has(file)) {
      try {
        files.set(file, statSync(file).size < 4_000_000 ? readFileSync(file, "utf8").split(/\r?\n/) : []);
      } catch {
        files.set(file, []);
      }
    }
    return files.get(file)![line - 1] ?? "";
  };
  const shown = unique.slice(0, MAX_PLACES).map((place) => {
    const rel = relative(cwd, place.file);
    const name = (rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : place.file).replace(/\\/g, "/");
    return `${name}:${place.line}:${place.col}: ${(place.text ?? lineOf(place.file, place.line)).trim().slice(0, 200)}`;
  });
  return shown.join("\n") + (unique.length > MAX_PLACES ? `\n... and ${unique.length - MAX_PLACES} more` : "");
}

/**
 * The "lsp" tool.
 * - `allow` asks the user before a server that runs the project's own code starts (tsserver loads the project's
 *   plugins, rust-analyzer its build scripts and macros); it answers false when there is no one to ask.
 * - `resolvePath` is the path the file tools would open.
 * - `readable` says whether a file's text may be shown without asking (the gate's rule for read): places in other
 *   files are left out, and a type is not shown for a symbol defined in one.
 */
export function registerLsp(pi: ExtensionAPI, opts: {
  allow: (ctx: ExtensionContext, server: string) => Promise<boolean>;
  resolvePath: (path: string, cwd: string) => string;
  readable: (path: string, cwd: string) => boolean;
}): void {
  const clients = new Map<string, Promise<Client>>();
  // Calls run in parallel: two at once must not ask the same question twice.
  const consents = new Map<string, Promise<boolean>>();
  pi.on("session_shutdown", () => {
    for (const client of clients.values()) client.then((c) => c.conn.stop(), () => {});
    clients.clear();
    consents.clear();
  });
  const reply = (text: string) => ({content: [{type: "text" as const, text: text.slice(0, RESULT_CAP)}], details: {}});
  pi.registerTool({
    name: "lsp",
    label: "Code navigation",
    description:
      "Ask the project's language server about code: where a symbol is defined (definition), every place it is used (references), its type and documentation (hover), or the outline of a file (symbols). " +
      "Unlike a text search it follows imports and tells same-named symbols apart, so use it before renaming or changing a function, to find its callers, and to learn a type. " +
      "Works for TypeScript and JavaScript (when the project has typescript in node_modules), Python (pyright or pylsp), Rust (rust-analyzer) and Go (gopls) when installed; otherwise use grep. " +
      "Give the file, the line (from 1) and the symbol's name as written on that line; symbols needs only the file.",
    promptSnippet: "Find definitions, references, types and file outlines through the language server",
    parameters: {
      type: "object",
      properties: {
        action: {type: "string", enum: ["definition", "references", "hover", "symbols"], description: "definition, references, hover or symbols"},
        path: {type: "string", description: "The file the symbol is in"},
        line: {type: "integer", description: "The line the symbol is on, counting from 1 (not needed for symbols)"},
        symbol: {type: "string", description: "The symbol's name as written on that line (not needed for symbols)"},
      },
      required: ["action", "path"],
    },
    execute: async (_id, params: {action?: unknown; path?: unknown; line?: unknown; symbol?: unknown}, signal, _update, ctx) => {
      const action = params.action as Action;
      if (!ACTIONS.includes(action)) return reply(`Unknown action "${String(action)}": use ${ACTIONS.join(", ")}.`);
      if (typeof params.path !== "string" || !params.path) return reply("No file was given.");
      const file = resolve(opts.resolvePath(params.path, ctx.cwd));
      const ext = extname(file).toLowerCase();
      let key: string;
      let start: () => Promise<Client>;
      let asks: string | undefined;
      if (TS_EXT.has(ext)) {
        const script = join(ctx.cwd, "node_modules", "typescript", "lib", "tsserver.js");
        if (!existsSync(script)) return reply("No language server for this file: this project has no typescript in node_modules (npm i -D typescript adds it). Use grep and read instead.");
        key = `ts\0${script}`;
        asks = "tsserver";
        start = () => startTsserver(script, ctx.cwd);
      } else if (SERVERS[ext]) {
        const server = SERVERS[ext];
        const found = server.commands.map(([command, ...args]) => ({path: onPath(command), args, name: command})).find((candidate) => candidate.path);
        if (!found) return reply(`No language server for ${server.language} is installed (${server.commands.map(([command]) => command).join(" or ")}). Use grep and read instead.`);
        key = `${server.language}\0${ctx.cwd}`;
        asks = server.asks ? found.name : undefined;
        start = () => startLsp(found.path!, found.args, ctx.cwd, server.language, server.env);
      } else return reply(`No language server for ${ext || "these"} files. Use grep and read instead.`);
      // Checked before reading: a device, a pipe or a huge dump would hang or flood the read.
      let text: string;
      try {
        const stat = statSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return reply(`${params.path} is not a source file this tool reads.`);
        text = readFileSync(file, "utf8");
      } catch {
        return reply(`Cannot read ${params.path}.`);
      }
      let at: {line: number; col: number} | undefined;
      if (action !== "symbols") {
        const found = locate(text, Number(params.line), typeof params.symbol === "string" ? params.symbol : undefined);
        if (typeof found === "string") return reply(found);
        at = found;
      }
      if (asks && !clients.has(key)) {
        if (!consents.has(key)) consents.set(key, opts.allow(ctx, asks));
        if (!(await consents.get(key))) {
          consents.delete(key);
          return reply(ctx.hasUI
            ? `The user did not allow starting ${asks}, which runs this project's own code. Use grep and read instead.`
            : `Starting ${asks} runs this project's own code and needs the user's yes, and nobody can be asked in this run. Use grep and read instead.`);
        }
      }
      let client = clients.get(key);
      if (!client) {
        client = start();
        clients.set(key, client);
        // A server that failed to start, or died later, is started afresh on the next call.
        client.then((c) => c.conn.proc.once("exit", () => clients.get(key) === client && clients.delete(key)), () => clients.get(key) === client && clients.delete(key));
      }
      let started: Client | undefined;
      // Esc stops waiting at once; the server finishes the question on its own and is kept.
      const stopped = new Promise<never>((_, reject) => {
        if (signal?.aborted) reject(new Error("Stopped."));
        signal?.addEventListener("abort", () => reject(new Error("Stopped.")), {once: true});
      });
      stopped.catch(() => {});
      try {
        started = await Promise.race([client, stopped]);
        const ask = (what: Action) => Promise.race([started!.ask(what, file, at, text), stopped]);
        const shown = (place: Place) => opts.readable(place.file, ctx.cwd);
        let body: string;
        if (action === "hover") {
          // A literal type can carry a value (const KEY: "sk-..."): no type for a symbol defined in a file that is not shown.
          if (!((await ask("definition")).places ?? []).every(shown)) return reply("This symbol is defined in a file that is not shown (a secret or a settings file).");
          body = (await ask("hover")).text || "Nothing here.";
        } else {
          const answer = await ask(action);
          const places = answer.places?.filter(shown);
          const hidden = (answer.places?.length ?? 0) - (places?.length ?? 0);
          body = places ? formatPlaces(places, ctx.cwd) + (hidden ? `\n(${hidden} more in files that are not shown: secret or settings files)` : "") : answer.lines?.join("\n") || "No symbols.";
        }
        const young = Date.now() - started.started < WARMUP_MS && /^(Nothing found|No symbols|Nothing here)\.$/.test(body);
        return reply(young ? `${body} The language server started moments ago and may still be reading the project: try again shortly.` : body);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        // A server that exited has its stderr in the reason already.
        return reply(`The language server gave no answer: ${why}${started && !started.conn.dead ? started.conn.said() : ""}`);
      }
    },
    renderCall: (args: {action?: unknown; path?: unknown; line?: unknown; symbol?: unknown}, theme) => ({
      render: (width: number) => [truncateToWidth(theme.fg("toolTitle", theme.bold("lsp ")) + theme.fg("muted", oneLine(`${String(args.action ?? "")} ${String(args.path ?? "")}${args.line ? `:${String(args.line)}` : ""} ${String(args.symbol ?? "")}`)), width)],
      invalidate() {},
    }),
  });
}
