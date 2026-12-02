import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { IntegrationLogEntry } from "../types";
import { createPageFetcher, type PageFetcherDeps } from "./fetch-page";

// E13-07: fetchPage obeys robots.txt, refuses private addresses and blocked networks, has a
// timeout, a size cap and a redirect limit, reads HTML, text and PDF, throttles per host, logs
// every fetch and never throws. All against a local fixture server: no live network.

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

const routes = new Map<string, Handler>();
const hits: string[] = [];
let server: Server;
let port = 0;

let pdfBytes: Uint8Array;

// Load pdfjs once, before the tests: it is large, and under coverage the first load alone takes
// longer than a test's 5s limit. The tests then measure reading a PDF, not loading the library.
beforeAll(async () => {
  const holder = globalThis as { pdfjsWorker?: unknown };
  holder.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  await import("pdfjs-dist/legacy/build/pdf.mjs");
}, 60_000);

beforeAll(async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText("Tender ZM-2027-001 closes on 15 January 2027", { x: 50, y: 700, font });
  pdfBytes = await doc.save();

  server = createServer((req, res) => {
    const key = `${req.headers.host?.split(":")[0]}${req.url}`;
    hits.push(key);
    const handler = routes.get(key);
    if (handler) return handler(req, res);
    res.statusCode = 404;
    res.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

function html(body: string, status = 200): Handler {
  return (_req, res) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
    res.end(body);
  };
}

function harness(overrides: Partial<PageFetcherDeps> = {}) {
  const rows: IntegrationLogEntry[] = [];
  const sleeps: number[] = [];
  let clock = 1_000_000;
  const fetchPage = createPageFetcher({
    // Every *.test host is this machine; the private-address guard is off only here.
    resolve: async (host) => (host.endsWith(".test") ? ["127.0.0.1"] : ["93.184.216.34"]),
    allowPrivateAddresses: true,
    log: async (e) => {
      rows.push(e);
      return { id: `log${rows.length}` };
    },
    now: () => new Date(clock),
    clock: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    minIntervalMs: 0,
    ...overrides,
  });
  return { fetchPage, rows, sleeps };
}

const at = (host: string, path: string) => `http://${host}:${port}${path}`;

describe("fetchPage", () => {
  it("reads an HTML page: title, clean text, content hash, and logs one WEB row", async () => {
    routes.set(
      "site-a.test/notice",
      html("<title>Fibre tender</title><script>x()</script><p>Closing 15 January 2027</p>"),
    );
    const { fetchPage, rows } = harness();

    const out = await fetchPage(at("site-a.test", "/notice"));

    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.page).toMatchObject({
      kind: "html",
      title: "Fibre tender",
      text: "Fibre tender\nClosing 15 January 2027",
      httpStatus: 200,
      finalUrl: at("site-a.test", "/notice"),
    });
    expect(out.page.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ adapter: "WEB", direction: "OUT", status: "OK" });
    expect(rows[0]!.payload).toMatchObject({ url: at("site-a.test", "/notice"), kind: "html" });
    // The page text is not copied into the log.
    expect(JSON.stringify(rows[0]!.payload)).not.toContain("Closing 15 January");
  });

  it("sends a generic client name, not anything about the user", async () => {
    let agent = "";
    routes.set("site-ua.test/", (req, res) => {
      agent = String(req.headers["user-agent"]);
      html("<p>ok</p>")(req, res);
    });
    await harness().fetchPage(at("site-ua.test", "/"));
    expect(agent).toMatch(/^BalloCRMBot\//);
  });

  it("does not fetch a path robots.txt disallows, and logs the refusal", async () => {
    routes.set("site-b.test/robots.txt", (_q, res) => res.end("User-agent: *\nDisallow: /private"));
    routes.set("site-b.test/private/x", html("<p>secret</p>"));
    const { fetchPage, rows } = harness();

    expect(await fetchPage(at("site-b.test", "/private/x"))).toEqual({
      ok: false,
      reason: "ROBOTS",
    });
    expect(hits).not.toContain("site-b.test/private/x");
    expect(rows[0]).toMatchObject({ adapter: "WEB", status: "FAILED" });
    expect(rows[0]!.payload).toMatchObject({ reason: "ROBOTS" });
  });

  it("reads robots.txt once per host and reuses it", async () => {
    routes.set("site-c.test/robots.txt", (_q, res) => res.end("User-agent: *\nAllow: /"));
    routes.set("site-c.test/1", html("<p>one</p>"));
    routes.set("site-c.test/2", html("<p>two</p>"));
    const { fetchPage } = harness();
    await fetchPage(at("site-c.test", "/1"));
    await fetchPage(at("site-c.test", "/2"));
    expect(hits.filter((h) => h === "site-c.test/robots.txt")).toHaveLength(1);
  });

  it("treats a missing robots.txt as allowing everything", async () => {
    routes.set("site-d.test/page", html("<p>fine</p>"));
    expect((await harness().fetchPage(at("site-d.test", "/page"))).ok).toBe(true);
  });

  it("treats a robots.txt that errors as disallowing everything", async () => {
    routes.set("site-e.test/robots.txt", (_q, res) => {
      res.statusCode = 503;
      res.end();
    });
    routes.set("site-e.test/page", html("<p>x</p>"));
    expect(await harness().fetchPage(at("site-e.test", "/page"))).toEqual({
      ok: false,
      reason: "ROBOTS",
    });
  });

  it("refuses a host that resolves to a private address, without connecting", async () => {
    const { fetchPage } = harness({ allowPrivateAddresses: false });
    const before = hits.length;
    expect(await fetchPage(at("site-a.test", "/notice"))).toEqual({
      ok: false,
      reason: "PRIVATE_ADDRESS",
    });
    expect(hits.length).toBe(before);
  });

  it("refuses blocked networks before resolving them", async () => {
    let resolved = false;
    const { fetchPage } = harness({
      resolve: async () => {
        resolved = true;
        return ["93.184.216.34"];
      },
    });
    expect(await fetchPage("https://www.linkedin.com/company/anything")).toEqual({
      ok: false,
      reason: "BLOCKED_HOST",
    });
    expect(resolved).toBe(false);
  });

  it("follows redirects and reports where the content came from", async () => {
    routes.set("site-f.test/old", (_q, res) => {
      res.writeHead(301, { location: "/new" });
      res.end();
    });
    routes.set("site-f.test/new", html("<title>New</title>"));
    const out = await harness().fetchPage(at("site-f.test", "/old"));
    expect(out.ok && out.page.finalUrl).toBe(at("site-f.test", "/new"));
  });

  it("stops after too many redirects", async () => {
    routes.set("site-g.test/loop", (_q, res) => {
      res.writeHead(302, { location: "/loop" });
      res.end();
    });
    expect(await harness({ maxRedirects: 3 }).fetchPage(at("site-g.test", "/loop"))).toEqual({
      ok: false,
      reason: "TOO_MANY_REDIRECTS",
    });
  });

  it("checks every redirect target, so a redirect cannot reach a blocked network", async () => {
    routes.set("site-h.test/go", (_q, res) => {
      res.writeHead(302, { location: "https://www.facebook.com/somepage" });
      res.end();
    });
    expect(await harness().fetchPage(at("site-h.test", "/go"))).toEqual({
      ok: false,
      reason: "BLOCKED_HOST",
    });
  });

  it("gives up on a slow page after the timeout", async () => {
    routes.set("site-i.test/slow", (_q, res) => {
      setTimeout(() => html("<p>late</p>")(_q, res), 500);
    });
    expect(await harness({ timeoutMs: 100 }).fetchPage(at("site-i.test", "/slow"))).toEqual({
      ok: false,
      reason: "TIMEOUT",
    });
  });

  it("refuses a page over the size cap", async () => {
    routes.set("site-j.test/big", html(`<p>${"x".repeat(5000)}</p>`));
    expect(await harness({ maxBytes: 1000 }).fetchPage(at("site-j.test", "/big"))).toEqual({
      ok: false,
      reason: "TOO_LARGE",
    });
  });

  it("reads plain text as it is", async () => {
    routes.set("site-k.test/a.txt", (_q, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("line one\nline two");
    });
    const out = await harness().fetchPage(at("site-k.test", "/a.txt"));
    expect(out.ok && out.page).toMatchObject({ kind: "text", text: "line one\nline two" });
  });

  it("reads the text of a PDF", async () => {
    routes.set("site-l.test/tender.pdf", (_q, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(Buffer.from(pdfBytes));
    });
    const out = await harness().fetchPage(at("site-l.test", "/tender.pdf"));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.page.kind).toBe("pdf");
    expect(out.page.text).toContain("Tender ZM-2027-001 closes on 15 January 2027");
  });

  it("answers UNREADABLE for a broken PDF instead of throwing", async () => {
    routes.set("site-l.test/broken.pdf", (_q, res) => {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end("%PDF-1.7 this is not really a pdf");
    });
    expect(await harness().fetchPage(at("site-l.test", "/broken.pdf"))).toEqual({
      ok: false,
      reason: "UNREADABLE",
    });
  });

  it("refuses types it cannot read", async () => {
    routes.set("site-m.test/logo.png", (_q, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });
    expect(await harness().fetchPage(at("site-m.test", "/logo.png"))).toEqual({
      ok: false,
      reason: "UNSUPPORTED_TYPE",
    });
  });

  it("answers HTTP_ERROR for an error status", async () => {
    routes.set("site-n.test/down", html("oops", 500));
    expect(await harness().fetchPage(at("site-n.test", "/down"))).toEqual({
      ok: false,
      reason: "HTTP_ERROR",
    });
  });

  it("answers NETWORK when the host cannot be resolved, and never throws", async () => {
    const { fetchPage } = harness({
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(await fetchPage("http://no-such-host.example/")).toEqual({
      ok: false,
      reason: "NETWORK",
    });
  });

  it("answers INVALID_URL for nonsense", async () => {
    expect(await harness().fetchPage("::::")).toEqual({ ok: false, reason: "INVALID_URL" });
  });

  it("waits between two requests to the same host", async () => {
    routes.set("site-o.test/1", html("<p>1</p>"));
    routes.set("site-o.test/2", html("<p>2</p>"));
    const { fetchPage, sleeps } = harness({ minIntervalMs: 2000 });
    await fetchPage(at("site-o.test", "/1"));
    await fetchPage(at("site-o.test", "/2"));
    expect(sleeps).toContain(2000);
  });

  it("still answers when the log write fails", async () => {
    routes.set("site-p.test/x", html("<p>x</p>"));
    const out = await harness({
      log: async () => {
        throw new Error("db down");
      },
    }).fetchPage(at("site-p.test", "/x"));
    expect(out.ok).toBe(true);
  });
});
