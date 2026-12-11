// The "agents" tool: independent questions run as parallel one-shot children of this same CLI.
import {spawn, spawnSync} from "node:child_process";
import {readdirSync, readFileSync} from "node:fs";
import {basename, join} from "node:path";
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {truncateToWidth} from "@earendil-works/pi-tui";
import {oneLine} from "./ask.ts";
import {TASKKILL} from "./lsp.ts";
import {PROVIDER} from "./brand.ts";
import {MODELS, modelName} from "./gateway.ts";
import {t} from "./i18n.ts";
import {readPrefs, writePref} from "./prefs.ts";

export type AgentRun = {id: number; title: string; status: "queued" | "running" | "done" | "failed" | "cancelled"; activity: string; startedAt?: number; endedAt?: number};
type Task = {title: string; prompt: string; agent?: string};
/** A kind of subagent the user wrote: a Markdown file whose name is the kind and whose text is its role. */
export type AgentType = {name: string; description: string; instructions: string; model?: string};

/** One of our models by id or display name, any case; anything else is undefined. */
export function modelOf(name: unknown): string | undefined {
  const key = typeof name === "string" ? name.trim().replace(/^["']|["']$/g, "").toLowerCase() : "";
  return MODELS.find((model) => model.id === key || model.name.toLowerCase() === key)?.id;
}

/** The model a task runs on, as provider/id: its kind's, else the one picked for all subagents, else the main one. */
export function taskModel(kind: AgentType | undefined, chosen: string | undefined, main: string | undefined): string | undefined {
  const id = kind?.model ?? chosen;
  return id ? `${PROVIDER}/${id}` : main;
}

/** The model the user picked for all subagents with /subagents or /settings, if any. */
export const chosenModel = (prefsFile: string): string | undefined => modelOf(readPrefs(prefsFile).subagentModel);

/**
 * Kinds of subagent from *.md files in these folders; a later folder wins on the same name, so a project's own
 * kinds beat the user's. "description:" in the front matter tells the model when to use the kind, "model:" picks
 * one of our models for it.
 */
export function agentTypes(dirs: string[]): AgentType[] {
  const found = new Map<string, AgentType>();
  for (const dir of dirs) {
    let files: string[];
    try {
      files = readdirSync(dir).filter((file) => /^[a-z0-9][a-z0-9_-]*\.md$/i.test(file));
    } catch {
      continue;
    }
    for (const file of files) {
      let text: string;
      try {
        text = readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n");
      } catch {
        continue; // a folder named x.md, or a broken link
      }
      const front = /^---\n([\s\S]*?)\n---(\n|$)/.exec(text);
      const description = front?.[1].match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? "";
      const instructions = text.slice(front?.[0].length ?? 0).trim().slice(0, 8000);
      const model = modelOf(front?.[1].match(/^model:\s*(.+)$/m)?.[1]);
      if (instructions) found.set(basename(file, ".md"), {name: basename(file, ".md"), description: description.slice(0, 200), instructions, ...(model ? {model} : {})});
    }
  }
  return [...found.values()].slice(0, 20);
}
/** What one child has said so far, built from its JSON lines. */
export type Seen = {activity: string; text: string; error?: string};

/** Runs of the current process, newest last. Other modules (a side panel) read it. */
export const agentRuns: AgentRun[] = [];
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
/** Called on every change of agentRuns. Returns an unsubscribe function. */
export function onAgentsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// The gateway answers 429 sacredai_concurrency_limit above about 4 parallel streams per account.
const PARALLEL = 3;
const RESULT_CAP = 20_000;

const short = (value: unknown) => {
  const text = (typeof value === "string" ? value : JSON.stringify(value) ?? "").replace(/\s+/g, " ").trim();
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

/** One short human line for a tool call: the tool and its main argument. */
function toolLine(name: string, args: Record<string, unknown> | undefined): string {
  const main = args?.path ?? args?.query ?? args?.url ?? args?.pattern ?? args?.command ?? Object.values(args ?? {})[0];
  return main === undefined ? name : `${name} ${short(main)}`;
}

/** Feeds one stdout line of a child's JSON stream into `seen`; lines that are not JSON events are ignored. */
export function readLine(seen: Seen, line: string): void {
  let event: any;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }
  if (event?.type === "tool_execution_start") seen.activity = toolLine(String(event.toolName), event.args);
  else if (event?.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") seen.activity = "writing the answer";
  else if (event?.type === "message_end" && event.message?.role === "assistant") {
    const message = event.message;
    if (message.stopReason === "error" || message.stopReason === "aborted") seen.error = message.errorMessage || message.stopReason;
    else {
      seen.error = undefined;
      seen.text = (message.content ?? []).filter((part: any) => part?.type === "text").map((part: any) => part.text).join("");
    }
  }
}

export function childArgs(model: string, bypass: boolean, prompt: string, role?: string): string[] {
  const rules = [
    "You are a subagent: another agent handed you one task and cannot be reached while you work.",
    "Work alone and never ask questions; if something is unclear, pick the most reasonable reading and say so in the answer.",
    bypass ? "You may change files and run commands if the task needs it." : "You can only read: do not try to change files or run commands.",
    "Your final message is the only thing returned, so it must hold the complete findings; do not refer to earlier messages.",
  ].join(" ") + (role ? `\n\nYour role, as the user describes it:\n${role}` : "");
  // "--" so a prompt that starts with a dash is not read as a flag; pi reads a leading "@" as a file to attach.
  const task = prompt.startsWith("@") ? `Task: ${prompt}` : prompt;
  return [process.argv[1], "-p", "--mode", "json", "--no-session", "--model", model, "--append-system-prompt", rules, ...(bypass ? ["--bypass-confirmations"] : []), "--", task];
}

const summary = (tasks: Task[], runs: AgentRun[]) => runs.map((run, i) => `${tasks[i].title}: ${run.status}${run.status === "running" ? ` (${run.activity})` : ""}`).join("\n");

function runChild(args: string[], run: AgentRun, update: () => void, signal: AbortSignal | undefined): Promise<string> {
  return new Promise((resolve) => {
    const seen: Seen = {activity: "starting", text: ""};
    const child = spawn(process.execPath, args, {env: {...process.env, SACREDGPT_SUBAGENT: "1"}, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32"});
    let buffer = "";
    let stderr = "";
    let killed = false;
    const stop = () => {
      killed = true;
      // The whole tree goes: a subagent killed alone would leave its npm test or dev server running.
      try {
        if (process.platform === "win32") spawnSync(TASKKILL, ["/T", "/F", "/PID", String(child.pid)], {stdio: "ignore", windowsHide: true});
        else process.kill(-child.pid!);
      } catch {
        child.kill();
      }
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, {once: true});
    // A child left behind when we quit would keep spending the quota.
    process.once("exit", stop);
    child.once("close", () => process.off("exit", stop));
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      const before = seen.activity;
      for (const line of lines) readLine(seen, line);
      if (seen.activity !== before) {
        run.activity = seen.activity;
        update();
      }
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-2000)));
    const end = (failed: boolean, text: string) => {
      run.status = killed ? "cancelled" : failed ? "failed" : "done";
      run.endedAt = Date.now();
      update();
      resolve(text.slice(0, RESULT_CAP));
    };
    child.on("error", (error) => end(true, error.message));
    child.on("close", (code) => {
      readLine(seen, buffer);
      if (killed) end(true, "Cancelled.");
      else if (seen.error) end(true, seen.error);
      else if (code !== 0) end(true, stderr.trim() || `The subagent exited with code ${code}.`);
      else if (!seen.text.trim()) end(true, "The subagent ended without an answer.");
      else end(false, seen.text);
    });
  });
}

/** The line of the system prompt that tells the model which kinds of subagent there are. */
export const kindsPrompt = (types: AgentType[]) =>
  types.length ? `\n\nKinds of subagent the user has set up for the agents tool; give one as "agent" when it fits a task: ${types.map((type) => `${type.name}${type.description ? ` (${type.description})` : ""}`).join("; ")}.` : "";

/**
 * `types` gives the kinds of subagent for a request; the project's own only once the user trusts the project.
 * `settings` is the prefs file /subagents keeps its model in. A task runs on its kind's model, else that one, else the main one.
 */
export function registerAgents(pi: ExtensionAPI, opts: {bypass: () => boolean; types: (ctx: ExtensionContext) => Promise<AgentType[]>; settings: string}): void {
  if (process.env.SACREDGPT_SUBAGENT) return;
  pi.registerCommand("subagents", {
    description: t("cmdSubagents"),
    handler: async (args, ctx) => {
      const same = t("subagentsSame");
      const current = chosenModel(opts.settings);
      const picked = args.trim() || (ctx.hasUI ? await ctx.ui.select(t("subagentsPick", current ? modelName(current) : same), [same, ...MODELS.map((model) => model.name)]) : "");
      if (!picked) return;
      const id = modelOf(picked);
      if (!id && picked !== same && picked.toLowerCase() !== "same") return ctx.ui.notify(t("subagentsUnknown", picked, MODELS.map((model) => model.name).join(", ")), "warning");
      writePref(opts.settings, "subagentModel", id);
      ctx.ui.notify(t("subagentsSet", id ? modelName(id) : same), "info");
    },
  });
  pi.registerTool({
    name: "agents",
    label: "Subagents",
    description:
      "Run several independent tasks in parallel, each in its own subagent, and get back one answer per task. Use it when you have two or more separate questions that each need reading many files or searching the web, so the work is done side by side and your own context stays small. Do not use it for one small lookup or for steps that depend on each other. " +
      "A subagent sees nothing of this conversation: write every prompt self-contained, with the paths, names and the exact question, and say what the answer must contain. " +
      "Unless the user has turned confirmations off, subagents only read (files, search, web search) and cannot run commands or change files.",
    promptSnippet: "Run independent research tasks in parallel subagents (1 to 6, read-only unless confirmations are off)",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: 6,
          description: "Independent tasks, each run by its own subagent; at most 3 run at once, the rest wait.",
          items: {
            type: "object",
            properties: {
              title: {type: "string", description: "Short name of the task, shown to the user"},
              prompt: {type: "string", description: "Complete, self-contained instructions: the subagent knows nothing else about the conversation"},
              agent: {type: "string", description: "Optional: the kind of subagent to run this task, one of the kinds the system prompt lists"},
            },
            required: ["title", "prompt"],
          },
        },
      },
      required: ["tasks"],
    },
    execute: async (_id, params: {tasks: Task[]}, signal, onUpdate, ctx) => {
      const tasks = params.tasks.slice(0, 6);
      const types = await opts.types(ctx);
      const main = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
      const chosen = chosenModel(opts.settings);
      const kinds = tasks.map((task) => types.find((type) => type.name === task.agent));
      const models = kinds.map((kind) => taskModel(kind, chosen, main));
      // The model goes into the title only when it is not the main one, so the panel shows where a task runs.
      const runs: AgentRun[] = tasks.map((task, i) => ({
        id: agentRuns.length + 1 + i,
        title: (kinds[i] ? `${kinds[i].name}: ${task.title}` : task.title) + (models[i] && models[i] !== main ? ` (${modelName(models[i].slice(PROVIDER.length + 1))})` : ""),
        status: "queued",
        activity: "waiting",
      }));
      // A new batch replaces the finished ones in the side panel; runs of a batch still going stay.
      agentRuns.splice(0, agentRuns.length, ...agentRuns.filter((run) => run.status === "queued" || run.status === "running"), ...runs);
      const update = () => {
        changed();
        onUpdate?.({content: [{type: "text", text: summary(tasks, runs)}], details: runs.map((run) => ({title: run.title, status: run.status, activity: run.activity}))});
      };
      update();
      const results: string[] = new Array(tasks.length);
      let next = 0;
      const worker = async () => {
        while (next < tasks.length) {
          const i = next++;
          const run = runs[i];
          const model = models[i];
          if (!model) {
            run.status = "failed";
            results[i] = "No model is selected.";
            continue;
          }
          run.status = "running";
          run.activity = "starting";
          run.startedAt = Date.now();
          update();
          results[i] = await runChild(childArgs(model, opts.bypass(), tasks[i].prompt, kinds[i]?.instructions), run, update, signal);
        }
      };
      await Promise.all(Array.from({length: Math.min(PARALLEL, tasks.length)}, worker));
      update();
      const text = tasks.map((task, i) => `## ${task.title} (${runs[i].status})\n\n${results[i]}`).join("\n\n");
      return {content: [{type: "text" as const, text}], details: runs.map((run) => ({title: run.title, status: run.status, activity: run.activity}))};
    },
    // A plain component: one line per task, cut to the width by display cells.
    renderCall: (args: {tasks?: unknown[]}, theme) => ({render: () => [theme.fg("toolTitle", theme.bold("agents ")) + theme.fg("muted", `${args.tasks?.length ?? 0} tasks`)], invalidate() {}}),
    renderResult: (result, _options, theme) => {
      const rows = (result.details ?? []) as {title: string; status: string; activity: string}[];
      return {
        render: (width: number) =>
          rows.map((row) => {
            const tail = row.status === "running" ? row.activity : row.status;
            const text = oneLine(`${row.title} - ${tail}`);
            return truncateToWidth(`  ${theme.fg(row.status === "failed" ? "error" : row.status === "done" ? "success" : "dim", text)}`, width);
          }),
        invalidate() {},
      };
    },
  });
}
