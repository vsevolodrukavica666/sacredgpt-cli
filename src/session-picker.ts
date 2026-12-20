import {basename} from "node:path";
import type {SessionInfo, SessionSelectorComponent} from "@earendil-works/pi-coding-agent";
import {getKeybindings, matchesKey, replaceControlCharacters, truncateToWidth, wrapTextWithAnsi, type Component, type Keybinding} from "@earendil-works/pi-tui";
import {RU} from "./i18n.ts";
import {sessionLabels} from "./session-titles.ts";

// pi 1.9 builds both /resume and --resume through this layout. --resume focuses the inner list directly.
type Picker = {
  buildBaseLayout(content: Component, options?: {showHeader: boolean}): void;
  sessionList: {
    handleInput(data: string): void;
    searchInput: {getValue(): string};
    startDeleteConfirmationForSelectedSession(): void;
    allSessions: SessionInfo[];
    setSessions(sessions: SessionInfo[], showCwd: boolean, partial?: boolean): void;
  };
  header: {
    render(width: number): string[];
    confirmingDeletePath: string | null;
    statusMessage: {message: string} | null;
    showRenameHint: boolean;
    scope: string;
    sortMode: "threaded" | "recent" | "relevance" | "fuzzy";
    nameFilter: string;
    showPath: boolean;
    loading: boolean;
    loadProgress: {loaded: number; total: number} | null;
  };
};

function keys(binding: Keybinding) {
  return getKeybindings().getKeys(binding).map(key => key.replace(/escape/g, "esc").replace(/(^|\+)(\w)/g, s => s.toUpperCase())).join("/");
}

export function installSessionPicker(selector: typeof SessionSelectorComponent, ru = RU,
  paint: (color: "accent" | "dim" | "error", text: string) => string = (_, text) => text) {
  const proto = selector.prototype as unknown as Picker;
  const build = proto.buildBaseLayout;
  proto.buildBaseLayout = function(content, options) {
    const {header, sessionList: list} = this;
    if (!Object.hasOwn(header, "render")) {
      // Includes partial results, folder switches, rename and delete refreshes.
      const labels = sessionLabels();
      const setSessions = list.setSessions.bind(list);
      list.setSessions = (sessions, cwd, partial) => setSessions(labels(sessions), cwd, partial);
      const handle = list.handleInput.bind(list);
      list.handleInput = data => {
        if (matchesKey(data, "delete") && header.confirmingDeletePath === null && !list.searchInput.getValue()) {
          list.startDeleteConfirmationForSelectedSession();
        } else {
          handle(data);
        }
      };
      header.render = width => {
        const clip = (s: string) => truncateToWidth(s, width, "…");
        const wrap = (s: string) => wrapTextWithAnsi(s, Math.max(1, width));
        const folder = header.scope === "current" ? (ru ? "эта папка" : "current folder") : (ru ? "все папки" : "all folders");
        const sort = header.sortMode === "threaded" ? (ru ? "ветки" : "threaded") :
          header.sortMode === "recent" ? (ru ? "недавние" : "recent") : (ru ? "поиск" : "relevance");
        let title = `${ru ? "Сессии" : "Sessions"} · ${folder} · ${sort}`;
        if (header.nameFilter === "named") title += ru ? " · с названием" : " · named";
        if (header.loading) {
          title += ru ? " · загрузка" : " · loading";
          if (header.loadProgress) title += ` ${header.loadProgress.loaded}/${header.loadProgress.total}`;
        }
        const path = header.confirmingDeletePath;
        if (path !== null) {
          const session = list.allSessions.find(s => s.path === path);
          const name = replaceControlCharacters(session?.name || session?.firstMessage || basename(path)).trim();
          const question = ru ? `Удалить сессию «${name}»?` : `Delete session “${name}”?`;
          const choices = `${keys("tui.select.confirm")} — ${ru ? "удалить" : "delete"} · ${keys("tui.select.cancel")} — ${ru ? "отмена" : "cancel"}`;
          return [paint("accent", clip(title)), ...wrap(truncateToWidth(question, Math.max(80, width), "…")).map(line => paint("error", line)), ...wrap(choices)];
        }
        if (header.statusMessage) {
          let {message} = header.statusMessage;
          if (ru) message = message.replace(/^Cannot delete the currently active session$/, "Текущую сессию удалить нельзя")
            .replace(/^Session moved to trash$/, "Сессия перемещена в корзину").replace(/^Session deleted$/, "Сессия удалена")
            .replace(/^Failed to delete: /, "Не удалось удалить: ").replace(/^Failed to load sessions: /, "Не удалось загрузить сессии: ");
          return [clip(title), clip(replaceControlCharacters(message))];
        }
        const del = [!list.searchInput.getValue() && "Delete", keys("app.session.delete")].filter(Boolean).join(" / ");
        let actions = `${del} — ${ru ? "удалить" : "delete"}`;
        if (header.showRenameHint) actions += ` · ${keys("app.session.rename")} — ${ru ? "переименовать" : "rename"}`;
        const controls = [
          `${keys("tui.input.tab")} ${ru ? "папки" : "scope"}`, `${keys("app.session.toggleSort")} ${ru ? "порядок" : "sort"}`,
          `${keys("app.session.toggleNamedFilter")} ${ru ? "с названием" : "named"}`,
          `${keys("app.session.togglePath")} ${ru ? "путь" : "path"} ${header.showPath ? "✓" : "○"}`,
        ];
        return [paint("accent", clip(title)), ...wrap(actions), paint("dim", clip(controls.join(" · "))),
          paint("dim", clip(ru ? 'Поиск по тексту · "точная фраза" · re:шаблон' : 'Search by text · "exact phrase" · re:pattern'))];
      };
    }
    build.call(this, content, options);
  };
}
