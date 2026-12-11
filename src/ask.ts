// The "ask_user" tool: the model asks the user up to four questions at once, each with options picked from the
// keyboard, instead of guessing. The plan mode interview (see extension.ts) runs on it.
import type {ExtensionAPI, ExtensionContext, Theme} from "@earendil-works/pi-coding-agent";
import {Input, matchesKey, replaceControlCharacters, truncateToWidth, visibleWidth, wrapTextWithAnsi} from "@earendil-works/pi-tui";
import {t} from "./i18n.ts";

const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;
const NO_UI = "No one can answer questions in this run. Make the most reasonable choice yourself, go on, and say in your final answer which choice you made and why.";
const DISMISSED = "The user closed the questions without answering. Do not guess and do not ask again: stop here and say in one or two sentences what you need from them to go on.";

/** Model text made safe to draw: terminal control sequences (an OSC 52 clipboard write, cursor moves) become spaces. */
export const oneLine = (text: unknown): string => replaceControlCharacters(String(text ?? "")).replace(/\s+/g, " ").trim();

export type Option = {label: string; description: string};
export type Question = {question: string; header: string; options: Option[]; multi: boolean};

/** What the model sent, made safe to show: one line each, no empties or repeated labels, within the limits. */
export function cleanQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, i): Question => {
      const seen = new Set<string>();
      const options = (Array.isArray(item?.options) ? item.options : [])
        .map((option: unknown): Option => {
          const o = option as {label?: unknown; description?: unknown} | string;
          return typeof o === "object" && o ? {label: oneLine(o.label).slice(0, 80), description: oneLine(o.description).slice(0, 160)} : {label: oneLine(o).slice(0, 80), description: ""};
        })
        .filter((option: Option) => option.label && !seen.has(option.label) && seen.add(option.label))
        .slice(0, MAX_OPTIONS);
      return {question: oneLine(item?.question).slice(0, 500), header: oneLine(item?.header).slice(0, 16) || `${t("askQuestion")} ${i + 1}`, options, multi: item?.multiSelect === true && options.length > 0};
    })
    .filter((question) => question.question)
    .slice(0, MAX_QUESTIONS);
}

/**
 * The questionnaire, without drawing: one tab per question (plus a last one to send when there are several), a
 * cursor over the options and the own-answer row, and what is picked. `key` takes a named key or typed text.
 */
export class Questionnaire {
  tab = 0;
  readonly cursor: number[];
  readonly picked: Set<number>[];
  readonly own: string[];
  readonly questions: Question[];
  constructor(questions: Question[]) {
    this.questions = questions;
    this.cursor = questions.map(() => 0);
    this.picked = questions.map(() => new Set());
    this.own = questions.map(() => "");
  }
  /** The tab that only sends, after the questions; a single question sends on its answer instead. */
  get sendTab(): number | undefined {
    return this.questions.length > 1 ? this.questions.length : undefined;
  }
  /** The row of the own answer, after the options. */
  ownRow(q: number): number {
    return this.questions[q].options.length;
  }
  answer(q: number): string | undefined {
    const question = this.questions[q];
    const parts = [...this.picked[q]].sort((a, b) => a - b).map((i) => question.options[i].label);
    if (this.own[q].trim()) parts.push(this.own[q].trim());
    return parts.length ? parts.join(", ") : undefined;
  }
  answers(): (string | undefined)[] {
    return this.questions.map((_, q) => this.answer(q));
  }
  /** Moves to the next tab, or says the questionnaire is done when there is nowhere further to go. */
  private next(): "send" | undefined {
    if (this.sendTab === undefined) return "send";
    this.tab = Math.min(this.tab + 1, this.sendTab);
    return undefined;
  }
  /** Picks the option at the cursor: a single choice moves on, a multiple one toggles. */
  private pick(q: number, row: number): "send" | undefined {
    const question = this.questions[q];
    if (question.multi) {
      if (!this.picked[q].delete(row)) this.picked[q].add(row);
      return undefined;
    }
    this.picked[q] = new Set([row]);
    this.own[q] = "";
    return this.next();
  }
  key(key: "up" | "down" | "left" | "right" | "enter" | "space" | {digit: number}): "send" | undefined {
    const q = this.tab;
    if (key === "left") return void (this.tab = Math.max(this.tab - 1, 0));
    if (key === "right") return void (this.tab = Math.min(this.tab + 1, this.sendTab ?? 0));
    if (q === this.sendTab) return key === "enter" ? "send" : undefined;
    const rows = this.ownRow(q) + 1;
    if (key === "up") return void (this.cursor[q] = (this.cursor[q] + rows - 1) % rows);
    if (key === "down") return void (this.cursor[q] = (this.cursor[q] + 1) % rows);
    if (typeof key === "object") {
      if (key.digit < 1 || key.digit > this.ownRow(q)) return undefined;
      this.cursor[q] = key.digit - 1;
      return this.pick(q, key.digit - 1);
    }
    const row = this.cursor[q];
    if (row === this.ownRow(q)) {
      // The own answer: Enter takes what was typed; for a single choice it replaces the picked option.
      if (key !== "enter") return undefined;
      if (this.questions[q].multi) return this.next();
      if (!this.own[q].trim()) return undefined;
      this.picked[q].clear();
      return this.next();
    }
    // In a multiple choice Space and the digits tick, Enter is done with the question; in a single one Enter picks.
    if (this.questions[q].multi) return key === "space" ? this.pick(q, row) : this.next();
    return key === "space" ? undefined : this.pick(q, row);
  }
}

