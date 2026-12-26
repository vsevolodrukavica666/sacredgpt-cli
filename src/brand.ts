// Everything that makes pi run as "sacredgpt" lives in this one file. It leans on pi internals
// that are not public API, so pi stays pinned to an exact version and scripts/smoke.mjs is re-run
// on every bump. The fragile list, in the order it appears below:
//   1. PI_PACKAGE_DIR and the layout <dir>/{dist,docs,examples} that pi resolves assets from.
//   2. Deep imports by file path, past pi's "exports" map: dist/cli/setup.js (setupCli),
//      dist/core/slash-commands.js (BUILTIN_SLASH_COMMANDS), dist/core/auth-storage.js (AuthStorage),
//      dist/core/http-dispatcher.js (configureHttpDispatcher), dist/utils/tools-manager.js (ensureTool),
//      dist/core/tools/path-utils.js (resolveToCwd, resolveReadPath: the path a file tool really opens; the gate relies on them),
//      dist/extensions/index.js (builtInExtensions: the llama.cpp one is taken out),
//      dist/core/keybindings.js (KEYBINDINGS: shift+tab is taken from app.thinking.cycle for our modes).
//   3. @earendil-works/pi-ai/providers/all builtinProviders(), resolved through npm hoisting.
//   4. InteractiveMode.prototype.handle{Share,Bug,Changelog,Login}Command and showOAuthSelector:
//      the editor dispatches typed built-in commands to these methods before extension commands.
//      Also suggestBugReport and crashReportInstructions, which point the user at pi's /bug, and
//      getAutocompleteSourceTag with the "<inline:sacredgpt>" path of our extension.
//      handleHotkeysCommand (its Markdown table is the second-last chatContainer child) and
//      showSettingsSelector -> showSelector -> component.getSettingsList().items/filteredItems.
//      InteractiveMode.prototype.init, renderer.mode, documentContainer and transcriptScrollView:
//      the transcript is narrowed there to leave room for the side panel, as tall as the transcript.
//      updateTerminalTitle and showSessionSelector: topic-first tabs, active-session rename and the
//      SessionSelectorComponent layout and list methods used by session-picker.ts.
//   5. registerProvider(id, {models: []}) emptying a built-in provider (used in extension.ts).
//   6. Model `headers` beating pi's own User-Agent (used in extension.ts).
//   7. The exact prompt strings in renamePrompt().
//   8. auth.json holding {sacredgpt: {type: "api_key", key}} and a stored credential beating the
//      provider's configured $SACREDGPT_API_KEY.
//   9. A failed request surfacing as errorMessage "<status>: <json>" (parsed in gateway.ts).
//  10. settings.json keys defaultProvider / defaultModel.
//  11. ToolExecutionComponent.prototype.render/updateDisplay/handleMouse and its fields toolName, args, expanded,
//      isPartial, result {content, isError, durationMs}, hideComponent, imageComponents, contentBox, contentText
//      (paddingY), setExpanded; the theme instance from dist/modes/interactive/theme/theme.js. Tool calls are drawn
//      as one row or as a card with a status bar there. The edit diff's rows ("+12 text") and its inverse video
//      (SGR 7/27 from renderDiff) are retinted there too.
//  12. UserMessageComponent.prototype.render returning lines that start with OSC 133 zone marks: a gold bar goes
//      after the marks.
//  13. dist/core/settings-defaults.js SETTINGS_DEFAULTS.hideThinkingBlock (made true), and
//      AssistantMessageComponent.prototype.updateContent(message, isStreaming) with its fields hiddenThinkingLabel,
//      isStreaming, outputPad, contentContainer and hasToolCalls: the collapsed reasoning gets a label of its own per
//      message, and a finished answer a line saying who answered, how long it took and how much came.
//  14. ExtensionSelectorComponent.prototype.render returning a DynamicBorder rule as its first and last line: the
//      choice and permission dialogs are framed as cards.
//  15. InteractiveMode.prototype.getMarkdownThemeWithSettings and pi-tui Markdown calling codeBlockBorder("```lang")
//      then codeBlockBorder("```") once per code block: code blocks get a gutter and a language tab. Its resolveLink(href)
//      checks file links on the disk: network paths are kept from it.
//  16. CustomEditor (pi-tui Editor) render returning [top rule, renderedVisibleLineCount text rows, bottom rule,
//      autocomplete rows...], borderColor, and handleMouse(event) with x and width: the editor is drawn in a box.
//  17. Imports swapped in piSwap(): dist/modes/interactive/components/diff.js importing "diff" and calling
//      Diff.diffWords for a changed line; core/tools/renderers/bash.js and extensions/codemode/renderer.js importing
//      toolTimerText from render-utils.js ("Took 1.0s"); components/extension-selector.js importing keyHint and
//      rawKeyHint from ./keybinding-hints.js with the words navigate, select, cancel; dist/main.js importing
//      createProjectTrustContext from ./cli/project-trust.js, whose ui.select(title, labels) returns a label.
import {registerHooks} from "node:module";
import {existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync} from "node:fs";
import {homedir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import type {ExtensionFactory} from "@earendil-works/pi-coding-agent";
import {backgroundAnsi, type SettingItem, Spacer, stripTerminalSequences, Text, truncateToWidth, visibleWidth} from "@earendil-works/pi-tui";
import {PI_WORDS_RU, piLine, RU, t} from "./i18n.ts";
import {modelName} from "./gateway.ts";
import {band, dark, fit, gold, LOOKING_TOOLS, PALETTE, short, tintDiff, tokensPerSecond, toolRow} from "./look.ts";
import {thinkingLabel} from "./thinking.ts";
import {installSessionPicker} from "./session-picker.ts";
import {tabTitle} from "./session-titles.ts";

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));

