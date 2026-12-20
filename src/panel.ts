// The side panel: how the context is spent, the model's plan, what is left of the quota, the session's
// totals and the subagents at work. Only drawing lives here: the extension collects the numbers and brand.ts makes
// the transcript give up the columns on the right.
import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth, wrapTextWithAnsi} from "@earendil-works/pi-tui";
import {t} from "./i18n.ts";
import {bar, dark, fit, PALETTE, percent, type Seg, short, type Tone} from "./look.ts";
import {TODO_MARK, type Todo} from "./todo.ts";

export const PANEL_WIDTH = 30;
/** In a narrower terminal the transcript needs the columns more than the panel does. */
export const PANEL_MIN_COLUMNS = 92;
const INNER = PANEL_WIDTH - 2;

export type PanelState = {
  model: string;
  /** Tokens in the context by what put them there. */
  context?: {window: number; system: number; you: number; answers: number; tools: number};
  /** Percent of the window at which pi compacts the context on its own. */
  compactAt?: number;
  quota?: {bars: [string, number][]; resets: string};
  session: {answers: number; input: number; output: number};
  agents: {title: string; status: "queued" | "running" | "done" | "failed" | "cancelled"; activity: string}[];
  activity?: string;
  todos?: Todo[];
  /** Files the agent changed in this session, newest last. */
  files?: {path: string; added: number; removed: number}[];
  /** Background processes still running. */
  background?: {id: number; command: string}[];
};

/** Rough size of a message in tokens: four characters a token, an image at a flat 1200. */
export function estimate(content: unknown): number {
  if (typeof content === "string") return Math.ceil(content.length / 4);
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum: number, part) => sum + (part?.type === "image" ? 1200 : Math.ceil(JSON.stringify(part).length / 4)), 0);
}

/** A tool call cut to `room`: the tool and the end of its argument, where a path says the most. */
export function tail(text: string, room: number): string {
  if (text.length <= room) return text;
  const tool = text.split(" ", 1)[0];
  return `${tool} …${text.slice(-(room - tool.length - 2))}`;
}

/** How many of `cells` each part of the context takes, in the given order; the rest of the row is free space. */
export function shares(parts: number[], window: number, cells: number): number[] {
  let spent = 0;
  let drawn = 0;
  const out = parts.map((part) => {
    spent += part;
    const end = Math.min(cells, Math.round((spent / window) * cells));
    const mine = end - drawn;
    drawn = end;
    return mine;
  });
  // A context that is in use but too small for a single cell still shows as one.
  if (drawn === 0 && spent > 0) out[parts.indexOf(Math.max(...parts))] = 1;
  return out;
}