type Waiting = <T>(ctx: ExtensionContext, question: Promise<T>) => Promise<T>;

/** Shows the questionnaire and resolves with the answers, or undefined when the user closed it (Esc). */
function showQuestionnaire(ctx: ExtensionContext, questions: Question[], signal: AbortSignal | undefined): Promise<(string | undefined)[] | undefined> & {shown: () => boolean} {
  let shown = false;
  const result = ctx.ui.custom<(string | undefined)[] | undefined>((tui, theme: Theme, keys, done) => {
    shown = true;
    const form = new Questionnaire(questions);
    const input = new Input();
    const finish = (answers: (string | undefined)[] | undefined) => {
      signal?.removeEventListener("abort", abort);
      done(answers);
    };
    const abort = () => finish(undefined);
    signal?.addEventListener("abort", abort);
    // The input edits the own answer of whichever question is shown.
    const sync = () => {
      const onOwn = form.tab !== form.sendTab && form.cursor[form.tab] === form.ownRow(form.tab);
      input.focused = onOwn;
      // setValue puts the cursor at the end: only on a change of question, so the arrows work inside the text.
      if (form.tab !== form.sendTab && input.getValue() !== form.own[form.tab]) input.setValue(form.own[form.tab]);
    };
    sync();
    const optionLines = (q: number, width: number): string[] => {
      const question = questions[q];
      const lines: string[] = [];
      question.options.forEach((option, i) => {
        const here = form.cursor[q] === i;
        const mark = question.multi ? (form.picked[q].has(i) ? "[x] " : "[ ] ") : form.picked[q].has(i) ? "● " : "";
        lines.push(`${here ? theme.fg("accent", "›") : " "} ${theme.fg(here ? "accent" : "text", `${mark}${i + 1}. ${option.label}`)}`);
        if (option.description) lines.push(...wrapTextWithAnsi(theme.fg("dim", option.description), Math.max(width - 6, 10)).map((line) => `      ${line}`));
      });
      const here = form.cursor[q] === form.ownRow(q);
      const label = `${question.options.length + 1}. ${t("askOwn")}: `;
      const typed = here ? input.render(Math.max(width - label.length - 4, 10))[0] ?? "" : theme.fg(form.own[q] ? "text" : "dim", form.own[q] || "…");
      lines.push(`${here ? theme.fg("accent", "›") : " "} ${theme.fg(here ? "accent" : "muted", label)}${typed}`);
      return lines;
    };
    return {
      render: (width: number) => {
        const lines: string[] = [];
        if (form.sendTab !== undefined) {
          const draw = (full: boolean) => {
            const tabs = questions.map((question, q) => `${form.answer(q) ? "✓" : "○"} ${full || q === form.tab ? question.header : q + 1}`);
            tabs.push(full || form.tab === form.sendTab ? `➤ ${t("askSend")}` : "➤");
            return tabs.map((tab, i) => (i === form.tab ? theme.bg("selectedBg", theme.fg("accent", ` ${tab} `)) : theme.fg("muted", ` ${tab} `))).join(" ");
          };
          // On a narrow terminal the other tabs shrink to their numbers, so the current one and "send" stay in sight.
          const full = draw(true);
          lines.push(visibleWidth(full) <= width ? full : draw(false), "");
        }
        if (form.tab === form.sendTab) {
          lines.push(theme.bold(t("askReview")), "");
          questions.forEach((question, q) => lines.push(`${theme.fg("muted", `${question.header}:`)} ${form.answer(q) ? theme.fg("text", form.answer(q)!) : theme.fg("warning", t("askNoAnswer"))}`));
          lines.push("", theme.fg("dim", t("askSendHint")));
        } else {
          const question = questions[form.tab];
          lines.push(...wrapTextWithAnsi(theme.bold(question.question), width), "", ...optionLines(form.tab, width), "");
          lines.push(theme.fg("dim", t(question.multi ? "askHintMulti" : "askHint") + (form.sendTab !== undefined ? t("askHintTabs") : "")));
        }
        return lines.map((line) => truncateToWidth(line, width));
      },
      handleInput: (data: string) => {
        const q = form.tab;
        const onOwn = q !== form.sendTab && form.cursor[q] === form.ownRow(q);
        let outcome: "send" | undefined;
        if (keys.matches(data, "tui.select.cancel")) return finish(undefined);
        if (keys.matches(data, "tui.select.up")) form.key("up");
        else if (keys.matches(data, "tui.select.down")) form.key("down");
        else if (matchesKey(data, "tab") || (!onOwn && matchesKey(data, "right"))) form.key("right");
        else if (matchesKey(data, "shift+tab") || (!onOwn && matchesKey(data, "left"))) form.key("left");
        else if (keys.matches(data, "tui.select.confirm")) outcome = form.key("enter");
        else if (!onOwn && data === " ") form.key("space");
        else if (!onOwn && /^[1-9]$/.test(data)) outcome = form.key({digit: Number(data)});
        else if (onOwn) {
          input.handleInput(data);
          form.own[q] = input.getValue();
          // Typing an own answer to a single choice takes the place of a picked option.
          if (form.own[q].trim() && !questions[q].multi) form.picked[q].clear();
        }
        if (outcome === "send") return finish(form.answers());
        sync();
        tui.requestRender();
      },
      invalidate: () => input.invalidate(),
    };
  });
  return Object.assign(result, {shown: () => shown});
}

