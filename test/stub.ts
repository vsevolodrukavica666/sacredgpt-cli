// A local stand-in for sacredgpt.pro: the CLI login contract plus the three /v1 routes the CLI uses.
// Point the CLI at it with SACREDGPT_BASE_URL=<origin>/v1.
import {createServer, type IncomingMessage} from "node:http";
import type {AddressInfo} from "node:net";

export const GOOD_KEY = "sg_test_stub_key";

/** `queued`: a streamed request that waited in line: the response is open (HTTP 200) with SSE comments, so a failure comes as an error frame. */
type Reply = {status?: number; code?: string; message?: string; text?: string; tool?: {name: string; args: Record<string, unknown>}; queued?: boolean};
type ChatBody = {model: string; stream?: boolean; messages: {role: string; content: unknown}[]};
export type Seen = {method: string; path: string; headers: IncomingMessage["headers"]; body: any};

const rolling = (model: string, available = 900, limit = 1000) => ({
  model, mode: "rolling", lifetime: null,
  fiveHour: {limit, used: limit - available, available, nextRecoveryAt: "2030-01-01T10:00:00.000Z"},
  sevenDay: {limit: limit * 7, used: limit - available, available: limit * 7 - (limit - available), nextRecoveryAt: "2030-01-05T10:00:00.000Z"},
});
const trial = (model: string) => ({model, mode: "lifetime_trial", fiveHour: null, sevenDay: null, lifetime: {limit: 10, used: 0, available: 10}});
export const PAID_USAGE = {quotas: [rolling("sacredgpt-auto"), rolling("sacredai-heretic"), rolling("sacredai-apostate"), rolling("sacredai-archon")]};
export const FREE_USAGE = {quotas: [rolling("sacredgpt-auto"), trial("sacredai-heretic"), trial("sacredai-apostate")]};
export const usageWith = (model: string, available: number) => ({quotas: PAID_USAGE.quotas.map((q) => (q.model === model ? rolling(model, available) : q))});

