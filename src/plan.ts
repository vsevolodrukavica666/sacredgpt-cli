// Plan mode: the agent looks at the code, interviews the user with the questionnaire (ask.ts), writes a spec and asks
// for approval with plan_ready. On a yes plan mode ends, the spec's steps become the todo list and the work starts.
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {Markdown, type MarkdownTheme, truncateToWidth, wrapTextWithAnsi} from "@earendil-works/pi-tui";
import {oneLine} from "./ask.ts";
import type {GateState} from "./gate.ts";
import {t} from "./i18n.ts";
import {cleanTodos, setTodos} from "./todo.ts";

/** Added to the system prompt while plan mode is on. */
export const PLAN_PROMPT = [
  "Plan mode is on: you can only read, search, ask the user with ask_user and run shell commands that only read (ls, cat, rg, find, head, tail, wc with plain options; no git, no grep -r, no redirections). Do not try to change files or run anything else.",
  "Work in three steps:",
  "1. Look. Read the code the request touches until you know how things work now. Facts are yours to find: never ask the user what the code, the docs or a read-only command can tell you.",
  "2. Interview. Settle every decision that is the user's to make with ask_user, in rounds. A round asks every open decision whose prerequisites are already settled (up to four in one call, independent of each other), each with 2 to 4 options, your recommendation first and marked (recommended). " +
    "The answers open the next round; go on until no open decision would change what gets built. Decide yourself what you can decide well (names, internal structure) and list it in the spec. Skip the interview when the request leaves nothing to decide.",
  "3. Spec. Call plan_ready with the spec and the steps. The spec is Markdown in the user's language: the goal in one or two sentences, the decisions (the user's answers and yours), what changes file by file, what is deliberately left out, how the result will be checked, and the risks. " +
    "The steps are short imperative phrases in order, as in the todo tool.",
  "If the user asks for changes to the plan, revise it, ask again only about a decision the change opens, and call plan_ready again.",
].join("\n");

type Waiting = <T>(ctx: ExtensionContext, question: Promise<T>) => Promise<T>;

/** A spec from the model, safe to draw: control characters other than line breaks and tabs become spaces. */
const cleanSpec = (spec: unknown): string => String(spec ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ").trim().slice(0, 20_000);

export function registerPlanReady(pi: ExtensionAPI, state: Pick<GateState, "plan" | "allowed" | "bypass">, waiting: Waiting, rerender: () => void): void {
  // A subagent never runs in plan mode and has no one to ask.
  if (process.env.SACREDGPT_SUBAGENT) return;
  // pi's Markdown theme follows the user's theme; pi is imported only after brand.ts has named it, so not at the top.
  let markdownTheme: MarkdownTheme | undefined;
  pi.on("session_start", async () => {
    markdownTheme = (await import("@earendil-works/pi-coding-agent")).getMarkdownTheme();
  });
  pi.registerTool({
    name: "plan_ready",
    label: "Spec",
    description:
      "Only in plan mode: when the interview is done, call this with the spec and the steps to ask the user to approve them. " +
      "If they approve, plan mode is off, the steps become the todo list and you carry them out at once; otherwise you get what they want changed.",
    promptSnippet: "In plan mode, show the spec and its steps and ask the user to approve them",
    parameters: {
      type: "object",
      properties: {
        spec: {type: "string", description: "The spec in Markdown: goal, decisions, changes file by file, left out, how it is checked, risks"},
        steps: {type: "array", maxItems: 12, items: {type: "string"}, description: "The steps of the work in order, short imperative phrases"},
      },
      required: ["spec", "steps"],
    },
    execute: async (_id, params: {spec?: unknown; steps?: unknown}, signal, _update, ctx) => {
      const reply = (text: string, choice?: string) => ({content: [{type: "text" as const, text}], details: {choice}});
      if (!state.plan) return reply("Plan mode is already off. Carry on with the work.");
      const spec = cleanSpec(params.spec);
      const steps = cleanTodos((Array.isArray(params.steps) ? params.steps : []).map((text) => ({text, status: "pending"})));
      if (!spec || !steps.length) return reply("Call plan_ready with both the spec and its steps.");
      if (!ctx.hasUI) return reply("No one can approve the plan in this run. Stop here and end with the spec.");
      const keep = t("planKeep");
      // With bypass on nothing asks either way, so there is one way to start, not a choice that would not hold.
      const starts = state.bypass ? [t("planGo")] : [t("planGoEdits"), t("planGoAsk")];
      const choice = await waiting(ctx, ctx.ui.select(t("planReadyAsk"), [...starts, keep], {signal}));
      if (choice !== undefined && starts.includes(choice)) {
        state.plan = false;
        // The choice decides, also over quiet edits allowed before plan mode (the edits mode, or a dialog's "until exit").
        if (choice === t("planGoEdits")) state.allowed.add("files");
        else state.allowed.delete("files");
        setTodos(steps);
        rerender();
        const how = state.bypass ? "bypass is on, so nothing asks" : choice === t("planGoEdits") ? "changes to project files no longer ask" : "every change asks for confirmation";
        return reply(`The user approved the spec and plan mode is off; ${how}. The todo list now holds its steps: carry them out in order now, marking each with the todo tool as it starts and finishes.`, choice);
      }
      const change = choice === keep ? (await waiting(ctx, ctx.ui.input(t("planKeepInput"), undefined, {signal})))?.trim() : undefined;
      if (change) return reply(`The user wants the plan changed: ${change}\nStay in plan mode, revise the spec, then call plan_ready again.`, change);
      return reply("The user did not approve the spec yet. Stop here and wait for their next message.", choice === keep ? keep : undefined);
    },
    // The spec is the call itself: it is drawn as Markdown in the transcript, above the approval question.
    renderCall: (args: {spec?: unknown; steps?: unknown}, theme) => {
      const steps = Array.isArray(args.steps) ? args.steps.map((step) => oneLine(step)).filter(Boolean) : [];
      const text = cleanSpec(args.spec) + (steps.length ? `\n\n**${t("planSteps")}**\n\n${steps.map((step, i) => `${i + 1}. ${step}`).join("\n")}` : "");
      const body = markdownTheme ? new Markdown(text, 1, 0, markdownTheme) : undefined;
      return {
        render: (width: number) =>
          [theme.fg("toolTitle", theme.bold(t("planSpec"))), ...(body ? body.render(width) : wrapTextWithAnsi(text, Math.max(width - 2, 10)).map((line) => ` ${line}`))].map((line) => truncateToWidth(line, width)),
        invalidate: () => body?.invalidate(),
      };
    },
    renderResult: (result, _options, theme) => {
      const choice = oneLine((result.details as {choice?: string} | undefined)?.choice);
      return {render: (width: number) => (choice ? [truncateToWidth(`  ${theme.fg("accent", `→ ${choice}`)}`, width)] : []), invalidate() {}};
    },
  });
}
