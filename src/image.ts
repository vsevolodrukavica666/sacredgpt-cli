// Images from the terminal: the gateway's /v1/images/generations, with the same models and monthly allowance as the
// site. The picture is saved as a file and drawn inline where the terminal can show images (kitty, iTerm2, WezTerm,
// Ghostty); elsewhere the path is shown. Only the path reaches the model, never the picture itself.
import {randomUUID} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {dirname, extname, isAbsolute, join, relative, resolve} from "node:path";
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {getCapabilities, Image, truncateToWidth} from "@earendil-works/pi-tui";
import {oneLine} from "./ask.ts";
import {readKey} from "./brand.ts";
import {BASE_URL, formatGatewayError, gatewayError, isGatewayError} from "./gateway.ts";
import {t} from "./i18n.ts";

export const ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
type Aspect = (typeof ASPECTS)[number];
const EXTENSIONS: Record<string, string> = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"};
/** A render on our own model can take minutes when it is busy. */
const RENDER_MS = 10 * 60_000;
/** What a picture shown inline may take of the screen. */
const SHOWN = {maxWidthCells: 60, maxHeightCells: 18};
const STATUS: Record<string, number> = {authentication_error: 401, rate_limit_error: 429, server_error: 500};

export type Made = {bytes: Buffer; mediaType: string; model: string; notice?: string};
/** What is kept of an image in the session: where it is, never the picture. */
export type Saved = {path: string; mediaType: string; model: string; notice?: string};

/**
 * The gateway's answer. It starts with spaces sent while the image renders, so the status is 200 even for a
 * failure that came later; such a failure is an OpenAI error body.
 */
export function readImageAnswer(status: number, text: string): Made {
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    throw gatewayError(status >= 400 ? status : 502, undefined);
  }
  if (status >= 400 || body?.error) throw gatewayError(status >= 400 ? status : (STATUS[body.error?.type] ?? 400), body);
  const data = body?.data?.[0]?.b64_json;
  if (typeof data !== "string" || !data) throw gatewayError(502, {error: {code: "image_missing", message: "The gateway sent no image"}});
  return {bytes: Buffer.from(data, "base64"), mediaType: String(body.media_type ?? "image/png"), model: String(body.model ?? "default"), ...(typeof body.notice === "string" ? {notice: body.notice} : {})};
}

export async function makeImage(key: string, input: {prompt: string; aspect: Aspect; sacred: boolean; signal?: AbortSignal}): Promise<Made> {
  const timeout = AbortSignal.timeout(RENDER_MS);
  const response = await fetch(`${BASE_URL}/images/generations`, {
    method: "POST",
    headers: {Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID()},
    body: JSON.stringify({prompt: input.prompt, aspect_ratio: input.aspect, model: input.sacred ? "sacred-image" : "default"}),
    signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
  });
  return readImageAnswer(response.status, await response.text());
}

/**
 * Where an image goes: `path` when given, with the extension of the image's real type, or
 * sacredgpt-images/<time>-<first words>.<ext> in the folder.
 */
export function imagePath(cwd: string, prompt: string, mediaType: string, path?: string): string {
  const ext = EXTENSIONS[mediaType] ?? ".png";
  if (path) {
    const at = isAbsolute(path) ? path : resolve(cwd, path);
    return extname(at) ? at.slice(0, -extname(at).length) + ext : at + ext;
  }
  const words = prompt.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "image";
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  return join(cwd, "sacredgpt-images", `${stamp}-${words}${ext}`);
}

const shownPath = (path: string, cwd: string) => {
  const rel = relative(cwd, path);
  return (rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : path).replace(/\\/g, "/");
};

/** A saved image as it is drawn: the picture where the terminal can, then its path and model. */
function imageView(saved: Saved, cwd: string, theme: {fg: (color: any, text: string) => string}) {
  let picture: Image | undefined;
  return {
    render(width: number): string[] {
      // Read when drawn, not kept in the session: a moved or deleted file just leaves the line. A terminal that
      // cannot show pictures gets the line alone, not a placeholder that repeats it.
      if (!picture && getCapabilities().images && existsSync(saved.path) && statSync(saved.path).size < 20_000_000) {
        picture = new Image(readFileSync(saved.path).toString("base64"), saved.mediaType, {fallbackColor: (text) => theme.fg("dim", text)}, {...SHOWN, filename: shownPath(saved.path, cwd)});
      }
      const line = `${shownPath(saved.path, cwd)} · ${saved.model === "sacred-image" ? "Sacred Image" : t("imageDefault")}${saved.notice ? ` · ${oneLine(saved.notice)}` : ""}`;
      return [...(picture ? picture.render(Math.min(width, SHOWN.maxWidthCells)) : []), truncateToWidth(theme.fg("dim", `  ${line}`), width)];
    },
    invalidate() {
      picture?.invalidate();
    },
  };
}

/** Saves `made` at `path`, folders included. */
function save(made: Made, path: string): void {
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, made.bytes);
}

/** A failure as one line the user or the model can act on. */
function failure(error: unknown): string {
  if (isGatewayError(error)) return formatGatewayError(error);
  return error instanceof Error ? error.message : String(error);
}

