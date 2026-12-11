# Spike: branded `sacredgpt` CLI on pi as a dependency

Date: 2026-12-10. pi: `@earendil-works/pi-coding-agent` **1.9.0**, pinned exactly. Node v24.22.1 (Windows 11) and v24.24.0 (Debian container on a Linux test host).

> This file is the record of the spike (0.0.1) and is kept as history. Since 0.1 the list of pi internals the package leans on lives at the top of `src/brand.ts`, and the checks below are repeated by `npm test` and `scripts/smoke.mjs`.

## Verdict

**The dependency is enough. No fork needed for 0.1.**

The whole thing is ~95 lines: `bin/sacredgpt.js` (51) and `extension/index.js` (44). It leans on seven pieces of pi that are not public API (listed in "What this leans on"), so the version stays pinned and each pi bump gets a re-run of `scripts/`.

## Q1. Can the command name and config dir change without a fork? Yes, via `PI_PACKAGE_DIR`

pi takes `APP_NAME`, `CONFIG_DIR_NAME` and `VERSION` from `<getPackageDir()>/package.json` (`piConfig.name`, `piConfig.configDir`). `getPackageDir()` honours the documented env var `PI_PACKAGE_DIR` (`dist/config.js:334`), and it is read before `piConfig` (`config.js:488`).

So `bin/sacredgpt.js` writes a shadow package dir at `~/.sacredgpt/pkg/` on every start:

- `package.json` = `{name:"sacredgpt", version:<ours>, piConfig:{name:"sacredgpt", configDir:".sacredgpt"}}`
- `dist`, `docs`, `examples` = junctions (Windows, no admin needed) or symlinks (Linux) into pi's real package. pi resolves themes, assets and the HTML export template as `<packageDir>/dist/...`, so those links are required.

then sets `PI_PACKAGE_DIR` and imports pi's exported `main()`. Calling `main()` instead of pi's `cli.js` is what lets us pass an inline extension (`main(argv, {extensionFactories})`), so no `-e` argument shows up.

Not needed: `piConfig` in our own package.json (pi never reads it, it reads the package it lives in), forking, or `--agent-dir`.

Evidence (Windows, with `USERPROFILE`/`HOME` pointed at an empty temp dir so any stray `~/.pi` would be visible):

```
> sacredgpt --version
0.0.1
> sacredgpt --help | head -1
sacredgpt - AI coding assistant with read, bash, edit, write tools
> ls -A $FAKEHOME            # after --list-models and a -p run
.sacredgpt
> ls $FAKEHOME/.sacredgpt $FAKEHOME/.sacredgpt/agent
agent  pkg
auth.json  models-store.json  sessions
> cat $FAKEHOME/.sacredgpt/pkg/package.json
{"name":"sacredgpt","version":"0.0.1","piConfig":{"name":"sacredgpt","configDir":".sacredgpt"}}
```

Linux container, clean `node:24`, package installed from the `npm pack` tarball:

```
== home
.bashrc  .npm  .profile  .sacredgpt
-- .sacredgpt:   agent  pkg
-- agent:        auth.json  models-store.json  sessions
~/.pi absent
```

Derived names follow the brand too, per pi's source (not exercised): the agent-dir env var becomes `SACREDGPT_CODING_AGENT_DIR`, the process title `sacredgpt`.

On the real Windows home, `~/.pi` was not touched by us. The only file that changed during the spike was a session under `~/.pi/agent/sessions/--D--Projects-TGParse--/`, which is the owner's own pi running in another terminal.

## Q2. Can built-in providers be hidden without a fork? Yes, with a caveat

Without any action, `--list-models` shows only our four models, because pi lists only providers that have credentials. As soon as the user has any foreign key in the environment it leaks:

```
> OPENAI_API_KEY=x ANTHROPIC_API_KEY=y node <plain bin> --list-models | awk '{print $1}' | sort | uniq -c
     16 anthropic
     41 openai
      4 sacredgpt
```

Fix: the extension calls `pi.registerProvider(id, {models: []})` for every id from `builtinProviders()` (`@earendil-works/pi-ai/providers/all`). The legacy form with `models` replaces that provider's catalog, so it ends up empty and drops out of `--list-models`, `/model` and the model cycler:

```
> OPENAI_API_KEY=x node bin/sacredgpt.js --list-models
provider   model              context  max-out  thinking  images
sacredgpt  sacredai-apostate  1.0M     16.4K    no        no
sacredgpt  sacredai-archon    1.0M     16.4K    no        no
sacredgpt  sacredai-heretic   1.0M     16.4K    no        yes
sacredgpt  sacredgpt-auto     1.0M     16.4K    no        no
```

Same output in the Linux container. `/model` in the TUI shows exactly the four, tagged `[sacredgpt]`.

Caveat: the foreign providers are emptied, not removed. Their keys are still read from env, they still appear in `--help`'s env var list, and `/login` (pi's own, with a "Radius" entry) still knows them, which is why `/login` and `/logout` are neutralised below.

