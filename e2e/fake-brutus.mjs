// A scripted stand-in for Brutus's crm-agent-turn task, for e2e/brutus.spec.ts. No model is ever
// called in a test (docs/05-qa/01-test-strategy.md, "AI features"). It acts only on the messages
// the agent tests in that spec send; anything else gets a 503, so the app answers from its rules exactly as it does
// with Brutus down, and every other spec sees the rule-based island unchanged.
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_BRUTUS_PORT ?? 4199);
const STAGES = {
  qualify: "QUALIFY",
  discover: "DISCOVER",
  propose: "PROPOSE",
  negotiate: "NEGOTIATE",
};

const ok = (res, data) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ success: true, data, metadata: { model: "fake-brutus" } }));
};

function decide(p) {
  const msg = String(p.message ?? "");
  const steps = Array.isArray(p.steps) ? p.steps : [];
  if (/^how is my pipeline looking\?$/i.test(msg)) {
    if (!steps.length) {
      return {
        type: "tool_calls",
        calls: [{ tool: "pipeline_summary", args: {} }],
        progress: "Reading your pipeline",
      };
    }
    // Words only what the tool returned, so the figure check passes.
    return {
      type: "reply",
      reply: steps[0].result.summary,
      suggestions: ["Which deals need attention?"],
    };
  }
  const move = /^move (.+) to (qualify|discover|propose|negotiate)$/i.exec(msg);
  if (move) {
    if (!steps.length) {
      return {
        type: "tool_calls",
        calls: [{ tool: "search_records", args: { query: move[1] } }],
        progress: "Finding the deal",
      };
    }
    const deal = (steps[0].result?.results ?? []).find((r) => r.type === "Opportunities");
    if (!deal) return { type: "reply", reply: "I could not find that deal.", suggestions: [] };
    return {
      type: "propose",
      call: { tool: "move_deal", args: { dealId: deal.id, stage: STAGES[move[2].toLowerCase()] } },
    };
  }
  return null;
}

createServer((req, res) => {
  if (req.method === "GET") return res.end("ok");
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    let body = {};
    try {
      body = JSON.parse(raw);
    } catch {}
    const msg = String(body?.payload?.message ?? "");
    // "Brutus unreachable": drop the connection, as a network failure would.
    if (/brutus is offline/i.test(msg)) return req.socket.destroy();
    const data = body.taskType === "crm-agent-turn" ? decide(body.payload ?? {}) : null;
    if (!data) {
      res.writeHead(503, { "content-type": "application/json" });
      return res.end(JSON.stringify({ success: false }));
    }
    ok(res, data);
  });
}).listen(PORT, "127.0.0.1");
