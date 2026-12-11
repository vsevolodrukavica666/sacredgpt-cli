// The "todo" tool: the model keeps its plan in a checklist the user sees in the transcript and the side panel.
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {truncateToWidth} from "@earendil-works/pi-tui";
import {oneLine} from "./ask.ts";
import {t} from "./i18n.ts";

export type Todo = {text: string; status: "pending" | "in_progress" | "done"};

/** The current plan. Other modules (the side panel) read it. */
export const todos: Todo[] = [];
const listeners = new Set<() => void>();
/** Called on every change of the plan. Returns an unsubscribe function. */
export function onTodosChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function setTodos(items: Todo[]): void {
  todos.splice(0, todos.length, ...items);
  listeners.forEach((listener) => listener());
}

const MAX = 12;
export const TODO_MARK = {done: "✓", in_progress: "▸", pending: "○"} as const;

/** What the model sent, made safe to draw: one line per step, a known status, at most MAX steps. */
export function cleanTodos(items: unknown): Todo[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item): Todo => ({
      text: oneLine(item?.text).slice(0, 120),
      status: item?.status === "done" || item?.status === "in_progress" ? item.status : "pending",
    }))
    .filter((item) => item.text)
    .slice(0, MAX);
}

export function registerTodo(pi: ExtensionAPI): void {
  // A subagent has no screen: its plan would be seen by nobody.
  if (process.env.SACREDGPT_SUBAGENT) return;
  pi.registerTool({
    name: "todo",
    label: "Plan",
    description:
      "Show the user your plan as a checklist and keep it current. Use it for any work of three or more steps: send the whole list before you start, " +
      "then send it again each time a step starts or finishes, so exactly one step is in_progress while you work and every step is done at the end. " +
      "Skip it for a single quick action or a plain question. A step is a short imperative phrase of up to about eight words, written in the language the user writes in.",
    promptSnippet: "Keep a checklist of your steps on the user's screen (for work of three or more steps)",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: MAX,
          description: "The whole plan in order; it replaces the previous list.",
          items: {
            type: "object",
            properties: {
              text: {type: "string", description: "The step, a short imperative phrase"},
              status: {type: "string", enum: ["pending", "in_progress", "done"]},
            },
            required: ["text", "status"],
          },
        },
      },
      required: ["items"],
    },
    execute: async (_id, params: {items?: unknown}) => {
      const items = cleanTodos(params.items);
      setTodos(items);
      const done = items.filter((item) => item.status === "done").length;
      return {content: [{type: "text" as const, text: `Plan shown: ${done} of ${items.length} steps done.`}], details: items};
    },
    // Plain components, as in agents.ts: one line per step, cut to the width.
    renderCall: (args: {items?: unknown[]}, theme) => ({render: () => [theme.fg("toolTitle", theme.bold(`${t("todoTitle")} `)) + theme.fg("muted", t("todoSteps", args.items?.length ?? 0))], invalidate() {}}),
    renderResult: (result, _options, theme) => {
      const items = (result.details ?? []) as Todo[];
      return {
        render: (width: number) =>
          items.map((item) => {
            const text = `${TODO_MARK[item.status]} ${item.text}`;
            return truncateToWidth(`  ${theme.fg(item.status === "done" ? "dim" : item.status === "in_progress" ? "accent" : "muted", text)}`, width);
          }),
        invalidate() {},
      };
    },
  });
}
