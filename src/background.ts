// Background processes: dev servers, watchers and long builds the agent starts, reads and stops itself. A bash call
// waits until its command exits, so `npm run dev` there hangs the agent; started here it returns at once.
import {spawn} from "node:child_process";
import {closeSync, fstatSync, mkdtempSync, openSync, readSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {shellTools} from "./brand.ts";
import {t} from "./i18n.ts";

type Job = {id: number; command: string; pid: number; log: string; exit?: string};
/** Processes started in this run, newest last. */
export const jobs: Job[] = [];
let kill: ((pid: number) => void) | undefined;
/** This run's log folder: made fresh and private (0700), so nobody else can plant a link where a log will be written. */
let logs: string | undefined;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
/** Calls `listener` when a background process starts or ends; returns the unsubscribe. */
export function onJobsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const reply = (text: string) => ({content: [{type: "text" as const, text}], details: undefined});
const status = (job: Job) => `#${job.id} ${job.exit === undefined ? "running" : `exited (${job.exit})`}: ${job.command}`;
/** The last lines of a log, at most 8000 characters; only its end is read, as a chatty watcher's log grows without end. */
function tail(file: string, lines: number): string {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const end = Buffer.alloc(Math.min(size, 64 * 1024));
    readSync(fd, end, 0, end.length, size - end.length);
    return end.toString("utf8").replace(/\s+$/, "").split(/\r?\n/).slice(-lines).join("\n").slice(-8000);
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const find = (id: unknown) => jobs.find((job) => job.id === Number(id));
/** Stops a job with everything it started; true when there was something to stop. */
function stop(job: Job): boolean {
  if (!mayRun(job) || !kill) return false;
  kill(job.pid);
  job.exit = "stopped";
  changed();
  return true;
}

/**
 * Whether a job's processes may still be running. Outside Windows the shell can exit while what it started lives on
 * in its process group (npm run dev &), so the group is stopped anyway; Windows cannot find the tree once the shell is gone.
 * shortcut: a group that died out entirely could in theory get its number reused by a stranger's new group; add a
 * liveness check of the group (kill -0) if that ever matters.
 */
const mayRun = (job: Job) => job.exit === undefined || (process.platform !== "win32" && job.exit !== "stopped");

/** Stops every process still running; on quit, so no dev server is left holding its port. */
export function stopAll(): void {
  for (const job of jobs) if (mayRun(job) && kill) kill(job.pid);
}

export function registerBackground(pi: ExtensionAPI): void {
  // A subagent only reads; and its processes would outlive it unseen.
  if (process.env.SACREDGPT_SUBAGENT) return;
  // Once per process: pi calls the extension again on /new and /reload.
  if (!process.listeners("exit").includes(stopAll)) process.once("exit", stopAll);
  // The same processes for the user: what runs, where its output goes, and a way to stop one without asking the agent.
  pi.registerCommand("bg", {
    description: t("cmdBg"),
    handler: async (args, ctx) => {
      const [verb, id] = args.trim().split(/\s+/);
      if (verb === "stop") {
        const job = find(id);
        if (!job) return ctx.ui.notify(t("bgUsage"), "warning");
        return ctx.ui.notify(t(stop(job) ? "bgStopped" : "bgNotRunning", job.id), "info");
      }
      if (!jobs.length) return ctx.ui.notify(t("bgNone"), "info");
      const line = (job: Job) => `#${job.id} ${job.exit === undefined ? t("bgRunning") : t("bgExited", job.exit)} · ${job.command}\n   ${job.log}`;
      ctx.ui.notify([...jobs.map(line), t("bgUsage")].join("\n"), "info");
    },
  });
  pi.registerTool({
    name: "bg_start",
    label: "Background",
    description:
      "Start a shell command that keeps running (dev server, file watcher, long build) in the background. It returns after two seconds with the first output; " +
      "read more with bg_logs and stop it with bg_stop. Use it instead of bash for anything that does not exit by itself: bash waits until the command exits. " +
      "Everything still running is stopped when the user quits.",
    promptSnippet: "Start a dev server, watcher or other long-running command in the background",
    parameters: {type: "object", properties: {command: {type: "string", description: "The shell command, as you would give it to bash"}}, required: ["command"]},
    execute: async (_id, params: {command: string}, signal, _update, ctx) => {
      const shell = await shellTools();
      kill = shell.killProcessTree;
      // As pi's bash hands it over: Git Bash on Windows reads the command from a variable, an old WSL bash from stdin.
      const {shell: program, args, commandTransport: transport = "argv"} = shell.getShellConfig();
      logs ??= mkdtempSync(join(tmpdir(), "sacredgpt-bg-"));
      const job: Job = {id: jobs.length + 1, command: params.command, pid: 0, log: join(logs, `${jobs.length + 1}.log`)};
      // Output goes to a file, not a pipe: nothing ties the process to this one, and the log survives a long run.
      const out = openSync(job.log, "wx");
      try {
        // A process group of its own outside Windows, as pi's bash does, so the whole tree can be stopped.
        const env = transport === "env" ? {...shell.getShellEnv(), [shell.SHELL_COMMAND_ENV_VAR]: params.command} : shell.getShellEnv();
        const child = spawn(program, transport === "argv" ? [...args, params.command] : args, {cwd: ctx.cwd, env, stdio: [transport === "stdin" ? "pipe" : "ignore", out, out], detached: process.platform !== "win32", windowsHide: true});
        child.stdin?.on("error", () => {});
        child.stdin?.end(params.command);
        job.pid = child.pid ?? 0;
        child.on("exit", (code, sig) => {
          job.exit ??= String(code ?? sig);
          changed();
        });
        child.on("error", (error) => {
          job.exit ??= error.message;
          changed();
        });
        child.unref();
      } finally {
        closeSync(out);
      }
      jobs.push(job);
      changed();
      // Two seconds tell a port already in use or a typo from a server that is coming up.
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2000);
        signal?.addEventListener("abort", () => (clearTimeout(timer), resolve(undefined)), {once: true});
      });
      return reply(`${status(job)}\nOutput so far:\n${tail(job.log, 20) || "(nothing yet)"}`);
    },
  });
  pi.registerTool({
    name: "bg_logs",
    label: "Background output",
    description: "Show whether a background process (from bg_start) is still running and the last lines of its output. Without an id, list them all.",
    promptSnippet: "Read the output of a background process",
    parameters: {type: "object", properties: {id: {type: "number", description: "The number bg_start gave"}, lines: {type: "number", description: "How many last lines, 50 if not given"}}},
    execute: async (_id, params: {id?: number; lines?: number}) => {
      if (params.id === undefined) return reply(jobs.length ? jobs.map(status).join("\n") : "No background processes.");
      const job = find(params.id);
      if (!job) return reply(`No background process #${params.id}.`);
      return reply(`${status(job)}\n${tail(job.log, Math.min(Math.max(Number(params.lines) || 50, 1), 500)) || "(no output)"}`);
    },
  });
  pi.registerTool({
    name: "bg_stop",
    label: "Stop background",
    description: "Stop a background process started with bg_start, with everything it started.",
    promptSnippet: "Stop a background process",
    parameters: {type: "object", properties: {id: {type: "number", description: "The number bg_start gave"}}, required: ["id"]},
    execute: async (_id, params: {id: number}) => {
      const job = find(params.id);
      if (!job) return reply(`No background process #${params.id}.`);
      stop(job);
      return reply(`${status(job)}\nLast output:\n${tail(job.log, 10) || "(none)"}`);
    },
  });
}
