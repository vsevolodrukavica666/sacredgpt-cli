// Interface strings: the language picked in /settings, else Russian when the system locale is Russian, English otherwise.
import {homedir} from "node:os";
import {join} from "node:path";
import {readPrefs} from "./prefs.ts";

const locale = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
// The same file as brand.ts CONFIG_DIR/agent/prefs.json; brand.ts imports this module, so the path is spelled out here.
const picked = readPrefs(join(homedir(), ".sacredgpt", "agent", "prefs.json")).language;
export const RU = picked === "ru" || (picked !== "en" && locale.toLowerCase().startsWith("ru"));
/** pi's own English words that brand.ts swaps in its tool rows and dialogs. */
export const PI_WORDS_RU: Record<string, string> = {Took: "Заняло", Elapsed: "Идёт", navigate: "выбор", select: "подтвердить", cancel: "отмена"};
/** pi's own English lines, word for word: the slash menu, /hotkeys and the question about trusting a folder. A line pi rewords stays English. */
const PI_LINES_RU: Record<string, string> = {
  "Open settings menu": "Настройки",
  "Select model (opens selector UI)": "Выбрать модель",
  "Navigate session tree (switch branches)": "Дерево сессии: перейти на другую ветку",
  "Enable/disable models for Ctrl+P cycling": "Какие модели переключает Ctrl+P",
  "Export session (HTML default, or specify path: .html/.jsonl)": "Сохранить сессию в файл: HTML или путь .html/.jsonl",
  "Import a JSONL session, preserving its ID and working directory": "Открыть сессию из файла JSONL",
  "Copy last agent message to clipboard": "Скопировать последний ответ",
  "Set session display name": "Назвать сессию",
  "Show session info and stats": "Сведения о сессии",
  "Show all keyboard shortcuts": "Горячие клавиши",
  "Create a new fork from a previous user message": "Новая ветка от одного из прошлых запросов",
  "Duplicate the current session at the current position": "Копия сессии с текущего места",
  "Save project trust decision for future sessions": "Доверять ли этой папке в следующих сессиях",
  "Start a new session": "Новая сессия",
  "Manually compact the session context": "Сжать контекст сейчас",
  "Resume another session": "Вернуться к прошлой сессии",
  "Reload keybindings, extensions, skills, prompts, themes, and context files": "Перечитать клавиши, расширения, скиллы, промпты, темы и файлы контекста",
  "Quit sacredgpt": "Выйти",
  Navigation: "Перемещение",
  Editing: "Правка",
  Other: "Остальное",
  Extensions: "Режимы и история",
  Key: "Клавиша",
  Action: "Действие",
  "Move cursor / browse history": "Двигать курсор, листать историю",
  "Move by word": "На слово",
  "Start of line": "В начало строки",
  "End of line": "В конец строки",
  "Jump forward to character": "Вперёд до символа",
  "Jump backward to character": "Назад до символа",
  "Scroll by page": "Листать страницами",
  "Send message": "Отправить",
  "New line": "Новая строка",
  "New line (Ctrl+Enter on Windows Terminal)": "Новая строка (в Windows Terminal Ctrl+Enter)",
  "Delete word backwards": "Удалить слово слева",
  "Delete word forwards": "Удалить слово справа",
  "Delete to start of line": "Удалить до начала строки",
  "Delete to end of line": "Удалить до конца строки",
  "Paste the most-recently-deleted text": "Вставить удалённое",
  "Cycle through the deleted text after pasting": "После вставки: перебрать удалённое раньше",
  Undo: "Отменить",
  "Path completion / accept autocomplete": "Дополнить путь, принять подсказку",
  "Cancel autocomplete": "Закрыть подсказку",
  "Abort streaming or running bash command": "Остановить ответ или команду",
  "Clear editor (first) / exit (second)": "Очистить ввод, второй раз выйти",
  "Exit (when editor is empty)": "Выйти, если ввод пустой",
  "Suspend to background": "Свернуть в фон",
  "Cycle models": "Следующая и предыдущая модель",
  "Open model selector": "Выбрать модель",
  "Toggle tool output expansion": "Развернуть или свернуть вывод инструментов",
  "Toggle thinking block visibility": "Показать или скрыть размышления",
  "Edit message in external editor": "Править запрос во внешнем редакторе",
  "Copy selection or last assistant message": "Скопировать выделенное или последний ответ",
  "Queue follow-up message": "Поставить запрос в очередь",
  "Restore queued messages": "Вернуть запросы из очереди",
  "Paste files on macOS, images, or text from clipboard": "Вставить картинку или текст, на macOS и файлы",
  "Slash commands": "Меню команд",
  "Run bash command": "Команда bash",
  "Run bash command (excluded from context)": "Команда bash, агент её не увидит",
  "Trust project folder?": "Доверять папке проекта?",
  "This allows sacredgpt to load .sacredgpt settings and resources, install missing project packages, and execute project extensions.": "Тогда sacredgpt загрузит настройки и скиллы из этой папки, поставит недостающие пакеты проекта и сможет запускать его расширения. Для чужого кода выбирайте «Не доверять».",
  Trust: "Доверять",
  "Trust (this session only)": "Доверять только сейчас",
  "Do not trust": "Не доверять",
  "Do not trust (this session only)": "Не доверять только сейчас",
};
/** One line of pi's in Russian, or as it is when pi has another wording. */
export const piLine = (line: string): string => (Object.hasOwn(PI_LINES_RU, line) ? PI_LINES_RU[line] : line.replace(/^Trust parent folder \((.*)\)$/s, "Доверять папке выше ($1)"));

