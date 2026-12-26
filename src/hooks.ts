// Hooks: the user's own shell commands on agent events, from ~/.sacredgpt/agent/hooks.json and, in a trusted project,
// .sacredgpt/hooks.json. A hook is the user's configuration, not the model's action, so the gate does not ask about it;
// in exchange the project's file counts only with trust, and the gate never lets a quiet edit change it.
import {spawn} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {isAbsolute, join, relative} from "node:path";
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {CONFIG_DIR, shellTools} from "./brand.ts";
import {t} from "./i18n.ts";

export type Hook = {command: string; tools?: string[]; files?: string; timeout?: number};
export const HOOK_EVENTS = ["beforeTool", "afterEdit", "done"] as const;
export type Hooks = Record<(typeof HOOK_EVENTS)[number], (Hook & {from: string})[]>;
/** Exit code that blocks a call (beforeTool) or hands the hook's output to the model (afterEdit), as in other agents. */
export const BLOCK_CODE = 2;
const OUTPUT_MAX = 8_000;
/** The longest shell command put in SACREDGPT_COMMAND: environment blocks are small on Windows (32 K in all). */
export const COMMAND_ENV_MAX = 16_000;

export const userHooksFile = (): string => join(CONFIG_DIR, "agent", "hooks.json");

/** The hooks of the files that exist, in order; a broken file or entry is reported and skipped, never fatal. */
export function readHooks(files: string[]): {hooks: Hooks; errors: string[]} {
  const hooks: Hooks = {beforeTool: [], afterEdit: [], done: []};
  const errors: string[] = [];
  for (const file of files) {
    if (!existsSync(file)) continue;
    let json: unknown;
    try {
      json = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    for (const event of HOOK_EVENTS) {
      const list = (json as Record<string, unknown>)?.[event];
      if (list === undefined) continue;
      for (const item of Array.isArray(list) ? list : [list]) {
        const hook = item as Partial<Hook>;
        const valid =
          typeof hook?.command === "string" && hook.command.trim() &&
          (hook.tools === undefined || (Array.isArray(hook.tools) && hook.tools.every((tool) => typeof tool === "string"))) &&
          (hook.files === undefined || (typeof hook.files === "string" && globToRegExp(hook.files) !== undefined)) &&
          (hook.timeout === undefined || (typeof hook.timeout === "number" && hook.timeout > 0));
        if (valid) hooks[event].push({command: hook.command!, tools: hook.tools, files: hook.files, timeout: Math.min(hook.timeout ?? 60, 600), from: file});
        else errors.push(`${file}: ${event}: ${t("hookBadEntry")}`);
      }
    }
  }
  return {hooks, errors};
}

/** A file glob as a RegExp, or undefined when its braces do not pair: `*` and `?` stay within one path segment, `**` crosses them, `{a,b}` is either. */
export function globToRegExp(glob: string): RegExp | undefined {
  let source = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      source += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (c === "*") source += "[^/]*";
    else if (c === "?") source += "[^/]";
    else if (c === "{") (source += "(?:"), depth++;
    else if (c === "}") {
      if (!depth--) return undefined;
      source += ")";
    } else if (c === "," && depth) source += "|";
    else source += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return depth ? undefined : new RegExp(`^${source}$`, process.platform === "win32" ? "i" : "");
}

/** Whether a file matches: a glob without a slash matches the file name anywhere, as in .gitignore. */
export function fileMatches(glob: string | undefined, file: string, cwd: string): boolean {
  if (!glob) return true;
  const path = (isAbsolute(file) ? relative(cwd, file) : file).replaceAll("\\", "/");
  return globToRegExp(glob)?.test(glob.includes("/") ? path : path.slice(path.lastIndexOf("/") + 1)) ?? false;
}

export type HookRun = {code: number | null; output: string; timedOut: boolean};

/**
 * Runs one hook in the user's shell (the one pi's bash uses), with short facts in SACREDGPT_* variables and the whole
 * event as JSON on stdin. A hook that outlives its timeout is stopped and given up on, even if something it started
 * still holds its output open.
 */
export async function runHook(hook: Hook, env: Record<string, string>, cwd: string, payload = ""): Promise<HookRun> {
  const shell = await shellTools();
  const {shell: program, args, commandTransport: transport = "argv"} = shell.getShellConfig();
  const vars = {...shell.getShellEnv(), ...env, ...(transport === "env" ? {[shell.SHELL_COMMAND_ENV_VAR]: hook.command} : {})};
  return new Promise((done) => {
    let output = "";
    let finished = false;
    const finish = (run: HookRun) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done({...run, output: run.output.slice(0, OUTPUT_MAX).trim()});
    };
    let child: ReturnType<typeof spawn>;
    const timer = setTimeout(() => {
      if (child?.pid) shell.killProcessTree(child.pid);
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      finish({code: null, output, timedOut: true});
    }, (hook.timeout ?? 60) * 1000);
    try {
      child = spawn(program, transport === "argv" ? [...args, hook.command] : args, {cwd, env: vars, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true});
    } catch (error) {
      return finish({code: null, output: error instanceof Error ? error.message : String(error), timedOut: false});
    }
    const take = (chunk: Buffer) => {
      if (output.length < OUTPUT_MAX) output += chunk.toString("utf8");
    };
    child.stdout!.on("data", take);
    child.stderr!.on("data", take);
    child.stdin!.on("error", () => {});
    // An old WSL bash reads the command itself from stdin; every other shell leaves stdin to the hook.
    child.stdin!.end(transport === "stdin" ? hook.command : payload);
    child.on("error", (error) => finish({code: null, output: error.message, timedOut: false}));
    child.on("close", (code) => finish({code, output, timedOut: false}));
  });
}