export const VERSION: string = readJson(fileURLToPath(new URL("../package.json", import.meta.url))).version;
export const PROVIDER = "sacredgpt";
export const CONFIG_DIR = join(homedir(), ".sacredgpt");
const AGENT_DIR = join(CONFIG_DIR, "agent");
const SETTINGS = join(AGENT_DIR, "settings.json");

const piEntry = fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"));
const piDir = dirname(dirname(piEntry));
export const PI_VERSION: string = readJson(join(piDir, "package.json")).version;
const deep = (...path: string[]) => import(pathToFileURL(join(piDir, "dist", ...path)).href);

/** Our own rows at the top of /settings; extension.ts fills them in and handles their changes. */
export const ownSettings = {rows: (): SettingItem[] => [], change: (_id: string, _value: string): void => {}};
/** A display preference only. Keep the tool results in the session so the user can reveal them at any time. */
export const commandView = {show: false, invalidate: () => {}};
/** The side panel's seat. `reserve` says how many columns the transcript gives up at a given width (extension.ts sets it), `rows` how tall the transcript is. */
/** When the current request started; extension.ts sets it, the line under a finished answer reads it. */
export const turn = {since: 0};
export const side = {available: false, reserve: (_columns: number): number => 0, rows: (): number => 0};

/**
 * What one of pi's own files gets in place of a module it imports: the real module (at `real`) with some exports
 * replaced, or nothing when that import is left alone. `words` are pi's English words in our language, if not English.
 */
export function piSwap(parent: string, specifier: string, real: string, words?: Record<string, string>): string | undefined {
  const from = JSON.stringify(real);
  // The edit card diffs a changed line with diffWords, which takes a shared run's spaces from the new line:
  // "TAX;" turned into "TAX ;" in the removed row.
  if (specifier === "diff" && parent.endsWith("/dist/modes/interactive/components/diff.js")) return `export * from ${from}; export {diffWordsWithSpace as diffWords} from ${from};`;
  if (!words) return undefined;
  const w = JSON.stringify(words);
  // "Took 1.0s" under a shell command or a code run.
  if (specifier.endsWith("/render-utils.js") && (parent.endsWith("/dist/core/tools/renderers/bash.js") || parent.endsWith("/dist/extensions/codemode/renderer.js")))
    return `export * from ${from}; import {toolTimerText as base} from ${from}; const w = ${w}; export function toolTimerText(context, partial) { return base(context, partial)?.replace(/^\\w+/, (word) => w[word] ?? word); }`;
  // "↑↓ navigate  enter select  esc cancel" under a choice or permission dialog.
  if (specifier === "./keybinding-hints.js" && parent.endsWith("/dist/modes/interactive/components/extension-selector.js"))
    return `export * from ${from}; import {keyHint as key, rawKeyHint as raw} from ${from}; const w = ${w}; export const keyHint = (binding, text) => key(binding, w[text] ?? text); export const rawKeyHint = (binding, text) => raw(binding, w[text] ?? text);`;
  // The question about trusting a folder, asked before our extension is loaded. pi finds the answer by its own label.
  if (specifier === "./cli/project-trust.js" && parent.endsWith("/dist/main.js"))
    return `export * from ${from}; import {createProjectTrustContext as base} from ${from}; import {piLine} from ${JSON.stringify(new URL("./i18n.js", import.meta.url).href)}; export function createProjectTrustContext(options) { const context = base(options); const select = context.ui.select; context.ui.select = async (title, labels, more) => { const shown = labels.map(piLine); return labels[shown.indexOf(await select(title.split("\\n").map(piLine).join("\\n"), shown, more))]; }; return context; }`;
  return undefined;
}

export function swapPiImports(): void {
  registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      const source = context.parentURL && piSwap(context.parentURL, specifier, found.url, RU ? PI_WORDS_RU : undefined);
      return source ? {url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true} : found;
    },
  });
}