export function registerAsk(pi: ExtensionAPI, waiting: Waiting): void {
  // A subagent has no one to ask; its parent decides.
  if (process.env.SACREDGPT_SUBAGENT) return;
  pi.registerTool({
    name: "ask_user",
    label: "Questions",
    description:
      "Ask the user questions when you cannot go on well without their decision: a choice between approaches with real trade-offs, a fact only they know, or a request that can be read two ways. " +
      `Ask up to ${MAX_QUESTIONS} independent questions in one call; the user answers them from the keyboard. ` +
      "For a choice give 2 to 4 options, each a short label and a one-line description of what it means; put your recommended option first and end its label with \"(recommended)\". " +
      "Set multiSelect when several options can be picked together. The user can always type their own answer instead. " +
      "Do not ask what you can find out by reading the code or running a read-only command, and do not ask for permission to run a tool: that is asked separately.",
    promptSnippet: "Ask the user up to four questions with options picked from the keyboard, when decisions are theirs to make",
    parameters: {
      type: "object",
      properties: {
        questions: {
          type: "array",
          minItems: 1,
          maxItems: MAX_QUESTIONS,
          items: {
            type: "object",
            properties: {
              question: {type: "string", description: "The question, short and self-contained, in the language the user writes in"},
              header: {type: "string", description: "A tab label of one to three words, at most 16 characters"},
              options: {
                type: "array",
                maxItems: MAX_OPTIONS,
                items: {type: "object", properties: {label: {type: "string"}, description: {type: "string"}}, required: ["label"]},
                description: "Answers to pick from, recommended first; leave out for a free-text answer",
              },
              multiSelect: {type: "boolean", description: "True when several options can be picked together"},
            },
            required: ["question"],
          },
        },
      },
      required: ["questions"],
    },
    execute: async (_id, params: {questions?: unknown}, signal, _update, ctx) => {
      const reply = (text: string, answers?: {header: string; answer?: string}[]) => ({content: [{type: "text" as const, text}], details: {answers}});
      if (!ctx.hasUI) return reply(NO_UI);
      const questions = cleanQuestions(params.questions);
      if (!questions.length) return reply("No question was given: each needs a question text.");
      const shown = showQuestionnaire(ctx, questions, signal);
      let answers = await waiting(ctx, shown);
      // A client that cannot draw our own component (RPC) still has plain dialogs: one question after another.
      if (!shown.shown() && !signal?.aborted) {
        answers = [];
        for (const question of questions) {
          const own = t("askOwn");
          let answer = question.options.length ? await waiting(ctx, ctx.ui.select(question.question, [...question.options.map((o) => o.label), own], {signal})) : own;
          if (answer === own) answer = (await waiting(ctx, ctx.ui.input(question.question, undefined, {signal})))?.trim() || undefined;
          answers.push(answer);
        }
      }
      if (!answers?.some(Boolean)) return reply(DISMISSED);
      const rows = questions.map((question, q) => ({header: question.header, answer: answers![q]}));
      const text = questions.map((question, q) => `- ${question.question}\n  → ${answers![q] ?? "(no answer: decide yourself and say what you chose)"}`).join("\n");
      return reply(`The user answered:\n${text}`, rows);
    },
    // Cut by display cells: a CJK character or an emoji takes two, and pi-tui stops the screen on a line that is too wide.
    renderCall: (args: {questions?: unknown}, theme) => ({
      render: (width: number) => {
        const headers = Array.isArray(args.questions) ? args.questions.map((q: {header?: unknown; question?: unknown}) => oneLine(q?.header) || oneLine(q?.question)) : [];
        return [truncateToWidth(theme.fg("toolTitle", theme.bold(`${t("askTitle")} `)) + theme.fg("muted", headers.join(" · ")), width)];
      },
      invalidate() {},
    }),
    renderResult: (result, _options, theme) => {
      const rows = (result.details as {answers?: {header: string; answer?: string}[]} | undefined)?.answers;
      return {
        render: (width: number) =>
          rows
            ? rows.map((row) => truncateToWidth(`  ${theme.fg("muted", `${oneLine(row.header)}:`)} ${row.answer ? theme.fg("accent", oneLine(row.answer)) : theme.fg("dim", t("askNoAnswer"))}`, width))
            : [truncateToWidth(`  ${theme.fg("dim", t("askNoAnswer"))}`, width)],
        invalidate() {},
      };
    },
  });
}
