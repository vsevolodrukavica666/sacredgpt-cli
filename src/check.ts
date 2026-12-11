// After the agent changes files, the project's own checker looks at them, and errors in those files go back
// to the model so it can fix them before it stops. TypeScript's compiler comes from the project's node_modules and
// cargo check runs the project's build scripts and macros: code of the project, so they run only once the user said
// yes for that folder. ruff (Python syntax errors and undefined names) and go vet run nothing of the project.
import {spawn} from "node:child_process";
import {existsSync} from "node:fs";
import {dirname, extname, join, relative} from "node:path";

const MAX_LINES = 30;

function run(command: string, args: string[], cwd: string, signal?: AbortSignal, stream: "stdout" | "stderr" = "stdout", env?: Record<string, string>): Promise<string | undefined> {
  return new Promise((done) => {
    const child = spawn(command, args, {cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 90_000, signal, env: env && {...process.env, ...env}});
    let out = "";
    child[stream].setEncoding("utf8").on("data", (chunk: string) => (out = (out + chunk).slice(-200_000)));
    child[stream === "stdout" ? "stderr" : "stdout"].resume();
    // A checker that is missing or crashes says nothing: the agent goes on as it would without it.
    child.on("error", () => done(undefined));
    child.on("close", () => done(out));
  });
}

/** Lines of a checker's report that are about the given files, with the indented lines that belong to them. */
export function linesFor(report: string, files: string[]): string[] {
  const wanted = files.map((file) => file.replace(/\\/g, "/").toLowerCase());
  const out: string[] = [];
  let keep = false;
  for (const line of report.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s/.test(line) && line.trim()) {
      if (keep) out.push(line);
      continue;
    }
    const path = line.split(/[(:]/, 1)[0].replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
    keep = Boolean(path) && wanted.includes(path);
    if (keep) out.push(line);
  }
  return out.length > MAX_LINES ? [...out.slice(0, MAX_LINES), `... ${out.length - MAX_LINES} more lines`] : out;
}

/** Errors the project's checkers find in the changed files, or undefined when there are none or no checker applies. */
export async function checkFiles(cwd: string, changed: string[], signal?: AbortSignal, allow: (checker: "tsc" | "cargo") => Promise<boolean> = async () => true): Promise<{tool: string; lines: string[]} | undefined> {
  const files = changed.map((file) => relative(cwd, file)).filter((file) => file && !file.startsWith(".."));
  const ts = files.filter((file) => /^\.(ts|tsx|mts|cts)$/.test(extname(file)));
  const tsc = join(cwd, "node_modules", "typescript", "bin", "tsc");
  if (ts.length && existsSync(join(cwd, "tsconfig.json")) && existsSync(tsc) && (await allow("tsc"))) {
    const report = await run(process.execPath, [tsc, "--noEmit", "--pretty", "false", "-p", "tsconfig.json"], cwd, signal);
    const lines = report ? linesFor(report, ts) : [];
    if (lines.length) return {tool: "tsc --noEmit", lines};
  }
  const py = files.filter((file) => extname(file) === ".py");
  if (py.length) {
    const report = await run("ruff", ["check", "--select", "E9,F63,F7,F82", "--output-format", "concise", "--quiet", "--no-cache", "--", ...py], cwd, signal);
    const lines = report ? linesFor(report, py) : [];
    if (lines.length) return {tool: "ruff check --select E9,F63,F7,F82", lines};
  }
  const rs = files.filter((file) => extname(file) === ".rs");
  if (rs.length && existsSync(join(cwd, "Cargo.toml")) && (await allow("cargo"))) {
    const report = await run("cargo", ["check", "--quiet", "--message-format", "short"], cwd, signal, "stderr");
    const lines = report ? linesFor(report, rs).filter((line) => /\berror\b/.test(line)) : [];
    if (lines.length) return {tool: "cargo check", lines};
  }
  const go = files.filter((file) => extname(file) === ".go");
  if (go.length && existsSync(join(cwd, "go.mod"))) {
    // Only the packages that changed; GOTOOLCHAIN=local keeps go.mod from fetching another Go to run.
    const packages = [...new Set(go.map((file) => dirname(file).replace(/\\/g, "/")))].map((dir) => (dir === "." ? "." : `./${dir}`));
    const report = await run("go", ["vet", ...packages], cwd, signal, "stderr", {GOTOOLCHAIN: "local"});
    const lines = report ? linesFor(report.replace(/^vet: /gm, ""), go) : [];
    if (lines.length) return {tool: "go vet", lines};
  }
  return undefined;
}
