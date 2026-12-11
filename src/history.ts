// Alt+R: what you asked before in this folder, in this session and the earlier ones, to ask it again.
import {readFileSync} from "node:fs";

/** The user's own prompts from these session files (newest file first), newest first and each only once. */
export function pastPrompts(files: string[], skip: (text: string) => boolean, limit = 300): string[] {
  const seen = new Set<string>();
  const found: string[] = [];
  for (const file of files) {
    let lines: string[];
    try {
      lines = readFileSync(file, "utf8").split("\n");
    } catch {
      continue;
    }
    const mine: string[] = [];
    for (const line of lines) {
      let entry: {type?: string; message?: {role?: string; content?: unknown}};
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry?.type !== "message" || entry.message?.role !== "user") continue;
      const content = entry.message.content;
      const text = (typeof content === "string" ? content : Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => part.text).join("\n") : "").trim();
      if (text && !skip(text)) mine.push(text);
    }
    for (const text of mine.reverse()) {
      if (seen.has(text)) continue;
      seen.add(text);
      found.push(text);
      if (found.length >= limit) return found;
    }
  }
  return found;
}
