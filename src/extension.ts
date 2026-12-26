// The pi extension: our provider and nothing else, header, working line, side panel, quota footer, confirmation gate,
// gateway errors, login commands.
import {basename, join, relative as relativePath} from "node:path";
import type {ExtensionAPI, ExtensionContext} from "@earendil-works/pi-coding-agent";
import {commandView, CONFIG_DIR, deleteKey, ownSettings, PROVIDER, readKey, renamePrompt, saveKey, side, toolPathResolver, turn, VERSION} from "./brand.ts";
import {briefActivity} from "./activity.ts";
import {changeSize, DIFF_ADD, DIFF_DEL, gate, isRemembered, LOOP, loopGuard, nextMode, NO_UI, quietRead, readTarget, remember, type GateState} from "./gate.ts";
import {AUTO, BASE_URL, BILLING_URL, exhausted, fetchUsage, formatGatewayError, isQuotaError, KEYS_URL, MODELS, modelName, parseGatewayError, pickFallback, quotaLine, quotaWindows, recoveryAt, SUPPORT_URL, type Usage} from "./gateway.ts";
import {t, when} from "./i18n.ts";
import {activity, band, bar, clip, dark, fit, header, PALETTE, percent, type Seg, short, statusLines, tokensPerSecond, tone, workingFrames} from "./look.ts";
import {login, openBrowser} from "./login.ts";
import {agentRuns, agentTypes, chosenModel, kindsPrompt, modelOf, onAgentsChange, registerAgents} from "./agents.ts";
import {readPrefs, writePref} from "./prefs.ts";
import {estimate, PANEL_MIN_COLUMNS, PANEL_WIDTH, panelLines, type PanelState} from "./panel.ts";
import {checkFiles} from "./check.ts";
import {ASK_NOTIFY_MS, LONG_RUN_MS, notifyDone, notifyOn, progress, TITLE_FRAMES} from "./notify.ts";
import {createRewind} from "./undo.ts";
import {rememberNote} from "./memory.ts";
import {pastPrompts} from "./history.ts";
import {installUpdate, newerVersion} from "./update.ts";
import {currentTopic, promptTopic, tabTitle} from "./session-titles.ts";
import {lastTodos, onTodosChange, pausedTodos, registerTodo, setTodos, todos} from "./todo.ts";
import {registerWebTools} from "./web.ts";
import {registerBtw} from "./btw.ts";
import {registerAsk} from "./ask.ts";
import {PLAN_PROMPT, registerPlanReady} from "./plan.ts";
import {registerHooks} from "./hooks.ts";
import {registerLsp} from "./lsp.ts";
import {registerImage} from "./image.ts";
import {keepAwake} from "./awake.ts";
import {jobs, onJobsChange, registerBackground, stopAll} from "./background.ts";
import {DEFAULT_THINKING, stripOldReasoning, THINKING_LEVELS, THINKING_MAP, type Thinking} from "./thinking.ts";

/** What the launcher needs to know after a one-shot run. */
export const run = {error: undefined as string | undefined, blockedNoUi: false};

// Process-wide on purpose: "allow until exit" must survive /new, which reloads the extension.
// A subagent promises to only read, so it gets no commands allowed for good.
const gateState: GateState = {bypass: false, allowed: new Set(), secretDir: CONFIG_DIR, commands: process.env.SACREDGPT_SUBAGENT ? undefined : join(CONFIG_DIR, "allowed-commands.json")};

// Process-wide for the same reason: "/panel" off must survive /new.
/** Files the agent changed in this session, newest last, with the lines it added and removed. */
/** Notes /remember saved in this session: pi reads AGENTS.md only when a session starts, so until then they ride in the system prompt. */
const notes: string[] = [];
/** The update check runs once per process, not again on /new. */
const update = {asked: false};
const updatesDisabled = Boolean(process.env.SACREDGPT_NO_UPDATE_CHECK);
const changedFiles = new Map<string, {added: number; removed: number}>();
const sizes = new Map<string, {path: string; added: number; removed: number}>();
const checks = {on: process.env.SACREDGPT_CHECK !== "0", changed: new Set<string>(), rounds: 0, declined: new Set<string>()};
/** Lines of a /diff shown before ctrl+o, and kept in the session at most. */
const DIFF_SHOWN = 60;
const DIFF_KEPT = 5000;
const INIT_PROMPT = [
  "Write AGENTS.md at the root of this project: the file a coding agent reads before it starts work here.",
  "Look before you write: the README, the package and build files, CI configuration, and a few central source files. Do not read the whole project.",
  "Put in only what an agent could not guess on its own: the exact commands to install, build, test, lint and run; the layout in a few lines; conventions that differ from the usual ones; traps such as environment variables, services the tests need, and generated files that must not be edited by hand.",
  "No generic advice, nothing that is true of every project. Stay under 80 lines.",
  "If AGENTS.md or CLAUDE.md already exists, improve it rather than starting over, and keep what is still true.",
  "Write it in the language the project's own documentation uses.",
].join("\n");
const REVIEW_PROMPT = [
  "Review the changes below as a careful senior reviewer. Do not change any files.",
  "Read the code around each change that it depends on, not only the diff.",
  "Look for: bugs and wrong behaviour, edge cases that break, security problems, lost or unhandled errors, code that does more than it needs to, missing or broken tests.",
  "Report the findings from most to least severe, each with file:line, what goes wrong and when, and the smallest fix. If nothing serious is wrong, say so plainly. Keep it short and answer in the language the user writes in.",
].join("\n");
const COMMIT_PROMPT = [
  "Commit the current changes of this git repository.",
  "Look first: git status --short, git diff and git diff --staged, and git log --oneline -10 for the style of this repository's messages. If this is not a git repository or nothing changed, say so and stop.",
  "Stage only what belongs to the change. Never stage secrets (.env files, keys, credentials) or build output; leave out a file you are unsure about and say why.",
  "Write the message from what the diff really does, in the style git log shows (language, prefix such as fix:, length), then run git commit.",
  "Do not push, amend, rebase, or change git configuration or hooks.",
].join("\n");
/** How the agent works by default: lean changes, finished work, plain reports. Project instructions can say otherwise. */
export const WORK_STYLE = [
  "How you work, unless the user or the project instructions say otherwise:",
  "- Make the smallest change that fully does the job. Before you write, read the code it touches and find every place the change must reach: callers, tests, fixtures, configuration.",
  "- Use what is already there first: a helper or pattern of this codebase, then the standard library, then a dependency the project already has. Do not add a dependency for a few lines.",
  "- No abstractions, options, wrappers or code for later that nobody asked for. Removing code beats adding it. Keep the structure and conventions the project already has.",
  "- Never cut: input validation where data comes in from outside, error handling that prevents data loss, security, and anything the user asked for. New logic that can break gets a small test or check.",
  "- Comments say why, not what, and only where the code cannot show it.",
  "- Report plainly and briefly. End finished work with one or two lines on what you did not do or did not check, and any risk the user should know.",
].join("\n");
const TIPS = ["tipModes", "tipAsk", "tipBtw", "tipCommit", "tipHistory", "tipBackground", "tipRemember", "tipReview", "tipQueue", "tipDiff", "tipInit", "tipUndo", "tipPlan", "tipPanel", "tipCommands", "tipAgents", "tipLsp", "tipImageGen", "tipCheck", "tipSkills", "tipAlways", "tipCompact", "tipImage"] as const;
/**
 * Whether pi had a reason to ask about trusting a folder when the chat started there. pi decides once per folder, so
 * files that appear later (a git clone or checkout into it) were never part of what the user agreed to.
 */
