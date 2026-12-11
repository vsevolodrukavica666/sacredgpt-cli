// `sacredgpt doctor`: one screen that says what is broken, in plain words.
import {mkdirSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {CONFIG_DIR, PI_VERSION, prepare, readKey, useProxy, VERSION} from "./brand.ts";
import {api, BASE_URL, formatGatewayError, gatewayError, isGatewayError, MODELS} from "./gateway.ts";
import {t} from "./i18n.ts";

const MIN_NODE = [22, 19];
/** At peak a model can take a minute or more to start answering; past this doctor calls it slow, not broken. */
const MODEL_WAIT_MS = 180_000;
/** Busy or timed out at the edge: the gateway works, the model had no free slot in time. */
const BUSY = new Set([503, 504, 524]);
type Level = "ok" | "warn" | "fail";

/** The first `data:` frame of a streamed answer, parsed; comment lines (": queued 3") are skipped. */
async function firstFrame(res: Response): Promise<{error?: unknown} | undefined> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of res.body ?? []) {
    const lines = (text + decoder.decode(chunk, {stream: true})).split("\n");
    text = lines.pop() ?? ""; // the unfinished line waits for the next chunk
    const data = lines.find((line) => line.startsWith("data:"));
    if (data) return JSON.parse(data.slice(5)); // leaving the loop closes the stream
  }
  return undefined;
}

const reason = (error: unknown) => (isGatewayError(error) ? formatGatewayError(error) : ((error as {cause?: Error})?.cause?.message ?? (error as Error)?.message ?? String(error)));

/** Proxy URLs can carry a password: show the host only. */
function proxyHost(value: string): string {
  try {
    return new URL(value).host || value;
  } catch {
    return value.replace(/^.*@/, "");
  }
}

