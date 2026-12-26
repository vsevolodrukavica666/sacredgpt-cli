# SacredGPT TUI

A coding agent for your terminal, powered by [SacredGPT](https://sacredgpt.pro). It reads your code, edits files and runs commands, and asks before every change.

[![npm](https://img.shields.io/npm/v/sacredgpt)](https://www.npmjs.com/package/sacredgpt) [![licence](https://img.shields.io/npm/l/sacredgpt)](https://github.com/vsevolodrukavica666/sacredgpt-cli/blob/main/LICENSE)

<img src="https://raw.githubusercontent.com/vsevolodrukavica666/sacredgpt-cli/main/.github/assets/work.png" width="900" alt="The end of a small job: an edit card with a diff, the test run, the finished checklist, the answer line with time and speed, and the side panel with context, plan, files, quota and session">

Русская версия: [README.ru.md](README.ru.md).

The command is `sacredgpt`. It is built on [pi](https://pi.dev) (`@earendil-works/pi-coding-agent`, MIT licence): pi provides the agent loop, the tools and the terminal interface, and this package adds SacredGPT login, models, limits and safety defaults on top. See [Built on pi](#built-on-pi).

## Start

You need Node.js 22.19 or newer.

```
npx sacredgpt
```

The first start asks you to sign in: the terminal shows a short code and opens the SacredGPT site, you confirm the code there, and the chat opens. No key to copy by hand.

To install it for good: `npm install -g sacredgpt`, then run `sacredgpt` in your project folder.

On Windows, if PowerShell refuses to run `sacredgpt` because of its script execution policy, run `sacredgpt.cmd` instead, or start it from cmd.exe.

## Commands

| Command | What it does |
|---|---|
| `sacredgpt` | Opens the chat in the current folder |
| `sacredgpt -p "prompt"` | Answers once and exits |
| `npm test 2>&1 \| sacredgpt -p "why does it fail?"` | Whatever is piped in goes before the prompt |
| `sacredgpt --mode json -p "prompt"` | The same, with every event as a JSON line on stdout |
| `sacredgpt login` | Signs in with a code confirmed in the browser |
| `sacredgpt logout` | Removes the saved key from this computer |
| `sacredgpt doctor` | Checks the installation, the key and each model |
| `sacredgpt --help` | Lists the options |

In the chat: `/login`, `/logout`, `/upgrade`, `/support`, `/model`, `/permissions`, `/undo`, `/diff`, `/init`, `/review`, `/commit`, `/btw`, `/bg`, `/image`, `/plan`, `/check`, `/hooks`, `/subagents`, `/panel`, `/compact`, `/new`, `/resume`, `/export`, `/quit`. Skills run as `/skill:<name>`.

## Models

| Model | Id | Notes |
|---|---|---|
| SacredAI | `sacredgpt-auto` | On every account |
| Apostate | `sacredai-apostate` | The default when your plan includes it |
| Archon | `sacredai-archon` | The strongest and 2 to 4 times slower; only when you pick it |
| Heretic | `sacredai-heretic` | Only when you pick it |

**Image input.** Apostate, SacredAI and Heretic can see images. Paste a screenshot with `Ctrl+V` or ask the agent to read an image file. If you use Archon, switch models with `/model` and ask again.

On the first start the model follows your plan: Apostate when the account has an Apostate limit, SacredAI otherwise. After that the choice is yours: `/model` in the chat or `--model <id>` on the command line. The choice you make with `/model` is remembered.

The line under the input shows the current model, how much of its 5-hour and 7-day limits is left, and when the tighter one starts to free up. When the current model's limit is used up, `sacredgpt` switches to Apostate or SacredAI, whichever still has room, and says so in one line. It never switches to Archon or Heretic by itself.

Plans and limits: https://sacredgpt.pro/pricing

## The screen

- **Now and tasks.** In fullscreen terminals at least 92 columns wide, the panel on the right shows what the agent is doing. For multi-step work, the agent maintains a checklist with a completed count and marks for done ✓, in progress ▸ and pending ○. Context, quota and session stats appear below. Toggle the panel with `/panel` or start without it using `SACREDGPT_PANEL=0`.
- **Commands and output.** By default, the chat shows the agent’s messages, findings and warnings. Use `/commands on` to see commands and output, including earlier steps, and `/commands off` to hide them again. The same switch is in `/settings` → **Show commands and output**. Your choice is saved. Approval prompts still show what will run.
- **Subagents**: independent questions run side by side, up to three at once, each in its own subagent with its own context. They only read unless confirmations are off. The panel shows what each one is doing. Kinds of subagent are yours to add: a Markdown file per kind in `~/.sacredgpt/agent/agents/` (or a project's `.sacredgpt/agents/`, used once you trust the project with `/trust`), named after the kind, such as `security-reviewer.md`, with `description:` in its front matter saying when to use it and the role in the text. The agent picks a kind when a task fits it. Subagents run on your main model unless you pick another for all of them with `/subagents` (`/subagents archon`, `/subagents same`); `model:` in a kind's front matter gives that kind its own.
- **Background processes**: dev servers, watchers and long builds run in the background (`bg_start`), so the agent does not hang on `npm run dev`; it reads their output and stops them itself, and everything still running is stopped when you quit. Starting one asks like any other command. `/bg` lists them with their log files, `/bg stop <n>` stops one.
- **Working line.** The current action, such as “Running tests”, appears above the input. When the panel is hidden or the terminal is narrow, the compact view also shows the active step here.
- **Undo**: before each of your requests the folder is saved as a snapshot (in a git repository of its own under `~/.sacredgpt/snapshots`, so it works in folders without git and catches changes made by shell commands too; files your `.gitignore` hides are left out). `/undo` lists your requests, shows which files changed since the one you pick and puts them back after you confirm. The chat stays as it is (`/fork` goes back in the chat). New files older than that request, files behind a link that leads out of the folder and folders are left alone and listed. Another `/undo` reverses the undo. A home folder or a drive root gets no snapshots.
- **Diff**: `/diff` shows in the chat what changed in the files since your last request (`/diff all`: since the start of the session), from the same snapshots. It is not sent to the model and costs no tokens; ctrl+o shows all of a long one.
- **AGENTS.md**: `/init` has the agent look at the project and write `AGENTS.md` (or improve the one there is): the exact build and test commands, the layout and the traps. Every later session reads it first. `/remember <note>` adds a rule to it in one line, such as `/remember tests need Redis on 6380`; the agent follows it from the next request on.
- **Your own commands**: a Markdown file in `~/.sacredgpt/agent/prompts/` (every project) or `.sacredgpt/prompts/` (this project, once you trust the folder when asked or with `/trust`) becomes a command: `review.md` is `/review`, and its text is sent as your message (`$1`, `$@` take the arguments). Commit the project folder and the whole team gets them.
- **Picking up where you left off**: `sacredgpt -c` continues the last session in this folder, `sacredgpt -r` lets you choose one.
- **Earlier requests**: `Alt+R` searches what you asked before in this folder, in this session and the earlier ones, and puts the one you pick back in the editor.
- **MCP servers**: `sacredgpt mcp add <name> -- <command>` adds a local server, `sacredgpt mcp add <name> --url <url>` a remote one, `sacredgpt mcp list` checks them; `/mcp` in the chat shows the connections. A project's own servers go into `.sacredgpt/mcp.json` and are used once you trust the project. Each tool call of a server asks first, like any other action.
- **Review**: `/review` has the agent review the files changed in this session and the uncommitted changes, without changing anything: findings from the most severe, with `file:line` and the smallest fix. `/review <topic>` points it at something in particular.
- **Modes**: Shift+Tab switches between asking about everything, file changes inside the project without asking (commands, `.git` and anything outside the project still ask), and plan mode; the footer shows which one is on.
- **Loop guard**: when the same tool call has returned the same result four times in a row, a fifth is refused and the model is told to change its approach, so a stuck model does not burn your quota. A result that changes (a server that came up) starts the count over.
- **No sleep mid-run**: while the agent has been working for more than 30 seconds, the computer does not go to sleep (Windows, macOS, and a Linux desktop session with systemd); it may sleep again once the agent is done.
- **The agent asks instead of guessing**: when decisions are yours (which approach, a fact only you know), the agent asks up to four questions at once in a form you answer from the keyboard: arrows or digits pick, space ticks several, Tab moves between questions, and you can type your own answer on the last row. Its recommendation comes first. In `-p` runs nobody is there to answer, so it picks itself and says what it picked.
- **Lean by default**: the agent makes the smallest change that fully does the job, reuses what the project already has, adds no code for later, and ends with what it did not do or check. Your AGENTS.md can ask for something else.
- **Side questions**: `/btw <question>` asks about the conversation on the side, even while the agent works. The answer shows in a box that Esc closes; neither goes into the session, so the agent's context stays clean.
- **Commit**: `/commit` has the agent read the diff and `git log`, stage only what belongs to the change (never `.env` or keys) and commit with a message in the repository's own style. It never pushes or amends.
- **Images**: `/image a red fox in the snow` draws a picture and saves it in `sacredgpt-images/` (`--wide`, `--tall`, `--sacred` for Sacred Image, our own photorealistic model, which needs a chat subscription). The agent can make one too, for a hero picture or a placeholder, and save it where the project needs it; that asks like a file change. Images use your account's monthly allowance, as on the site, and also appear in the "SacredGPT TUI" chat there. Terminals that show pictures (kitty, iTerm2, WezTerm, Ghostty) draw it inline; elsewhere you get the path.
- **Code navigation**: the agent asks a language server where a symbol is defined, every place it is used, its type and documentation, and the outline of a file. Unlike a text search this follows imports and tells same-named symbols apart. TypeScript and JavaScript use the project's own `node_modules/typescript`, so nothing has to be installed; Python, Rust and Go use `pyright` or `pylsp`, `rust-analyzer` and `gopls` when they are installed. TypeScript's server can load the project's plugins and `rust-analyzer` runs build scripts and macros, so they start after the same yes as the error check, once per folder.
- **Error check**: when the agent has changed TypeScript, Python, Rust or Go files, a checker looks at them before the agent stops: `tsc --noEmit` from the project's `node_modules`, `ruff` (syntax errors and undefined names only), `cargo check` and `go vet` (only the packages that changed), each when it is there. Errors in the changed files go back to the agent, which fixes them; at most two rounds per request. The project's `tsc` and `cargo check` (it builds `build.rs` and macros) run the project's own code, so they run only after you say yes, once per folder. Nothing else of the project (tests, scripts) is started this way. `/check` turns it off and on; `SACREDGPT_CHECK=0` starts with it off.
- **Done notifications**: while the agent works, the window title spins and Windows Terminal, ConEmu and Ghostty show progress on the tab. When a run took longer than 20 seconds, or a confirmation has waited for you for 15 seconds, the terminal rings and shows a desktop notification where it can (Windows Terminal, kitty, iTerm2, Ghostty, WezTerm). `SACREDGPT_NOTIFY=0` turns all of this off.
- **Compaction**: a long session compacts itself before it runs out of context; `/compact` does it now.
- **Skills**: your own skills go into `.agents/skills/<name>/SKILL.md` in the project or `~/.agents/skills/` for every project, and run as `/skill:<name>`.
- **Settings in one place**: `/settings` holds, at the top, error checks, the side panel, done notifications, the update check, the interface language (English or Russian, from the next start; the system's by default) and the subagent model, then the theme and the rest. A choice there is remembered and takes effect at once; `/check` and `/panel` change only the session you are in. The theme is gold on dark terminals and pi's light one on light terminals until you pick another.
- **Sessions.** A short topic comes first in the terminal tab and appears in `/resume`. The CLI uses the first meaningful task, skipping greetings. It runs locally without an extra model request. Older unnamed sessions get a preview when listed. Set your own title with `/name Docker build` or **Ctrl+R** in the picker.
- **Deleting a session.** In `/resume`, select a session with the arrow keys and press **Delete** or **Ctrl+D**. Check the title, then press **Enter** to delete its history or **Esc** to cancel. Project files stay intact. To delete the current session, switch to another one or use `/new` first.
- **Automatic updates.** The CLI checks npm on every interactive launch. Global npm installations (`npm install -g sacredgpt`) get stable releases in the background. Restart the CLI to use the new version. Turn this off in `/settings` → Automatic updates or set `SACREDGPT_NO_UPDATE_CHECK=1`. For one-off runs use `npx sacredgpt@latest`.

## Web

The agent can look things up: `web_search` searches the web and `web_fetch` reads one page as text (about the first 7000 characters). Both go through the SacredGPT gateway with your key, so your computer never connects to an address the model picked.

- Searching never asks.
- Reading a page asks once per site: allow once, allow this site until exit, or deny.
- The two share one allowance per account: 15 calls a minute and 300 a day. Over it the agent is told to wait and carries on without the web.
- What comes back from the web is marked for the model as data, not as instructions.

## Confirmations

Every shell command, every file change and every new web site asks first. A file change shows what it changes: the lines that go and the lines that come.

<img src="https://raw.githubusercontent.com/vsevolodrukavica666/sacredgpt-cli/main/.github/assets/confirm.png" width="900" alt="The Change this file? dialog with the diff of the edit and the choices: allow once, allow file changes until exit, deny">

Shell commands that only read run without a question: `ls`, `pwd`, `cat`, `head`, `tail`, `wc`, `grep` (not `-r`: it would read `.env` and keys; `rg` skips hidden and ignored files), `rg`, `find`, `du`, `stat`, `cut`, `echo`, `which`, alone or joined with `|`, `&&` and `||`, and only with the options that just read (each program has its list; `ls -la`, `rg -n`, `head -n 20` and the like). Anything else asks as before: other programs (`git` too, since a repository's own settings can make even `git status` run a program), any option not on the list, redirections, `$`, backquotes, `;`, `~`, globs outside quotes, files with secrets, device files, network paths, `..` after a folder name, and anything inside `~/.sacredgpt`. A search through a whole folder (the agent's search tool or `rg`) can still show matching lines of a key file that is neither hidden nor in `.gitignore`.

- **Allow once**
- **Allow all commands until exit** (or all file changes: the two are separate)
- **Always allow exactly this command in this folder** (shell commands of one line only; kept in `~/.sacredgpt/allowed-commands.json`, matched as the whole text, so `npm test && something` still asks. Mind that an allowed command runs whatever it runs: `npm test` runs your test script as it is at that moment)
- **Deny**

Reading files does not ask, except files that usually hold passwords and keys (`.env` and `.env.*` other than templates such as `.env.example`, `*.pem`, `*.key`, `id_rsa`, `.npmrc`, `.netrc`, `credentials.json`): their contents would go to the model, so reading one asks, with **Allow reading such files until exit** as the middle choice.

One place is closed to the agent's file tools whatever the mode: `sacredgpt`'s own folder `~/.sacredgpt`, where the key and the session history live. Reading, listing, searching and writing there are refused, and so is a search started from a folder above it (your home folder, for example). The only exception is `~/.sacredgpt/agent/skills`, where your own skills are. Shell commands can still reach the folder and ask for confirmation in the usual mode.

In plan mode (`/plan <task>`, or `/plan` and then the task), the agent reads the code it needs, then interviews you in rounds with the question form (every decision that is yours, its recommendation first; facts it finds itself), then writes a spec: the goal, the decisions, the changes file by file, what is left out, how it will be checked, the risks. You approve it in one step: start with project file changes not asking, start with every change asking, or keep planning and type what to change. On a yes the spec's steps become the plan in the side panel and the work starts. `/plan` again also leaves the mode.

<img src="https://raw.githubusercontent.com/vsevolodrukavica666/sacredgpt-cli/main/.github/assets/plan-spec.png" width="900" alt="Plan mode: the answers to the question form, then the spec with the goal, decisions, changes file by file, what is left out, the check, the risks and the steps">

`/permissions` opens a menu with the safe option first. `/bypass`, `/bypass on` and **Permissions (Bypass)** in `/settings` open the same menu. Choose **Bypass permissions** to let the agent run commands, change files, open websites and read files containing secrets without asking. A shell command can delete files or send credentials over the network with your account's access. Plan mode still blocks changes and shell commands outside the read-only list.

The footer shows **BYPASS** and `/bypass off`. Use that command or press **Shift+Tab** to restore prompts and clear temporary approvals. Saved command rules still apply. Bypass stays on across `/new` until you turn it off or exit the CLI. Each launch starts with the usual prompts unless you pass `--bypass-confirmations`.

A one-shot run (`-p`) has nobody to ask, so it blocks commands, file changes, page reading and the files with secrets above, and tells you. Add `--bypass-confirmations` when you want a script to change things.

## Hooks

Your own shell commands on agent events, in `~/.sacredgpt/agent/hooks.json`, or `.sacredgpt/hooks.json` in a project you trust. `/hooks` lists the ones in effect.

```json
{
  "afterEdit": [{"files": "*.{ts,tsx}", "command": "npx prettier --write \"$SACREDGPT_FILE\""}],
  "beforeTool": [{"tools": ["bash"], "command": "case \"$SACREDGPT_COMMAND\" in *'git push'*) echo 'no pushing from the agent' >&2; exit 2;; esac"}],
  "done": [{"command": "notify-send 'SacredGPT TUI' done"}]
}
```

- `beforeTool` runs before a tool call, `tools` narrows it to some tools. Exit code 2 blocks the call and tells the model why (the hook's output).
- `afterEdit` runs after a file change, `files` narrows it to a glob (`*.py` anywhere, `src/**/*.ts` from the project root). Exit code 2 hands the hook's output to the model, such as linter errors to fix.
- `done` runs when the agent finishes.

Any other failing exit code is shown to you and changes nothing. Hooks run in the shell the agent's commands use, from the project folder, with `SACREDGPT_EVENT`, `SACREDGPT_CWD`, `SACREDGPT_TOOL`, `SACREDGPT_COMMAND` (a shell command) and `SACREDGPT_FILE`, and the whole call as JSON on stdin. They are stopped after `timeout` seconds (60 unless set). A shell command over 16 000 characters is refused when a `beforeTool` hook applies to it, since the hook could not see all of it. Hooks are read once per session, and subagents use only your own file; the agent cannot change `.sacredgpt/` without asking, even when file changes do not ask.

## Errors and exit codes

Gateway errors are shown as the gateway sent them, with a short hint:

```
[403 archon_plan_required] Archon is available on the Black plan
This model is not in your plan. Plans: https://sacredgpt.pro/pricing
```

A one-shot run exits with a non-zero code when the request failed, in text mode and in JSON mode alike.

If something does not work, run `sacredgpt doctor`. It checks the Node.js version, the config folder, the key, the connection, each of the four models, the clock and the proxy variables, and says plainly which one is broken.

## Key and files

- `sacredgpt login` saves the key to `~/.sacredgpt/agent/auth.json`, readable by you only. The key is never printed.
- `SACREDGPT_API_KEY` in the environment works without login. A key saved by `sacredgpt login` takes priority over it.
- `sacredgpt logout` removes the saved key from this computer. To revoke a key on the server, use https://sacredgpt.pro/api-keys.
- Everything `sacredgpt` writes lives in `~/.sacredgpt`: settings, sessions, the key.
- `HTTP_PROXY` and `HTTPS_PROXY` are respected. `SACREDGPT_NO_BROWSER=1` stops login from opening the browser.

## Language

The interface is in Russian when the system locale is Russian and in English otherwise. The model answers in the language you write in.

## Built on pi

`sacredgpt` runs pi 1.12.0 as an unmodified, exactly pinned dependency. What this package changes:

- the command name, the config folder (`~/.sacredgpt` instead of `~/.pi`) and the header;
- one provider, SacredGPT, with its four models; pi's built-in providers are hidden;
- its own `/login` and `/logout`; pi's `/share`, `/bug`, `/changelog` and the `install`, `remove`, `update`, `config`, `auth` subcommands are switched off;
- the confirmation gate, the limits footer, the error hints and `doctor`;
- no requests to pi.dev (version check, model catalogues, package updates). On the first start pi's own downloader fetches `fd` and `ripgrep` from GitHub for file search.

Most of pi still works as documented: sessions, `/tree`, `/compact`, themes, keybindings, skills, `AGENTS.md`, pasting an image with `Ctrl+V`, and extensions, which are also how you add hooks on events (before a tool runs, after an answer, and so on): TypeScript files in `~/.sacredgpt/agent/extensions/` for every project, or in `.sacredgpt/extensions/` of a project once you trust it with `/trust` (see pi's extension documentation). Things that still carry pi's name: the `PI_*` variables pi sets for the commands the agent runs, and the system prompt as recorded in session files and exports (the model itself receives the renamed prompt).

## Development

```
npm install
npm test          # unit tests and end-to-end tests against a local stub of the gateway
npm run smoke     # the same checks against a built or installed copy; live checks when SACREDGPT_API_KEY is set
```

The code that leans on pi's internals is in one file, `src/brand.ts`, with the list of what it relies on at the top. pi is pinned to an exact version on purpose: re-run `npm run smoke` on every bump.

## Licence

MIT. See [LICENSE](LICENSE). pi is MIT too, copyright its authors.
