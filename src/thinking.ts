// The model's reasoning: how much of it the user asks for, the one-row label it shows as while collapsed, and what
// of it goes back to the server.
import {RU, t} from "./i18n.ts";
import {clip} from "./look.ts";

/** The levels /settings offers; the server takes the same names as reasoning_effort, with "none" for off. */
export const THINKING_LEVELS = ["off", "low", "medium", "high"] as const;
export type Thinking = (typeof THINKING_LEVELS)[number];
export const DEFAULT_THINKING: Thinking = "low";
/** For models that reason: pi's levels as the server spells them; null is a level the server does not have. */
export const THINKING_MAP = {off: "none", minimal: null, low: "low", medium: "medium", high: "high"} as const;

/**
 * The collapsed reasoning in one row. While it streams: a spinner, the seconds so far and its latest line. Once done:
 * how long it took (unknown for a message loaded from an earlier session) and its title, the leading **bold** line.
 */
export function thinkingLabel(thought: string, state: {active: boolean; seconds?: number; frame?: string}, width: number): string {
  if (state.active) {
    const last = thought.split("\n").map((line) => line.replace(/\*\*/g, "").trim()).filter(Boolean).at(-1) ?? "";
    const took = state.seconds === undefined ? "" : ` · ${t("workingSeconds", Math.floor(state.seconds))}`;
    return clip(`${state.frame ?? "▸"} ${t("thinkingNow")}${took}${last ? ` · ${last}` : ""}`, width);
  }
  const title = thought.match(/^\s*\*\*(.+?)\*\*/)?.[1]?.trim();
  const seconds = state.seconds === undefined ? "" : state.seconds.toFixed(1);
  const head = seconds ? t("thoughtFor", RU ? seconds.replace(".", ",") : seconds) : t("thought");
  return clip(`▸ ${head}${title ? ` · ${title}` : ""}`, width);
}

const REASONING = ["reasoning", "reasoning_content", "reasoning_details"];
/**
 * Earlier reasoning is dropped from the request: it would be billed again and adds nothing. The current turn, from the
 * last user message on, keeps it, because a model may need its own reasoning back between tool calls.
 */
export function stripOldReasoning(payload: unknown): unknown {
  const messages = (payload as {messages?: unknown})?.messages;
  if (!Array.isArray(messages)) return payload;
  const turn = messages.findLastIndex((message) => message?.role === "user");
  if (turn <= 0) return payload;
  return {
    ...(payload as object),
    messages: messages.map((message, i) => {
      if (i >= turn || message?.role !== "assistant" || !REASONING.some((key) => key in message)) return message;
      const copy = {...message};
      for (const key of REASONING) delete copy[key];
      return copy;
    }),
  };
}
