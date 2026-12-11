// /btw: a quick side question about the conversation. It is answered while the agent keeps working, and neither the
// question nor the answer goes into the session, so the agent's context stays as it was.
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {t} from "./i18n.ts";

const SYSTEM = [
  "You answer a quick side question about a conversation between a user and a coding agent, given below as a transcript.",
  "Answer briefly and directly from what the transcript shows, and say plainly when it does not show the answer.",
  "You cannot run tools or change anything. Answer in the language of the question.",
].join(" ");
/** The most of the transcript that is sent: its end, where the current work is. */
const MAX_CHARS = 120_000;

export function registerBtw(pi: ExtensionAPI): void {
  pi.registerCommand("btw", {
    description: t("cmdBtw"),
    handler: async (args, ctx) => {
      const question = args.trim();
      if (!question) return ctx.ui.notify(t("btwUsage"), "warning");
      const model = ctx.model;
      if (!model || !ctx.hasUI) return;
      // Imported here: pi must load only after brand.ts has named it (see kindsOf in extension.ts).
      const [{buildSessionContext, convertToLlm, getMarkdownTheme, serializeConversation}, {completeSimple}, {Markdown, truncateToWidth}] = await Promise.all([
        import("@earendil-works/pi-coding-agent"),
        import("@earendil-works/pi-ai/compat"),
        import("@earendil-works/pi-tui"),
      ]);
      const messages = buildSessionContext(ctx.sessionManager.getEntries(), ctx.sessionManager.getLeafId()).messages;
      const transcript = serializeConversation(convertToLlm(messages)).slice(-MAX_CHARS);
      const controller = new AbortController();
      await ctx.ui.custom<void>((tui, theme, keys, done) => {
        let body: {render: (width: number) => readonly string[]} = {render: () => [theme.fg("dim", t("btwThinking"))]};
        void (async () => {
          try {
            const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
            if (!auth.ok) throw new Error(auth.error);
            const content = `<transcript>\n${transcript}\n</transcript>\n\nQuestion: ${question}`;
            const answer = await completeSimple(model, {systemPrompt: SYSTEM, messages: [{role: "user", content, timestamp: Date.now()}]}, {apiKey: auth.apiKey, headers: auth.headers, signal: controller.signal, cacheRetention: "none"});
            if (answer.stopReason === "error" || answer.stopReason === "aborted") throw new Error(answer.errorMessage || answer.stopReason);
            const text = answer.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("").trim();
            body = new Markdown(text || "…", 0, 0, getMarkdownTheme());
          } catch (error) {
            if (controller.signal.aborted) return;
            // A gateway error can be a long JSON body: its first line is enough here.
            const message = (error instanceof Error ? error.message : String(error)).split(/\r?\n/)[0];
            body = {render: () => [theme.fg("error", t("btwFailed", message))]};
          }
          tui.requestRender();
        })();
        return {
          // Every line is cut to the width by display cells: pi-tui stops the whole screen on a line that is too wide.
          render: (width: number) =>
            [theme.fg("accent", theme.bold("btw › ")) + theme.fg("muted", question.replace(/\s+/g, " ")), ...body.render(width), theme.fg("dim", t("btwHint"))].map((line) => truncateToWidth(line, width)),
          handleInput: (data: string) => {
            if (keys.matches(data, "tui.select.cancel") || keys.matches(data, "tui.select.confirm")) {
              controller.abort();
              done();
            }
          },
          invalidate: () => {},
        };
      });
    },
  });
}