const askedAtStart = new Map<string, boolean>();
/**
 * Kinds of subagent: the user's own, and the project's once the user has trusted the project. pi counts a folder
 * with nothing it knows of in .sacredgpt as trusted without asking, so that alone is not enough: the trust must be
 * on record (/trust), or pi must have asked about this folder.
 */
const projectTrusted = async (ctx: ExtensionContext) => {
  // Imported here, not at the top: pi must be loaded only after brand.ts has given it our name and folder.
  const {ProjectTrustStore} = await import("@earendil-works/pi-coding-agent");
  return ctx.isProjectTrusted() && (askedAtStart.get(ctx.cwd) === true || new ProjectTrustStore(join(CONFIG_DIR, "agent")).get(ctx.cwd) === true);
};
const kindsOf = async (ctx: ExtensionContext) => agentTypes([join(CONFIG_DIR, "agent", "agents"), ...((await projectTrusted(ctx)) ? [join(ctx.cwd, ".sacredgpt", "agents")] : [])]);
const rewind = createRewind(join(CONFIG_DIR, "snapshots"));
const panel = {on: process.env.SACREDGPT_PANEL !== "0", close: undefined as (() => void) | undefined};
// One column narrower than the panel's own threshold: the transcript can be a column short of the terminal, and the panel must never cover text.
side.reserve = (columns) => (side.available && panel.on && columns >= PANEL_MIN_COLUMNS - 1 ? PANEL_WIDTH + 1 : 0);

const PREFS = join(CONFIG_DIR, "agent", "prefs.json");
/** Each language by its own name, as /settings offers it. */
const LANGUAGES: Record<string, string> = {en: "English", ru: "Русский"};
/** Saved settings beat the environment; notifications and the update check read the environment, so they get it there. */
function applyPrefs(): void {
  const prefs = readPrefs(PREFS);
  commandView.show = prefs.showCommands === true;
  if (typeof prefs.check === "boolean") checks.on = prefs.check;
  if (typeof prefs.panel === "boolean") panel.on = prefs.panel;
  if (typeof prefs.notify === "boolean") process.env.SACREDGPT_NOTIFY = prefs.notify ? "1" : "0";
  if (!updatesDisabled && prefs.updateCheck === true) delete process.env.SACREDGPT_NO_UPDATE_CHECK;
  if (prefs.updateCheck === false) process.env.SACREDGPT_NO_UPDATE_CHECK = "1";
}

