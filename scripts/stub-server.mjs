// Standalone stub gateway for manual runs: node scripts/stub-server.mjs [port]
// Then: SACREDGPT_BASE_URL=http://127.0.0.1:<port>/v1 sacredgpt login
// Opening the printed confirmation link (or curl-ing it) approves the code, like the site would.
// In the chat, the prompt `tool bash {"command":"echo hi"}` makes the stub model call that tool once.
import {startStub} from "../test/stub.ts";

const stub = await startStub(Number(process.argv[2] ?? 8787));
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join(""));
stub.reply = (body) => {
  const last = body.messages.at(-1);
  if (last?.role === "tool") return {text: "done"};
  const call = /^tool (\w+) (\{.*\})$/s.exec(textOf(last?.content).trim());
  return call ? {tool: {name: call[1], args: JSON.parse(call[2])}} : {text: `pong from ${body.model}`};
};
console.log(`stub gateway: ${stub.url}`);
