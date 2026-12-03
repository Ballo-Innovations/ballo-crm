#!/usr/bin/env node
// Replays a recorded lead webhook payload against a local app (E13-05), signed the way the
// provider signs, so a source's parse can be tried end to end without the provider.
//
//   node scripts/replay-lead-webhook.mjs <payload.json> --source <key> [options]
//
//   --source <key>    the source key, or "meta" for the Meta app's one callback
//   --org <slug>      the organisation (?org=<slug>), for sources verified with their own secret
//   --secret <s>      the source's secret (Settings, Integrations), or the platform app secret
//                     (META_APP_SECRET, TIKTOK_APP_SECRET); default: $LEAD_WEBHOOK_SECRET
//   --scheme <s>      hmac (default), meta, tiktok or google (the source's verifier)
//   --url <base>      the app, default http://localhost:3000
//   --dry-run         print the request instead of sending it
//
// The file holds the payload as the provider sent it. A file recorded as
// `{ "headers": {...}, "body": <payload> }` is replayed with its body; its old signature is
// replaced, since it was made with the provider's secret.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const file = process.argv[2];
const source = arg("source");
if (!file || file.startsWith("--") || !source) {
  process.stderr.write(
    "Usage: node scripts/replay-lead-webhook.mjs <payload.json> --source <key> [--org <slug>] [--secret <s>] [--scheme hmac|meta|tiktok|google] [--url <base>] [--dry-run]\n",
  );
  process.exit(2);
}
const secret = arg("secret", process.env.LEAD_WEBHOOK_SECRET ?? "");
if (!secret) {
  process.stderr.write("A secret is needed: --secret or LEAD_WEBHOOK_SECRET.\n");
  process.exit(2);
}
const scheme = arg("scheme", source === "meta" ? "meta" : "hmac");
const base = arg("url", "http://localhost:3000").replace(/\/+$/, "");
const org = arg("org");

const recorded = JSON.parse(readFileSync(file, "utf8"));
let payload =
  recorded && typeof recorded === "object" && "body" in recorded && "headers" in recorded
    ? recorded.body
    : recorded;
if (typeof payload === "string") payload = JSON.parse(payload);

const headers = { "content-type": "application/json" };
const hmacHex = (data) => createHmac("sha256", secret).update(data, "utf8").digest("hex");
if (scheme === "google") payload = { ...payload, google_key: secret };
const body = JSON.stringify(payload);
if (scheme === "hmac") headers["x-signature"] = `sha256=${hmacHex(body)}`;
else if (scheme === "meta") headers["x-hub-signature-256"] = `sha256=${hmacHex(body)}`;
else if (scheme === "tiktok") {
  const t = Math.floor(Date.now() / 1000);
  headers["tiktok-signature"] = `t=${t},s=${hmacHex(`${t}.${body}`)}`;
} else if (scheme !== "google") {
  process.stderr.write(`Unknown scheme "${scheme}".\n`);
  process.exit(2);
}

const url = `${base}/api/v1/webhooks/leads/${encodeURIComponent(source)}${org ? `?org=${encodeURIComponent(org)}` : ""}`;
if (process.argv.includes("--dry-run")) {
  process.stdout.write(`${JSON.stringify({ url, headers, body: payload }, null, 2)}\n`);
  process.exit(0);
}
const res = await fetch(url, { method: "POST", headers, body });
process.stdout.write(`${res.status} ${await res.text()}\n`);
process.exit(res.ok ? 0 : 1);