let prepared = false;
/**
 * pi takes its name, version and config dir from <PI_PACKAGE_DIR>/package.json, so hand it a shadow
 * package dir with our identity and links to pi's own dist/docs/examples. Must run before pi is imported.
 */
export function prepare(): void {
  if (prepared) return;
  const shadow = join(CONFIG_DIR, "pkg");
  try {
    mkdirSync(shadow, {recursive: true});
    const identity = JSON.stringify({name: "sacredgpt", version: VERSION, piConfig: {name: "sacredgpt", configDir: ".sacredgpt"}});
    const identityPath = join(shadow, "package.json");
    if (!existsSync(identityPath) || readFileSync(identityPath, "utf8") !== identity) writeFileSync(identityPath, identity);
    for (const sub of ["dist", "docs", "examples"]) {
      const link = join(shadow, sub);
      const target = join(piDir, sub);
      let current: string | undefined;
      try {
        current = readlinkSync(link);
      } catch {}
      // Leave a correct link alone: another sacredgpt process may be reading through it right now.
      // Windows returns the junction target with a trailing separator.
      if (current?.replace(/[\\/]+$/, "") === target) continue;
      rmSync(link, {recursive: true, force: true});
      symlinkSync(target, link, "junction");
    }
  } catch (error) {
    throw new Error(t("cannotWriteConfig", CONFIG_DIR, error instanceof Error ? error.message : String(error)));
  }
  process.env.PI_PACKAGE_DIR = shadow;
  // No requests to pi.dev: version check, model catalogs, package updates.
  process.env.PI_OFFLINE = "1";
  process.env.PI_SKIP_VERSION_CHECK = "1";
  // /share and /bug upload to pi's gateway; they are removed below, and this points them at nothing.
  process.env.PI_RADIUS_GATEWAY = "http://127.0.0.1:9";
  swapPiImports();
  prepared = true;
}

/** Our own requests (login, usage, doctor) go through the same proxy-aware dispatcher as pi's. */
export async function useProxy(): Promise<void> {
  prepare();
  (await deep("core", "http-dispatcher.js")).configureHttpDispatcher();
}

/** The stored key from `sacredgpt login`, else SACREDGPT_API_KEY: the same order pi resolves them in. */
export function readKey(): {key: string; source: "stored" | "env"} | undefined {
  try {
    const stored = readJson(join(AGENT_DIR, "auth.json"))[PROVIDER];
    if (stored?.type === "api_key" && typeof stored.key === "string" && stored.key) return {key: stored.key, source: "stored"};
  } catch {}
  const env = process.env.SACREDGPT_API_KEY;
  return env ? {key: env, source: "env"} : undefined;
}

const authStorage = async () => {
  prepare();
  return (await deep("core", "auth-storage.js")).AuthStorage.create();
};
/** Stored the way pi stores credentials: auth.json in the agent dir, created with mode 0600 under a lock. */
export const saveKey = async (key: string): Promise<void> => {
  await (await authStorage()).modify(PROVIDER, () => ({type: "api_key", key}));
};
export const deleteKey = async (): Promise<void> => {
  await (await authStorage()).delete(PROVIDER);
};

/** New sessions start on this model until the user picks another with /model. Returns false when a default is already set. */
export function setDefaultModelOnce(modelId: string): boolean {
  let settings: Record<string, unknown> = {};
  try {
    settings = readJson(SETTINGS);
  } catch {}
  if (settings.defaultModel) return false;
  mkdirSync(AGENT_DIR, {recursive: true});
  writeFileSync(SETTINGS, JSON.stringify({...settings, defaultProvider: PROVIDER, defaultModel: modelId}, null, 2));
  return true;
}
export const hasDefaultModel = (): boolean => {
  try {
    return Boolean(readJson(SETTINGS).defaultModel);
  } catch {
    return false;
  }
};

/**
 * Puts our theme where pi looks for user themes and names the theme to start with: ours on a dark
 * terminal, pi's light one on a light terminal. Nothing once the user has picked a theme in /settings.
 */
export function defaultTheme(): string | undefined {
  try {
    if (readJson(SETTINGS).theme) return undefined;
  } catch {}
  const shipped = readFileSync(fileURLToPath(new URL("../themes/sacred.json", import.meta.url)), "utf8");
  const installed = join(AGENT_DIR, "themes", "sacred.json");
  // Rewritten whenever the shipped file changes: the name is ours.
  if (!existsSync(installed) || readFileSync(installed, "utf8") !== shipped) {
    mkdirSync(dirname(installed), {recursive: true});
    writeFileSync(installed, shipped);
  }
  return "light/sacred";
}

