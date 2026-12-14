// sitevisits module - website visitor tracking (E17-06).
//
// Pure business logic - no DB access, no I/O. Unit tests: `service.test.ts`.
// What a page view is allowed to carry, how views group into sessions, when a known person's
// return alerts their owner, and the script an organisation puts on its website.

import { z } from "zod";

// ---------- What a page view carries ----------

export const PATH_MAX = 200;
export const TITLE_MAX = 140;

/**
 * The path of a page, from whatever the script sent: no host, no query string and no fragment,
 * so nothing a visitor typed into a search or a form ends up stored. Null when it is not a path.
 */
export function cleanPath(raw: string): string | null {
  let path = raw.trim();
  if (!path) return null;
  try {
    if (/^https?:\/\//i.test(path)) path = new URL(path).pathname;
  } catch {
    return null;
  }
  path = path.split(/[?#]/)[0] ?? "";
  if (!path.startsWith("/")) return null;
  // One trailing slash is the same page.
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path.slice(0, PATH_MAX) || "/";
}

/** The host a visitor came from, when it is another site. Never the full address. */
export function referrerHost(
  raw: string | null | undefined,
  ownHost: string | null,
): string | null {
  if (!raw) return null;
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host || host === ownHost?.toLowerCase().replace(/^www\./, "")) return null;
    return host.slice(0, 120);
  } catch {
    return null;
  }
}

/** The id the script keeps in the browser: 16 to 64 letters, digits, dashes or underscores. */
const visitorKey = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const pageViewSchema = z.object({
  /** The organisation's site key. */
  k: z.string().trim().min(8).max(64),
  /** The visitor's first-party id. */
  v: visitorKey,
  /** The page. */
  p: z.string().max(2000),
  /** Its title. */
  t: z.string().max(500).optional(),
  /** Where they came from. */
  r: z.string().max(2000).optional(),
  /** The page's own host, to tell an outside referrer from an inside one. */
  h: z.string().max(253).optional(),
  /** A tracked link's code, when they arrived from one (`?bv=<code>`). */
  ref: z.string().trim().max(64).optional(),
});
export type PageViewInput = z.output<typeof pageViewSchema>;

export const isVisitorKey = (v: unknown): v is string => visitorKey.safeParse(v).success;

// ---------- High-intent pages ----------

export const DEFAULT_HIGH_INTENT = ["/pricing", "/contact"];
export const HIGH_INTENT_MAX = 12;

/** A pattern as it is kept: a path, lower case, no trailing slash. Null when it is not one. */
export function cleanPattern(raw: string): string | null {
  // "/products/*" means the same as "/products": a path always covers what is under it.
  const text = raw.trim().replace(/\/?\*+$/, "");
  const path = cleanPath(text.startsWith("/") ? text : `/${text}`);
  return path && path !== "/" ? path.toLowerCase() : null;
}

/** A page shows buying intent when it is one of the marked paths, or anything under one. */
export function isHighIntent(path: string, patterns: readonly string[]): boolean {
  const p = path.toLowerCase();
  return patterns.some((raw) => {
    const pattern = raw.toLowerCase();
    return p === pattern || p.startsWith(`${pattern}/`);
  });
}

// ---------- Sessions ----------

/** Views more than this apart belong to different visits. */
export const SESSION_GAP_MS = 30 * 60_000;

export type View = { path: string; title: string | null; at: Date; highIntent: boolean };
export type Session = {
  startedAt: Date;
  endedAt: Date;
  views: View[];
  highIntent: boolean;
};

/** A person's views as visits, newest visit first, the pages of each in the order opened. */
export function sessionsOf(views: readonly View[]): Session[] {
  const sorted = [...views].sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: Session[] = [];
  for (const v of sorted) {
    const last = out.at(-1);
    if (last && v.at.getTime() - last.endedAt.getTime() <= SESSION_GAP_MS) {
      last.views.push(v);
      last.endedAt = v.at;
      last.highIntent ||= v.highIntent;
    } else {
      out.push({ startedAt: v.at, endedAt: v.at, views: [v], highIntent: v.highIntent });
    }
  }
  return out.reverse();
}

// ---------- The alert ----------

export const ALERT_EVERY_MS = 24 * 3_600_000;

/**
 * Whether this view tells the person's owner. Only for someone we know, on a page marked as
 * high intent, when they have come back (this is not their first visit), and once a day at
 * most for that person.
 */
export function shouldAlert(view: {
  known: boolean;
  highIntent: boolean;
  /** When they were last seen before this view; null on their very first view. */
  previousSeenAt: Date | null;
  lastAlertAt: Date | null;
  now: Date;
}): boolean {
  if (!view.known || !view.highIntent || !view.previousSeenAt) return false;
  const returned = view.now.getTime() - view.previousSeenAt.getTime() > SESSION_GAP_MS;
  if (!returned) return false;
  return !view.lastAlertAt || view.now.getTime() - view.lastAlertAt.getTime() >= ALERT_EVERY_MS;
}

// ---------- Retention ----------

/** Page views are kept this long, then deleted by the nightly job. */
export const VISIT_RETENTION_DAYS = 180;

export const visitCutoff = (now: Date): Date =>
  new Date(now.getTime() - VISIT_RETENTION_DAYS * 86_400_000);

// ---------- The script ----------

/** The one line an organisation pastes into its website. */
export function snippetFor(baseUrl: string, siteKey: string): string {
  return `<script async src="${baseUrl.replace(/\/+$/, "")}/t.js?k=${encodeURIComponent(siteKey)}"></script>`;
}

/**
 * The tracking script for one site key. It honours Do Not Track, sets and sends nothing before
 * consent when the banner is on, keeps one first-party id, sends the path of each page (never
 * the query string), and passes its id to the organisation's own enquiry and booking pages so
 * a form sent there can be tied to the visits before it.
 */
export function trackerScript(opts: {
  baseUrl: string;
  siteKey: string;
  consentBanner: boolean;
}): string {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const cfg = JSON.stringify({
    u: `${base}/api/v1/track`,
    k: opts.siteKey,
    c: opts.consentBanner,
    b: base,
  });
  return `(function(){
  var cfg=${cfg};
  var w=window,d=document,n=navigator,ls;
  try{ls=w.localStorage}catch(e){return}
  if(n.doNotTrack==="1"||w.doNotTrack==="1"||n.globalPrivacyControl===true)return;
  var KEY="bv_id",OK="bv_ok";
  function id(){var v=ls.getItem(KEY);if(!v){v="";var a=new Uint8Array(16);(w.crypto||w.msCrypto).getRandomValues(a);for(var i=0;i<a.length;i++)v+=("0"+a[i].toString(16)).slice(-2);ls.setItem(KEY,v)}return v}
  function ref(){try{var m=/[?&]bv=([A-Za-z0-9_-]{4,64})/.exec(w.location.search);return m?m[1]:undefined}catch(e){}}
  function send(){
    var body=JSON.stringify({k:cfg.k,v:id(),p:w.location.pathname,t:d.title,r:d.referrer||undefined,h:w.location.hostname,ref:ref()});
    try{fetch(cfg.u,{method:"POST",headers:{"Content-Type":"text/plain"},body:body,keepalive:true,credentials:"omit"}).catch(function(){})}catch(e){}
  }
  function links(){
    var v=id();
    d.addEventListener("click",function(e){
      var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;
      if(!a||a.href.indexOf(cfg.b+"/enquiry")!==0&&a.href.indexOf(cfg.b+"/f/")!==0)return;
      if(a.href.indexOf("bvid=")<0)a.href+=(a.href.indexOf("?")<0?"?":"&")+"bvid="+v;
    },true);
  }
  function start(){send();links();var last=w.location.pathname;setInterval(function(){if(w.location.pathname!==last){last=w.location.pathname;send()}},1500)}
  function banner(){
    var bar=d.createElement("div");
    bar.setAttribute("role","dialog");bar.setAttribute("aria-label","Website visit tracking");
    bar.style.cssText="position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483647;max-width:560px;margin:0 auto;background:#111;color:#fff;border-radius:16px;padding:14px 16px;font:14px/1.4 system-ui,sans-serif;display:flex;gap:12px;align-items:center;flex-wrap:wrap";
    var text=d.createElement("span");text.style.flex="1 1 220px";
    text.textContent="We would like to remember your visits to this site so we can serve you better. No advertising, no sharing.";
    function button(label,solid,fn){var b=d.createElement("button");b.type="button";b.textContent=label;b.style.cssText="border:1px solid #fff;border-radius:999px;padding:8px 14px;font:inherit;cursor:pointer;"+(solid?"background:#fff;color:#111":"background:transparent;color:#fff");b.onclick=function(){bar.remove();fn()};return b}
    bar.appendChild(text);
    bar.appendChild(button("No thanks",false,function(){ls.setItem(OK,"0")}));
    bar.appendChild(button("Allow",true,function(){ls.setItem(OK,"1");start()}));
    d.body.appendChild(bar);
  }
  function go(){
    if(!cfg.c)return start();
    var ok=ls.getItem(OK);
    if(ok==="1")return start();
    if(ok==="0")return;
    banner();
  }
  if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",go);else go();
})();`;
}
