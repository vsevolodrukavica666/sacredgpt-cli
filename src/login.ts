// Login by code: the terminal shows a short code, the user confirms it in the browser, the server
// hands the API key to the next poll exactly once.
import {spawn} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {api, isGatewayError, SITE} from "./gateway.ts";
import {date, t} from "./i18n.ts";

type Start = {deviceCode: string; userCode: string; verificationUrl: string; expiresIn: number; interval: number};
type Poll = {status: "pending"} | {status: "approved"; apiKey: string; email: string; bonus?: {granted: boolean; expiresAt: string | null}};

export function openBrowser(url: string): void {
  // The URL comes from the server: only ever hand an http(s) address to the system opener.
  if (process.env.SACREDGPT_NO_BROWSER || !/^https?:\/\//.test(url)) return;
  const [cmd, ...args] =
    process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  try {
    spawn(cmd, args, {stdio: "ignore", detached: true}).on("error", () => {}).unref();
  } catch {}
}

/**
 * Runs the whole flow and returns the lines to show the user once signed in.
 * `save` receives the key the moment the server hands it over; the key goes nowhere else.
 */
export async function login(io: {say: (line: string) => void; save: (key: string) => Promise<void>; open?: (url: string) => void; signal?: AbortSignal}): Promise<string[]> {
  let start: Start;
  try {
    start = await api<Start>("/api/cli/login", {base: SITE, body: {}, signal: io.signal});
  } catch (error) {
    if (isGatewayError(error) && error.status === 429) throw new Error(t("loginRateLimited"));
    throw new Error(t("loginFailed", isGatewayError(error) ? `[${error.status} ${error.code}] ${error.message}` : String((error as Error)?.message ?? error)));
  }
  // One message: the chat shows only the latest notice.
  io.say([t("loginOpen", start.verificationUrl, start.userCode), t("loginWaiting", Math.round(start.expiresIn / 60))].join("\n"));
  (io.open ?? openBrowser)(start.verificationUrl);

  // The server answers "pending" for an expired code too, so the deadline is counted here.
  const deadline = Date.now() + (start.expiresIn > 0 ? start.expiresIn : 600) * 1000;
  const interval = (start.interval > 0 ? start.interval : 5) * 1000;
  let wait = interval;
  while (Date.now() < deadline) {
    // The last poll lands on the deadline, so a code confirmed at the last moment still counts.
    await sleep(Math.min(wait, deadline - Date.now()), undefined, {signal: io.signal});
    let poll: Poll;
    try {
      poll = await api<Poll>("/api/cli/login/poll", {base: SITE, body: {deviceCode: start.deviceCode}, signal: io.signal});
    } catch (error) {
      if (io.signal?.aborted) throw error;
      // The server refuses this code for good: waiting out the timer would hide the reason.
      if (isGatewayError(error) && error.status >= 400 && error.status < 500 && error.status !== 429) throw new Error(t("loginFailed", `[${error.status} ${error.code}] ${error.message}`));
      // Rate limit or a network blip: slow down and keep polling until the deadline.
      wait = Math.min(wait * 2, 30_000);
      continue;
    }
    wait = interval;
    if (poll.status !== "approved") continue;
    // The key comes exactly once: never report success without it, never save it after a cancel.
    if (typeof poll.apiKey !== "string" || !poll.apiKey) throw new Error(t("loginFailed", "no key in the server's answer"));
    io.signal?.throwIfAborted();
    await io.save(poll.apiKey);
    const lines = [t("loginOk", poll.email)];
    if (poll.bonus?.granted && poll.bonus.expiresAt) lines.push(t("loginBonus", date(new Date(poll.bonus.expiresAt))));
    return lines;
  }
  throw new Error(t("loginExpired"));
}