const S = {
  tagline: ["SacredGPT TUI · terminal coding agent", "SacredGPT TUI · агент для кода в терминале"],
  tipUndo: ["/undo puts the files back as they were before any of your requests, shell changes included", "/undo вернёт файлы к состоянию до любого вашего запроса, включая изменения от команд"],
  tipPlan: ["/plan <task>: the agent studies the code, asks you its questions, writes a spec and starts once you approve it", "/plan <задача>: агент изучит код, задаст вопросы, напишет спеку и начнёт, когда вы её одобрите"],
  tipPanel: ["/panel shows or hides the current action and task list on the right", "/panel показывает или скрывает текущее действие и список задач справа"],
  tipCommands: ["/commands shows or hides the agent’s commands and their output", "/commands показывает или скрывает команды агента и их вывод"],
  tipAgents: ["Ask for several independent things at once: the agent can hand them to parallel subagents", "Просите несколько независимых вещей сразу: агент раздаст их параллельным субагентам"],
  tipImageGen: ["/image <description> draws a picture and saves it in sacredgpt-images/; --wide, --tall, --sacred for our own model", "/image <описание> нарисует картинку и сохранит в sacredgpt-images/; --wide, --tall, --sacred для нашей модели"],
  cmdImage: ["Draw a picture: /image [--wide|--tall] [--sacred] <description>", "Нарисовать картинку: /image [--wide|--tall] [--sacred] <описание>"],
  imageNoPrompt: ["Say what to draw: /image a red fox in the snow (--wide, --tall, --sacred)", "Скажите, что нарисовать: /image рыжая лиса в снегу (--wide, --tall, --sacred)"],
  imageWorking: ["Drawing… it takes from seconds to a few minutes.", "Рисую… это от нескольких секунд до пары минут."],
  imageFailed: ["No image: {0}", "Картинки нет: {0}"],
  imageDefault: ["image", "картинка"],
  tipLsp: ["The agent finds definitions and callers through the language server: TypeScript out of the box, Python, Rust and Go when their server is installed", "Агент находит определения и вызовы через языковой сервер: TypeScript сразу, Python, Rust и Go, если стоит их сервер"],
  tipCheck: ["Changed TypeScript, Python, Rust and Go files are checked and the agent fixes what breaks; /check turns it off", "Изменённые файлы TypeScript, Python, Rust и Go проверяются, агент чинит ошибки; /check выключает"],
  tipSkills: ["Your own skills: .agents/skills/<name>/SKILL.md in the project or ~/.agents/skills/ for all, run as /skill:<name>", "Свои скиллы: .agents/skills/<имя>/SKILL.md в проекте или ~/.agents/skills/ для всех, запуск — /skill:<имя>"],
  tipAlways: ["A command you run every time (npm test) can be allowed for good in this folder from its confirmation", "Команду, которую вы гоняете постоянно (npm test), можно разрешить навсегда в этой папке прямо из подтверждения"],
  tipCompact: ["/compact shrinks a long chat now; it also happens by itself before the context runs out", "/compact сожмёт длинный чат сейчас; это происходит и само, пока контекст не кончился"],
  tipImage: ["Paste a screenshot with Ctrl+V. Apostate, SacredAI and Heretic can read images.", "Вставьте скриншот через Ctrl+V. Картинки видят Apostate, SacredAI и Heretic."],
  imageUnsupported: ["{0} cannot see this image. Use /model to select Apostate, SacredAI or Heretic and ask again.", "{0} не видит картинку. Выбери в /model Apostate, SacredAI или Heretic и повтори запрос."],
  hints: ["/ commands · /permissions · @ files · ! shell · Shift+Tab mode · Esc stop", "/ меню · /permissions разрешения · @ файлы · ! shell · Shift+Tab · Esc стоп"],
  working: ["{0} is working", "{0} работает"],
  workingSeconds: ["{0}s", "{0} с"],
  toolLines: ["{0} lines", "строк: {0}"],
  workingStop: ["esc to stop", "esc — стоп"],
  ctxTitle: ["CONTEXT", "КОНТЕКСТ"],
  ctxOf: ["{0} of {1} tokens", "{0} из {1} токенов"],
  ctxSystem: ["system and tools", "система и инструменты"],
  ctxYou: ["you", "вы"],
  ctxAnswers: ["answers", "ответы"],
  ctxTools: ["tool output", "вывод инструментов"],
  ctxCompact: ["compacts itself at {0}%", "сожмётся сам на {0}%"],
  quotaTitle: ["QUOTA", "КВОТА"],
  sessionTitle: ["SESSION", "СЕССИЯ"],
  sessionAnswers: ["answers", "ответов"],
  sessionTokens: ["tokens", "токены"],
  agentsTitle: ["AGENTS", "АГЕНТЫ"],
  bgTitle: ["RUNNING", "В ФОНЕ"],
  keyHistory: ["Search what you asked before in this folder", "Поиск по прошлым запросам в этой папке"],
  historyTitle: ["Your earlier requests in this folder", "Ваши прошлые запросы в этой папке"],
  historyHint: ["type to search · ↑↓ choose · enter puts it in the editor · esc closes", "печатайте для поиска · ↑↓ выбор · enter вставит в поле ввода · esc закроет"],
  historyEmpty: ["No earlier requests in this folder yet.", "В этой папке ещё не было запросов."],
  tipHistory: ["Alt+R searches what you asked before in this folder, also in earlier sessions", "Alt+R ищет по вашим прошлым запросам в этой папке, и в прошлых сессиях тоже"],
  filesTitle: ["FILES", "ФАЙЛЫ"],
  nowTitle: ["NOW", "СЕЙЧАС"],
  planTitle: ["TASKS", "ЗАДАЧИ"],
  workStart: ["Reviewing the request", "Разбирает задачу"],
  workAnswer: ["Writing a reply", "Пишет ответ"],
  workResult: ["Reviewing results", "Проверяет результат"],
  workWaiting: ["Waiting for your input", "Ждёт ответа"],
  workPrepare: ["Preparing the next step", "Готовит следующий шаг"],
  workRead: ["Reading", "Читает"],
  workWrite: ["Saving", "Сохраняет"],
  workEdit: ["Editing", "Правит"],
  workFile: ["a file", "файл"],
  workSearch: ["Searching the project", "Ищет в проекте"],
  workList: ["Checking the folder", "Смотрит содержимое папки"],
  workCode: ["Examining the code", "Изучает код"],
  workWeb: ["Searching the web", "Ищет в интернете"],
  workPage: ["Reading a web page", "Читает страницу"],
  workCommand: ["Running a command", "Выполняет команду"],
  workTests: ["Running tests", "Запускает тесты"],
  workBuild: ["Building the project", "Собирает проект"],
  workInstall: ["Installing dependencies", "Устанавливает зависимости"],
  workChanges: ["Checking changes", "Проверяет изменения"],
  workTodo: ["Updating tasks", "Обновляет список задач"],
  workAgents: ["Working with subagents", "Работает с помощниками"],
  workImage: ["Creating an image", "Создаёт изображение"],
  workBackground: ["Background task", "Фоновая задача"],
  workOther: ["Using a tool", "Выполняет действие"],
  workFailed: ["Action failed · /commands on for details", "Действие не выполнено · детали в /commands on"],
  cmdPanel: ["Show or hide the side panel", "Показать или скрыть боковую панель"],
  panelNarrow: ["The side panel needs a terminal at least {0} columns wide.", "Боковой панели нужен терминал шириной от {0} колонок."],
  help: [
    `sacredgpt - SacredGPT TUI, a terminal coding agent

Usage:
  sacredgpt [options] [prompt]   start the agent (interactive, or one-shot with -p)
  sacredgpt login                sign in with a code confirmed in the browser
  sacredgpt logout               remove the saved key from this computer
  sacredgpt doctor               check the installation, the key and the models
  sacredgpt mcp add|list|remove  manage MCP servers (sacredgpt mcp --help)

Options:
  -p, --print                    answer the prompt and exit (piped input goes before it)
  --mode json                    one-shot run, events as JSON lines on stdout
  --model <id>                   sacredgpt-auto (SacredAI), sacredai-apostate,
                                 sacredai-archon, sacredai-heretic
  -c, --continue                 continue the last session in this folder
  -r, --resume                   pick a session to continue
  --bypass-confirmations         run commands, change files and open web pages without asking
  --list-models                  list the models
  -v, --version                  print the version
  -h, --help                     this help

In the chat: /login, /logout, /model, /plan, /undo, /diff, /init, /review, /commit, /btw, /remember, /bg, /image, /hooks, /subagents, /bypass, /new, /resume, /export, /quit.
Use /commands on to show commands and output, /commands off for short updates. /panel toggles the task list.
Sessions get a short title in the tab and /resume. Use /name <title> to override it.
In /resume, Ctrl+R renames a session. Delete or Ctrl+D asks before deleting it. Esc cancels.
Each chat launch checks npm for updates. Global installs update in the background. Restart to use the update. Turn this off in /settings.
Open /permissions or /settings → Permissions (Bypass) and choose “Bypass permissions” to skip tool confirmations until exit. /bypass off restores them.

Environment:
  SACREDGPT_API_KEY              API key; used when you have not signed in with "sacredgpt login"
  SACREDGPT_NO_BROWSER=1         do not open the browser during login
  HTTP_PROXY, HTTPS_PROXY        proxy for all requests

Plans and limits: {0}`,
    `sacredgpt - SacredGPT TUI, агент для кода в терминале

Запуск:
  sacredgpt [опции] [запрос]     запустить агента (диалог, или разовый ответ с -p)
  sacredgpt login                войти по коду, который подтверждается в браузере
  sacredgpt logout               удалить сохранённый ключ с этого компьютера
  sacredgpt doctor               проверить установку, ключ и модели
  sacredgpt mcp add|list|remove  MCP-серверы (sacredgpt mcp --help)

Опции:
  -p, --print                    ответить на запрос и выйти (ввод из пайпа идёт перед ним)
  --mode json                    разовый запуск, события в stdout строками JSON
  --model <id>                   sacredgpt-auto (SacredAI), sacredai-apostate,
                                 sacredai-archon, sacredai-heretic
  -c, --continue                 продолжить последнюю сессию в этой папке
  -r, --resume                   выбрать сессию для продолжения
  --bypass-confirmations         выполнять команды, менять файлы и открывать веб-страницы без вопросов
  --list-models                  список моделей
  -v, --version                  версия
  -h, --help                     эта справка

В чате: /login, /logout, /model, /plan, /undo, /diff, /init, /review, /commit, /btw, /remember, /bg, /image, /hooks, /subagents, /bypass, /new, /resume, /export, /quit.
/commands on показывает команды и вывод, /commands off оставляет краткие сообщения. /panel переключает панель задач.
Короткая тема видна во вкладке и в /resume. Своё название можно задать командой /name <название>.
В /resume нажмите Ctrl+R для переименования или Delete / Ctrl+D для удаления. Enter подтверждает, Esc отменяет.
При каждом запуске чата CLI проверяет обновления в npm. Глобальная установка обновляется в фоне. Новая версия заработает после перезапуска. Отключить можно в /settings.
В /permissions или /settings → Подтверждения (Bypass) выберите «Bypass permissions — без подтверждений». Режим действует до выхода. /bypass off вернёт подтверждения.

Переменные окружения:
  SACREDGPT_API_KEY              ключ API; используется, если вы не входили через "sacredgpt login"
  SACREDGPT_NO_BROWSER=1         не открывать браузер при входе
  HTTP_PROXY, HTTPS_PROXY        прокси для всех запросов

Тарифы и лимиты: {0}`,
  ],
  noKey: [
    'You are not signed in. Run "sacredgpt login", or set SACREDGPT_API_KEY (keys: {0}).',
    'Вы не вошли. Выполните "sacredgpt login" или задайте SACREDGPT_API_KEY (ключи: {0}).',
  ],
  noKeyChat: ["You are not signed in. Type /login.", "Вы не вошли. Наберите /login."],
  crash: ["sacredgpt crashed. Run \"sacredgpt doctor\"; if it finds nothing, write to support: {0}", "sacredgpt упал. Запустите \"sacredgpt doctor\"; если он ничего не нашёл, напишите в поддержку: {0}"],
  notTrusted: [
    "This folder is not trusted, so its .sacredgpt settings, skills and extensions are off. To change that, type /trust and start sacredgpt again.",
    "Вы не доверяете этой папке, поэтому её настройки, скиллы и расширения из .sacredgpt выключены. Чтобы включить, наберите /trust и запустите sacredgpt заново.",
  ],
  notAvailable: ["Not available in sacredgpt.", "В sacredgpt этого нет."],
  noSubcommand: [
    'sacredgpt has no "{0}" command. See "sacredgpt --help". To update: npm install -g sacredgpt@latest',
    'В sacredgpt нет команды "{0}". См. "sacredgpt --help". Обновление: npm install -g sacredgpt@latest',
  ],
  cannotWriteConfig: ["Cannot write the config folder {0}: {1}", "Не удаётся записать в папку настроек {0}: {1}"],
  fetchingTools: ["First start: downloading the file search tools (fd, ripgrep)...", "Первый запуск: скачиваю утилиты поиска по файлам (fd, ripgrep)..."],

  loginOpen: ["Open {0}\nand confirm the code: {1}", "Откройте {0}\nи подтвердите код: {1}"],
  loginWaiting: ["Waiting for confirmation in the browser (the code is valid for {0} min)...", "Жду подтверждения в браузере (код действует {0} мин)..."],
  loginOk: ["Signed in as {0}.", "Вы вошли как {0}."],
  loginBonus: ["Bonus until {0}: extended Apostate limits.", "Бонус до {0}: расширенные лимиты Apostate."],
  loginExpired: ['The code has expired. Run "sacredgpt login" again.', 'Код истёк. Запустите "sacredgpt login" ещё раз.'],
  loginRateLimited: ["Too many login attempts from this address. Try again in 10 minutes.", "Слишком много попыток входа с этого адреса. Попробуйте через 10 минут."],
  loginFailed: ["Login failed: {0}", "Не удалось войти: {0}"],
  loggedOut: ["The saved key is removed from this computer. To revoke it on the server: {0}", "Сохранённый ключ удалён с этого компьютера. Отозвать его на сервере: {0}"],
  notLoggedIn: ["There is no saved key on this computer.", "Сохранённого ключа на этом компьютере нет."],
  logoutEnvStays: ["SACREDGPT_API_KEY is still set in the environment and will be used.", "SACREDGPT_API_KEY всё ещё задан в окружении и будет использоваться."],

  askBash: ["Run this command?", "Выполнить команду?"],
  diffMore: ["  ... {0} more lines", "  ... ещё строк: {0}"],
  diffNew: ["  new file:", "  новый файл:"],
  diffSame: ["  the file already has exactly this text", "  в файле уже ровно этот текст"],
  askSecret: ["Read a file that may hold passwords or keys? Its contents go to the model.", "Прочитать файл, где могут быть пароли или ключи? Его содержимое уйдёт модели."],
  allowSessionSecret: ["Allow reading such files until exit", "Разрешить чтение таких файлов до выхода"],
  askFile: ["Change this file?", "Изменить файл?"],
  askImage: ["Generate this image and save it here? It uses the monthly image allowance.", "Сгенерировать картинку и сохранить сюда? Это тратит месячный лимит картинок."],
  askTool: ["Run the tool {0}?", "Запустить инструмент {0}?"],
  allowOnce: ["Allow once", "Разрешить один раз"],
  allowAlways: ["Always allow exactly this command in this folder", "Всегда разрешать ровно эту команду в этой папке"],
  allowSessionBash: ["Allow all commands until exit", "Разрешать все команды до выхода"],
  allowSessionFile: ["Allow file changes in this project until exit", "Разрешать изменения файлов в проекте до выхода"],
  allowSessionTool: ["Allow this tool until exit", "Разрешать этот инструмент до выхода"],
  askFetch: ["Open this web page?", "Открыть веб-страницу?"],
  allowSessionHost: ["Allow {0} until exit", "Разрешать {0} до выхода"],
  deny: ["Deny", "Запретить"],
  noUiHint: [
    "A command, file change or web page was blocked: one-shot mode cannot ask for confirmation. Add --bypass-confirmations to allow them.",
    "Команда, изменение файла или веб-страница заблокированы: в разовом режиме некому подтвердить. Добавьте --bypass-confirmations, чтобы разрешить.",
  ],
  permissionsLabel: ["Permissions (Bypass)", "Подтверждения (Bypass)"],
  permissionsSetting: ["Enter opens the same menu as /permissions. Bypass lasts only until you exit the CLI.", "Enter откроет то же меню, что и /permissions. Bypass действует только до выхода из CLI."],
  permissionsTitle: ["Current mode · {0}", "Текущий режим · {0}"],
  permissionsAsk: ["Ask for confirmation", "С подтверждениями"],
  permissionsBypass: ["Bypass permissions", "Bypass permissions — без подтверждений"],
  permissionsRisk: [
    "With bypass, the agent and new subagents can run commands, change or delete files even outside the project, read secrets from files like .env, open web pages and use MCP tools without asking.",
    "В режиме Bypass агент и новые субагенты смогут без подтверждения выполнять команды, менять и удалять файлы даже вне проекта, читать секреты из .env, открывать веб-страницы и вызывать инструменты MCP.",
  ],
  permissionsHint: ["Bypass lasts until you exit the CLI. Restore confirmations with /bypass off or Shift+Tab.", "Bypass действует до выхода из CLI. Вернуть подтверждения можно через /bypass off или Shift+Tab."],
  permissionsPlan: ["Plan mode still blocks changes and allows only read-only commands.", "Пока включён режим плана, правки запрещены и доступны только команды чтения."],
  permissionsUsage: ["Use /permissions in the chat to choose a mode or /bypass off to restore confirmations.", "Откройте /permissions в чате для выбора режима или введите /bypass off для возврата подтверждений."],
  bypassOn: ["BYPASS is on. Use /bypass off to restore confirmations.", "BYPASS включён. Чтобы вернуть подтверждения, введите /bypass off."],
  bypassOff: ["Confirmations are on. Temporary permissions cleared. Saved command rules still apply.", "Подтверждения включены. Временные разрешения сброшены. Сохранённые правила для команд остались в силе."],
  modeBuild: ["BUILD", "РАБОТА"],
  modePlan: ["PLAN", "ПЛАН"],
  modeEdits: ["EDITS", "ПРАВКИ"],
  modeBypass: ["BYPASS", "BYPASS"],
  keyModes: ["Switch mode: ask about everything, project file changes without asking, plan", "Сменить режим: спрашивать обо всём, правки в проекте без вопросов, план"],
  tipModes: ["Shift+Tab switches modes: project file changes without asking, then plan mode, then back", "Shift+Tab переключает режимы: правки в проекте без вопросов, потом план, потом обратно"],
  cmdPlan: ["Plan mode: questions, a spec to approve, then the work (/plan <task>, or /plan to switch)", "Режим плана: вопросы, спека на одобрение, потом работа (/plan <задача> или /plan — переключить)"],
  planOn: ["Plan mode is on: tell the agent the task. It studies the code, asks its questions and brings a spec to approve; nothing changes until then.", "Режим плана включён: опишите задачу. Агент изучит код, задаст вопросы и принесёт спеку на одобрение; до этого ничего не меняется."],
  planOff: ["Plan mode is off. The agent can change files and run commands again.", "Режим плана выключен. Агент снова может менять файлы и запускать команды."],
  planAsk: ["Carry out the plan now?", "Выполнить план сейчас?"],
  planReadyAsk: ["The spec is above. Start the work?", "Спека выше. Начинаем?"],
  planSpec: ["spec", "спека"],
  todoTitle: ["plan", "план"],
  todoSteps: ["{0} steps", "шагов: {0}"],
  askTitle: ["questions", "вопросы"],
  planSteps: ["Steps", "Шаги"],
  planGoEdits: ["Yes, and change project files without asking", "Да, и менять файлы проекта без вопросов"],
  planGoAsk: ["Yes, but ask before each change", "Да, но спрашивать перед каждой правкой"],
  planKeep: ["No, keep planning", "Нет, дорабатываем план"],
  planKeepInput: ["What should change in the plan? (empty: just wait)", "Что поменять в плане? (пусто — просто подождать)"],
  planGo: ["Yes, carry it out", "Да, выполняй"],
  planLater: ["Not now", "Не сейчас"],
  cmdLogin: ["Sign in to SacredGPT with a code", "Войти в SacredGPT по коду"],
  cmdUpgrade: ["Plans and payment, in the browser", "Тарифы и оплата, откроется в браузере"],
  cmdSupport: ["Write to support, in the browser", "Написать в поддержку, откроется в браузере"],
  opened: ["Opening in the browser: {0}", "Открываю в браузере: {0}"],
  cmdLogout: ["Remove the saved key from this computer", "Удалить сохранённый ключ с этого компьютера"],
  notifyAsk: ["Waiting for your answer in {0}", "Ждёт вашего ответа в {0}"],
  notifyDone: ["Done in {0} after {1} s", "Готово в {0} за {1} с"],
  checkAsk: ["The agent changed {0} files. Check them with {1}? It runs this project's own code ({2}), so it is asked once per folder.", "Агент поменял файлы {0}. Проверить их через {1}? Это запускает код самого проекта ({2}), поэтому спрашиваю один раз на папку."],
  lspAsk: ["Start {0} so the agent can find definitions and references? It runs this project's own code ({1}), so it is asked once per folder.", "Запустить {0}, чтобы агент находил определения и ссылки? Это запускает код самого проекта ({1}), поэтому спрашиваю один раз на папку."],
  checkTscYes: ["Yes, and always in this folder", "Да, и всегда в этой папке"],
  checkTscNo: ["Not in this session", "Не в этой сессии"],
  checkRunning: ["checking the changed files", "проверяю изменённые файлы"],
  checkFound: ["{0} finds errors in the files the agent changed:", "{0} нашёл ошибки в файлах, которые поменял агент:"],
  cmdCheck: ["Turn the check of changed files (tsc, ruff, cargo, go vet) off or back on", "Выключить или вернуть проверку изменённых файлов (tsc, ruff, cargo, go vet)"],
  checkOn: ["Changed files are checked before the agent stops.", "Изменённые файлы проверяются, перед тем как агент остановится."],
  checkOff: ["Changed files are no longer checked.", "Изменённые файлы больше не проверяются."],
  cmdUndo: ["Put the files back as they were before one of your requests", "Вернуть файлы к состоянию до одного из ваших запросов"],
  cmdDiff: ["Show what changed in the files since your last request (/diff all: since the start of the session)", "Показать, что поменялось в файлах с вашего последнего запроса (/diff all: с начала сессии)"],
  cmdInit: ["Have the agent write AGENTS.md: how to build, test and work in this project", "Агент напишет AGENTS.md: как собирать, тестировать и работать в этом проекте"],
  diffTitle: ["Changes since: {0}", "Изменения с запроса: {0}"],
  diffCount: ["files: {0}", "файлов: {0}"],
  diffHidden: ["... {0} more lines,", "... ещё строк: {0},"],
  diffExpand: ["to show all", "показать всё"],
  diffFailed: ["Could not show the changes: {0}", "Не получилось показать изменения: {0}"],
  tipQueue: ["Type while the agent works: Enter steers it now, follow-up (see /hotkeys) waits until it is done", "Пишите и пока агент работает: Enter поправит его сразу, follow-up (см. /hotkeys) подождёт конца"],
  tipDiff: ["/diff shows what the agent changed since your last request, right in the chat; it costs no tokens", "/diff покажет прямо в чате, что агент поменял с вашего последнего запроса; токены не тратятся"],
  tipInit: ["/init has the agent write AGENTS.md, so every later session starts knowing how to build and test this project", "/init: агент напишет AGENTS.md, и каждая следующая сессия сразу знает, как собирать и тестировать проект"],
  busyCommand: ["Wait until the agent stops (esc stops it), then {0}.", "Дождитесь, пока агент остановится (esc останавливает), потом {0}."],
  cmdReview: ["Have the agent review the changes of this session and the uncommitted ones (/review <what to focus on>)", "Агент отревьюит изменения этой сессии и незакоммиченные (/review <на что смотреть>)"],
  tipReview: ["/review: the agent checks what was changed for bugs and security holes before you commit", "/review: агент проверит изменения на баги и дыры до того, как вы закоммитите"],
  cmdBtw: ["Ask a quick side question about this conversation, even while the agent works; it stays out of the session (/btw <question>)", "Быстрый вопрос по ходу разговора, даже пока агент работает; в сессию он не попадёт (/btw <вопрос>)"],
  btwUsage: ["Write the question after the command: /btw which file was that bug in?", "Напишите вопрос после команды: /btw в каком файле был тот баг?"],
  btwThinking: ["thinking…", "думаю…"],
  btwHint: ["esc or enter closes · not saved in the session", "esc или enter закрывает · в сессию не сохраняется"],
  btwFailed: ["No answer: {0}", "Ответа нет: {0}"],
  setCheck: ["Check changed files", "Проверять изменённые файлы"],
  setCheckHint: ["After an edit the TypeScript, Python, Rust and Go checkers run and the agent fixes what breaks. /check changes it for this session only.", "После правки запускаются проверки TypeScript, Python, Rust и Go, и агент чинит ошибки. /check меняет это только на текущую сессию."],
  setPanel: ["Side panel", "Боковая панель"],
  setPanelHint: ["Current action, tasks and usage on the right. /panel changes it for this session only.", "Текущее действие, задачи и лимиты справа. /panel меняет это только на текущую сессию."],
  setCommands: ["Show commands and output", "Показывать команды и вывод"],
  setCommandsHint: ["Hide technical details to keep only progress, messages and alerts. Approval prompts always show what will run. /commands toggles this setting.", "Скройте технические детали, чтобы видеть только ход работы, сообщения и предупреждения. В запросах разрешения всегда видно, что запустится. Переключить можно через /commands."],
  cmdCommands: ["Show or hide commands and output (/commands on or off)", "Показать или скрыть команды и вывод (/commands on или off)"],
  commandsYes: ["Yes", "Да"],
  commandsNo: ["No", "Нет"],
  commandsShown: ["Commands and output are visible. Hide them with /commands off.", "Команды и вывод видны. Скрыть их можно через /commands off."],
  commandsHidden: ["Commands and output are hidden. Show them with /commands on.", "Команды и вывод скрыты. Показать их можно через /commands on."],
  setNotify: ["Notify when done", "Уведомлять о конце работы"],
  setNotifyHint: ["A notification with a bell after a long run, and progress on the terminal tab.", "Уведомление со звуком после долгой работы и прогресс на вкладке терминала."],
  setUpdate: ["Automatic updates", "Автообновление CLI"],
  setUpdateHint: ["Check npm every time you start the chat. Update global npm installs in the background. Restart to use the new version.", "Проверять npm при каждом запуске чата. Глобальную установку обновлять в фоне. Новая версия заработает после перезапуска."],
  setLanguage: ["Language", "Язык"],
  setLanguageHint: ["The language of the interface; the agent answers in the language you write in. Applies from the next start.", "Язык интерфейса; агент отвечает на том языке, на котором вы пишете. Действует со следующего запуска."],
  langAuto: ["As in the system", "Как в системе"],
  setSubagents: ["Subagent model", "Модель субагентов"],
  setSubagentsHint: ["The model subagents run on. A kind with model: in its file keeps its own.", "Модель, на которой работают субагенты. Тип с model: в своём файле берёт свою."],
  cmdSubagents: ["Pick the model subagents run on: the main one or another (/subagents archon)", "Выбрать модель для субагентов: как у основного или другую (/subagents archon)"],
  subagentsPick: ["Subagents run on: {0}", "Субагенты работают на: {0}"],
  setThinking: ["Thinking", "Размышления"],
  setThinkingHint: ["How long Apostate, Heretic and Archon think before they answer; longer spends more quota. ctrl+t or a click shows the thoughts.", "Сколько Apostate, Heretic и Archon думают перед ответом; дольше — больше квоты. ctrl+t или клик показывает мысли."],
  thinkingOff: ["off", "выкл"],
  thinkingLow: ["low", "немного"],
  thinkingMedium: ["medium", "средне"],
  thinkingHigh: ["high", "долго"],
  thinkingNow: ["Thinking", "Думает"],
  thoughtFor: ["Thought for {0}s", "Размышления · {0} с"],
  thought: ["Thought", "Размышления"],
  tokRate: ["{0} tok/s", "{0} ток/с"],
  tokCount: ["{0} tok", "{0} ток"],
  firstToken: ["waiting {0}s", "ждёт {0} с"],
  workThinking: ["Thinking", "Думает"],
  subagentsSame: ["Same as the main model", "Как основная модель"],
  subagentsSet: ["Subagents now run on: {0}. A kind with model: in its file keeps its own.", "Теперь субагенты работают на: {0}. Вид с model: в своём файле берёт свою."],
  subagentsUnknown: ["No model \"{0}\". There are: {1}", "Нет модели «{0}». Есть: {1}"],
  cmdHooks: ["List the hooks: your own commands on agent events (~/.sacredgpt/agent/hooks.json)", "Показать хуки: ваши команды на события агента (~/.sacredgpt/agent/hooks.json)"],
  hooksNone: ["No hooks. Add them in {0} (see the README).", "Хуков нет. Добавьте их в {0} (см. README)."],
  hookBadEntry: ["each hook needs a \"command\"; \"tools\" is a list, \"files\" a glob, \"timeout\" seconds", "у каждого хука нужен \"command\"; \"tools\" — список, \"files\" — маска, \"timeout\" — секунды"],
  hookBadFile: ["Hooks skipped: {0}", "Хуки пропущены: {0}"],
  hookProject: ["This project has {0} hook(s) of its own (.sacredgpt/hooks.json); /hooks lists them", "У этого проекта свои хуки: {0} (.sacredgpt/hooks.json); /hooks покажет их"],
  hookFailed: ["Hook failed ({0}, exit {1}): {2}", "Хук упал ({0}, код {1}): {2}"],
  hookTimeout: ["Hook stopped after {1} s: {0}", "Хук остановлен через {1} с: {0}"],
  askOwn: ["Own answer", "Свой ответ"],
  askQuestion: ["Question", "Вопрос"],
  askSend: ["Send", "Отправить"],
  askReview: ["Your answers", "Ваши ответы"],
  askSendHint: ["enter send · ←/shift+tab back to a question · esc close without answering", "enter — отправить · ←/shift+tab — к вопросу · esc — закрыть без ответа"],
  askHint: ["↑↓ or 1-9 pick · enter answer · type on the last row for your own · esc close", "↑↓ или 1-9 — выбор · enter — ответить · свой ответ печатайте в последней строке · esc — закрыть"],
  askHintMulti: ["↑↓ move · space or 1-9 tick · enter done · type on the last row for your own · esc close", "↑↓ — двигаться · пробел или 1-9 — отметить · enter — готово · свой ответ печатайте в последней строке · esc — закрыть"],
  askHintTabs: [" · tab/→ next question", " · tab/→ — следующий вопрос"],
  askNoAnswer: ["no answer", "без ответа"],
  tipAsk: ["When a decision is yours, the agent asks with options to pick from; you can always type your own answer", "Когда решение за вами, агент спрашивает с вариантами ответа; всегда можно написать свой"],
  tipBtw: ["/btw <question> asks about the conversation on the side, even while the agent works, without filling its context", "/btw <вопрос> спросит про разговор на полях, даже пока агент работает, и не засорит ему контекст"],
  cmdCommit: ["Have the agent commit the changes with a message in this repository's style (/commit <what to mention>)", "Агент закоммитит изменения с сообщением в стиле этого репозитория (/commit <что упомянуть>)"],
  tipCommit: ["/commit: the agent looks at the diff and git log and commits with a message in the repository's style; it never pushes", "/commit: агент посмотрит diff и git log и закоммитит с сообщением в стиле репозитория; пушить не будет"],
  cmdBg: ["Background processes: what runs and its log (/bg stop <n> stops one)", "Фоновые процессы: что запущено и где лог (/bg stop <n> останавливает)"],
  bgNone: ["No background processes in this run.", "Фоновых процессов в этом запуске нет."],
  bgRunning: ["running", "работает"],
  bgExited: ["exited ({0})", "завершился ({0})"],
  bgUsage: ["/bg stop <n> stops a process with everything it started.", "/bg stop <n> остановит процесс вместе со всем, что он запустил."],
  bgStopped: ["#{0} stopped.", "#{0} остановлен."],
  bgNotRunning: ["#{0} is not running.", "#{0} уже не работает."],
  cmdRemember: ["Keep a note in this project's AGENTS.md, for this and every later session (/remember <note>)", "Записать заметку в AGENTS.md проекта, для этой и всех следующих сессий (/remember <заметка>)"],
  rememberUsage: ["Write the note after the command: /remember tests need Redis on 6380", "Напишите заметку после команды: /remember тестам нужен Redis на 6380"],
  rememberSaved: ["Noted in {0}", "Записано в {0}"],
  exitMinutes: ["{0} min", "{0} мин"],
  exitUnderMinute: ["under a minute", "меньше минуты"],
  exitFiles: ["files changed: {0} (+{1} −{2})", "изменено файлов: {0} (+{1} −{2})"],
  updateAvailable: ["SacredGPT TUI {0} is out (you have {1}): npm i -g sacredgpt@latest", "Вышел SacredGPT TUI {0} (у вас {1}): npm i -g sacredgpt@latest"],
  updateInstalled: ["SacredGPT {0} installed. Your session is still running. Restart the CLI when ready.", "SacredGPT {0} установлен. Сессия продолжается. Перезапусти CLI, когда будет удобно."],
  sessionUntitled: ["New session", "Новая сессия"],
  sessionReview: ["Review changes", "Проверка изменений"],
  sessionCommit: ["Commit changes", "Коммит изменений"],
  sessionInit: ["Project instructions · AGENTS.md", "Инструкции проекта · AGENTS.md"],
  rememberFailed: ["Could not write the note: {0}", "Не получилось записать заметку: {0}"],
  tipBackground: ["Ask the agent to start the dev server: it runs in the background, the agent reads its output, and it stops when you quit", "Попросите агента поднять dev-сервер: он пойдёт в фоне, агент сам читает его вывод, а при выходе всё гасится"],
  tipRemember: ["/remember <note> keeps a rule in AGENTS.md: the agent follows it now and in every later session", "/remember <заметка> запишет правило в AGENTS.md: агент учтёт его сейчас и во всех следующих сессиях"],
  undoBusy: ["Wait until the agent stops (esc stops it), then /undo.", "Дождитесь, пока агент остановится (esc останавливает), потом /undo."],
  undoNone: ["Nothing to undo yet: a snapshot of the folder is taken before each of your requests.", "Откатывать пока нечего: снимок папки делается перед каждым вашим запросом."],
  undoOff: ["Snapshots are off for this folder (no git, or the folder is a home folder or a drive root), so /undo has nothing to go back to.", "Снимки для этой папки выключены (нет git, или это домашняя папка либо корень диска), так что /undo откатывать не к чему."],
  undoPick: ["Back to the state before which request?", "К состоянию перед каким запросом вернуться?"],
  undoNothing: ["The files are the same as they were then.", "Файлы такие же, как тогда."],
  undoAsk: ["Put the files back as they were before: {0}", "Вернуть файлы к состоянию перед запросом: {0}"],
  undoMore: ["... and {0} more", "... и ещё {0}"],
  undoYes: ["Put them back ({0})", "Вернуть ({0})"],
  undoCancel: ["Cancel", "Отмена"],
  undoBefore: ["(the state before /undo)", "(состояние до /undo)"],
  undoDone: ["Done, the files are as they were (changes undone: {0}). The chat stays as it is; /fork goes back in the chat too. /undo again reverses this.", "Готово, файлы как были (отменено изменений: {0}). Чат остался как был; /fork откатит и его. Повторный /undo отменит этот откат."],
  undoNoSafety: ["Could not take a snapshot of the folder as it is now, so this /undo could not be reversed; nothing was changed. Try again in a moment.", "Не получилось снять папку в нынешнем виде, и этот /undo нельзя было бы отменить; ничего не тронуто. Попробуйте ещё раз чуть позже."],
  undoKept: ["Left alone ({0}): not made by the agent after that request, or not a plain file inside the folder:", "Не тронуто ({0}): создано не агентом после того запроса или это не обычный файл внутри папки:"],
  undoFailed: ["Could not put the files back: {0}", "Не получилось вернуть файлы: {0}"],
  cmdPermissions: ["Choose between confirmations and Bypass permissions", "Выбрать режим с подтверждениями или Bypass permissions"],
  cmdBypass: ["Open /permissions or restore confirmations with /bypass off", "Открыть /permissions или вернуть подтверждения через /bypass off"],

  quotaLeft: ["{0}% left", "осталось {0}%"],
  quotaResets: ["frees up from {0}", "освобождается с {0}"],
  quotaTrial: ["trial: {0} of {1} requests left", "пробный доступ: осталось {0} из {1} запросов"],
  quotaNotInPlan: ["not in your plan", "нет в вашем тарифе"],
  quotaUnknown: ["quota unknown", "квота неизвестна"],
  fallback: ["{0} limit is used up{1}. Switched to {2}.", "Лимит {0} исчерпан{1}. Переключил на {2}."],
  fallbackUntil: [" until {0}", " до {0}"],

  hintLogin: ['The key is not accepted. Run "sacredgpt login" (in the chat: /login).', 'Ключ не принят. Выполните "sacredgpt login" (в чате: /login).'],
  hintPlan: ["This model is not in your plan. Plans: {0}", "Этой модели нет в вашем тарифе. Тарифы: {0}"],
  hintQuota: ["The limit for this model is used up. Wait for the window to free up, switch with /model, or see plans: {0}", "Лимит этой модели исчерпан. Дождитесь освобождения окна, смените модель через /model или посмотрите тарифы: {0}"],
  hintRate: ["Too many requests at once. Wait a little and repeat.", "Слишком много запросов сразу. Подождите немного и повторите."],
  hintServer: ["The gateway or the model failed. Repeat the request; if it keeps failing, run sacredgpt doctor.", "Сбой шлюза или модели. Повторите запрос; если не проходит, запустите sacredgpt doctor."],
  hintSuspended: ["The account is suspended. Contact support: {0}", "Аккаунт заблокирован. Напишите в поддержку: {0}"],

  docNode: ["Node.js version", "Версия Node.js"],
  docNodeOld: ["{0}, need {1} or newer", "{0}, нужна {1} или новее"],
  docVersions: ["sacredgpt and pi versions", "Версии sacredgpt и pi"],
  docRuntime: ["Agent runtime loads", "Ядро агента загружается"],
  docConfig: ["Config folder is writable", "Папка настроек доступна для записи"],
  docKey: ["API key", "Ключ API"],
  docKeyStored: ["saved by sacredgpt login", "сохранён через sacredgpt login"],
  docKeyEnv: ["from SACREDGPT_API_KEY", "из SACREDGPT_API_KEY"],
  docKeyMissing: ['not found: run "sacredgpt login"', 'не найден: выполните "sacredgpt login"'],
  docGateway: ["Gateway reachable, key accepted", "Шлюз доступен, ключ принят"],
  docGatewayNoKey: ["Gateway reachable", "Шлюз доступен"],
  docKeyBroken: ['THE KEY IS NOT ACCEPTED ({0}). Run "sacredgpt login" to get a new one.', 'КЛЮЧ НЕ ПРИНЯТ ({0}). Выполните "sacredgpt login", чтобы получить новый.'],
  docUnreachable: ["cannot reach {0}: {1}", "нет связи с {0}: {1}"],
  docModel: ["Model {0}", "Модель {0}"],
  docModelOk: ["answers ({0} ms)", "отвечает ({0} мс)"],
  docModelSlow: ["no answer in {0} s: the model is busy right now, try again later", "нет ответа за {0} с: модель сейчас занята, попробуйте позже"],
  docAsking: ["Asking the four models (up to {0} min when they are busy)...", "Опрашиваю четыре модели (до {0} мин, если они заняты)..."],
  docSkipped: ["skipped: no working key", "пропущено: нет рабочего ключа"],
  docClock: ["Clock", "Часы"],
  docClockOk: ["differs from the server by {0} s", "расходятся с сервером на {0} с"],
  docClockBad: ["differs from the server by {0} s: fix the system time", "расходятся с сервером на {0} с: поправьте системное время"],
  docWeb: ["Web search and page reading", "Веб-поиск и чтение страниц"],
  docWebOk: ["available", "доступны"],
  docProxy: ["Proxy variables", "Переменные прокси"],
  docProxyNone: ["none set", "не заданы"],
  docResultOk: ["Everything works.", "Всё работает."],
  docResultWarn: ["Works, with warnings.", "Работает, есть предупреждения."],
  docResultFail: ["There are problems: see FAIL above.", "Есть проблемы: см. FAIL выше."],
} satisfies Record<string, [string, string]>;

export function t(key: keyof typeof S, ...args: (string | number)[]): string {
  return S[key][RU ? 1 : 0].replace(/\{(\d)\}/g, (_, i) => String(args[Number(i)]));
}

export const time = (d: Date) => d.toLocaleTimeString(RU ? "ru" : "en-GB", {hour: "2-digit", minute: "2-digit"});
export const date = (d: Date) => d.toLocaleDateString(RU ? "ru" : "en-GB", {day: "numeric", month: "short"});
/** Clock time when it is within a day, otherwise the date. */
export const when = (d: Date, now = new Date()) => (Math.abs(d.getTime() - now.getTime()) < 24 * 3600_000 ? time(d) : date(d));