## Q3. Which pi traces are visible, and which go away without a fork

| Trace | Visible to the user? | Without fork |
|---|---|---|
| Header / footer / banner | Yes | **Replaced** with `ctx.ui.setHeader` / `setFooter` (session_start). Verified on Windows (terminal tab) and in tmux on Linux. |
| `/share`, `/bug`, `/changelog` | Yes, in the slash menu and when typed | **Removed.** The menu list `BUILTIN_SLASH_COMMANDS` is a mutable exported array, so we splice it. The typed command is dispatched by a hardcoded string compare in the editor to `InteractiveMode` methods, so those methods are replaced on the prototype. Verified in tmux: typing `/share`, `/bug x`, `/changelog` each prints `Warning: Not available in sacredgpt.` and nothing leaves the machine. Belt and braces: `PI_RADIUS_GATEWAY=http://127.0.0.1:9`. |
| `/login`, `/logout` | Yes | **Removed from menu**, `/login` neutralised the same way. Pi's flow shows "Sign in with an account / API key / Radius". `/logout` typed is not patched yet (it calls `showOAuthSelector("logout")` inline). 0.1 needs our own login anyway. |
| Self-update | `sacredgpt update` exists | **Not a risk.** Version check is off (`PI_SKIP_VERSION_CHECK`, plus `PI_OFFLINE`). Because we run from a shadow dir, not `node_modules`, pi cannot work out an install method; `sacredgpt update` printed `Could not determine latest sacredgpt version.` The subcommand still shows in `--help`. |
| Network to pi.dev | No | **None at startup.** Ran the TUI through a logging CONNECT proxy with `PI_OFFLINE` unset and only `PI_SKIP_VERSION_CHECK=1`: the only host contacted was `github.com` (fd and ripgrep download). We still set `PI_OFFLINE=1` as a guarantee (catalog refresh, version check). Cost: fd and ripgrep are not downloaded (see below). |
| User-Agent | Yes, to our gateway | **Replaced.** pi sends `pi/<ver> (win32; node/...; x64)`. The `before_provider_headers` hook did NOT change it, but `headers: {"User-Agent": ...}` on the provider does (model headers win over pi's identity headers). Server now sees `sacredgpt/0.0.1`. |
| System prompt says "running inside pi" and "Pi documentation" | Yes, to the model | **Replaced** in `before_agent_start`. Checked on the wire with a local spy server: `running inside sacredgpt, a coding agent harness`, `Harness documentation`. The docs paths in the prompt point at `~/.sacredgpt/pkg/docs/...` (junction into pi's docs). |
| `AI_AGENT=pi`, `PI_CODING_AGENT=true` in tool subprocess env | Yes, to anything the agent runs | **`AI_AGENT` overridden** to `sacredgpt` after `setupCli()` (verified through the bash tool). `PI_CODING_AGENT=true` is left alone, pi may read it. |
| `--help` env var list | Yes | Remains: lists ~40 foreign providers' env vars. Cosmetic, needs a custom `--help`. |
| `sacredgpt install / remove / update / config` (pi packages) | Yes, in `--help` | Remains. Not harmful, can be hidden by handling those subcommands in our bin before calling `main()`. |
| HTML export (`/export`), session files | Maybe | Not checked for pi branding. |
| "No models available. Use /login ..." message | When no key is set | Remains, wording is pi's. Our bin should check for a key before `main()` and print its own message. |
| pi attribution to providers (`HTTP-Referer: pi.dev`, etc.) | OpenRouter/NVIDIA/OpenCode only | N/A for our gateway. |
| `README.md`, `CHANGELOG.md` | Only via paths in the prompt / `/changelog` | Not linked into the shadow dir; `/changelog` is removed. |

## What was built

- `package.json`: `sacredgpt@0.0.1`, `bin.sacredgpt`, dependency `@earendil-works/pi-coding-agent` `1.9.0` (exact), `private: true`, nothing published.
- `bin/sacredgpt.js`: shadow package dir, env, deep-imports, prototype patches, `main()`.
- `extension/index.js`: provider `sacredgpt` (`https://sacredgpt.pro/v1`, `openai-completions`, key from `$SACREDGPT_API_KEY`, four models), hides built-in providers, header, footer, User-Agent, prompt rewrite. `SACREDGPT_BASE_URL` overrides the base URL (used for the spy-server tests; keep it for dev, drop or document for release).
- `scripts/linux-check.sh`, `scripts/linux-tui.sh`: what ran in the container.
- No upstream-provider name appears anywhere in this repo.

## Live checks

Windows, this PC (key from env, never printed):

```
> sacredgpt --list-models            -> only the four sacredgpt models (see Q2)
> sacredgpt --model sacredgpt/sacredai-heretic -p "Read note.txt in the current directory and tell me what is in it."
The file `note.txt` contains one line: the secret word is PELICAN-7731      (exit 0)
```

The tool call is in the session file (`~/.sacredgpt/agent/sessions/.../*.jsonl`): `"type":"toolCall","name":"read","arguments":{"path":"note.txt"}`. Same result when the package is installed from `npm pack` into a clean dir and run through `node_modules/.bin/sacredgpt.cmd`.

Linux: `npm pack` tarball copied to a Linux test host, installed into a fresh `node:24` container (`npm i /pkg/sacredgpt-0.0.1.tgz`), key passed through the environment of one `docker run` (read from stdin on that host, not stored there or in the image). `--list-models` with a foreign `OPENAI_API_KEY` set showed four models; `-p` on `sacredai-heretic` read the file via the `read` tool (exit 0); `~/.pi` absent; TUI under tmux showed our header and footer; the slash menu for `/s` and `/b` has no `share`/`bug`.

Interactive screen (Windows, terminal tab, no key set):

```
  SacredGPT  terminal agent (spike)

[Context]
  AGENTS.md
...
 Warning: No models available. Use /login ...
────────────────────────────────────────
────────────────────────────────────────
 sacredgpt.pro | quota footer goes here
```

## What this leans on (breaks on a pi bump)

1. `PI_PACKAGE_DIR` and the layout `<dir>/dist/modes/interactive/{theme,assets}`, `dist/core/export-html` (documented env var, undocumented layout).
2. Deep imports by file URL, bypassing the `exports` map: `dist/cli/setup.js` (`setupCli`), `dist/core/slash-commands.js` (`BUILTIN_SLASH_COMMANDS`).
3. `@earendil-works/pi-ai/providers/all` `builtinProviders()` (resolved from our package, works because npm hoists it; pnpm strict mode would need it as a direct dependency).
4. `InteractiveMode.prototype.handle{Share,Bug,Changelog,Login}Command` (private methods; the bin throws at start if one is gone).
5. Legacy `registerProvider(id, {models: []})` emptying a built-in provider.
6. Model `headers` beating pi's identity headers for User-Agent.
7. The exact prompt strings `running inside pi, a coding agent harness`, `Pi documentation`, `pi docs` (a silent no-op if they change; the check is the spy-server test).

Mitigation: exact pin, and a smoke test in CI that repeats the checks in this file (`--list-models` with a foreign key set, `-p` tool call, fresh home has no `.pi`, patched handlers exist, prompt on the wire).

## Not verified / known gaps

- Interactive chat with a real key (typed prompt in the TUI); all real model calls were `-p`. The TUI itself was only inspected without a key (Windows) and via tmux (Linux, start screen and menus).
- Windows PowerShell (clean) acceptance run; I used Git Bash plus a PowerShell terminal tab for the TUI.
- macOS.
- `/logout`, `/export` branding, `sacredgpt install/update config` subcommands beyond `--help` and `update`.
- Tool-call runs on `apostate`, `archon`, `auto`: only `heretic`, as asked.
- A real gateway 403 in print mode: with a spy server answering 401, `-p` printed the error and exited **1**, which differs from the 2026-12-10 memory note that pi exits 0 on a 403. Worth rechecking against the real gateway before relying on either.
- `PI_OFFLINE=1` stops pi from downloading `fd` and `ripgrep` (startup warnings "fd not found... skipping download"). These feed `@file` autocomplete and the optional grep/find tools. Not tested whether the default tool set suffers. Options for 0.1: leave offline and ship/locate `rg`, or drop `PI_OFFLINE` and keep only `PI_SKIP_VERSION_CHECK`, since the proxy run showed no pi.dev traffic anyway.
- Print mode reads stdin when it is not a TTY, so a run from a non-interactive shell with an open stdin hangs. Always use `< /dev/null` in scripts.
- Windows junction/Linux symlink creation can fail on a read-only or odd home; the bin has no fallback.

## Recommended shape of 0.1

- Repo `sacredgpt-cli`, MIT. One package `sacredgpt`, exact pin on pi, no fork. README says it is built on pi.
- Keep `bin/sacredgpt.js` as the launcher, but split the package-dir shim and the patches into one small `src/brand.ts` so the "leans on" list above is one file.
- Extension owns, in this order: provider and models (fetch the model list and context sizes from `/v1/models` later), login by code (replaces pi's `/login`), quota footer (replace the static footer), command confirmation, `/support`, `doctor`.
- Launcher handles before `main()`: missing key message, error exit codes from the gateway (print mode must exit non-zero on 401/403/429 whatever pi does), custom `--help`, hiding `install/remove/update/config` subcommands.
- CI: pack, install into clean Windows and Linux runners, run the checks from this file, fail on any pi version other than the pin. On each pi bump: run the same checks by hand first.
- Decide `PI_OFFLINE` vs fd/rg before release.
- Fork only if: pi drops `PI_PACKAGE_DIR`, moves the dispatch out of overridable methods, or we need to remove `/login` internals (not just neutralise them).