export async function startStub(port = 0) {
  const stub = {
    origin: "",
    url: "",
    seen: [] as Seen[],
    usage: PAID_USAGE as unknown,
    /** Decides the answer to a chat request; the default is the text "pong". */
    reply: ((_body: ChatBody): Reply => ({text: "pong"})) as (body: ChatBody) => Reply,
    login: {expiresIn: 600, interval: 0.05, rateLimited: false, bonus: {granted: true, expiresAt: "2030-01-04T00:00:00.000Z"} as unknown, poll: undefined as undefined | {status: number; body: unknown}},
    /** Lets a test refuse a web call (/v1/search, /v1/fetch), for example with the shared rate limit. */
    web: ((_path: string, _body: any): {status: number; code: string; message: string} | undefined => undefined) as (path: string, body: any) => {status: number; code: string; message: string} | undefined,
    codes: new Map<string, {userCode: string; approved: boolean; taken: boolean}>(),
    /** The user pressing "confirm" in the browser. */
    approve(userCode?: string) {
      for (const entry of stub.codes.values()) if (!userCode || entry.userCode === userCode) entry.approved = true;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };

  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url ?? "/", stub.origin);
    const body = raw ? JSON.parse(raw) : undefined;
    stub.seen.push({method: req.method ?? "", path: url.pathname, headers: req.headers, body});
    const json = (status: number, value: unknown) => res.writeHead(status, {"Content-Type": "application/json"}).end(JSON.stringify(value));
    const fail = (status: number, code: string, message: string) => json(status, {error: {message, type: "invalid_request_error", param: null, code}});

    if (url.pathname === "/api/cli/login") {
      if (stub.login.rateLimited) return json(429, {code: "CLI_LOGIN_RATE_LIMITED"});
      const deviceCode = `device-${stub.codes.size + 1}`;
      const userCode = `KMRV-WZ3${stub.codes.size + 1}`;
      stub.codes.set(deviceCode, {userCode, approved: false, taken: false});
      return json(200, {deviceCode, userCode, verificationUrl: `${stub.origin}/cli?code=${userCode}`, expiresIn: stub.login.expiresIn, interval: stub.login.interval});
    }
    if (url.pathname === "/api/cli/login/poll") {
      if (stub.login.poll) return json(stub.login.poll.status, stub.login.poll.body);
      const entry = stub.codes.get(body?.deviceCode);
      if (!entry?.approved || entry.taken) return json(200, {status: "pending"});
      entry.taken = true;
      return json(200, {status: "approved", apiKey: GOOD_KEY, email: "user@example.com", bonus: stub.login.bonus});
    }
    // Opening the confirmation link stands in for the user approving the code on the site.
    if (url.pathname === "/cli") {
      stub.approve(url.searchParams.get("code") ?? undefined);
      return res.writeHead(200, {"Content-Type": "text/plain"}).end("approved\n");
    }

    if (!url.pathname.startsWith("/v1/")) return fail(404, "not_found", "Not found");
    if (req.headers.authorization !== `Bearer ${GOOD_KEY}`) return fail(401, "invalid_api_key", "Invalid API key");
    if (url.pathname === "/v1/models") return json(200, {object: "list", data: (stub.usage as typeof PAID_USAGE).quotas.map((q) => ({id: q.model, object: "model"}))});
    if (url.pathname === "/v1/usage") return json(200, stub.usage);
    if (url.pathname === "/v1/search" || url.pathname === "/v1/fetch") {
      const search = url.pathname === "/v1/search";
      const refusal = stub.web(url.pathname, body);
      if (refusal) return fail(refusal.status, refusal.code, refusal.message);
      if (typeof (search ? body?.query : body?.url) !== "string") return fail(400, "invalid_search_request", "Invalid request");
      if (search) return json(200, {results: [{url: "https://example.com/a", title: `Result for ${body.query}`, snippet: "A snippet", published_at: "2030-01-01"}, {url: "https://example.org/b", title: "Second"}].slice(0, body.limit ?? 5)});
      return json(200, new URL(body.url).host === "down.example" ? {url: body.url, title: "down.example", status: "unavailable", detail: "the site did not answer"} : {url: body.url, title: "Example page", status: "available", page_text: `Text of ${body.url}`});
    }
    if (url.pathname !== "/v1/chat/completions") return fail(404, "not_found", "Not found");

    const chat = body as ChatBody;
    const reply = stub.reply(chat);
    if (chat.stream && reply.queued) {
      res.writeHead(200, {"Content-Type": "text/event-stream"});
      res.write(": queued 1\n\n: processing\n\n");
      if (reply.status) return res.end(`data: ${JSON.stringify({error: {message: reply.message ?? "error", type: "server_error", param: null, code: reply.code ?? "error"}})}\n\n`);
    } else if (reply.status) return fail(reply.status, reply.code ?? "error", reply.message ?? "error");
    const message = reply.tool
      ? {role: "assistant", content: null, tool_calls: [{index: 0, id: "call_1", type: "function", function: {name: reply.tool.name, arguments: JSON.stringify(reply.tool.args)}}]}
      : {role: "assistant", content: reply.text ?? ""};
    const finish = reply.tool ? "tool_calls" : "stop";
    const usage = {prompt_tokens: 10, completion_tokens: 2, total_tokens: 12};
    if (!chat.stream) return json(200, {id: "chatcmpl-stub", object: "chat.completion", model: chat.model, choices: [{index: 0, message, finish_reason: finish}], usage});
    if (!res.headersSent) res.writeHead(200, {"Content-Type": "text/event-stream"});
    const chunk = (delta: unknown, finish_reason: string | null, extra = {}) =>
      res.write(`data: ${JSON.stringify({id: "chatcmpl-stub", object: "chat.completion.chunk", model: chat.model, choices: [{index: 0, delta, finish_reason}], ...extra})}\n\n`);
    chunk(message, null);
    chunk({}, finish, {usage});
    res.end("data: [DONE]\n\n");
  });

  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  stub.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stub.url = `${stub.origin}/v1`;
  return stub;
}

/** Answers the first request with a tool call and the follow-up (which carries the tool result) with text. */
export const toolThenText = (name: string, args: Record<string, unknown>, text = "done") => (body: ChatBody): Reply =>
  body.messages.at(-1)?.role === "tool" ? {text} : {tool: {name, args}};
