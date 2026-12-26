// What the CLI knows about the SacredGPT gateway: addresses, models, error and quota shapes.
import {t, when} from "./i18n.ts";

/** OpenAI-compatible API root. SACREDGPT_BASE_URL is for development against a local server. */
export const BASE_URL = (process.env.SACREDGPT_BASE_URL || "https://sacredgpt.pro/v1").replace(/\/+$/, "");
/** Site origin: the login endpoints live under it, not under /v1. */
export const SITE = new URL(BASE_URL).origin;
export const PLANS_URL = "https://sacredgpt.pro/pricing";
export const BILLING_URL = "https://sacredgpt.pro/billing";
export const KEYS_URL = "https://sacredgpt.pro/api-keys";
export const SUPPORT_URL = "https://sacredgpt.pro/support";

export const AUTO = "sacredgpt-auto";
export const APOSTATE = "sacredai-apostate";
export const MODELS = [
  {id: AUTO, name: "SacredAI", contextWindow: 128_000, input: ["text", "image"]},
  {id: APOSTATE, name: "Apostate", contextWindow: 1_048_576, input: ["text", "image"]},
  {id: "sacredai-archon", name: "Archon", contextWindow: 1_048_576, input: ["text"]},
  {id: "sacredai-heretic", name: "Heretic", contextWindow: 1_048_576, input: ["text", "image"]},
] as const;
export const modelName = (id: string) => MODELS.find((m) => m.id === id)?.name ?? id;

export type GatewayError = {status: number; code: string; message: string};

/** Reads the OpenAI-shaped error body `{error: {code, message}}`; survives a missing or odd one. */
export function gatewayError(status: number, body: unknown): GatewayError {
  const outer = (body ?? {}) as {error?: unknown; code?: unknown; message?: unknown};
  const e = (typeof outer.error === "object" && outer.error ? outer.error : outer) as {code?: unknown; message?: unknown};
  return {
    status,
    code: typeof e.code === "string" && e.code ? e.code.toLowerCase() : `http_${status}`,
    message: typeof e.message === "string" && e.message ? e.message : `HTTP ${status}`,
  };
}

/** pi reports a failed request as `<status>: <error object as JSON>`; anything else is not a gateway error. */
export function parseGatewayError(text: string | undefined): GatewayError | undefined {
  const m = /^(\d{3}):?\s+(\{.*\})$/s.exec(text?.trim() ?? "");
  if (!m) return undefined;
  try {
    return gatewayError(Number(m[1]), JSON.parse(m[2]));
  } catch {
    return undefined;
  }
}

export const isQuotaError = (e: GatewayError) => e.status === 429 && /_limit_reached$|_daily_limit$/.test(e.code);

export function hint(e: GatewayError): string {
  if (e.status === 401) return t("hintLogin");
  if (e.code === "account_suspended") return t("hintSuspended", SUPPORT_URL);
  if (/_plan_required$/.test(e.code)) return t("hintPlan", PLANS_URL);
  if (isQuotaError(e)) return t("hintQuota", PLANS_URL);
  if (e.status === 429) return t("hintRate");
  if (e.status >= 500) return t("hintServer");
  return "";
}

/** The gateway's own code and message first, our hint on the next line. */
export function formatGatewayError(e: GatewayError): string {
  const h = hint(e);
  return `[${e.status} ${e.code}] ${e.message}${h ? `\n${h}` : ""}`;
}

/** JSON request to the gateway. Throws a GatewayError for a non-2xx answer and the fetch error when there is no answer. */
export async function api<T>(path: string, init: {key?: string; body?: unknown; signal?: AbortSignal; base?: string} = {}): Promise<T> {
  const res = await fetch((init.base ?? BASE_URL) + path, {
    method: init.body === undefined ? "GET" : "POST",
    headers: {
      ...(init.key ? {Authorization: `Bearer ${init.key}`} : {}),
      ...(init.body === undefined ? {} : {"Content-Type": "application/json"}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => undefined);
  if (!res.ok) throw gatewayError(res.status, body);
  return body as T;
}
export const isGatewayError = (e: unknown): e is GatewayError => typeof e === "object" && e !== null && "status" in e && "code" in e;

type Window = {limit: number; used: number; available: number; nextRecoveryAt?: string | null};
export type Quota = {model: string; mode: "rolling" | "lifetime_trial"; fiveHour: Window | null; sevenDay: Window | null; lifetime: Window | null};
export type Usage = {quotas: Quota[]};

export const fetchUsage = (key: string, signal?: AbortSignal) => api<Usage>("/usage", {key, signal});

const windows = (q: Quota) => [q.fiveHour, q.sevenDay, q.lifetime].filter((w) => w !== null);
export const exhausted = (q: Quota) => windows(q).some((w) => w.available <= 0);
const usable = (q: Quota | undefined) => q?.mode === "rolling" && !exhausted(q);

/** Apostate for an account that has a rolling Apostate window (a paid plan that includes it, or the CLI bonus), SacredAI otherwise. */
export const pickDefaultModel = (u: Usage) => (u.quotas.find((q) => q.model === APOSTATE)?.mode === "rolling" ? APOSTATE : AUTO);

/** Where to go when `current` is used up: Apostate, then SacredAI, skipping what is itself unavailable. Archon and Heretic are never picked automatically. */
export const pickFallback = (u: Usage | undefined, current: string) =>
  [APOSTATE, AUTO].find((id) => id !== current && usable(u?.quotas.find((q) => q.model === id)));

const pct = (w: Window) => (w.limit > 0 ? Math.max(0, Math.floor((w.available / w.limit) * 100)) : 0);

/** When the used-up (or tightest) window starts to free up. */
export function recoveryAt(q: Quota | undefined): Date | undefined {
  if (!q || q.mode !== "rolling") return undefined;
  const rolling = [q.fiveHour, q.sevenDay].filter((w) => w !== null).sort((a, b) => pct(a) - pct(b));
  // With both windows used up the model is back only when the later of them frees up.
  const empty = rolling.filter((w) => w.available <= 0);
  const times = (empty.length ? empty : rolling.slice(0, 1)).map((w) => Date.parse(w.nextRecoveryAt ?? "")).filter((ms) => !Number.isNaN(ms));
  return times.length ? new Date(Math.max(...times)) : undefined;
}

/** Footer text for one model: how much of each window is left and when the tighter one frees up. */
export function quotaLine(u: Usage | undefined, model: string, now = new Date()): string {
  if (!u) return t("quotaUnknown");
  const q = u.quotas.find((x) => x.model === model);
  if (!q) return t("quotaNotInPlan");
  if (q.lifetime) return t("quotaTrial", Math.max(0, q.lifetime.available), q.lifetime.limit);
  const {bars, resets} = quotaWindows(u, model, now)!;
  return [...bars.map(([label, left]) => `${label}: ${t("quotaLeft", left)}`), resets].filter(Boolean).join(" · ");
}

/** One model's rolling windows as [label, percent left] and the words for when the tighter one frees up. Nothing for a trial, a model outside the plan or an unread account. */
export function quotaWindows(u: Usage | undefined, model: string, now = new Date()): {bars: [string, number][]; resets: string} | undefined {
  const q = u?.quotas.find((x) => x.model === model);
  if (!q || q.lifetime) return undefined;
  const bars = [["5h", q.fiveHour] as const, ["7d", q.sevenDay] as const].flatMap(([label, w]) => (w ? [[label, pct(w)] as [string, number]] : []));
  const at = recoveryAt(q);
  return {bars, resets: at && windows(q).some((w) => w.used > 0) ? t("quotaResets", when(at, now)) : ""};
}
