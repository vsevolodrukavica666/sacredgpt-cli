// /undo: a snapshot of the working folder before every request, so the files can go back to any of them.
// The snapshots live in a git repository of our own under ~/.sacredgpt, pointed at the folder as its work
// tree: it catches changes made by shell commands too, works in folders that are not git repositories and
// never touches the project's own .git. The project's .gitignore files still apply.
import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync, lstatSync, mkdirSync, realpathSync, rmSync, statSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, isAbsolute, join, parse, relative, resolve} from "node:path";

export type Snapshot = {tree: string; label: string; at: number};
export type Change = {status: "M" | "A" | "D"; path: string};

// The user's own git setup must not change what a snapshot holds or how it comes back.
const CONFIG = [
  "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "-c", "core.longpaths=true",
  "-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false",
];

function git(dir: string, cwd: string, args: string[], input?: string, timeout = 30_000): Promise<string> {
  return new Promise((done, fail) => {
    const child = spawn("git", [...CONFIG, `--git-dir=${dir}`, `--work-tree=${cwd}`, ...args], {cwd, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], timeout});
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err = (err + chunk).slice(-2000)));
    child.on("error", fail);
    // git may exit before it reads its input (EPIPE); its exit code below says how it went.
    child.stdin.on("error", () => {});
    child.on("close", (code) => (code === 0 ? done(out) : fail(new Error(err.trim() || `git exited with ${code}`))));
    child.stdin.end(input ?? "");
  });
}

/** Snapshots of folders, kept under `home`. One instance per process; the list of snapshots is per session. */
export function createRewind(home: string) {
  const snapshots: Snapshot[] = [];
  let off: string | undefined;
  const repo = (cwd: string) => join(home, createHash("sha1").update(process.platform === "win32" ? resolve(cwd).toLowerCase() : resolve(cwd)).digest("hex").slice(0, 16));

  async function tree(cwd: string): Promise<string> {
    const dir = repo(cwd);
    if (!existsSync(join(dir, "HEAD"))) {
      mkdirSync(dir, {recursive: true});
      await git(dir, cwd, ["init", "--quiet"]);
      // Trees nobody points at are dropped a day after they were last written.
      await git(dir, cwd, ["config", "gc.pruneExpire", "1.day.ago"]);
      // git learns the case rules from the folder it lives in, which is not the project's (WSL on /mnt/c, for one).
      const flipped = join(dirname(cwd), basename(cwd).replace(/\p{L}/gu, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())));
      if (flipped !== cwd && existsSync(flipped)) await git(dir, cwd, ["config", "core.ignorecase", "true"]);
      writeFileSync(join(dir, "info", "exclude"), "node_modules/\n.venv/\n__pycache__/\n");
    }
    // A lock left by a git that was killed (a timeout on a huge folder) would stop every later snapshot.
    const lock = join(dir, "index.lock");
    if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 60_000) rmSync(lock, {force: true});
    for (let attempt = 0; ; attempt++) {
      try {
        await git(dir, cwd, ["add", "--all", "--ignore-errors", "--", "."]);
        break;
      } catch (error) {
        // Another sacredgpt in the same folder holds the lock for a moment: wait and try once more.
        if (error instanceof Error && /index\.lock/.test(error.message) && attempt === 0) {
          await new Promise((done) => setTimeout(done, 500));
          continue;
        }
        // Files that could not be read (locked, no access) are left out; anything else is a real failure.
        if (!(error instanceof Error && /unable to (index|stat)|failed to insert|Permission denied/i.test(error.message))) throw error;
        break;
      }
    }
    return (await git(dir, cwd, ["write-tree"])).trim();
  }

  /** Whether a path of the snapshot really lies inside the folder: no link or junction on the way leads out of it. */
  function inside(where: string, root: string, path: string): boolean {
    const target = resolve(where, path);
    const rel = relative(where, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return false;
    let dir = dirname(target);
    while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
    const out = relative(root, realpathSync.native(dir));
    return !out.startsWith("..") && !isAbsolute(out);
  }

  return {
    snapshots,
    /** Why there are no snapshots, if they are off. */
    get off() {
      return off;
    },
    /** Takes a snapshot unless the folder is the same as at the last one. Returns whether the folder is covered. */
    async take(cwd: string, label: string): Promise<boolean> {
      if (off) return false;
      const where = resolve(cwd);
      // A home folder or a drive root is too big to copy before every request.
      if (where === resolve(homedir()) || where === parse(where).root) {
        off = "folder";
        return false;
      }
      try {
        const id = await tree(where);
        if (snapshots.at(-1)?.tree !== id) {
          snapshots.push({tree: id, label: label.replace(/\s+/g, " ").trim().slice(0, 60), at: Date.now()});
          if (snapshots.length > 30) snapshots.shift();
        }
        return true;
      } catch (error) {
        // Without git there will never be snapshots; any other failure skips this one only.
        if (error instanceof Error && /ENOENT/.test(error.message)) off = "git";
        return false;
      }
    },
    /** What differs between the snapshot and the folder now. */
    async changes(cwd: string, snapshot: Snapshot): Promise<Change[]> {
      const where = resolve(cwd);
      const now = await tree(where);
      const out = await git(repo(where), where, ["diff-tree", "-r", "--no-renames", "--name-status", "-z", snapshot.tree, now]);
      const parts = out.split("\0").filter(Boolean);
      const list: Change[] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) list.push({status: parts[i][0] as Change["status"], path: parts[i + 1]});
      return list;
    },
    /** The folder's changes since the snapshot as a patch, as git shows it. */
    async patch(cwd: string, snapshot: Snapshot): Promise<string> {
      const where = resolve(cwd);
      const now = await tree(where);
      // shortcut: the whole patch is held in memory; a regenerated multi-megabyte file makes it big, cap the output if that bites.
      return git(repo(where), where, ["diff-tree", "-p", "--no-renames", "--no-color", "--no-ext-diff", snapshot.tree, now]);
    },
    /**
     * Puts the folder back as it was in the snapshot: changed and deleted files come back, new ones go.
     * Returns the paths it left alone on purpose: outside the folder for real, not a plain file, or older than
     * the snapshot (a file that was there already and only hidden from it, by a .gitignore that is gone, say).
     */
    async restore(cwd: string, snapshot: Snapshot, changes: Change[]): Promise<string[]> {
      const where = resolve(cwd);
      const root = realpathSync.native(where);
      const kept: string[] = [];
      const back: string[] = [];
      for (const change of changes) if (change.status !== "A") (inside(where, root, change.path) ? back : kept).push(change.path);
      if (back.length) await git(repo(where), where, ["checkout", snapshot.tree, "--pathspec-from-file=-", "--pathspec-file-nul"], back.join("\0") + "\0");
      for (const change of changes) {
        if (change.status !== "A") continue;
        const target = resolve(where, change.path);
        try {
          const stat = lstatSync(target);
          // Two seconds of slack for file systems that keep coarse times.
          if (!inside(where, root, change.path) || !(stat.isFile() || stat.isSymbolicLink()) || stat.mtimeMs < snapshot.at - 2000) {
            kept.push(change.path);
            continue;
          }
          // shortcut: empty folders left behind by removed files stay; clean them up if anyone minds.
          rmSync(target, {force: true});
        } catch {
          kept.push(change.path);
        }
      }
      return kept;
    },
    /** Lets git drop old snapshots now and then. */
    tidy(cwd: string): void {
      const dir = repo(cwd);
      if (existsSync(join(dir, "HEAD"))) git(dir, resolve(cwd), ["gc", "--auto", "--quiet"], undefined, 120_000).catch(() => undefined);
    },
  };
}
