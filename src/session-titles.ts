// Session topics stay local. Neither old transcripts nor a second inference request go to the gateway.
import {closeSync, openSync, readSync} from "node:fs";
import {basename} from "node:path";
import type {SessionInfo, SessionManager} from "@earendil-works/pi-coding-agent";
import {stripTerminalSequences, truncateToWidth, visibleWidth} from "@earendil-works/pi-tui";
import {t, time} from "./i18n.ts";

// Window titles are OSC payloads, including manual names and folder names.
function plain(text: string): string {
  return stripTerminalSequences(text).replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
}

function compact(text: string): string {
  const clean = text.replace(/^[\s#>*\-–—:;,.!?]+|[\s:;,.!?…]+$/gu, "").trim()
    .replace(/\s+(?:в|и|на|для|с|по|of|for|to|the|and|in)$/iu, "");
  const head = Array.from(clean)[0];
  if (!head) return "";
  const line = head.toLocaleUpperCase() + clean.slice(head.length);
  if (visibleWidth(line) <= 46) return line;
  const clipped = truncateToWidth(line, 45, "");
  const whole = clipped.replace(/\s+\S*$/, "").replace(/\s+(?:в|и|на|для|с|по|of|for|to|the|and|in)$/iu, "");
  return visibleWidth(whole) >= 26 ? whole + "…" : clipped + "…";
}

const filler = /^(?:(?:привет(?:ик)?|здравствуй(?:те)?|слушай|смотри|короче|пожалуйста|давай(?:те)?|можешь|можете|мне нужно|мне надо|нужно|надо|помоги(?: мне)?|хочу|ок(?:ей)?|hey|hello|hi|please|can you|could you|help me|i need (?:you )?to|let['’]s)(?:[\s,.:;!—-]+|$))+/iu;
const vague = /^(?:yes|no|ok|thanks|continue|go ahead|go on|keep going|test|да|нет|дальше|продолжай|делай|сделай|спасибо|хорошо|погоди|проверь|как дела|тест|(?:изучи|посмотри|проверь) (?:весь |этот )?(?:код|проект|репозиторий|файл)|что (?:это|там)|что скажешь)$/iu;

// Keep the subject near the start of a narrow tab, without the conversational lead-in.
const actions: Record<string, string> = {
  почини: "Починить", исправь: "Исправить", исправим: "Исправить", поправь: "Исправить",
  настрой: "Настроить", подними: "Запустить", проверь: "Проверить", найди: "Найти",
  добавь: "Добавить", добавим: "Добавить", обнови: "Обновить", удали: "Удалить", установи: "Установить",
};

function taskPhrase(text: string): string | undefined {
  for (const part of text.split(/[.!?;]\s+|,\s+(?:а теперь|потом|затем|then)\s+/iu)) {
    const request = part.trim().replace(filler, "");
    if (vague.test(request)) continue;
    const task = request.replace(/^(?:изучи|посмотри|проверь)\s+.*?проект.*?(?:и давай|затем|а потом)\s+/iu, "")
      .replace(/^(?:сделай(?:те)? (?:мне |нам )?|please )/iu, "")
      .replace(/^(?:мне |нам )?(?:бы |быстро )?(?:нужно |надо )?(?:сделать |сделай )?(?:так,? )?(?:чтобы |чтоб )/iu, "")
      .split(/,\s+(?:чтобы|чтоб|а то|so that)\s+|\s+(?:себе )?и (?:настрой|запусти|проверь|потом|затем)\s+/iu)[0]
      .replace(/^(\p{L}+)\s+(?:(?:мне|нам)\s+)?/u, (start, verb: string) => {
        const key = verb.toLowerCase();
        return Object.hasOwn(actions, key) ? actions[key] + " " : start;
      });
    const topic = compact(task);
    if (topic && !vague.test(topic) && /[\p{L}\p{N}]{2}/u.test(topic)) return topic;
  }
}

/** The first concrete task, skipping greetings, pasted scaffolding and follow-up acknowledgements. */
export function promptTopic(prompt: string): string | undefined {
  if (prompt.startsWith("Write AGENTS.md at the root of this project:")) return t("sessionInit");
  if (prompt.startsWith("Review the changes below as a careful senior reviewer.")) return t("sessionReview");
  if (prompt.startsWith("Commit the current changes of this git repository.")) return t("sessionCommit");
  const source = prompt.slice(0, 4096)
    .replace(/~~~[\s\S]*?~~~|```[\s\S]*?(?:```|$)/g, " ")
    .replace(/^\s*(?:<[^>]+>|\[Image #\d+\]|> .*|#{1,4} (?:AGENTS\.md|Environment context).*)\s*$/gim, "");
  for (const raw of source.split(/\r?\n/)) {
    const line = plain(raw);
    if (!line || /^(?:[\[{$]["'{]|(?:PS )?[A-Z]:\\.*>\s|at |Traceback |-----BEGIN |\(no messages\))/i.test(line)) continue;
    const query = line.match(/\b(?:query|search for)\s+["'“«](.+?)["'”»]/i);
    const files: string[] = [];
    let text = (query?.[1] ?? line)
      .replace(/(?:https?|ftp):\/\/\S+|\S+@\S+\.\S+/gi, " ")
      .replace(/["'](?:[A-Za-z]:[\\/]|\/)[^"']+["']|(?:^|\s)(?:[A-Za-z]:[\\/]|\/|~\/)(?:[^\s\\/]+[\\/])+[^\s]*/g, match => {
        const file = match.trim().replace(/["']$/g, "").split(/[\\/]/).at(-1);
        if (file && /\.[\w]{1,6}$/.test(file) && !file.startsWith(".")) files.push(file);
        return " ";
      })
      .replace(/(?:\b(?:password|passphrase|api[ _-]?key|token|secret|authorization)|пароль|токен|ключ)\s*[:=]\s*.+|\bbearer\s+\S+|\b[\w.-]+=\S+|(?:sk[-_]|sg_|npm_|gh[pousr]_)\S+|[\w-]{25,}|\d{7,}/gi, " ")
      .replace(/[`*~()[\]{}"«»]/g, " ").replace(/\s+/g, " ").trim();
    if (files.length && (!text || vague.test(compact(text)))) text = [text, files[0]].filter(Boolean).join(" ");
    const topic = taskPhrase(text);
    if (topic) return topic;
  }
}

type Entry = {type: string; message?: {role: string; content?: unknown}};
function conversationTopic(entries: Iterable<Entry>): string | undefined {
  for (const entry of entries) {
    if (entry?.type !== "message" || entry.message?.role !== "user") continue;
    const content = entry.message.content;
    const text = typeof content === "string" ? content : Array.isArray(content)
      ? content.filter(p => p?.type === "text" && typeof p.text === "string").map(p => p.text).join("\n") : "";
    const topic = promptTopic(text);
    if (topic) return topic;
  }
}

// pi's index only retains the first user message separately. For greeting-first older chats,
// look ahead in a bounded prefix rather than reading a whole large JSONL session again.
function afterGreeting(file: string): string | undefined {
  let fd;
  try {
    fd = openSync(file, "r");
    const buffer = Buffer.alloc(96 * 1024);
    const bytes = readSync(fd, buffer, 0, buffer.length, 0);
    const lines = buffer.toString("utf8", 0, bytes).split("\n");
    if (bytes === buffer.length) lines.pop();
    for (const line of lines) {
      if (!line.includes('"user"')) continue;
      try {
        const topic = conversationTopic([JSON.parse(line)]);
        if (topic) return topic;
      } catch {}
    }
  } catch {
    // Removed while the picker was loading.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function sessionLabels() {
  const labels = new WeakMap<SessionInfo, string>();
  return (sessions: SessionInfo[]): SessionInfo[] => {
    const topics = sessions.map(session => {
      if (session.name) return session.name;
      const topic = labels.get(session) ?? promptTopic(session.firstMessage) ?? afterGreeting(session.path) ?? t("sessionUntitled");
      labels.set(session, topic);
      return topic;
    });
    const counts = new Map<string, number>();
    for (const topic of topics) counts.set(topic, (counts.get(topic) ?? 0) + 1);
    return sessions.map((session, i) => {
      const topic = topics[i];
      const repeated = counts.get(topic)! > 1;
      const label = repeated && Number.isFinite(session.created.getTime()) ? topic + " · " + time(session.created) : topic;
      if (session.name) return repeated ? {...session, name: label} : session;
      return {...session, firstMessage: label, allMessagesText: label + " " + session.allMessagesText};
    });
  };
}

type Session = Pick<SessionManager, "getSessionId" | "getSessionName" | "getEntries" | "getCwd">;
const previews = new WeakMap<Session, {id: string; topic?: string}>();

export function currentTopic(session: Session): string | undefined {
  const named = session.getSessionName();
  if (named) return named;
  const id = session.getSessionId();
  const saved = previews.get(session);
  if (saved?.id === id) return saved.topic;
  const topic = conversationTopic(session.getEntries());
  previews.set(session, {id, topic});
  return topic;
}

export function tabTitle(session: Session, frame = ""): string {
  const name = plain(currentTopic(session) ?? "");
  const folder = plain(basename(session.getCwd()));
  return (frame ? frame + " " : "") + [name || t("sessionUntitled"), folder, "SacredGPT"].filter(Boolean).join(" · ");
}
