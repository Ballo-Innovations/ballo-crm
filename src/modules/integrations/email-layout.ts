/**
 * The branded layout every plain-text email is sent in: the same ink, stone and lime card as the
 * contract emails, so invites, follow-ups, quotes and campaign messages look designed rather than
 * raw. Table layout and inline styles so it holds up in Outlook and Gmail.
 */

function escape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/@/g, "&#64;");
}

const URL_RE = /\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g;

/** One paragraph of escaped text with its links made clickable and line breaks kept. */
function paragraph(text: string): string {
  let out = "";
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    out += escape(text.slice(last, m.index));
    const url = escape(m[0]);
    out += `<a href="${url}" style="color:#141412;font-weight:600;text-decoration:underline;">${url}</a>`;
    last = m.index + m[0].length;
  }
  out += escape(text.slice(last));
  return out.replace(/\n/g, "<br>");
}

/** The first link in the text, shown again as a button when it is the message's main action. */
function primaryLink(text: string): string | null {
  const links = text.match(URL_RE);
  return links && links.length === 1 ? links[0] : null;
}

export function brandedEmailHtml(subject: string, text: string): string {
  const paragraphs = text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p style="margin:0 0 14px 0;">${paragraph(p.trim())}</p>`)
    .join("");
  const link = primaryLink(text);
  const button = link
    ? `<tr><td style="padding:4px 40px 8px 40px;">
<a href="${escape(link)}" style="display:inline-block;background:#c6f25a;color:#0d0d0d;font-weight:700;font-size:15px;text-decoration:none;padding:14px 26px;border-radius:999px;">Open &rarr;</a>
</td></tr>`
    : "";
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background:#efede6;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#efede6;padding:32px 12px;font-family:Urbanist,'Segoe UI',Helvetica,Arial,sans-serif;color:#141412;">
<tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border-radius:28px;overflow:hidden;">
<tr><td style="background:#141412;padding:28px 40px;">
<h1 style="margin:0;color:#ffffff;font-size:22px;line-height:1.3;font-weight:700;">${escape(subject)}</h1>
</td></tr>
<tr><td style="padding:28px 40px 14px 40px;font-size:16px;line-height:1.6;">${paragraphs}</td></tr>
${button}
<tr><td style="border-top:1px solid #e7e4dc;padding:18px 40px;font-size:12px;color:#6f6b62;">Sent with BalloCRM</td></tr>
</table>
</td></tr></table>
</body></html>`;
}
