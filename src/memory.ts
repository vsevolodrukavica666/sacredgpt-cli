// /remember: a note the user wants every later session to know, kept in the project's instructions file.
import {appendFileSync, existsSync, readFileSync, statSync} from "node:fs";
import {join} from "node:path";

// The files pi reads instructions from, in its order: it reads only the first one a folder has.
const CANDIDATES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

/** Appends the note as a list item to the file pi reads in this folder (AGENTS.md when there is none) and returns its path. */
export function rememberNote(dir: string, note: string): string {
  const path = CANDIDATES.map((name) => join(dir, name)).find((file) => existsSync(file) && statSync(file).isFile()) ?? join(dir, "AGENTS.md");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  // A note after a list item continues that list; after anything else it starts a paragraph of its own.
  const inList = /^\s*[-*] /.test(text.trimEnd().split("\n").at(-1) ?? "");
  const gap = !text ? "" : text.endsWith("\n\n") ? "" : text.endsWith("\n") ? (inList ? "" : "\n") : inList ? "\n" : "\n\n";
  appendFileSync(path, `${gap}- ${note.replace(/\s*\n\s*/g, " ").trim()}\n`);
  return path;
}
