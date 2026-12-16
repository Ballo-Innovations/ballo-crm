/*
 * BalloCRM design review - shared shell and options framework (not part of the app).
 *
 * A page calls BR.options({...}) once. See leads-options.html for a full example.
 *   page:     active nav key (dashboard, pipeline, leads, accounts, contracts, payments, comms, sites, settings)
 *   title:    switcher label, e.g. "Leads"
 *   packs:    industry packs to offer, e.g. ["b2b", "school"] (first is the default)
 *   options:  [{ key, label, note, render(ctx) -> html }]
 *   pick:     key of the recommended option (marked in the switcher and the note)
 *   chosen:   optional keys of the options the developer chose (✓ in the switcher, "Chosen" in the note)
 *   decision: optional html: what was decided, shown first in the why section
 *   why:      { shot, shotPhone, problems: [html], keeps: html, pick: html }
 *   views:    optional [{ key, label }] page states to preview (e.g. data, loading, empty, error); first is default
 *   state:    initial page state: an object, or (packKey) => object. Reset on option, pack or view change.
 *   actions:  { name(el, ctx, event) } - run for clicks on [data-act="name"] and input on [data-input="name"].
 *             Return true to re-render the stage.
 *             Special: __escape (Escape key), __click (a click that hit no [data-act], e.g. to close menus).
 *   mounted:  optional (ctx) => void after each render.
 *   shell:    false for a public page: no sidebar or top bar, the stage fills the page (#stage.bare).
 *
 * ctx.section(key, activeTab, rightHtml): the page title and section tabs as the app shows them,
 *   for pages that are a tab of a section (comms, contracts, accounts, payments, dashboard).
 *
 * ctx: { N (nouns), pack, packKey, opt, view, setView(key), state, rerender(), toast(text, { undo: fn }), icon(), fmt, ... }
 * Deep link: #opt=b&pack=school&view=empty&theme=dark
 */