/** pi's own shell (Git Bash on Windows) with its environment, and its kill of a whole process tree: for background processes. */
export async function shellTools(): Promise<{
  getShellConfig: () => {shell: string; args: string[]; commandTransport?: "argv" | "env" | "stdin"};
  SHELL_COMMAND_ENV_VAR: string;
  getShellEnv: () => NodeJS.ProcessEnv;
  killProcessTree: (pid: number) => void;
}> {
  const shell = await deep("utils", "shell.js");
  for (const name of ["getShellConfig", "getShellEnv", "killProcessTree"]) if (typeof shell[name] !== "function" || typeof shell.SHELL_COMMAND_ENV_VAR !== "string") throw new Error(`pi internals changed: ${name} is gone`);
  return shell;
}

/** pi's tools that also try other spellings of a path that names nothing (plain spaces for Unicode ones, NFD accents). */
const TRIES_SPELLINGS = new Set(["read", "edit", "ls", "grep", "find"]);
/** How pi's file tools turn their path argument into the file they open: ~, file:// URLs, shell-style drive paths. */
export async function toolPathResolver(): Promise<(path: string, cwd: string, tool?: string) => string> {
  const {resolveToCwd, resolveReadPath} = await deep("core", "tools", "path-utils.js");
  // Without it the settings folder could be reached by a spelling the gate does not understand: better not to start.
  if (typeof resolveToCwd !== "function" || typeof resolveReadPath !== "function") throw new Error("pi internals changed: resolveToCwd or resolveReadPath is gone");
  return (path, cwd, tool) => (tool && TRIES_SPELLINGS.has(tool) ? resolveReadPath(path, cwd) : resolveToCwd(path, cwd));
}

/**
 * PI_OFFLINE also stops pi from fetching fd and ripgrep (file name completion, search tools), so
 * fetch them with pi's own downloader once, before going offline. A failure only costs the completion.
 */
export async function ensureSearchTools(): Promise<void> {
  prepare();
  const {ensureTool, getToolPath} = await deep("utils", "tools-manager.js");
  const missing = ["fd", "rg"].filter((tool) => !getToolPath(tool));
  if (missing.length === 0) return;
  console.error(t("fetchingTools"));
  delete process.env.PI_OFFLINE;
  try {
    await Promise.all(missing.map((tool) => ensureTool(tool)));
  } finally {
    process.env.PI_OFFLINE = "1";
  }
}

/** The default prompt calls the harness "pi"; the model should not introduce itself as pi. */
export const renamePrompt = (prompt: string): string =>
  prompt
    .replace("running inside pi, a coding agent harness", "running inside sacredgpt, a coding agent harness")
    .replace("Pi documentation", "Harness documentation")
    .replaceAll("pi docs", "harness docs");

/** Ids of pi's built-in providers, for the extension to empty. */
export async function builtinProviderIds(): Promise<string[]> {
  prepare();
  const {builtinProviders} = await import(import.meta.resolve("@earendil-works/pi-ai/providers/all"));
  return builtinProviders().map((p: {id: string}) => p.id);
}

/**
 * pi looks on the disk for every file link the model writes, as soon as it is on the screen. "//host/share" is a network
 * path on Windows: looking would already reach out to that host and sign in there, so such links stay plain text.
 */
export const localLinks = (resolve: (href: string) => string | undefined) => (href: string) => (/^[\\/]{2}/.test(href) ? undefined : resolve(href));

const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
/**
 * Tool calls take less room: a tool that only looks (read, grep…) is one row until it is expanded with ctrl+o or a
 * click; any other call is a card without empty rows, with a bar on the left in the colour of its state and the time
 * it took on the right.
 */