export function registerHooks(pi: ExtensionAPI, trusted: (ctx: ExtensionContext) => Promise<boolean>, resolvePath: (path: string, cwd: string, tool?: string) => string): void {
  // A subagent starts in the middle of a session: only the user's own file, which the agent cannot write, counts
  // there, so a project file written during the session cannot run before the next one. Its end is not the work's end.
  const subagent = Boolean(process.env.SACREDGPT_SUBAGENT);
  // Read once per session, before the first tool runs: a hooks file written during the session takes effect only
  // in the next one, after the user has seen it change.
  let loaded: Promise<Hooks> | undefined;
  const hooksOf = (ctx: ExtensionContext) =>
    (loaded ??= (async () => {
      const project = join(ctx.cwd, ".sacredgpt", "hooks.json");
      const {hooks, errors} = readHooks([userHooksFile(), ...(!subagent && (await trusted(ctx)) ? [project] : [])]);
      for (const error of errors) warn(ctx, t("hookBadFile", error));
      const fromProject = HOOK_EVENTS.reduce((n, event) => n + hooks[event].filter((hook) => hook.from === project).length, 0);
      if (fromProject && ctx.hasUI) ctx.ui.notify(t("hookProject", fromProject), "info");
      return hooks;
    })());
  const warn = (ctx: ExtensionContext, line: string) => (ctx.hasUI ? ctx.ui.notify(line, "warning") : console.error(line));
  const failed = (ctx: ExtensionContext, hook: Hook, run: HookRun) =>
    warn(ctx, run.timedOut ? t("hookTimeout", hook.command, hook.timeout ?? 60) : t("hookFailed", hook.command, run.code ?? "?", run.output.split(/\r?\n/)[0] ?? ""));
  const base = (ctx: ExtensionContext, event: string): Record<string, string> => ({SACREDGPT_EVENT: event, SACREDGPT_CWD: ctx.cwd});

  pi.on("session_start", () => {
    loaded = undefined;
  });
  pi.on("tool_call", async (event, ctx) => {
    const hooks = (await hooksOf(ctx)).beforeTool.filter((hook) => !hook.tools || hook.tools.includes(event.toolName));
    if (!hooks.length) return undefined;
    const command = (event.input as {command?: unknown}).command;
    // A guard that reads SACREDGPT_COMMAND must see all of it: a command too long to hand over is not run unchecked.
    if (typeof command === "string" && command.length > COMMAND_ENV_MAX) {
      return {block: true, reason: `Blocked: this command is too long (over ${COMMAND_ENV_MAX} characters) for the user's hooks to check. Write long content with the write tool, or split the command.`};
    }
    const payload = JSON.stringify({event: "beforeTool", tool: event.toolName, input: event.input, cwd: ctx.cwd});
    for (const hook of hooks) {
      const run = await runHook(hook, {...base(ctx, "beforeTool"), SACREDGPT_TOOL: event.toolName, SACREDGPT_COMMAND: typeof command === "string" ? command : ""}, ctx.cwd, payload);
      if (run.code === BLOCK_CODE) return {block: true, reason: `Blocked by the user's hook (${hook.command}): ${run.output || "no reason given"}`};
      if (run.code !== 0) failed(ctx, hook, run);
    }
    return undefined;
  });
  pi.on("tool_result", async (event, ctx) => {
    const path = (event.input as {path?: unknown}).path;
    if ((event.toolName !== "edit" && event.toolName !== "write") || event.isError || typeof path !== "string") return undefined;
    const file = resolvePath(path, ctx.cwd, event.toolName);
    const reports: string[] = [];
    for (const hook of (await hooksOf(ctx)).afterEdit.filter((hook) => fileMatches(hook.files, file, ctx.cwd))) {
      const payload = JSON.stringify({event: "afterEdit", tool: event.toolName, file, cwd: ctx.cwd});
      const run = await runHook(hook, {...base(ctx, "afterEdit"), SACREDGPT_TOOL: event.toolName, SACREDGPT_FILE: file}, ctx.cwd, payload);
      if (run.code === BLOCK_CODE) reports.push(`The user's hook (${hook.command}) reported on this change:\n${run.output || "(no output)"}`);
      else if (run.code !== 0) failed(ctx, hook, run);
    }
    return reports.length ? {content: [...event.content, {type: "text" as const, text: `\n\n${reports.join("\n\n")}`}]} : undefined;
  });
  if (!subagent) {
    pi.on("agent_end", async (_event, ctx) => {
      for (const hook of (await hooksOf(ctx)).done) {
        const run = await runHook(hook, base(ctx, "done"), ctx.cwd, JSON.stringify({event: "done", cwd: ctx.cwd}));
        if (run.code !== 0) failed(ctx, hook, run);
      }
    });
  }
  pi.registerCommand("hooks", {
    description: t("cmdHooks"),
    handler: async (_args, ctx) => {
      const hooks = await hooksOf(ctx);
      const lines = HOOK_EVENTS.flatMap((event) => hooks[event].map((hook) => `${event}${hook.tools ? ` [${hook.tools.join(", ")}]` : ""}${hook.files ? ` ${hook.files}` : ""}: ${hook.command}`));
      ctx.ui.notify(lines.length ? lines.join("\n") : t("hooksNone", userHooksFile()), "info");
    },
  });
}
