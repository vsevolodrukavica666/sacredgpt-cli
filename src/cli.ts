// The launcher: our own subcommands and checks first, then pi under our name.
import {builtinProviderIds, defaultTheme, deleteKey, ensureSearchTools, hasDefaultModel, prepare, readKey, runPi, saveKey, setDefaultModelOnce, useProxy, VERSION} from "./brand.ts";
import {doctor} from "./doctor.ts";
import extension, {run} from "./extension.ts";
import {fetchUsage, KEYS_URL, pickDefaultModel, PLANS_URL} from "./gateway.ts";
import {t} from "./i18n.ts";
import {login} from "./login.ts";

// pi's package manager and its own provider login: not part of this product.
const HIDDEN = new Set(["install", "remove", "uninstall", "update", "list", "config", "auth"]);

// Taken out of the arguments here: pi would read the word after an unknown flag as its value.
const BYPASS = "--bypass-confirmations";
// After "--" even a literal flag is prompt text, including tasks sent to subagents.
const args = process.argv.slice(2);
const separator = args.indexOf("--");
const argv = args.filter((arg, i) => arg !== BYPASS || (separator !== -1 && i > separator));
const bypass = argv.length !== args.length;
const has = (...flags: string[]) => flags.some((flag) => argv.includes(flag));

/** Runs the login flow in the console; returns the lines it ended with, or nothing when it failed. */
async function consoleLogin(): Promise<string | undefined> {
  try {
    const done = (await login({say: (line) => console.log(line), save: saveKey})).join("\n");
    console.log(done);
    return done;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

/** First start: the model follows the plan. Nothing is saved when the account cannot be read; the next start tries again. */
async function pickModelByPlan(): Promise<void> {
  const key = readKey();
  if (!key || hasDefaultModel()) return;
  try {
    setDefaultModelOnce(pickDefaultModel(await fetchUsage(key.key, AbortSignal.timeout(10_000))));
  } catch {}
}

async function main(): Promise<number | undefined> {
  if (argv[0] !== "mcp" && has("--help", "-h")) {
    console.log(t("help", PLANS_URL));
    return 0;
  }
  // Answered here: going through pi would load all of it for one line (1.5 s against 0.1 s).
  if (argv.length === 1 && has("--version", "-v")) {
    console.log(VERSION);
    return 0;
  }
  if (HIDDEN.has(argv[0])) {
    console.error(t("noSubcommand", argv[0]));
    return 2;
  }
  if (argv[0] === "doctor") return doctor();

  await useProxy();
  if (argv[0] === "login") {
    if (!(await consoleLogin())) return 1;
    await pickModelByPlan();
    return 0;
  }
  if (argv[0] === "logout") {
    if (readKey()?.source === "stored") {
      await deleteKey();
      console.log(t("loggedOut", KEYS_URL));
    } else console.log(t("notLoggedIn"));
    if (process.env.SACREDGPT_API_KEY) console.log(t("logoutEnvStays"));
    return 0;
  }

  let welcome = "";
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY) && !has("-p", "--print", "--mode");
  // Managing MCP servers (sacredgpt mcp add/list/remove) is pi's own subcommand and needs no key or model.
  const mcp = argv[0] === "mcp";
  if (!mcp && !has("--version", "-v", "--export", "--api-key")) {
    if (!readKey()) {
      // A person at a terminal gets the login flow right away; a script gets a message and a failure.
      if (!interactive) {
        console.error(t("noKey", KEYS_URL));
        return 1;
      }
      // The chat clears the screen, so the account line is repeated inside it.
      welcome = (await consoleLogin()) ?? "";
      if (!welcome) return 1;
    }
    await pickModelByPlan();
    if (interactive) await ensureSearchTools().catch(() => {});
  }

  let theme: string | undefined;
  try {
    if (interactive && !mcp && !has("--use-theme")) theme = defaultTheme();
  } catch {} // a theme that cannot be written costs the colours, not the start
  await runPi(theme ? ["--use-theme", theme, ...argv] : argv, await extension(await builtinProviderIds(), bypass, welcome));
  // pi's one-shot mode exits 0 on a failed request in JSON mode; a failed run is a failed run.
  if (run.blockedNoUi) console.error(t("noUiHint"));
  return run.error && !interactive ? 1 : undefined;
}

try {
  const code = await main();
  if (code !== undefined) process.exitCode = code;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