async function drawTools(pi: any): Promise<void> {
  const {theme} = await deep("modes", "interactive", "theme", "theme.js");
  const tool = pi.ToolExecutionComponent?.prototype;
  for (const name of ["render", "updateDisplay", "handleMouse", "setExpanded"]) if (typeof tool?.[name] !== "function") throw new Error(`pi changed: ToolExecutionComponent.${name} is gone`);
  if (!theme) throw new Error("pi changed: the theme instance is gone");
  const {render, updateDisplay, handleMouse} = tool;

  // The user's messages get a gold bar on the left, so the turns are easy to find when scrolling. Dark ground only.
  const user = pi.UserMessageComponent?.prototype;
  if (typeof user?.render !== "function") throw new Error("pi changed: UserMessageComponent.render is gone");
  const userRender = user.render;
  user.render = function (this: any, width: number) {
    if (!dark(theme) || width < 10) return userRender.call(this, width);
    const lines: string[] = userRender.call(this, width - 1);
    // pi hands out the same array while nothing changed; so does this.
    if (this.barred?.source !== lines) {
      const bar = theme.style("┃", {fg: gold(0.7), bg: "userMessageBg"});
      this.barred = {source: lines, lines: lines.map((line) => line.replace(/^((?:\x1b\]133;[A-C]\x07)*)/, `$1${bar}`))};
    }
    return this.barred.lines;
  };
  tool.updateDisplay = function (this: any) {
    updateDisplay.call(this);
    for (const part of [this.contentBox, this.contentText]) if (part && typeof part.paddingY === "number") part.paddingY = 0;
  };
  tool.render = function (this: any, width: number) {
    this.drawn = "pi";
    if (this.argsPending) this.updateDisplay();
    // Plans awaiting approval, questions and generated images are part of the conversation.
    if (!commandView.show && !["plan_ready", "ask_user", "image"].includes(this.toolName)) {
      if (!this.isPartial && this.result?.isError) return [fit(width, [[(s) => theme.fg("warning", s), ` ⚠ ${t("workFailed")}`]])];
      return [];
    }
    // Images and anything this patch does not understand are drawn as pi draws them.
    if (this.hideComponent || this.imageComponents?.length || !("args" in this) || width < 10) return render.call(this, width);
    const failed = Boolean(this.result?.isError);
    const state = this.isPartial ? "accent" : failed ? "error" : "success";
    if (!this.expanded && this.toolName in LOOKING_TOOLS) {
      this.drawn = "row";
      const text = (this.result?.content ?? []).map((part: {type: string; text?: string}) => (part.type === "text" ? part.text : "")).join("");
      const row = toolRow(this.toolName, this.args, this.isPartial ? undefined : {text, isError: failed});
      const mark = this.isPartial ? SPINNER[Math.floor(Date.now() / 80) % SPINNER.length] : failed ? "✗" : row.mark;
      // No blank row above: looking calls in a row stack up as a list.
      return [fit(width - 1, [
        [(s) => theme.fg(this.isPartial ? "accent" : failed ? "error" : "dim", s), ` ${mark} `],
        [(s) => theme.fg("muted", s), `${this.toolName}  `],
        [(s) => theme.fg(failed ? "error" : "toolOutput", s), row.args],
        [(s) => theme.fg(failed ? "error" : "dim", s), row.error ? `  · ${row.error}` : row.lines === undefined ? "" : `  · ${t("toolLines", row.lines)}`],
      ])];
    }
    this.drawn = "card";
    const lines: string[] = render.call(this, width - 1);
    const bg = this.isPartial ? "toolPendingBg" : failed ? "toolErrorBg" : "toolSuccessBg";
    const bar = theme.bg(bg, theme.fg(state, "▌"));
    const ansi = (color: (typeof PALETTE)[keyof typeof PALETTE]) => backgroundAnsi(color, theme.getColorMode());
    const tints = this.toolName === "edit" && dark(theme) ? {added: [ansi(PALETTE.added), ansi(PALETTE.addedWord)] as [string, string], removed: [ansi(PALETTE.removed), ansi(PALETTE.removedWord)] as [string, string]} : undefined;
    const cardBg = tints ? theme.getBgAnsi(bg) : "";
    const ms = this.result?.durationMs;
    return lines.map((line, i) => {
      if (i === 0 && line === "") return line;
      // A second or more goes on the card's first row, against its right edge; bash says it in its own last line.
      if (i === 1 && !this.isPartial && typeof ms === "number" && ms >= 1000 && this.toolName !== "bash") {
        const took = ` ${(ms / 1000).toFixed(1)}s `;
        const room = width - 1 - took.length;
        if (visibleWidth(stripTerminalSequences(line).trimEnd()) < room) line = truncateToWidth(line, room, "") + theme.bg(bg, theme.fg("dim", took));
      }
      return bar + (tints ? tintDiff(line, cardBg, tints) : line);
    });
  };
  tool.handleMouse = function (this: any, event: {type: string; button?: string; x: number; y: number; width: number}) {
    if (this.drawn === "row") {
      if (event.y !== 0 || event.type !== "click" || event.button !== "left") return undefined;
      this.setExpanded(true);
      return {handled: true};
    }
    return handleMouse.call(this, this.drawn === "card" ? {...event, x: event.x - 1, width: event.width - 1} : event);
  };
}

/**
 * Assistant messages. Reasoning shows collapsed unless the user opened it with ctrl+t: one row per message with the time it took and its
 * title, and while it streams a spinner with its latest line. A click opens one message's reasoning.
 */