/** Prints the report and returns the process exit code: 1 when anything failed. */
export async function doctor(): Promise<number> {
  const levels: Level[] = [];
  const report = (level: Level, name: string, detail: string) => {
    levels.push(level);
    console.log(`${{ok: " ok ", warn: "WARN", fail: "FAIL"}[level]}  ${name}: ${detail}`);
  };

  const [major, minor] = process.versions.node.split(".").map(Number);
  const nodeOk = major > MIN_NODE[0] || (major === MIN_NODE[0] && minor >= MIN_NODE[1]);
  report(nodeOk ? "ok" : "fail", t("docNode"), nodeOk ? process.versions.node : t("docNodeOld", process.versions.node, MIN_NODE.join(".")));
  report("ok", t("docVersions"), `sacredgpt ${VERSION}, pi ${PI_VERSION}`);

  try {
    mkdirSync(CONFIG_DIR, {recursive: true});
    const probe = join(CONFIG_DIR, `.doctor-${process.pid}`);
    writeFileSync(probe, "");
    rmSync(probe);
    prepare();
    report("ok", t("docConfig"), CONFIG_DIR);
  } catch (error) {
    report("fail", t("docConfig"), reason(error));
  }
  try {
    await useProxy();
    await import("@earendil-works/pi-coding-agent");
    report("ok", t("docRuntime"), `pi ${PI_VERSION}`);
  } catch (error) {
    report("fail", t("docRuntime"), reason(error));
  }

  const key = readKey();
  report(key ? "ok" : "fail", t("docKey"), key ? t(key.source === "stored" ? "docKeyStored" : "docKeyEnv") : t("docKeyMissing"));

  // /v1/models with the key: tells apart "no network", "gateway down" and "key not accepted".
  let keyWorks = false;
  let serverTime: number | undefined;
  try {
    const res = await fetch(`${BASE_URL}/models`, {headers: key ? {Authorization: `Bearer ${key.key}`} : {}, signal: AbortSignal.timeout(20_000)});
    serverTime = Date.parse(res.headers.get("date") ?? "");
    const error = gatewayError(res.status, await res.json().catch(() => undefined));
    keyWorks = res.ok;
    if (res.ok) report("ok", t("docGateway"), BASE_URL);
    else if (res.status === 401 && !key) report("ok", t("docGatewayNoKey"), BASE_URL); // already reported as a missing key
    else if (res.status === 401) report("fail", t("docGateway"), t("docKeyBroken", `${error.status} ${error.code}`));
    else report("fail", t("docGateway"), formatGatewayError(error).replace("\n", " "));
  } catch (error) {
    report("fail", t("docGateway"), t("docUnreachable", BASE_URL, reason(error)));
  }

  // Asked in parallel (Archon alone can take a minute), reported in a fixed order.
  if (keyWorks && process.stdout.isTTY) console.log(t("docAsking", MODEL_WAIT_MS / 60_000));
  const answers = await Promise.all(
    MODELS.map(async (model): Promise<[Level, string, string]> => {
      const name = t("docModel", `${model.name} (${model.id})`);
      if (!keyWorks || !key) return ["warn", name, t("docSkipped")];
      const started = Date.now();
      try {
        // Streamed, like the chat itself: a request waiting in line at peak keeps its connection open
        // with comments, while a plain one is turned away as busy after a minute.
        const res = await fetch(`${BASE_URL}/chat/completions`, {
          method: "POST",
          headers: {Authorization: `Bearer ${key.key}`, "Content-Type": "application/json"},
          body: JSON.stringify({model: model.id, messages: [{role: "user", content: "ping"}], max_tokens: 1, stream: true}),
          signal: AbortSignal.timeout(MODEL_WAIT_MS),
        });
        if (!res.ok) {
          const detail = formatGatewayError(gatewayError(res.status, await res.json().catch(() => undefined))).replace("\n", " ");
          // A model outside the plan, out of quota or busy is the state of the account or of the moment, not a broken install.
          return [(res.status >= 500 && !BUSY.has(res.status)) || res.status === 401 ? "fail" : "warn", name, detail];
        }
        // The first data frame is the answer: the model is alive. A failure after the wait comes as an error frame under HTTP 200.
        const frame = await firstFrame(res);
        if (!frame?.error) return ["ok", name, t("docModelOk", Date.now() - started)];
        const error = gatewayError(200, frame);
        return ["warn", name, `[${error.code}] ${error.message}`];
      } catch (error) {
        if ((error as Error)?.name === "TimeoutError") return ["warn", name, t("docModelSlow", MODEL_WAIT_MS / 1000)];
        return ["fail", name, reason(error)];
      }
    }),
  );
  for (const answer of answers) report(...answer);

  if (keyWorks && key) {
    // One call with an empty body: the gateway refuses it as a bad request without searching anything,
    // which shows the web tools are there and the key may use them. It counts as one web call of the account's budget.
    const refusal = await api("/search", {key: key.key, body: {}}).then(() => undefined, (error: unknown) => error);
    const fine = !refusal || (isGatewayError(refusal) && refusal.status === 400);
    report(fine ? "ok" : "warn", t("docWeb"), fine ? t("docWebOk") : reason(refusal).replace("\n", " "));
  }

  if (serverTime && Number.isFinite(serverTime)) {
    const skew = Math.round(Math.abs(Date.now() - serverTime) / 1000);
    report(skew > 120 ? "warn" : "ok", t("docClock"), t(skew > 120 ? "docClockBad" : "docClockOk", skew));
  }
  const proxies = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((name) => {
    const value = process.env[name] ?? process.env[name.toLowerCase()];
    return value ? [`${name}=${name === "NO_PROXY" ? value : proxyHost(value)}`] : [];
  });
  report("ok", t("docProxy"), proxies.join(", ") || t("docProxyNone"));

  const worst = levels.includes("fail") ? "fail" : levels.includes("warn") ? "warn" : "ok";
  console.log(`\n${t(worst === "fail" ? "docResultFail" : worst === "warn" ? "docResultWarn" : "docResultOk")}`);
  return worst === "fail" ? 1 : 0;
}
