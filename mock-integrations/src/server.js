// Entry point: `node src/server.js` (the container's CMD). Configuration comes from the
// environment; see README.md.
import { RECEIPT_DELAY_MS, createApp } from "./app.js";

const port = Number(process.env.PORT ?? 4100);

const app = createApp({
  webhookUrl: process.env.APP_WEBHOOK_URL,
  webhookSecret: process.env.BALLOADS_WEBHOOK_SECRET || undefined,
  receiptDelayMs: Number(process.env.RECEIPT_DELAY_MS ?? RECEIPT_DELAY_MS),
  autoReplyMs: process.env.MOCK_AUTO_REPLY_MS ? Number(process.env.MOCK_AUTO_REPLY_MS) : undefined,
});

const server = app.listen(port, "0.0.0.0", (error) => {
  if (error) throw error;
  process.stdout.write(`mock-integrations listening on port ${port}\n`);
});

// Node as PID 1 in a container ignores SIGTERM unless it is handled.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