async function drawAnswers(pi: any): Promise<void> {
  const {theme} = await deep("modes", "interactive", "theme", "theme.js");
  const {SETTINGS_DEFAULTS} = await deep("core", "settings-defaults.js");
  if (SETTINGS_DEFAULTS?.hideThinkingBlock !== false) throw new Error("pi changed: the hideThinkingBlock default is gone");
  SETTINGS_DEFAULTS.hideThinkingBlock = true;
  const assistant = pi.AssistantMessageComponent?.prototype;
  if (typeof assistant?.updateContent !== "function") throw new Error("pi changed: AssistantMessageComponent.updateContent is gone");
  const updateContent = assistant.updateContent;
  assistant.updateContent = function (this: any, message: any, isStreaming = this.isStreaming) {
    const blocks: any[] = Array.isArray(message?.content) ? message.content : [];
    const first = blocks.findIndex((block) => block?.type === "thinking" && block.thinking?.trim());
    if (!commandView.show) this.hiddenThinkingLabel = "";
    else if (first >= 0) {
      const now = Date.now();
      const answering = blocks.slice(first).some((block) => (block?.type === "text" && block.text?.trim()) || block?.type === "toolCall");
      const active = Boolean(isStreaming) && !answering;
      // Only a message seen while it streamed knows how long it thought.
      if (isStreaming) this.thoughtFrom ??= now;
      if (this.thoughtFrom && !active) this.thoughtTo ??= now;
      const thought = blocks.filter((block) => block?.type === "thinking").map((block) => block.thinking ?? "").join("\n\n");
      const columns = process.stdout.columns || 80;
      this.hiddenThinkingLabel = thinkingLabel(
        thought,
        {active, seconds: this.thoughtFrom ? ((this.thoughtTo ?? now) - this.thoughtFrom) / 1000 : undefined, frame: SPINNER[Math.floor(now / 80) % SPINNER.length]},
        columns - side.reserve(columns) - 2 * (this.outputPad ?? 1) - 1,
      );
    }
    // The first block with something in it starts the rate; the end of the stream stops it.
    const said = blocks.reduce((sum, block) => sum + (block?.text?.length ?? block?.thinking?.length ?? (block?.type === "toolCall" ? JSON.stringify(block.arguments ?? {}).length : 0)), 0);
    if (isStreaming) {
      this.streamed = true;
      if (said && !this.firstAt) this.firstAt = Date.now();
    } else if (this.streamed && this.took === undefined) {
      this.endAt = Date.now();
      if (turn.since) this.took = this.endAt - turn.since;
    }
    updateContent.call(this, message, isStreaming);
    // A finished answer (not a step between tool calls) says who answered, how long the request took and how much came.
    if (isStreaming || this.hasToolCalls || message?.stopReason !== "stop" || typeof message?.model !== "string") return;
    const tokens = message.usage?.output || said / 4;
    const rate = this.endAt ? tokensPerSecond(tokens, this.firstAt ?? 0, this.endAt) : undefined;
    const parts = [
      `◆ ${modelName(message.model)}`,
      ...(this.took ? [`${(this.took / 1000).toFixed(1)}s`] : []),
      ...(tokens ? [t("tokCount", short(tokens))] : []),
      ...(rate === undefined ? [] : [t("tokRate", rate)]),
    ];
    this.contentContainer?.addChild(new Spacer(1));
    this.contentContainer?.addChild(new Text(theme.fg("dim", parts.join(" · ")), this.outputPad ?? 1, 0));
  };
}

/** Questions with choices (the permission gate, /undo, plan approval) are cards with rounded corners instead of text between two rules. */
async function drawDialogs(pi: any): Promise<void> {
  const {theme} = await deep("modes", "interactive", "theme", "theme.js");
  const selector = pi.ExtensionSelectorComponent?.prototype;
  if (typeof selector?.render !== "function") throw new Error("pi changed: ExtensionSelectorComponent.render is gone");
  const render = selector.render;
  const rule = /^─+$/;
  selector.render = function (this: any, width: number) {
    if (width < 12) return render.call(this, width);
    const lines: string[] = render.call(this, width - 4);
    // Anything but pi's rule above and below is drawn as pi draws it.
    if (lines.length < 3 || !rule.test(stripTerminalSequences(lines[0])) || !rule.test(stripTerminalSequences(lines.at(-1) ?? ""))) return render.call(this, width);
    const edge = (text: string) => theme.fg("border", text);
    const inner = (line: string) => (dark(theme) ? band(theme, PALETTE.raised, ` ${line} `, width - 2) : ` ${line}${" ".repeat(Math.max(0, width - 4 - visibleWidth(line)))} `);
    return [edge(`╭${"─".repeat(width - 2)}╮`), ...lines.slice(1, -1).map((line) => edge("│") + inner(line) + edge("│")), edge(`╰${"─".repeat(width - 2)}╯`)];
  };
}