/** The panel as lines exactly PANEL_WIDTH wide, at most `rows` of them. */
export function panelLines(state: PanelState, theme: Theme, paint: Tone, rows: number): string[] {
  const dim = (text: string) => theme.fg("dim", text);
  const muted = (text: string) => theme.fg("muted", text);
  const rule = (text: string) => theme.fg("borderMuted", text);
  // On a dark ground the panel is a surface of its own; a light one keeps the plain column behind a rule.
  const surface = dark(theme);
  const fill = (line: string) => theme.style(line, {bg: PALETTE.panel});
  const title = (text: string) => paint(0.85, text);
  /** A card's title; on the surface it gets a gold tick in front. */
  const head = (text: string) => (surface ? `▍${text}` : text);
  const plain = (text: string) => text;
  const cards: Record<string, string[]> = {};
  let card: string[] = [];
  const begin = (name: string, gap = true) => {
    card = cards[name] = [];
    if (gap) row();
  };
  const row = (...segs: Seg[]) => {
    const text = fit(INNER, segs);
    const line = text + " ".repeat(Math.max(0, INNER - visibleWidth(text)));
    card.push(surface ? fill(` ${line} `) : rule("│ ") + line);
  };
  /** Label on the left, value against the right edge. */
  const pair = (left: Seg, right: Seg) => row(left, [plain, " ".repeat(Math.max(1, INNER - visibleWidth(left[1]) - visibleWidth(right[1])))], right);

  const plan = state.todos ?? [];
  if (state.activity) {
    begin("now", false);
    const label = head(t("nowTitle"));
    if (rows <= (plan.length ? 3 : 1)) row([title, `${label} `], [muted, state.activity]);
    else {
      row([title, label]);
      row([muted, state.activity]);
    }
  }

  const hasWork = Boolean(state.activity) || plan.length > 0;
  const c = state.context;
  if (c) {
    const parts: [string, number, Seg[0]][] = [
      [t("ctxSystem"), c.system, (text) => paint(0.3, text)],
      [t("ctxYou"), c.you, (text) => theme.fg("mdLink", text)],
      [t("ctxAnswers"), c.answers, (text) => paint(0.6, text)],
      [t("ctxTools"), c.tools, (text) => paint(1, text)],
    ];
    const used = parts.reduce((sum, [, tokens]) => sum + tokens, 0);
    begin("context", hasWork);
    pair([title, head(t("ctxTitle"))], [muted, percent((used / c.window) * 100)]);
    const cells = shares(parts.map(([, tokens]) => tokens), c.window, INNER);
    row(...parts.map(([, , colour], i): Seg => [colour, "━".repeat(cells[i])]), [rule, "━".repeat(INNER - cells.reduce((a, b) => a + b, 0))]);
    row([dim, t("ctxOf", short(used), short(c.window))]);
    begin("legend", false);
    for (const [label, tokens, colour] of parts) {
      const value = short(tokens);
      row([colour, "■ "], [muted, label], [plain, " ".repeat(Math.max(1, INNER - 2 - visibleWidth(label) - value.length))], [dim, value]);
    }
    if (state.compactAt) row([dim, t("ctxCompact", state.compactAt)]);
  }

  const files = state.files ?? [];
  if (files.length) {
    begin("files", Boolean(c) || hasWork);
    const total = files.reduce((sum, f) => ({added: sum.added + f.added, removed: sum.removed + f.removed}), {added: 0, removed: 0});
    pair([title, head(t("filesTitle"))], [muted, `${files.length} · +${short(total.added)} −${short(total.removed)}`]);
    for (const file of files.slice(-5).reverse()) {
      const counts = `+${short(file.added)} −${short(file.removed)}`;
      const room = INNER - counts.length - 1;
      // Forward slashes on Windows too. The end of a path says the most: the file's name.
      const path = file.path.replace(/\\/g, "/");
      const name = visibleWidth(path) > room ? `…${[...path].slice(-(room - 1)).join("")}` : path;
      row([muted, name], [plain, " ".repeat(Math.max(1, INNER - visibleWidth(name) - counts.length))], [(text) => theme.fg("toolDiffAdded", text), `+${short(file.added)}`], [plain, " "], [(text) => theme.fg("toolDiffRemoved", text), `−${short(file.removed)}`]);
    }
  }

  begin("quota", Boolean(c) || hasWork || files.length > 0);
  pair([title, head(t("quotaTitle"))], [muted, state.model]);
  if (state.quota) {
    for (const [label, left] of state.quota.bars) {
      const meter = (text: string) => (left <= 20 ? theme.fg("warning", text) : paint(0.6, text));
      row([dim, `${label} `], ...bar(left / 100, INNER - 8, meter, rule, surface && left > 20 ? paint : undefined), [left <= 0 ? (text) => theme.fg("error", text) : dim, `${left}%`.padStart(5)]);
    }
    if (state.quota.resets) row([dim, state.quota.resets]);
  } else row([dim, t("quotaUnknown")]);

  begin("session");
  row([title, head(t("sessionTitle"))]);
  pair([muted, t("sessionAnswers")], [dim, String(state.session.answers)]);
  pair([muted, t("sessionTokens")], [dim, `↑ ${short(state.session.input)}  ↓ ${short(state.session.output)}`]);

  if (state.agents.length) {
    begin("agents");
    row([title, head(t("agentsTitle"))]);
    for (const agent of state.agents.slice(-6)) {
      const mark: Seg =
        agent.status === "running" ? [(text) => paint(1, text), "● "]
        : agent.status === "done" ? [(text) => theme.fg("success", text), "✓ "]
        : agent.status === "failed" ? [(text) => theme.fg("error", text), "✗ "]
        : agent.status === "cancelled" ? [dim, "– "]
        : [dim, "○ "];
      row(mark, [muted, agent.title]);
      if (agent.status === "running" && agent.activity) row([dim, `  ${tail(agent.activity, INNER - 2)}`]);
    }
  }
  const running = state.background ?? [];
  if (running.length) {
    begin("background");
    pair([title, head(t("bgTitle"))], [muted, String(running.length)]);
    for (const job of running.slice(-4)) row([(text) => paint(1, text), "● "], [muted, `#${job.id} `], [dim, job.command.length > INNER - 6 ? `${job.command.slice(0, INNER - 7)}…` : job.command]);
  }
  // Keep the current step in view even when only one task fits.
  const active = plan.findIndex((item) => item.status === "in_progress");
  const current = active >= 0 ? active : Math.max(0, plan.findIndex((item) => item.status === "pending"));
  const count = Math.max(0, Math.min(8, rows - (cards.now?.length ?? 0) - 1));
  const from = Math.max(0, Math.min(current - Math.min(2, count - 1), plan.length - count));
  const steps = plan.slice(from, from + count);
  const planHeight = plan.length ? 1 + steps.length : 0;
  const order = ["now", "plan", "context", "legend", "files", "quota", "session", "agents", "background"];
  const height = () => order.reduce((sum, name) => sum + (cards[name]?.length ?? 0), planHeight);
  for (const name of ["legend", "session", "files", "quota"]) if (height() > rows) delete cards[name];

  if (plan.length) {
    let spare = rows - height();
    const gap = Boolean(state.activity) && spare > 0;
    begin("plan", gap);
    if (gap) spare--;
    pair([title, head(t("planTitle"))], [muted, `${plan.filter((item) => item.status === "done").length}/${plan.length}`]);
    const indent = "  ";
    const room = INNER - indent.length;
    for (const item of steps) {
      const colour: Seg[0] = item.status === "done" ? dim : item.status === "in_progress" ? (text) => paint(1, text) : muted;
      const mark: Seg = [item.status === "done" ? (text) => theme.fg("success", text) : colour, `${TODO_MARK[item.status]} `];
      const [first, second, more] = spare > 0 ? wrapTextWithAnsi(item.text, room) : [item.text];
      row(mark, [colour, first]);
      if (second !== undefined) {
        row([plain, indent], [colour, more === undefined ? second : `${second}…`]);
        spare--;
      }
    }
  }
  const lines = order.flatMap((name) => cards[name] ?? []).slice(0, Math.max(0, rows));
  // The surface runs the whole height of the transcript.
  while (surface && lines.length < rows) lines.push(fill(" ".repeat(PANEL_WIDTH)));
  return lines;
}
