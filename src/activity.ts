import {oneLine} from "./ask.ts";
import {t} from "./i18n.ts";
import {clip} from "./look.ts";

/** A description for the working line and the task panel. Never echo a command, query or tool payload. */
export function briefActivity(tool: string, args: {path?: unknown; command?: unknown} | undefined): string {
  switch (tool) {
    case "read":
    case "write":
    case "edit": {
      const label = t(tool === "read" ? "workRead" : tool === "write" ? "workWrite" : "workEdit");
      const file = typeof args?.path === "string" ? oneLine(args.path.split(/[\\/]/).at(-1)) : "";
      return clip(label + " " + (file || t("workFile")), 44);
    }
    case "ls": return t("workList");
    case "find":
    case "grep": return t("workSearch");
    case "lsp": return t("workCode");
    case "web_search": return t("workWeb");
    case "web_fetch": return t("workPage");
    case "todo": return t("workTodo");
    case "agents": return t("workAgents");
    case "ask_user":
    case "plan_ready": return t("workWaiting");
    case "image": return t("workImage");
    case "bg_logs":
    case "bg_stop": return t("workBackground");
    case "bg_start":
    case "powershell":
    case "bash": {
      const command = typeof args?.command === "string" ? args.command.trimStart() : "";
      if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?(?:test|check)|(?:go|cargo|dotnet) test|node --test|(?:python -m )?pytest|(?:npx )?(?:jest|vitest))\b/i.test(command)) return t("workTests");
      if (/^(?:(?:npm|pnpm|yarn|bun) (?:run )?build|(?:go|cargo|dotnet) build|make)\b/i.test(command)) return t("workBuild");
      if (/^(?:npm|pnpm|yarn|bun|pip) (?:install|add|ci|i)\b/i.test(command)) return t("workInstall");
      if (/^git (?:status|diff|log|show)\b/i.test(command)) return t("workChanges");
      if (/^(?:rg|grep|find|git grep)\b/i.test(command)) return t("workSearch");
      return t("workCommand");
    }
    default: return t("workOther");
  }
}