(function () {
  "use strict";

  // ---------- icons (lucide-style line icons, 24px grid) ----------
  const P = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    filter: '<path d="M3 6h18M7 12h10M10 18h4"/>',
    download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.3 1.8.6 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.5 2.7.6a2 2 0 0 1 1.7 2z"/>',
    message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    sms: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    whatsapp: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/><path d="M9.5 9.5c.5 2 2 3.5 4 4l1-1 2 1c-.3 1-1 1.5-2 1.5-3 0-6-3-6-6 0-1 .5-1.7 1.5-2l1 2z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 5-5"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    chevDown: '<path d="m6 9 6 6 6-6"/>',
    chevRight: '<path d="m9 18 6-6-6-6"/>',
    chevLeft: '<path d="m15 18-6-6 6-6"/>',
    chevUpDown: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
    arrowRight: '<path d="M5 12h14M13 5l7 7-7 7"/>',
    arrowLeft: '<path d="M19 12H5M11 19l-7-7 7-7"/>',
    arrowUpRight: '<path d="M7 17 17 7M8 7h9v9"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    pipeline: '<path d="M6 5v11M12 5v6M18 5v14"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    building: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4"/>',
    contract: '<path d="M12 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8l6 6v4"/><path d="M14 2v6h6"/><path d="m18.4 13.6 2 2L15 21h-2v-2z"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    comms: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/>',
    sites: '<circle cx="12" cy="7" r="3"/><circle cx="6.5" cy="16.5" r="3"/><circle cx="17.5" cy="16.5" r="3"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    tasks: '<path d="m3 17 2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    sparkles: '<path d="M12 3 13.9 8.8 19.7 10.7 13.9 12.6 12 18.4 10.1 12.6 4.3 10.7 10.1 8.8z"/><path d="M19 3v4M17 5h4"/>',
    alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17c0 .6-.5 1-1 1.2C7.9 18.8 7 20.2 7 22M14 14.7V17c0 .6.5 1 1 1.2 1.1.6 2 2 2 3.8"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    pencil: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    grip: '<circle cx="9" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="18" r="1"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7"/>',
    tag: '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r=".5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 3.5 9A14 14 0 0 1 12 21a14 14 0 0 1-3.5-9A14 14 0 0 1 12 3z"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    swords: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2"/>',
    bulb: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4"/>',
    play: '<path d="m7 4 13 8-13 8V4z"/>',
    pause: '<path d="M7 4h3v16H7zM14 4h3v16h-3z"/>',
    hourglass: '<path d="M5 22h14M5 2h14M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2"/>',
    trendUp: '<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    trendDown: '<path d="m22 17-8.5-8.5-5 5L2 7"/><path d="M16 17h6v-6"/>',
    percent: '<path d="M19 5 5 19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 16v-3M12 16V8M17 16v-6"/>',
    pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    reply: '<path d="m9 17-5-5 5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>',
    columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M15 3v18"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    school: '<path d="M22 10 12 5 2 10l10 5 10-5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
    heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
    snooze: '<circle cx="12" cy="13" r="8"/><path d="M5 3 2 6M22 6l-3-3M10 10h4l-4 5h4"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
    circle: '<circle cx="12" cy="12" r="9"/>',
    dot: '<circle cx="12" cy="12" r="3" fill="currentColor"/>',
  };
  function icon(name, cls) {
    const p = P[name] || P.circle;
    return `<svg class="i${cls ? " " + cls : ""}" viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
  }

  const LOGO = `<svg class="logo__mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13.5" fill="none" stroke="currentColor" stroke-width="3"/><path d="M16 6.5 19.2 16h-6.4z" fill="#C6F25A" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M12.8 16h6.4L16 25.5z" fill="currentColor"/></svg>`;

  // ---------- industry packs (nouns from src/modules/industry/packs.ts) ----------
  const PACKS = {
    b2b: {
      name: "B2B sales",
      org: "Luangwa Networks",
      user: "Natasha Mwanza",
      role: "Admin",
      nouns: { account: ["Account", "Accounts"], contact: ["Contact", "Contacts"], lead: ["Lead", "Leads"], deal: ["Opportunity", "Opportunities"], pipeline: ["Pipeline", "Pipelines"], product: ["Product", "Products"], contract: ["Contract", "Contracts"], sector: ["Sector", "Sectors"], event: ["Event", "Events"] },
      extraNav: { key: "sites", label: "Sites", icon: "sites" },
    },
    school: {
      name: "School",
      org: "Kafue Valley Academy",
      user: "Ruth Banda",
      role: "Admissions lead",
      nouns: { account: ["Family", "Families"], contact: ["Parent", "Parents"], lead: ["Enquiry", "Enquiries"], deal: ["Admission", "Admissions"], pipeline: ["Admissions", "Admissions"], product: ["Programme", "Programmes"], contract: ["Enrolment agreement", "Enrolment agreements"], sector: ["Section", "Sections"], event: ["Event", "Events"] },
    },
    church: {
      name: "Church",
      org: "Kabulonga Grace Fellowship",
      user: "Chileshe Mwale",
      role: "Admin",
      nouns: { account: ["Household", "Households"], contact: ["Member", "Members"], lead: ["Visitor", "Visitors"], deal: ["Journey", "Journeys"], pipeline: ["Pipeline", "Pipelines"], product: ["Ministry", "Ministries"], contract: ["Agreement", "Agreements"], sector: ["Group", "Groups"], event: ["Event", "Events"] },
    },
    services: {
      name: "Professional services",
      org: "Mwanza & Partners Advisory",
      user: "Bwalya Phiri",
      role: "Admin",
      nouns: { account: ["Client", "Clients"], contact: ["Contact", "Contacts"], lead: ["Lead", "Leads"], deal: ["Project", "Projects"], pipeline: ["Pipeline", "Pipelines"], product: ["Service", "Services"], contract: ["Engagement letter", "Engagement letters"], sector: ["Sector", "Sectors"], event: ["Event", "Events"] },
    },
    ngo: {
      name: "NGO",
      org: "Zambezi Relief Network",
      user: "Grace Musonda",
      role: "Admin",
      nouns: { account: ["Donor", "Donors"], contact: ["Contact", "Contacts"], lead: ["Prospect", "Prospects"], deal: ["Grant", "Grants"], pipeline: ["Pipeline", "Pipelines"], product: ["Programme", "Programmes"], contract: ["Grant agreement", "Grant agreements"], sector: ["Funder type", "Funder types"], event: ["Event", "Events"] },
    },
  };
  function nounsFor(packKey) {
    const src = PACKS[packKey].nouns;
    const N = {};
    for (const k of Object.keys(src)) {
      const [one, many] = src[k];
      const Cap = k[0].toUpperCase() + k.slice(1);
      N[Cap] = one; N[Cap + "s"] = many; N[k] = one.toLowerCase(); N[k + "s"] = many.toLowerCase();
    }
    return N;
  }

  // ---------- formatting ----------
  const fmt = {
    /** Compact money from kwacha: K1.2M, K450K, K980. */
    k(n) {
      const a = Math.abs(n), s = n < 0 ? "−" : "";
      if (a >= 1e9) return `${s}K${trim(a / 1e9)}B`;
      if (a >= 1e6) return `${s}K${trim(a / 1e6)}M`;
      if (a >= 1e3) return `${s}K${trim(a / 1e3)}K`;
      return `${s}K${Math.round(a)}`;
    },
    /** Exact money from kwacha: K1,250,000. */
    money(n) { return (n < 0 ? "−" : "") + "K" + Math.round(Math.abs(n)).toLocaleString("en-GB"); },
    int(n) { return Math.round(n).toLocaleString("en-GB"); },
  };
  function trim(x) { const r = Math.round(x * 10) / 10; return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)); }

  function initials(name) {
    return name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  }
  function avatar(name, size, cls) {
    return `<span class="av${size ? " av--" + size : ""}${cls ? " " + cls : ""}" role="img" aria-label="${esc(name)}" title="${esc(name)}">${initials(name)}</span>`;
  }
  const GRADES = { PLATINUM: "Platinum", GOLD: "Gold", SILVER: "Silver", BRONZE: "Bronze" };
  function grade(g, score) {
    if (!g) return `<span class="grade grade--low" style="color:var(--mute)">Not scored</span>`;
    const top = g === "PLATINUM" || g === "GOLD";
    return `<span class="grade ${top ? "grade--top" : "grade--low"}">${GRADES[g]}${score != null ? " · " + score : ""}</span>`;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

  // ---------- shell ----------
  function nav(packKey, active) {
    const N = nounsFor(packKey);
    const pk = PACKS[packKey];
    const items = [
      { key: "dashboard", label: "Dashboard", icon: "dashboard" },
      { key: "pipeline", label: packKey === "b2b" ? "Pipeline" : N.Pipelines === "Pipelines" ? "Pipeline" : N.Pipelines, icon: "pipeline" },
      { key: "leads", label: N.Leads, icon: "target" },
      { key: "accounts", label: N.Accounts, icon: "building" },
      { key: "contracts", label: N.Contracts, icon: "contract" },
      { key: "payments", label: "Payments", icon: "wallet" },
      { key: "comms", label: "Communications", icon: "comms" },
    ];
    if (pk.extraNav) items.push(pk.extraNav);
    items.push({ key: "settings", label: "Settings", icon: "gear" });
    const li = (it) => `<a class="nav${it.key === active ? " on" : ""}" href="#" aria-current="${it.key === active ? "page" : "false"}" onclick="return false"><span class="nav__ic">${icon(it.icon)}</span>${esc(it.label)}</a>`;
    return items.map(li).join("") + `<div class="side__gap"></div><a class="nav" href="#" onclick="return false"><span class="nav__ic">${icon("shield")}</span>Platform console</a>`;
  }
  function shell(packKey, active) {
    const pk = PACKS[packKey];
    return `
<div class="app">
  <aside class="side" aria-label="Main navigation">
    <div class="logo">${LOGO}BalloCRM<button class="logo__collapse" aria-label="Collapse sidebar">${icon("chevLeft")}</button></div>
    <nav>${nav(packKey, active)}</nav>
    <div class="side__grow"></div>
    <div class="side__ws"><span class="nav__ic">${icon("building")}</span><span class="grow">${esc(pk.org)}</span>${icon("chevUpDown")}</div>
    <div class="side__me">${avatar(pk.user, 40)}<span class="grow">${esc(pk.user)}<small>${esc(pk.role)}</small></span>${icon("logout")}</div>
  </aside>
  <main class="panel" id="main">
    <div class="top">
      <button class="ib ib--menu" aria-label="Menu">${icon("menu")}</button>
      <span class="top__brand">BalloCRM</span>
      <div class="top__search">${icon("search")}<span>Search accounts, leads, opportunities…</span><kbd>⌘K</kbd></div>
      <span class="top__sp"></span>
      <button class="btn btn--hero"><span class="btn__ic">${icon("plus")}</span><span class="btn__label">Quick add</span></button>
      <button class="ib" aria-label="My tasks" title="My tasks">${icon("tasks")}</button>
      <button class="ib" aria-label="Notifications" title="Notifications">${icon("bell")}<span class="ib__dot"></span></button>
      <button class="ib ib--theme" data-act="__theme" aria-label="Toggle colour theme" title="Toggle colour theme">${icon("moon")}</button>
    </div>
    <div id="stage"></div>
  </main>
</div>
<button class="brutus" aria-label="Ask Brutus"><span class="brutus__face"></span></button>`;
  }

  // Section tabs as the app shows them (src/lib/site.ts): the section name is the page title,
  // with its pages as pill tabs underneath. Tabs are inert in the mocks.
  function sectionTabs(packKey) {
    const N = nounsFor(packKey);
    return {
      dashboard: { title: "Dashboard", tabs: ["Executive", "Sales", "Team", "Forecast", "Insights"] },
      accounts: { title: N.Accounts, tabs: [`All ${N.accounts}`, `Key ${N.accounts}`, N.Products] },
      contracts: { title: N.Contracts, tabs: [`All ${N.contracts}`, "Renewals", "Templates"] },
      payments: { title: "Payments", tabs: ["Payments", "Invoices"] },
      comms: { title: "Communications", tabs: ["Engagement", "Messages", "Templates", "Content studio", "Campaigns", "Events"] },
    };
  }
  /** Page title plus section tabs. key: dashboard|accounts|contracts|payments|comms; active: tab label; right: html for the title row. */
  function section(packKey, key, active, right) {
    const s = sectionTabs(packKey)[key];
    return `<div class="ph"><h1>${esc(s.title)}</h1><span class="ph__sp"></span>${right || ""}</div>
      <div class="tabs sect" role="tablist" aria-label="${esc(s.title)}">${s.tabs.map((t) => `<button class="tab${t === active ? " on" : ""}" role="tab" aria-selected="${t === active}" tabindex="${t === active ? 0 : -1}">${esc(t)}</button>`).join("")}</div>`;
  }

  // ---------- options framework ----------
  function options(cfg) {
    const packs = cfg.packs && cfg.packs.length ? cfg.packs : ["b2b"];
    const params = new URLSearchParams(location.hash.slice(1));
    const chosen = cfg.chosen || [];
    let opt = cfg.options.find((o) => o.key === params.get("opt")) ? params.get("opt") : (chosen[0] || cfg.options[0].key);
    let packKey = packs.includes(params.get("pack")) ? params.get("pack") : packs[0];
    const views = cfg.views && cfg.views.length ? cfg.views : null;
    let view = views && views.some((v) => v.key === params.get("view")) ? params.get("view") : views ? views[0].key : "data";
    if (params.get("theme") === "dark") document.documentElement.dataset.theme = "dark";
    const fresh = () => (typeof cfg.state === "function" ? cfg.state(packKey) : JSON.parse(JSON.stringify(cfg.state || {})));
    let state = fresh();
    let toastTimer = null;
    let undoFn = null;

    document.title = `${cfg.title} - options`;
    const bar = document.createElement("nav");
    bar.className = "sw";
    bar.setAttribute("aria-label", "Design options");
    document.body.prepend(bar);
    // dialogs open below the sticky options bar instead of under it (see .scrim in app.css)
    const setSwh = () => document.documentElement.style.setProperty("--swh", bar.offsetHeight + "px");
    if ("ResizeObserver" in window) new ResizeObserver(setSwh).observe(bar); else setSwh();
    const note = document.createElement("div");
    note.className = "note";
    note.setAttribute("aria-live", "polite");
    bar.after(note);
    const host = document.createElement("div");
    note.after(host);
    const why = document.createElement("section");
    host.after(why);

    const ctx = {
      get N() { return nounsFor(packKey); },
      get pack() { return PACKS[packKey]; },
      get packKey() { return packKey; },
      get opt() { return opt; },
      get state() { return state; },
      get view() { return view; },
      setView(v) { view = v; state = fresh(); renderBar(); renderStage(); syncHash(); },
      rerender: renderStage,
      toast,
      section: (key, active, right) => section(packKey, key, active, right),
      icon, fmt, avatar, grade, initials, esc,
    };

    function renderBar() {
      const opts = cfg.options.map((o) => `<button class="sw__opt${o.key === opt ? " on" : ""}" data-opt="${o.key}" aria-pressed="${o.key === opt}">${esc(o.label)}${chosen.length ? (chosen.includes(o.key) ? " ✓" : "") : o.key === cfg.pick ? " ★" : ""}</button>`).join("");
      const packBtns = packs.length > 1 ? `<span class="sw__pack"><span>Wording:</span>${packs.map((p) => `<button data-pack="${p}" class="${p === packKey ? "on" : ""}" aria-pressed="${p === packKey}">${esc(PACKS[p].name)}</button>`).join("")}</span>` : "";
      const viewBtns = views ? `<span class="sw__pack sw__views"><span>State:</span>${views.map((v) => `<button data-view="${v.key}" class="${v.key === view ? "on" : ""}" aria-pressed="${v.key === view}">${esc(v.label)}</button>`).join("")}</span>` : "";
      bar.innerHTML = `<span class="sw__label">${esc(cfg.title)} options (not part of the app):</span>${opts}<span class="sw__sp"></span>${viewBtns}${packBtns}<a class="sw__home" href="index.html">All pages</a>`;
    }
    function renderNote() {
      const o = cfg.options.find((x) => x.key === opt);
      note.innerHTML = (typeof o.note === "function" ? o.note(ctx) : o.note) + (chosen.length ? (chosen.includes(o.key) ? `<span class="pick">Chosen</span>` : "") : o.key === cfg.pick ? `<span class="pick">My pick</span>` : "");
    }
    function renderShell() {
      // shell: false gives a bare stage for public pages (no sidebar, no top bar)
      host.innerHTML = cfg.shell === false ? `<main id="stage" class="bare"></main>` : shell(packKey, cfg.page);
    }
    function renderStage() {
      const o = cfg.options.find((x) => x.key === opt);
      const stage = document.getElementById("stage");
      const y = window.scrollY;
      // keep keyboard focus on the same control across re-renders (by id or data-fk)
      const ae = document.activeElement;
      const fid = ae && stage.contains(ae) ? ae.id : "";
      const fk = ae && stage.contains(ae) && ae.dataset ? ae.dataset.fk : "";
      stage.innerHTML = o.render(ctx);
      window.scrollTo(0, y);
      const back = fid ? document.getElementById(fid) : fk ? stage.querySelector(`[data-fk="${CSS.escape(fk)}"]`) : null;
      if (back) back.focus({ preventScroll: true });
      if (cfg.mounted) cfg.mounted(ctx);
    }
    function renderWhy() {
      const w = cfg.why;
      if (!w) { why.innerHTML = ""; return; }
      why.className = "why";
      why.innerHTML = `
        <div class="why__shot">
          <a href="${w.shot}" target="_blank" rel="noopener"><img src="${w.shot}" alt="The ${esc(cfg.title)} page as it is today on dev"></a>
          <span>Today on dev, 15 Dec 2026. <a href="${w.shot}" target="_blank" rel="noopener">Open full size</a>${w.shotPhone ? ` · <a href="${w.shotPhone}" target="_blank" rel="noopener">Phone</a>` : ""}</span>
        </div>
        <div>
          <h3>What is wrong with the page today</h3>
          <ul>${w.problems.map((p) => `<li>${p}</li>`).join("")}</ul>
          ${w.keeps ? `<p><b>Every option keeps:</b> ${w.keeps}</p>` : ""}
          ${cfg.decision ? `<p class="why__decided"><b>Decided on 16 Dec 2026:</b> ${cfg.decision}</p>` : ""}
          ${w.pick ? `<p><b>${cfg.decision ? "My recommendation at the time" : "My pick"}:</b> ${w.pick}</p>` : ""}
        </div>`;
    }
    function syncHash() {
      const p = new URLSearchParams();
      p.set("opt", opt);
      if (packKey !== packs[0]) p.set("pack", packKey);
      if (views && view !== views[0].key) p.set("view", view);
      if (document.documentElement.dataset.theme === "dark") p.set("theme", "dark");
      history.replaceState(null, "", "#" + p.toString());
    }
    function all() { renderBar(); renderNote(); renderShell(); renderStage(); renderWhy(); syncHash(); }

    function toast(text, o) {
      const old = document.querySelector(".toast");
      if (old) old.remove();
      clearTimeout(toastTimer);
      const t = document.createElement("div");
      t.className = "toast";
      t.setAttribute("role", "status");
      undoFn = o && typeof o.undo === "function" ? o.undo : null;
      t.innerHTML = `<span class="toast__ic">${icon("check")}</span><span class="toast__t">${esc(text)}</span>${o && o.undo ? `<button class="toast__undo" data-act="${undoFn ? "__undo" : "__toastclose"}">Undo</button>` : ""}`;
      document.body.append(t);
      toastTimer = setTimeout(() => { t.remove(); undoFn = null; }, o && o.undo ? 6000 : 4000);
    }

    document.addEventListener("click", (ev) => {
      const ob = ev.target.closest("[data-opt]");
      if (ob) { opt = ob.dataset.opt; state = fresh(); renderBar(); renderNote(); renderStage(); syncHash(); return; }
      const pb = ev.target.closest("[data-pack]");
      if (pb) { packKey = pb.dataset.pack; state = fresh(); all(); return; }
      const vb = ev.target.closest("[data-view]");
      if (vb) { view = vb.dataset.view; state = fresh(); renderBar(); renderStage(); syncHash(); return; }
      // a click outside an open menu only closes it (like a real popover), it does not also act
      const openMenu = document.querySelector("#stage .menu");
      if (openMenu && !ev.target.closest(".menu") && !ev.target.closest('[data-act="menu"]') && !ev.target.closest(".toast") && cfg.actions && cfg.actions.__click) {
        if (cfg.actions.__click(null, ctx, ev) === true) renderStage();
        return;
      }
      const a = ev.target.closest("[data-act]");
      if (!a) {
        if (cfg.actions && cfg.actions.__click && cfg.actions.__click(null, ctx, ev) === true) renderStage();
        return;
      }
      const name = a.dataset.act;
      if (name === "__undo") {
        const t = document.querySelector(".toast"); if (t) t.remove();
        const fn = undoFn; undoFn = null;
        if (fn) { fn(ctx); renderStage(); }
        return;
      }
      if (name === "__theme") {
        const d = document.documentElement;
        d.dataset.theme = d.dataset.theme === "dark" ? "light" : "dark";
        syncHash();
        return;
      }
      if (name === "__toastclose") { const t = document.querySelector(".toast"); if (t) t.remove(); return; }
      const fn = cfg.actions && cfg.actions[name];
      if (!fn) return;
      if (a.tagName === "A") ev.preventDefault();
      if (fn(a, ctx, ev) === true) renderStage();
    });
    document.addEventListener("input", (ev) => {
      const a = ev.target.closest("[data-input]");
      if (!a) return;
      const fn = cfg.actions && cfg.actions[a.dataset.input];
      if (fn && fn(a, ctx, ev) === true) {
        const id = a.id, pos = a.selectionStart;
        renderStage();
        if (id) { const el = document.getElementById(id); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch { /* not a text input */ } } }
      }
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && cfg.actions && cfg.actions.__escape && cfg.actions.__escape(null, ctx, ev) === true) renderStage();
    });

    all();
    return ctx;
  }

  window.BR = { options, icon, fmt, avatar, grade, initials, esc, PACKS, nounsFor, LOGO };
})();