export default async (hide: string[], bypass: boolean, welcome = "") => {
  applyPrefs();
  const opened = (gateState.resolve = await toolPathResolver());
  const {ExtensionSelectorComponent} = await import("@earendil-works/pi-coding-agent");
  // Set once per process: pi calls the factory below again on /new and /reload, and that must not undo "/bypass off".
  gateState.bypass = bypass;
  return (pi: ExtensionAPI) => {
  // pi lists every provider it finds a key for; emptied, the built-in ones never show up.
  for (const id of hide) pi.registerProvider(id, {models: []});
  registerHooks(pi, projectTrusted, opened);
  registerWebTools(pi);
  registerBackground(pi);
  registerBtw(pi);
  registerAsk(pi, waiting);
  registerAgents(pi, {bypass: () => gateState.bypass && !gateState.plan, types: kindsOf, settings: PREFS});
  registerTodo(pi);
  pi.registerProvider(PROVIDER, {
    name: "SacredGPT",
    baseUrl: BASE_URL,
    apiKey: "$SACREDGPT_API_KEY",
    api: "openai-completions",
    // pi stamps "pi/<version>" into the User-Agent; model headers win over it.
    headers: {"User-Agent": `sacredgpt/${VERSION}`},
    // The SacredAI models reason when asked to (reasoning_effort); the router answers without reasoning.
    models: MODELS.map((m) => ({
      id: m.id, name: m.name, input: [...m.input], contextWindow: m.contextWindow, maxTokens: 16384,
      ...(m.id === AUTO ? {reasoning: false} : {reasoning: true, thinkingLevelMap: THINKING_MAP}),
      cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
    })),
  });

  let usage: Usage | undefined;
  let rerender = () => {};
  // A full repaint heals rows a terminal lost on its own (a pane that changed height without telling us).
  let repaint = () => {};
  const say = (ctx: ExtensionContext, line: string, level: "info" | "warning" | "error" = "info") => (ctx.hasUI ? ctx.ui.notify(line, level) : console.error(line));
  // Both entry points offer the same explicit choice. Enter alone must never turn bypass on.
  const askMode = t("permissionsAsk");
  const bypassMode = t("permissionsBypass");
  const permissionMenu = (): [string, string[]] => {
    const title = t("permissionsTitle", gateState.bypass ? bypassMode : askMode);
    const plan = gateState.plan ? `\n${t("permissionsPlan")}` : "";
    return [`${title}\n\n${t("permissionsRisk")}\n${t("permissionsHint")}${plan}`, [askMode, bypassMode]];
  };
  const setBypass = (enabled: boolean) => {
    gateState.bypass = enabled;
    // Restore prompts even for groups previously allowed until exit. Saved command rules stay intact.
    if (!enabled) gateState.allowed.clear();
    rerender();
  };
  // The other rows in /settings are saved and take effect at once.
  const onOff = ["true", "false"];
  const setCommands = (show: boolean) => {
    writePref(PREFS, "showCommands", show);
    commandView.show = show;
    commandView.invalidate();
    refreshWork();
    rerender();
  };
  const thinkingName = (level: Thinking) => t(`thinking${level[0].toUpperCase()}${level.slice(1)}` as "thinkingOff");
  const thinking = (): Thinking => readPrefs(PREFS).thinking ?? DEFAULT_THINKING;
  /** The level from /settings, for the models that reason; pi keeps a level per session, so it is set at every start and model change. */
  const applyThinking = (ctx: ExtensionContext) => {
    if (ctx.model?.reasoning) pi.setThinkingLevel(thinking());
  };
  ownSettings.rows = () => [
    {
      id: "sacredgpt-permissions", label: t("permissionsLabel"), description: t("permissionsSetting"), currentValue: gateState.bypass ? bypassMode : askMode,
      submenu: (_value, done) => new ExtensionSelectorComponent(...permissionMenu(), done, () => done()),
    },
    {id: "sacredgpt-commands", label: t("setCommands"), description: t("setCommandsHint"), currentValue: t(commandView.show ? "commandsYes" : "commandsNo"), values: [t("commandsNo"), t("commandsYes")]},
    {id: "sacredgpt-check", label: t("setCheck"), description: t("setCheckHint"), currentValue: String(checks.on), values: onOff},
    {id: "sacredgpt-panel", label: t("setPanel"), description: t("setPanelHint"), currentValue: String(panel.on), values: onOff},
    {id: "sacredgpt-notify", label: t("setNotify"), description: t("setNotifyHint"), currentValue: String(process.env.SACREDGPT_NOTIFY !== "0"), values: onOff},
    {id: "sacredgpt-update", label: t("setUpdate"), description: t("setUpdateHint"), currentValue: String(!process.env.SACREDGPT_NO_UPDATE_CHECK), values: onOff},
    {id: "sacredgpt-language", label: t("setLanguage"), description: t("setLanguageHint"), currentValue: LANGUAGES[readPrefs(PREFS).language ?? ""] ?? t("langAuto"), values: [t("langAuto"), ...Object.values(LANGUAGES)]},
    {id: "sacredgpt-thinking", label: t("setThinking"), description: t("setThinkingHint"), currentValue: thinkingName(thinking()), values: THINKING_LEVELS.map(thinkingName)},
    {id: "sacredgpt-subagents", label: t("setSubagents"), description: t("setSubagentsHint"), currentValue: modelName(chosenModel(PREFS) ?? "") || t("subagentsSame"), values: [t("subagentsSame"), ...MODELS.map((model) => model.name)]},
  ];
  ownSettings.change = (id, value) => {
    if (id === "sacredgpt-permissions") return setBypass(value === bypassMode);
    if (id === "sacredgpt-commands") return setCommands(value === t("commandsYes"));
    const on = value === "true";
    if (id === "sacredgpt-check") writePref(PREFS, "check", (checks.on = on));
    if (id === "sacredgpt-panel") writePref(PREFS, "panel", (panel.on = on));
    if (id === "sacredgpt-notify") writePref(PREFS, "notify", on);
    if (id === "sacredgpt-update") writePref(PREFS, "updateCheck", on);
    if (id === "sacredgpt-subagents") writePref(PREFS, "subagentModel", modelOf(value));
    if (id === "sacredgpt-thinking") {
      writePref(PREFS, "thinking", THINKING_LEVELS.find((level) => thinkingName(level) === value));
      // On the router pi keeps the level at off by itself.
      pi.setThinkingLevel(thinking());
    }
    if (id === "sacredgpt-language") writePref(PREFS, "language", value === LANGUAGES.en ? "en" : value === LANGUAGES.ru ? "ru" : undefined);
    applyPrefs();
    rerender();
  };

  async function refreshUsage() {
    const key = readKey();
    if (!key) return;
    try {
      usage = await fetchUsage(key.key);
    } catch {} // the footer keeps the last known numbers
    rerender();
  }

  /** The current model's window is used up: move to one that still has quota and say so in one line. */
  async function fallBack(ctx: ExtensionContext) {
    const current = ctx.model?.id;
    const next = current && pickFallback(usage, current);
    const model = next && ctx.modelRegistry.find(PROVIDER, next);
    if (!current || !model || !(await pi.setModel(model))) return;
    const at = recoveryAt(usage?.quotas.find((q) => q.model === current));
    say(ctx, t("fallback", modelName(current), at ? t("fallbackUntil", when(at)) : "", modelName(model.id)), "warning");
  }

  /** Fresh numbers for the footer; a used-up current model is left for one that still has quota. */
  async function checkQuota(ctx: ExtensionContext) {
    await refreshUsage();
    const q = usage?.quotas.find((x) => x.model === ctx.model?.id);
    if (q && exhausted(q)) await fallBack(ctx);
  }

  /** The working line carries the model's name, so it is rebuilt when the model or the theme may have changed. Its frames hold the whole text: pi's own "Working" is blanked. */
  const setWorking = (ctx: ExtensionContext) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setWorkingIndicator({frames: workingFrames(t("working", modelName(ctx.model?.id ?? "")), tone(ctx.ui.theme)), intervalMs: 90});
    ctx.ui.setWorkingMessage("");
  };

  // What the side panel shows of the context and the session; measured on events, not on every frame.
  let measured: Pick<PanelState, "context" | "compactAt" | "session"> = {session: {answers: 0, input: 0, output: 0}};
  let sessionSince = Date.now();

  // A line about the session after the chat closes, above pi's own "To resume this session".
  pi.on("session_shutdown", (event, ctx) => {
    if (event.reason === "quit") stopAll();
    const {answers, input, output} = measured.session;
    if (event.reason !== "quit" || ctx.mode !== "tui" || !answers) return;
    const minutes = Math.round((Date.now() - sessionSince) / 60_000);
    const files = [...changedFiles.values()];
    const parts = [
      minutes ? t("exitMinutes", minutes) : t("exitUnderMinute"),
      `${t("sessionAnswers")}: ${answers}`,
      `${t("sessionTokens")} ↑ ${short(input)} ↓ ${short(output)}`,
      ...(files.length ? [t("exitFiles", files.length, files.reduce((sum, f) => sum + f.added, 0), files.reduce((sum, f) => sum + f.removed, 0))] : []),
    ];
    const line = parts.join(" · ");
    // The theme's gold; the chat itself is gone by now, so it is written straight to the terminal.
    process.stdout.write(process.env.NO_COLOR ? `◆ SacredGPT TUI · ${line}\n` : `\x1b[38;2;219;184;110m◆ SacredGPT TUI\x1b[0m \x1b[2m· ${line}\x1b[0m\n`);
  });
  function measure(ctx: ExtensionContext) {
    const sums: Record<string, number> = {user: 0, assistant: 0, toolResult: 0};
    for (const entry of ctx.sessionManager.buildContextEntries()) {
      if (entry.type !== "message") continue;
      const message = entry.message as {role: string; content?: unknown};
      if (message.role in sums) sums[message.role] += estimate(message.content);
    }
    const session = {answers: 0, input: 0, output: 0};
    for (const entry of ctx.sessionManager.getBranch()) {
      const message = entry.type === "message" ? (entry.message as {role: string; usage?: {input: number; output: number; cacheRead: number}}) : undefined;
      if (message?.role !== "assistant" || !message.usage) continue;
      session.answers++;
      session.input += message.usage.input + message.usage.cacheRead;
      session.output += message.usage.output;
    }
    const used = ctx.getContextUsage();
    // What pi counts and the messages do not explain is the system prompt with the tool descriptions.
    const system = used?.tokens ? Math.max(0, used.tokens - sums.user - sums.assistant - sums.toolResult) : estimate(ctx.getSystemPrompt());
    measured = {
      context: used && {window: used.contextWindow, system, you: sums.user, answers: sums.assistant, tools: sums.toolResult},
      // shortcut: 16384 is pi's default reserveTokens; read the setting when someone changes it.
      compactAt: used && Math.floor(((used.contextWindow - 16384) / used.contextWindow) * 100),
      session,
    };
    rerender();
  }

  // How fast the current reply streams: from the request (the wait for the first token) and from its first delta (the rate).
  // The last finished reply's rate stays in the status bar until the next request.
  const speed = {since: 0, first: 0, chars: 0, last: ""};
  const speedLabel = () => {
    if (!speed.since) return speed.last;
    const now = Date.now();
    if (!speed.first) return t("firstToken", ((now - speed.since) / 1000).toFixed(1));
    const rate = tokensPerSecond(speed.chars / 4, speed.first, now);
    return rate === undefined ? "" : `↓ ${t("tokRate", rate)}`;
  };
  // A turn is one request to the model: its start is when the wait for the first token begins.
  pi.on("turn_start", () => {
    Object.assign(speed, {since: Date.now(), first: 0, chars: 0});
  });
  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant" || !speed.since) return;
    // The gateway's own count when it sends one, else the streamed characters at four a token.
    const tokens = event.message.usage?.output || speed.chars / 4;
    const rate = tokensPerSecond(tokens, speed.first, Date.now());
    speed.since = 0;
    if (rate !== undefined) speed.last = `↓ ${t("tokRate", rate)}`;
  });

  // Parallel and nested calls can finish in any order. Keep the latest one still running.
  const activeTools = new Map<string, {brief: string; detail: string}>();
  let work: {ctx: ExtensionContext; since: number; chars: number; phase: string; timer: NodeJS.Timeout} | undefined;
  let waitingForInput = false;
  let checking = false;
  const currentAction = (details = false) => {
    if (waitingForInput) return t("workWaiting");
    if (checking) return t("checkRunning");
    const tool = [...activeTools.values()].at(-1);
    return tool ? (details ? tool.detail : tool.brief) : work?.phase;
  };
  const workLine = () => {
    if (!work) return "";
    const seconds = Math.floor((Date.now() - work.since) / 1000);
    const clock = seconds < 60 ? t("workingSeconds", seconds) : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const action = currentAction(commandView.show);
    if (commandView.show) return [clock, work.chars ? `↓ ${short(work.chars / 4)}` : "", action, t("workingStop")].filter(Boolean).join(" · ");
    const columns = process.stdout.columns ?? 80;
    const step = columns < PANEL_MIN_COLUMNS || !side.reserve(columns) ? todos.findIndex(item => item.status === "in_progress") : -1;
    const task = step >= 0 ? `${step + 1}/${todos.length} ${todos[step].text}` : "";
    return clip("· " + [action, task, clock, t("workingStop")].filter(Boolean).join(" · "), Math.max(12, columns - 26));
  };
  const refreshWork = () => work?.ctx.ui.setWorkingMessage(workLine());
  let letSleep = () => {};
  const loops = loopGuard();
  const stopWork = () => {
    clearInterval(work?.timer);
    activeTools.clear();
    waitingForInput = false;
    work = undefined;
    letSleep();
  };

  const offAgents = onAgentsChange(() => rerender());
  const offJobs = onJobsChange(() => rerender());
  const offTodos = onTodosChange(() => { refreshWork(); rerender(); });
  // From a request until pi has nothing left to do: a spinner in the title and a progress mark on the tab.
  const busy = {since: 0, spin: undefined as NodeJS.Timeout | undefined};
  const title = (ctx: ExtensionContext, frame = "") => {
    ctx.ui.setTitle(tabTitle(ctx.sessionManager, frame));
  };
  const idle = (ctx?: ExtensionContext) => {
    clearInterval(busy.spin);
    busy.spin = undefined;
    progress(false);
    if (ctx) title(ctx);
  };
  // Files the agent changed in this request; the project's checker looks at them before the agent stops.
  pi.on("tool_result", (event, ctx) => {
    const output = event.content.map((part) => (part.type === "text" ? part.text : "")).join("");
    // Our own refusal is not a result of the call: it must not look like a change and start the count over.
    if (output !== LOOP) loops.result(event.toolName, event.input, output);
    const path = (event.input as {path?: unknown}).path;
    if ((event.toolName === "edit" || event.toolName === "write") && !event.isError && typeof path === "string") checks.changed.add(opened(path, ctx.cwd, event.toolName));
    const size = sizes.get(event.toolCallId);
    sizes.delete(event.toolCallId);
    if (!size || event.isError) return;
    const seen = changedFiles.get(size.path) ?? {added: 0, removed: 0};
    changedFiles.delete(size.path); // the newest change goes to the end
    changedFiles.set(size.path, {added: seen.added + size.added, removed: seen.removed + size.removed});
    rerender();
  });
  // A diff is for the user to read: an entry of the session, drawn in the chat and never sent to the model.
  pi.registerEntryRenderer<{since?: string; lines?: string[]}>("sacredgpt-diff", (entry, options, theme) => {
    const {since = "", lines = []} = entry.data ?? {};
    const files = lines.filter((line) => line.startsWith("diff --git")).length;
    const added = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
    const removed = lines.filter((line) => line.startsWith("-") && !line.startsWith("---")).length;
    // git's bookkeeping lines say nothing a reader needs.
    const body = lines.filter((line) => !/^(index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode|\\ No newline)/.test(line));
    const shown = options.expanded ? body : body.slice(0, DIFF_SHOWN);
    const paint = (line: string): Seg => {
      if (line.startsWith("diff --git")) return [(text) => theme.fg("accent", text), ` ▸ ${line.replace(/^diff --git a\/(.*) b\/.*$/, "$1")}`];
      if (line.startsWith("@@")) return [(text) => theme.fg("muted", text), `   ${line.replace(/^(@@[^@]*@@).*/, "$1")}`];
      if (line.startsWith("+")) return [(text) => theme.fg("toolDiffAdded", text), `   ${line}`];
      if (line.startsWith("-")) return [(text) => theme.fg("toolDiffRemoved", text), `   ${line}`];
      return [(text) => theme.fg("dim", text), `   ${line}`];
    };
    return {
      render: (width: number) => [
        "",
        fit(width - 1, [[(text) => theme.fg("accent", text), ` ± ${t("diffTitle", since)}`], [(text) => theme.fg("muted", text), `  ${t("diffCount", files)} · `], [(text) => theme.fg("toolDiffAdded", text), `+${added}`], [(text) => theme.fg("muted", text), " "], [(text) => theme.fg("toolDiffRemoved", text), `−${removed}`]]),
        // On a dark ground added and removed lines get the same tints as the edit tool's diff.
        ...shown.map((line) => {
          const row = fit(width - 1, [paint(line.replace(/\t/g, "  "))]);
          const tint = !dark(theme) || /^(\+\+\+|---)/.test(line) ? undefined : line.startsWith("+") ? PALETTE.added : line.startsWith("-") ? PALETTE.removed : undefined;
          return tint ? band(theme, tint, row, width - 1) : row;
        }),
        ...(body.length > shown.length ? [fit(width - 1, [[(text) => theme.fg("dim", text), `   ${t("diffHidden", body.length - shown.length)} ${options.keyHint("app.tools.expand", t("diffExpand"))}`]])] : []),
      ],
      invalidate() {},
    };
  });
  // The user sees the checker's verdict and its lines; the closing instruction is for the model only.
  pi.registerMessageRenderer("sacredgpt-check", (message, _options, theme) => {
    const [head = "", ...rest] = String(message.content).split("\n\n");
    const lines = rest.slice(0, -1).join("\n").split("\n");
    return {
      render: (width: number) => [
        "",
        fit(width - 1, [[(text) => theme.fg("warning", text), ` ▲ ${head}`]]),
        ...(commandView.show ? lines.map((line) => fit(width - 1, [[(text) => theme.fg("dim", text), `   ${line}`]])) : []),
      ],
      invalidate() {},
    };
  });
  /** A question left unanswered for a while is announced: the user may be in another window while the agent waits. */
  async function waiting<T>(ctx: ExtensionContext, question: Promise<T>): Promise<T> {
    const timer = setTimeout(() => notifyDone("SacredGPT TUI", t("notifyAsk", basename(ctx.cwd))), ASK_NOTIFY_MS);
    // Nothing runs while the user is away from the question, so the computer may sleep until it is answered.
    letSleep();
    try {
      return await question;
    } finally {
      clearTimeout(timer);
      if (work) letSleep = keepAwake();
    }
  }
  /**
   * A checker or a language server that runs the project's own code goes after a yes, kept for the folder, or not in
   * this session. Each has its own yes: tsserver also loads the project's plugins, which tsc does not. With no screen
   * nobody is asked and the answer is no.
   */
  async function allowChecker(ctx: ExtensionContext, checker: "tsc" | "cargo" | "tsserver" | "rust-analyzer"): Promise<boolean> {
    const key = `sacredgpt:check ${checker}`;
    if (isRemembered(gateState, ctx.cwd, key)) return true;
    if (checks.declined.has(`${ctx.cwd}\0${checker}`)) return false;
    const yes = t("checkTscYes");
    if (!ctx.hasUI) return false;
    const question = checker === "tsc" ? t("checkAsk", "TypeScript", "tsc", "node_modules/typescript")
      : checker === "cargo" ? t("checkAsk", "Rust", "cargo check", "build.rs, macros")
        : t("lspAsk", checker, checker === "tsserver" ? "node_modules/typescript, tsconfig plugins" : "build.rs, macros");
    const choice = await waiting(ctx, ctx.ui.select(question, [yes, t("checkTscNo")]));
    if (choice === yes) remember(gateState, ctx.cwd, key);
    else checks.declined.add(`${ctx.cwd}\0${checker}`);
    return choice === yes;
  }
  pi.on("agent_before_settle", async (event, ctx) => {
    // Two rounds of fixes per request at most: a checker that keeps failing must not spend the quota in a loop.
    if (ctx.mode !== "tui" || !checks.on || !checks.changed.size || checks.rounds >= 2) return;
    const files = [...checks.changed];
    checks.changed.clear();
    checking = true;
    ctx.ui.setWorkingMessage(t("checkRunning"));
    rerender();
    const found = await checkFiles(ctx.cwd, files, ctx.signal, (checker) => allowChecker(ctx, checker)).catch(() => undefined);
    checking = false;
    ctx.ui.setWorkingMessage("");
    rerender();
    if (!found) return;
    checks.rounds++;
    const content = `${t("checkFound", found.tool)}\n\n${found.lines.join("\n")}\n\nFix these errors in the files you changed. If an error is not caused by your change, say so instead of changing unrelated code.`;
    return {entries: [...event.entries, {type: "custom_message", customType: "sacredgpt-check", content, display: true}], continue: true};
  });
  pi.on("agent_settled", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    if (todos.some(item => item.status === "in_progress")) setTodos(pausedTodos(todos));
    if (!busy.since) return;
    const took = Date.now() - busy.since;
    busy.since = 0;
    idle(ctx);
    if (took >= LONG_RUN_MS) notifyDone("SacredGPT TUI", t("notifyDone", basename(ctx.cwd), Math.round(took / 1000)));
  });
  pi.on("session_shutdown", () => {
    idle();
    offAgents();
    offJobs();
    offTodos();
    stopWork();
  });

  pi.on("session_start", (_event, ctx) => {
    // Recorded once per folder, in every mode, and never overwritten: later files were not part of the trust decision.
    if (!askedAtStart.has(ctx.cwd)) {
      void import("@earendil-works/pi-coding-agent")
        .then(({hasTrustRequiringProjectResources}) => {
          if (!askedAtStart.has(ctx.cwd)) askedAtStart.set(ctx.cwd, hasTrustRequiringProjectResources(ctx.cwd));
        })
        .catch(() => {});
    }
    applyThinking(ctx);
    if (ctx.mode !== "tui") return;
    if (welcome) ctx.ui.notify(welcome, "info");
    welcome = "";
    if (gateState.bypass) ctx.ui.notify(`${t("bypassOn")}\n${t("permissionsRisk")}`, "warning");
    if (!update.asked && !process.env.SACREDGPT_SUBAGENT && !process.env.SACREDGPT_NO_UPDATE_CHECK) {
      update.asked = true;
      // The answer can come after /new or /resume, when this ctx is no longer usable: then the line is skipped.
      void newerVersion(VERSION)
        .then(async latest => {
          if (!latest || process.env.SACREDGPT_NO_UPDATE_CHECK) return;
          const result = await installUpdate(latest, CONFIG_DIR);
          if (result === "installed") ctx.ui.notify(t("updateInstalled", latest), "info");
          if (result === "manual") ctx.ui.notify(t("updateAvailable", latest, VERSION), "info");
        })
        .catch(() => {});
    }
    rewind.tidy(ctx.cwd);
    void checkQuota(ctx);
    setWorking(ctx);
    setTodos(lastTodos(ctx.sessionManager.getBranch()));
    notes.length = 0;
    changedFiles.clear();
    sessionSince = Date.now();
    measure(ctx);
    panel.close?.();
    // Never resolved on purpose: the panel stays until pi resets the extension UI or the next session replaces it.
    void ctx.ui
      .custom<void>(
        (_tui, theme, _keys, done) => {
          panel.close = () => done();
          const now = (): PanelState => ({
            ...measured, model: modelName(ctx.model?.id ?? ""), quota: quotaWindows(usage, ctx.model?.id ?? ""),
            activity: currentAction(), todos,
            agents: commandView.show ? agentRuns : agentRuns.map(agent => ({...agent, activity: ""})),
            files: [...changedFiles].map(([path, size]) => ({path: relativePath(ctx.cwd, path) || path, ...size})),
            background: jobs.filter(job => job.exit === undefined).map(job => ({id: job.id, command: commandView.show ? job.command : t("workBackground")})),
          });
          // As tall as the transcript at most: below it are the editor, its dialogs and the footer.
          return {invalidate() {}, render: () => panelLines(now(), theme, tone(theme), side.rows())};
        },
        {overlay: true, overlayOptions: {anchor: "top-right", width: PANEL_WIDTH, nonCapturing: true, visible: (columns) => columns >= PANEL_MIN_COLUMNS && side.reserve(columns) > 0}},
      )
      .catch(() => {});
    const empty = !ctx.sessionManager.getEntries().some((entry) => entry.type === "message");
    // One tip per start, so the commands people would not look for get found.
    const tip = t(TIPS[Math.floor(Math.random() * TIPS.length)]);
    ctx.ui.setHeader((tui, theme) => header(tui, theme, `${t("tagline")} · ${VERSION}`, t("hints"), empty, tip));
    ctx.ui.setFooter((tui, theme, footerData) => {
      rerender = () => tui.requestRender();
      repaint = () => tui.requestRender(true);
      return {
        dispose: footerData.onBranchChange(rerender),
        invalidate() {},
        render(width) {
          const paint = tone(theme);
          const gold = (text: string) => paint(0.6, text);
          const dim = (text: string) => theme.fg("dim", text);
          const rest = (text: string) => theme.fg("borderMuted", text);
          const low = (text: string) => theme.fg("warning", text);
          const id = ctx.model?.id;
          const branch = footerData.getGitBranch();
          const used = ctx.getContextUsage()?.percent;
          const surface = dark(theme);
          const ramp = (left: number) => (surface && left > 20 ? paint : undefined);
          // The mode as a pill on the left: plan and bypass can be on together, and then both show.
          const pill = (label: string, color: (typeof PALETTE)[keyof typeof PALETTE], role: "accent" | "mdLink" | "success" | "warning"): Seg => [
            (text) => (surface ? theme.style(text, {fg: PALETTE.surface, bg: color, bold: true}) : theme.inverse(theme.bold(theme.fg(role, text)))),
            ` ${label} `,
          ];
          const modes: Seg[] = [];
          if (gateState.plan) modes.push(pill(t("modePlan"), PALETTE.blue, "mdLink"));
          if (gateState.bypass) modes.push(pill(t("modeBypass"), PALETTE.orange, "warning"));
          if (!modes.length) modes.push(gateState.allowed.has("files") ? pill(t("modeEdits"), PALETTE.green, "success") : pill(t("modeBuild"), PALETTE.gold, "accent"));
          const quota: Seg[] = modes.flatMap((mode, i): Seg[] => (i ? [[dim, " "], mode] : [mode]));
          if (gateState.bypass) quota.push([dim, " /bypass off"]);
          quota.push([(text) => paint(0.85, text), ` ◆ ${id ? modelName(id) : ""}`]);
          const windows = id ? quotaWindows(usage, id) : undefined;
          for (const [label, left] of windows?.bars ?? []) {
            quota.push([dim, `  ${label} `], ...bar(left / 100, 10, left > 20 ? gold : low, rest, ramp(left)), [left > 20 ? dim : low, ` ${left}%`]);
          }
          if (id && !windows) quota.push([dim, `  ${quotaLine(usage, id)}`]);
          // When the bar wraps, the time the quota frees up goes down whole with the second half.
          const place: Seg[] = windows?.resets ? [[dim, `${windows.resets}  `]] : [];
          const rate = speedLabel();
          if (rate) place.unshift([(text) => paint(0.85, text), `${rate}   `]);
          if (used != null) place.push([dim, "ctx "], ...bar(used / 100, 6, used < 80 ? gold : low, rest, ramp(100 - used)), [dim, ` ${percent(used)}  `]);
          place.push([dim, `${basename(ctx.cwd)}${branch ? ` (${branch})` : ""}`]);
          const lines = statusLines(width - 1, quota, place);
          if (surface) return lines.map((line) => band(theme, PALETTE.surface, line, width - 1));
          return lines;
        },
      };
    });
  });
  pi.on("model_select", (_event, ctx) => {
    applyThinking(ctx);
    setWorking(ctx);
    if (ctx.mode === "tui") measure(ctx);
  });
  let warnedAboutImage = false;
  pi.on("agent_start", (_event, ctx) => {
    warnedAboutImage = false;
    loops.reset();
    turn.since = Date.now();
    speed.last = "";
    if (ctx.mode !== "tui") return;
    setWorking(ctx);
    // A finished plan belongs to the previous request.
    if (todos.length && todos.every((item) => item.status === "done")) setTodos([]);
    stopWork();
    work = {ctx, since: Date.now(), chars: 0, phase: t("workStart"), timer: setInterval(refreshWork, 1000)};
    work.timer.unref();
    letSleep = keepAwake();
    ctx.ui.setWorkingMessage(workLine());
    measure(ctx);
  });
  pi.on("message_update", (event) => {
    const update = event.assistantMessageEvent as {type: string; delta?: unknown};
    if (speed.since && typeof update.delta === "string" && update.delta) {
      speed.first ||= Date.now();
      speed.chars += update.delta.length;
    }
    if (!work) return;
    if (typeof update.delta === "string") work.chars += update.delta.length;
    const phase = update.type === "thinking_delta" ? t("workThinking") : update.type === "text_delta" ? t("workAnswer") : update.type === "toolcall_start" ? t("workPrepare") : undefined;
    if (phase && phase !== work.phase) {
      work.phase = phase;
      refreshWork();
    }
  });
  pi.on("before_provider_request", (event) => stripOldReasoning(event.payload));
  pi.on("tool_execution_start", (event) => {
    if (!work) return;
    activeTools.set(event.toolCallId, {brief: briefActivity(event.toolName, event.args), detail: activity(event.toolName, event.args)});
    refreshWork();
  });
  pi.on("tool_execution_end", (event) => {
    if (!work) return;
    activeTools.delete(event.toolCallId);
    work.phase = t("workResult");
    refreshWork();
  });
  pi.on("ui_prompt_start", () => {
    if (!work && !checking) return;
    waitingForInput = true;
    refreshWork();
  });
  pi.on("ui_prompt_end", () => {
    waitingForInput = false;
    refreshWork();
  });
  pi.on("turn_end", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    measure(ctx);
    repaint();
  });
  pi.on("session_compact", (_event, ctx) => {
    if (ctx.mode === "tui") measure(ctx);
  });
  pi.on("agent_end", async (_event, ctx) => {
    if (ctx.mode !== "tui") return; // a one-shot run is about to exit: nothing to show or switch
    stopWork();
    ctx.ui.setWorkingMessage("");
    measure(ctx);
    repaint();
    await checkQuota(ctx);
  });

  pi.on("message_end", async (event, ctx) => {
    const message = event.message;
    // pi replaces images with text for a text-only model, including images returned by read.
    if (!warnedAboutImage && ctx.model && !ctx.model.input.includes("image") &&
        (message.role === "user" || message.role === "toolResult") &&
        Array.isArray(message.content) && message.content.some(part => part.type === "image")) {
      warnedAboutImage = true;
      say(ctx, t("imageUnsupported", modelName(ctx.model.id)), "warning");
    }
    if (message.role !== "assistant") return;
    if (message.stopReason !== "error") {
      if (message.stopReason !== "aborted") run.error = undefined;
      return;
    }
    const error = parseGatewayError(message.errorMessage);
    run.error = error ? formatGatewayError(error) : message.errorMessage || "error";
    if (!error) return;
    if (isQuotaError(error)) {
      await refreshUsage();
      await fallBack(ctx);
    }
    // Shown as the gateway sent it: status, code and message first, our hint on the next line.
    return {message: {...message, errorMessage: run.error}};
  });

  // A tool must not change files before the snapshot of the folder is taken.
  let snapshot: Promise<unknown> = Promise.resolve();
  pi.on("before_agent_start", (event, ctx) => {
    if (ctx.mode !== "tui" || process.env.SACREDGPT_SUBAGENT) return;
    if (event.messageType === "user") {
      if (!pi.getSessionName()) {
        const topic = currentTopic(ctx.sessionManager) ?? promptTopic(event.prompt);
        if (topic) pi.setSessionName(topic);
      }
      title(ctx);
      snapshot = rewind.take(ctx.cwd, event.prompt ?? "");
      checks.rounds = 0;
    }
    if (busy.since) return;
    busy.since = Date.now();
    progress(true);
    if (!notifyOn()) return;
    let frame = 0;
    busy.spin = setInterval(() => title(ctx, TITLE_FRAMES[frame++ % TITLE_FRAMES.length]), 160);
    busy.spin.unref();
  });
  pi.on("tool_call", async (event, ctx) => {
    // A model stuck on one call burns the user's quota for nothing.
    if (loops.seen(event.toolName, event.input)) return {block: true, reason: LOOP};
    await snapshot;
    // Diff lines in the question get the theme's diff colours.
    const paint = (title: string) =>
      title.split("\n").map((line) => (line.startsWith(DIFF_ADD) ? ctx.ui.theme.fg("toolDiffAdded", line) : line.startsWith(DIFF_DEL) ? ctx.ui.theme.fg("toolDiffRemoved", line) : line)).join("\n");
    const ask = ctx.hasUI ? (title: string, options: string[]) => waiting(ctx, ctx.ui.select(paint(title), options, {blockedKind: "permission"})) : undefined;
    const input = event.input as Record<string, unknown>;
    const reason = await gate(event.toolName, input, gateState, ask, ctx.cwd);
    if (!reason) {
      // Measured now, while the file is still as it was; counted when the change succeeds.
      if ((event.toolName === "edit" || event.toolName === "write") && typeof input.path === "string") {
        sizes.set(event.toolCallId, {path: opened(input.path, ctx.cwd, event.toolName), ...changeSize(event.toolName, input, readTarget(event.toolName, gateState, input, ctx.cwd))});
      }
      return;
    }
    if (reason === NO_UI) run.blockedNoUi = true;
    return {block: true, reason};
  });

  // Without a key pi answers with its own provider-login text; say ours instead.
  pi.on("input", async (_event, ctx) => {
    // The user asked again ("run it once more"): what follows is not the model going round in circles.
    loops.reset();
    if (await ctx.modelRegistry.getApiKeyForProvider(PROVIDER).catch(() => undefined)) return;
    say(ctx, t("noKeyChat"), "warning");
    return {action: "handled"};
  });

  pi.on("before_agent_start", async (event, ctx) => ({
    systemPrompt:
      `${renamePrompt(event.systemPrompt)}\n\nAlways answer in the language the user writes in.\n\n${WORK_STYLE}` +
      (ctx.mode === "tui" && !process.env.SACREDGPT_SUBAGENT
        ? "\nFor work with several steps, use todo before starting and keep the active step and completed steps current. Use short, plain task names in the user's language. When you discover something important or hit a blocker, briefly tell the user what it means before the next tool call. Avoid narrating routine actions or quoting commands and logs unless requested."
        : "") +
      (process.env.SACREDGPT_SUBAGENT ? "" : kindsPrompt(await kindsOf(ctx))) +
      (notes.length ? `\n\nThe user has just added these rules to the project instructions; follow them:\n${notes.map((note) => `- ${note}`).join("\n")}` : "") +
      (gateState.plan
        ? `\n\n${PLAN_PROMPT}`
        : ""),
  }));

  let pendingLogin: AbortController | undefined;
  pi.registerCommand("login", {
    description: t("cmdLogin"),
    handler: async (_args, ctx) => {
      // Not awaited: the chat stays usable while the browser confirmation is pending.
      pendingLogin?.abort();
      const mine = (pendingLogin = new AbortController());
      login({say: (line) => say(ctx, line), save: saveKey, signal: mine.signal}).then(
        (lines) => {
          say(ctx, lines.join("\n"));
          void refreshUsage();
        },
        (error) => mine.signal.aborted || say(ctx, error instanceof Error ? error.message : String(error), "error"),
      );
    },
  });
  pi.registerCommand("logout", {
    description: t("cmdLogout"),
    handler: async (_args, ctx) => {
      pendingLogin?.abort();
      if (readKey()?.source !== "stored") return say(ctx, t("notLoggedIn"));
      await deleteKey();
      say(ctx, t("loggedOut", KEYS_URL) + (process.env.SACREDGPT_API_KEY ? `\n${t("logoutEnvStays")}` : ""));
    },
  });
  for (const [name, description, url] of [["upgrade", t("cmdUpgrade"), BILLING_URL], ["support", t("cmdSupport"), SUPPORT_URL]] as const) {
    pi.registerCommand(name, {
      description,
      handler: async (_args, ctx) => {
        // The address is shown too: over SSH there is no browser to open.
        say(ctx, t("opened", url));
        openBrowser(url);
      },
    });
  }
  pi.registerCommand("undo", {
    description: t("cmdUndo"),
    handler: async (_args, ctx) => {
      if (!ctx.isIdle()) return say(ctx, t("undoBusy"), "warning");
      await snapshot;
      const list = [...rewind.snapshots].reverse();
      if (!list.length) return say(ctx, t(rewind.off ? "undoOff" : "undoNone"));
      const labels = list.map((s, i) => `${i + 1}. ${new Date(s.at).toTimeString().slice(0, 5)}  ${s.label || "..."}`);
      const picked = list.length === 1 ? labels[0] : await ctx.ui.select(t("undoPick"), labels);
      const target = list[labels.indexOf(picked ?? "")];
      if (!target) return;
      try {
        const changes = await rewind.changes(ctx.cwd, target);
        if (!changes.length) return say(ctx, t("undoNothing"));
        const mark = {A: "+", D: "-", M: "~"};
        const shown = changes.slice(0, 15).map((change) => `  ${mark[change.status] ?? "~"} ${change.path}`);
        if (changes.length > 15) shown.push(`  ${t("undoMore", changes.length - 15)}`);
        const yes = t("undoYes", changes.length);
        if ((await ctx.ui.select(`${t("undoAsk", target.label)}\n\n${shown.join("\n")}\n`, [yes, t("undoCancel")])) !== yes) return;
        // The folder as it is now becomes a snapshot too, so an undo can be undone.
        // Without that snapshot this undo could not be reversed, so it does not run.
        if (!(await rewind.take(ctx.cwd, t("undoBefore")))) return say(ctx, t("undoNoSafety"), "error");
        const kept = await rewind.restore(ctx.cwd, target, changes);
        say(ctx, t("undoDone", changes.length - kept.length) + (kept.length ? `\n${t("undoKept", kept.length)}\n${kept.slice(0, 10).map((path) => `  ${path}`).join("\n")}` : ""));
      } catch (error) {
        say(ctx, t("undoFailed", error instanceof Error ? error.message : String(error)), "error");
      }
    },
  });
  pi.registerCommand("diff", {
    description: t("cmdDiff"),
    handler: async (args, ctx) => {
      await snapshot;
      const from = args.trim() === "all" ? rewind.snapshots[0] : rewind.snapshots.at(-1);
      if (!from) return say(ctx, t(rewind.off ? "undoOff" : "undoNone"));
      try {
        const patch = await rewind.patch(ctx.cwd, from);
        if (!patch.trim()) return say(ctx, t("undoNothing"));
        pi.appendEntry("sacredgpt-diff", {since: from.label, lines: patch.replace(/\r\n/g, "\n").split("\n").slice(0, DIFF_KEPT)});
      } catch (error) {
        say(ctx, t("diffFailed", error instanceof Error ? error.message : String(error)), "error");
      }
    },
  });
  pi.registerCommand("init", {
    description: t("cmdInit"),
    handler: async (_args, ctx) => {
      if (!ctx.isIdle()) return say(ctx, t("busyCommand", "/init"), "warning");
      pi.sendUserMessage(INIT_PROMPT);
    },
  });
  pi.registerCommand("remember", {
    description: t("cmdRemember"),
    handler: async (args, ctx) => {
      const note = args.trim();
      if (!note) return say(ctx, t("rememberUsage"), "warning");
      try {
        say(ctx, t("rememberSaved", relativePath(ctx.cwd, rememberNote(ctx.cwd, note))));
        notes.push(note);
      } catch (error) {
        say(ctx, t("rememberFailed", error instanceof Error ? error.message : String(error)), "error");
      }
    },
  });
  // Shift+Tab can leave bypass, but never enter it.
  pi.registerShortcut("shift+tab", {
    description: t("keyModes"),
    handler: async () => {
      if (gateState.bypass) return setBypass(false);
      nextMode(gateState);
      rerender();
    },
  });
  // Not ctrl+r: pi keeps it for renaming in the session picker and warns about the clash at every start.
  pi.registerShortcut("alt+r", {
    description: t("keyHistory"),
    handler: async (ctx) => {
      if (!ctx.hasUI) return;
      // Imported here: pi must load only after brand.ts has named it (see kindsOf).
      const [{getSelectListTheme, SessionManager}, {fuzzyFilter, Input, SelectList}] = await Promise.all([import("@earendil-works/pi-coding-agent"), import("@earendil-works/pi-tui")]);
      const sessions = (await SessionManager.list(ctx.cwd)).sort((a, b) => b.modified.getTime() - a.modified.getTime()).slice(0, 50);
      // Our own commands send long prompts of their own; those are not what the user typed.
      const prompts = pastPrompts(sessions.map((session) => session.path), (text) => [INIT_PROMPT, REVIEW_PROMPT, COMMIT_PROMPT].some((prompt) => text.startsWith(prompt.slice(0, 60))));
      if (!prompts.length) return say(ctx, t("historyEmpty"));
      const picked = await ctx.ui.custom<string | undefined>((tui, theme, keys, done) => {
        const input = new Input({prompt: theme.fg("accent", "› ")});
        input.focused = true;
        let list = new SelectList([], 10, getSelectListTheme());
        const build = () => {
          const items = fuzzyFilter(prompts, input.getValue(), (text) => text).map((text) => ({value: text, label: text.replace(/\s+/g, " ")}));
          list = new SelectList(items, 10, getSelectListTheme());
          list.onSelect = (item) => done(item.value);
          list.onCancel = () => done(undefined);
        };
        build();
        const listKeys = ["tui.select.up", "tui.select.down", "tui.select.pageUp", "tui.select.pageDown", "tui.select.confirm", "tui.select.cancel"] as const;
        return {
          render: (width: number) => [theme.fg("accent", theme.bold(t("historyTitle"))), ...input.render(width), ...list.render(width), theme.fg("dim", t("historyHint"))],
          handleInput: (data: string) => {
            if (listKeys.some((key) => keys.matches(data, key))) list.handleInput(data);
            else {
              input.handleInput(data);
              build();
            }
            tui.requestRender();
          },
          invalidate: () => {},
        };
      });
      if (picked) ctx.ui.setEditorText(picked);
    },
  });
  pi.registerCommand("review", {
    description: t("cmdReview"),
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) return say(ctx, t("busyCommand", "/review"), "warning");
      // The files changed in this session are named, so a review works in a folder without git too.
      const files = [...changedFiles.keys()].map((path) => relativePath(ctx.cwd, path) || path);
      const scope = files.length ? `The files changed in this session: ${files.join(", ")}. Also any uncommitted changes, if this is a git repository.` : "The uncommitted changes of this git repository (git status, git diff, git diff --staged).";
      pi.sendUserMessage([REVIEW_PROMPT, `What to review: ${scope}`, ...(args.trim() ? [`Pay special attention to: ${args.trim()}`] : [])].join("\n"));
    },
  });
  pi.registerCommand("commit", {
    description: t("cmdCommit"),
    handler: async (args, ctx) => {
      if (!ctx.isIdle()) return say(ctx, t("busyCommand", "/commit"), "warning");
      pi.sendUserMessage([COMMIT_PROMPT, ...(args.trim() ? [`The user adds: ${args.trim()}`] : [])].join("\n"));
    },
  });
  pi.registerCommand("check", {
    description: t("cmdCheck"),
    handler: async (args, ctx) => {
      checks.on = args.trim() === "on" || (args.trim() !== "off" && !checks.on);
      say(ctx, t(checks.on ? "checkOn" : "checkOff"));
    },
  });
  pi.registerCommand("plan", {
    description: t("cmdPlan"),
    handler: async (args, ctx) => {
      const task = ["on", "off"].includes(args.trim()) ? "" : args.trim();
      if (task && !ctx.isIdle()) return say(ctx, t("busyCommand", "/plan"), "warning");
      gateState.plan = task !== "" || args.trim() === "on" || (args.trim() !== "off" && !gateState.plan);
      rerender();
      if (task) return pi.sendUserMessage(task);
      if (gateState.plan) return say(ctx, t("planOn"));
      say(ctx, t("planOff"));
      // A finished plan is the usual reason to leave plan mode: offer to start on it at once.
      if (todos.length && ctx.isIdle()) {
        const go = t("planGo");
        if ((await ctx.ui.select(t("planAsk"), [go, t("planLater")])) === go) pi.sendUserMessage("The plan is approved. Carry it out.");
      }
    },
  });
  registerImage(pi, {resolvePath: opened});
  registerLsp(pi, {
    allow: (ctx, server) => allowChecker(ctx, server === "tsserver" ? "tsserver" : "rust-analyzer"),
    resolvePath: opened,
    readable: (path, cwd) => quietRead(path, gateState, cwd),
  });
  // rerender is set once the screen is up, so it is looked up at call time.
  registerPlanReady(pi, gateState, waiting, () => rerender());
  pi.registerCommand("commands", {
    description: t("cmdCommands"),
    handler: async (args, ctx) => {
      const action = args.trim();
      if (!["", "on", "off"].includes(action)) return say(ctx, t("cmdCommands"), "warning");
      setCommands(action ? action === "on" : !commandView.show);
      say(ctx, t(commandView.show ? "commandsShown" : "commandsHidden"));
    },
  });
  pi.registerCommand("panel", {
    description: t("cmdPanel"),
    handler: async (_args, ctx) => {
      panel.on = !panel.on;
      rerender();
      if (panel.on && (process.stdout.columns ?? 0) < PANEL_MIN_COLUMNS) say(ctx, t("panelNarrow", PANEL_MIN_COLUMNS));
    },
  });
  const permissions = async (args: string, ctx: ExtensionContext) => {
    const action = args.trim();
    if (action !== "off" && (!ctx.hasUI || !["", "on"].includes(action))) return say(ctx, t("permissionsUsage"), "warning");
    const choice = action === "off" ? askMode : await ctx.ui.select(...permissionMenu(), {blockedKind: "permission"});
    if (choice !== askMode && choice !== bypassMode) return;
    setBypass(choice === bypassMode);
    say(ctx, t(gateState.bypass ? "bypassOn" : "bypassOff"), gateState.bypass ? "warning" : "info");
  };
  pi.registerCommand("permissions", {description: t("cmdPermissions"), handler: permissions});
  pi.registerCommand("bypass", {description: t("cmdBypass"), handler: permissions});
  };
};