/** The editor in a rounded box; its top rule carries the working line, which becomes the box's title. Dark ground only. */
async function drawEditor(pi: any): Promise<void> {
  const {theme} = await deep("modes", "interactive", "theme", "theme.js");
  const editor = pi.CustomEditor?.prototype;
  for (const name of ["render", "handleMouse"]) if (typeof editor?.[name] !== "function") throw new Error(`pi changed: CustomEditor.${name} is gone`);
  const {render, handleMouse} = editor;
  editor.render = function (this: any, width: number) {
    this.boxed = false;
    if (!dark(theme) || width < 12 || typeof this.borderColor !== "function") return render.call(this, width);
    const lines: string[] = render.call(this, width - 4);
    const rows = this.renderedVisibleLineCount;
    if (typeof rows !== "number" || lines.length < rows + 2) return render.call(this, width);
    this.boxed = true;
    const edge = (text: string) => this.borderColor(text);
    return [
      edge("╭─") + lines[0] + edge("─╮"),
      ...lines.slice(1, rows + 1).map((line) => `${edge("│")} ${line} ${edge("│")}`),
      edge("╰─") + lines[rows + 1] + edge("─╯"),
      // The autocomplete list below the box lines up with the text.
      ...lines.slice(rows + 2).map((line) => `  ${line}  `),
    ];
  };
  editor.handleMouse = function (this: any, event: {x: number; width: number}) {
    return handleMouse.call(this, this.boxed ? {...event, x: event.x - 2, width: event.width - 4} : event);
  };
}