/**
 * The "image" tool and the /image command. `resolvePath` is the path the file tools would open; the gate treats
 * the tool as a file write (see gate.ts).
 */
export function registerImage(pi: ExtensionAPI, opts: {resolvePath: (path: string, cwd: string) => string}): void {
  pi.registerEntryRenderer<Saved>("sacredgpt-image", (entry, _options, theme) => (entry.data ? imageView(entry.data, process.cwd(), theme) : undefined));
  pi.registerTool({
    name: "image",
    label: "Image",
    description:
      "Generate a picture from a text description and save it as a file in the project: a hero image, an illustration, a background, a placeholder for a page. " +
      "Write the prompt in English and make it concrete: subject, style, colours, light, composition. It takes from a few seconds to a few minutes and uses the account's monthly image allowance, so make one image per need. " +
      "sacred: true uses Sacred Image, our own photorealistic model, which needs a chat subscription. Returns the path of the saved file.",
    promptSnippet: "Generate an image from a description and save it in the project",
    parameters: {
      type: "object",
      properties: {
        prompt: {type: "string", description: "What to draw, in English, 3 to 4000 characters"},
        path: {type: "string", description: "Where to save it in the project, e.g. public/hero.png; by default sacredgpt-images/"},
        aspect_ratio: {type: "string", enum: ["1:1", "16:9", "9:16", "4:3", "3:4"], description: "1:1 unless given"},
        sacred: {type: "boolean", description: "Use Sacred Image (needs a chat subscription)"},
      },
      required: ["prompt"],
    },
    execute: async (_id, params: {prompt?: unknown; path?: unknown; aspect_ratio?: unknown; sacred?: unknown}, signal, _update, ctx) => {
      const reply = (text: string, details?: Saved) => ({content: [{type: "text" as const, text}], details});
      const key = readKey();
      if (!key) return reply('Failed: not signed in. Tell the user to run "sacredgpt login".');
      const prompt = typeof params.prompt === "string" ? params.prompt.trim() : "";
      if (prompt.length < 3) return reply("Failed: the prompt is empty or too short.");
      const aspect = ASPECTS.includes(params.aspect_ratio as Aspect) ? (params.aspect_ratio as Aspect) : "1:1";
      try {
        const made = await makeImage(key.key, {prompt, aspect, sacred: params.sacred === true, signal});
        const given = typeof params.path === "string" && params.path ? opts.resolvePath(params.path, ctx.cwd) : undefined;
        const path = imagePath(ctx.cwd, prompt, made.mediaType, given);
        save(made, path);
        const saved: Saved = {path, mediaType: made.mediaType, model: made.model, ...(made.notice ? {notice: made.notice} : {})};
        return reply(`Saved ${shownPath(path, ctx.cwd)} (${made.mediaType}, ${Math.round(made.bytes.length / 1024)} KB).${made.notice ? ` ${made.notice}.` : ""}`, saved);
      } catch (error) {
        if (signal?.aborted) throw error;
        return reply(`Failed: ${failure(error)}`);
      }
    },
    renderCall: (args: {prompt?: unknown; path?: unknown}, theme) => ({
      render: (width: number) => [truncateToWidth(theme.fg("toolTitle", theme.bold("image ")) + theme.fg("muted", oneLine(`${String(args.prompt ?? "")}${args.path ? ` → ${String(args.path)}` : ""}`)), width)],
      invalidate() {},
    }),
    renderResult: (result, _options, theme, context) => {
      const saved = result.details as Saved | undefined;
      if (saved?.path) return imageView(saved, context?.cwd ?? process.cwd(), theme);
      const text = result.content.map((part) => (part.type === "text" ? part.text : "")).join(" ");
      return {render: (width: number) => [truncateToWidth(theme.fg("error", `  ${oneLine(text)}`), width)], invalidate() {}};
    },
  });

  pi.registerCommand("image", {
    description: t("cmdImage"),
    handler: async (args, ctx: ExtensionContext) => {
      const words = args.trim().split(/\s+/).filter(Boolean);
      const flag = (name: string) => words.includes(name);
      const prompt = words.filter((word) => !["--wide", "--tall", "--sacred"].includes(word)).join(" ");
      if (prompt.length < 3) return ctx.ui.notify(t("imageNoPrompt"), "warning");
      const key = readKey();
      if (!key) return ctx.ui.notify(t("notLoggedIn"), "warning");
      ctx.ui.notify(t("imageWorking"), "info");
      try {
        const made = await makeImage(key.key, {prompt, aspect: flag("--wide") ? "16:9" : flag("--tall") ? "9:16" : "1:1", sacred: flag("--sacred")});
        const path = imagePath(ctx.cwd, prompt, made.mediaType);
        save(made, path);
        pi.appendEntry<Saved>("sacredgpt-image", {path, mediaType: made.mediaType, model: made.model, ...(made.notice ? {notice: made.notice} : {})});
      } catch (error) {
        ctx.ui.notify(t("imageFailed", failure(error)), "error");
      }
    },
  });
}