/** Run pi's CLI under our name with our extension loaded inline. */
export async function runPi(argv: string[], factory: ExtensionFactory): Promise<void> {
  prepare();
  const {setupCli} = await deep("cli", "setup.js");
  const pi = await import(pathToFileURL(piEntry).href);
  const {BUILTIN_SLASH_COMMANDS: commands} = await deep("core", "slash-commands.js");

  // Typed built-in commands are dispatched by string compare to InteractiveMode methods before
  // extension commands get a chance, so the methods themselves are replaced.
  const proto = pi.InteractiveMode.prototype;
  const patch = (name: string, replacement: (this: any, ...args: any[]) => unknown) => {
    if (typeof proto[name] !== "function") throw new Error(`pi changed: InteractiveMode.${name} is gone`);
    proto[name] = replacement;
  };
  // /thinking too: the level is our own row in /settings, and its key is taken for modes (see app.thinking.cycle below).
  for (const name of ["handleShareCommand", "handleBugCommand", "handleChangelogCommand", "handleThinkingCommand"]) {
    patch(name, function () {
      this.showWarning(t("notAvailable"));
    });
  }
  // /hotkeys lists every action, also those with no key here (thinking levels; suspend on Windows): their rows go.
  const hotkeys = proto.handleHotkeysCommand;
  patch("handleHotkeysCommand", function () {
    hotkeys.call(this);
    const table = this.chatContainer?.children?.at(-2);
    // Checked at run time, not at startup: if pi moved it, the extra row is better than a failed /hotkeys.
    if (typeof table?.setText === "function" && typeof table.text === "string") {
      const rows = table.text.split("\n").filter((line: string) => !line.startsWith("| `` |"));
      // "| `key` | action |", "| Key | Action |" and "**Heading**".
      table.setText((RU ? rows.map((line: string) => line.replace(/^\| Key \|/, `| ${piLine("Key")} |`).replace(/\| ([^|]+) \|$/, (_, action) => `| ${piLine(action)} |`).replace(/^\*\*(.+)\*\*$/, (_, name) => `**${piLine(name)}**`)) : rows).join("\n"));
    }
  });
  // The notice in a folder that is not trusted ends with "restart pi".
  const untrusted = proto.renderProjectTrustWarningIfNeeded;
  patch("renderProjectTrustWarningIfNeeded", function () {
    untrusted.call(this);
    const notice = this.chatContainer?.children?.at(-1);
    const build = notice?.build;
    if (typeof build === "function") notice.build = () => build().replace(/This project is not trusted\..*restart pi\./s, t("notTrusted"));
  });
  // /settings: our own rows come first, the changelog is not shown, and the cursor item should not name pi.
  const settings = proto.showSettingsSelector;
  patch("showSettingsSelector", function () {
    const showSelector = this.showSelector;
    this.showSelector = (create: (done: () => void) => {component?: any}) =>
      showSelector.call(this, (done: () => void) => {
        const made = create(done);
        const list = made.component?.getSettingsList?.();
        if (!Array.isArray(list?.items)) return made;
        const own = ownSettings.rows();
        list.items = list.filteredItems = [...own, ...list.items.filter((item: {id: string}) => item.id !== "collapse-changelog")];
        // SettingsList calls this.onChange, so a wrapper sends our rows to us and the rest to pi.
        const change = list.onChange;
        list.onChange = (id: string, value: string) => (own.some((row) => row.id === id) ? ownSettings.change(id, value) : change(id, value));
        const cursor = list.items.find((item: {id: string}) => item.id === "show-hardware-cursor");
        if (cursor) cursor.description = "Use the terminal cursor instead of the drawn one";
        return made;
      });
    try {
      return settings.call(this);
    } finally {
      delete this.showSelector;
    }
  });
  patch("suggestBugReport", function () {});
  patch("crashReportInstructions", () => t("crash", "https://sacredgpt.pro/support"));
  // Our commands are the product's own: no "[t]" source tag in the slash menu, like pi's built-in ones.
  const sourceTag = proto.getAutocompleteSourceTag;
  patch("getAutocompleteSourceTag", function (this: unknown, info: {path?: string} | undefined) {
    return info?.path === "<inline:sacredgpt>" ? undefined : sourceTag.call(this, info);
  });
  // /login and /logout run our extension commands of the same name instead of pi's provider picker.
  patch("handleLoginCommand", function () {
    return this.session.prompt("/login");
  });
  patch("showOAuthSelector", function (mode: string) {
    return this.session.prompt(`/${mode}`);
  });
  // Drop them from the slash menu; our own login and logout come back as extension commands.
  for (const name of ["share", "bug", "changelog", "thinking", "login", "logout"]) {
    const i = commands.findIndex((c: {name: string}) => c.name === name);
    if (i >= 0) commands.splice(i, 1);
  }
  if (RU) for (const command of commands) command.description = piLine(command.description);
  // shift+tab switches modes here (see extension.ts); the thinking level is set in /settings.
  const {KEYBINDINGS} = await deep("core", "keybindings.js");
  if (!KEYBINDINGS["app.thinking.cycle"]) throw new Error("pi changed: app.thinking.cycle is gone");
  KEYBINDINGS["app.thinking.cycle"].defaultKeys = [];
  // pi's llama.cpp extension (/llama) adds local models; this product serves only its own.
  const {builtInExtensions} = await deep("extensions", "index.js");
  const llama = builtInExtensions.findIndex((extension: {name: string}) => extension.name === "llama.cpp");
  if (llama < 0) throw new Error("pi changed: the llama.cpp built-in extension is gone");
  builtInExtensions.splice(llama, 1);

  // Code blocks in answers: a language tab above, a gutter down the side, a corner below. Dark ground only, and only
  // while the user has not set an indent of their own.
  const markdownTheme = proto.getMarkdownThemeWithSettings;
  const {theme} = await deep("modes", "interactive", "theme", "theme.js");
  installSessionPicker(pi.SessionSelectorComponent, RU, (color, text) => theme.fg(color, text));
  patch("getMarkdownThemeWithSettings", function () {
    const md = markdownTheme.call(this);
    if (typeof md.resolveLink !== "function") throw new Error("pi changed: resolveLink is gone from the Markdown theme");
    md.resolveLink = localLinks(md.resolveLink);
    if (!dark(theme) || md.codeBlockIndent !== "  ") return md;
    let open = false;
    const line = (text: string) => theme.fg("mdCodeBlockBorder", text);
    return {
      ...md,
      codeBlockIndent: line("│ "),
      // Called with "```lang" or "```" to open a block and "```" to close it, always in pairs.
      codeBlockBorder: (fence: string) => {
        open = fence.length > 3 || !open;
        return open ? line("╭") + (fence.length > 3 ? ` ${theme.fg("muted", fence.slice(3))}` : "") : line("╰");
      },
    };
  });

  patch("updateTerminalTitle", function () {
    this.ui.terminal.setTitle(tabTitle(this.sessionManager));
  });
  // Ctrl+R normally opens a second file handle, so renaming the current row would leave its tab stale.
  const sessions = proto.showSessionSelector;
  patch("showSessionSelector", function () {
    const show = this.showSelector;
    this.showSelector = (create: (done: () => void) => {component: any}) =>
      show.call(this, (done: () => void) => {
        const made = create(done);
        const rename = made.component.renameSession;
        if (rename) made.component.renameSession = (path: string, name: string) =>
          path === this.sessionManager.getSessionFile() ? this.session.setSessionName(name) : rename(path, name);
        return made;
      });
    try {
      return sessions.call(this);
    } finally {
      delete this.showSelector;
    }
  });

  // The transcript is drawn narrower, so the side panel (an overlay on the right, see extension.ts) covers nothing.
  const init = proto.init;
  if (typeof init !== "function") throw new Error("pi changed: InteractiveMode.init is gone");
  proto.init = async function (this: any) {
    await init.call(this);
    // Pi builds the collapsed thinking labels when it receives a message, before render().
    commandView.invalidate = () => this.chatContainer.invalidate();
    const transcript = this.documentContainer;
    // The scrollback renderer has no fixed right edge to dock a panel to.
    if (side.available || this.renderer?.mode !== "fullscreen" || typeof transcript?.render !== "function") return;
    const render = transcript.render.bind(transcript);
    transcript.render = (width: number) => render(width - side.reserve(width));
    side.rows = () => this.transcriptScrollView?.viewportHeight ?? 0;
    side.available = true;
    this.ui.requestRender();
  };

  await drawTools(pi);
  await drawAnswers(pi);
  await drawDialogs(pi);
  await drawEditor(pi);

  setupCli();
  process.env.AI_AGENT = "sacredgpt"; // setupCli exports AI_AGENT=pi to every child process
  await pi.main(argv, {extensionFactories: [{name: "sacredgpt", factory, hidden: true}]});
}
