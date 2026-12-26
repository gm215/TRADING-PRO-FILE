// Send a document (PDF) from the app to a customer's email, from the company's own domain.
//
// POST /api/mail/send   header "Authorization: Bearer <Firebase ID token>"
//   body {to: ["a@x.com", ...], subject, text, filename: "GRN-0001.pdf", pdf: "<base64>", fromName}
// The mail goes out through Gmail (Google Workspace) as MAIL_FROM, a send-as alias of MAIL_USER,
// so it is signed by the domain's existing Google SPF/DKIM and a copy stays in MAIL_USER's Sent folder.
// It is a true no-reply: no Reply-To, and every mail ends with a fixed line that replies are not received.
// A Gmail rule in the Google Admin console rejects mail sent to MAIL_FROM, so a reply bounces with that
// notice instead of landing in MAIL_USER's inbox.
//
// Settings, once, in the Cloudflare dashboard (Worker → Settings → Variables and secrets):
//   MAIL_SA_JSON   (secret) JSON key of a Google Cloud service account with domain-wide delegation
//                  for the scope https://www.googleapis.com/auth/gmail.send (Google Admin console).
//   MAIL_USER      the Workspace mailbox that sends, e.g. gm@technotouch.info
//   MAIL_FROM      the From address, an alias of MAIL_USER, e.g. noreply@technotouch.info
//   MAIL_UIDS      Firebase user ids allowed to send, comma separated. Other app users get "mail_not_allowed",
//                  so the Play app's other customers can't send from this domain.

import { parse as parseFbConfig } from './config.js';
import { verifyIdToken, b64url, b64urlJson, pemToDer } from './billing.js';

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: HEADERS });
const te = new TextEncoder();
const EMAIL_RX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const MAX_TO = 10, MAX_PDF = 9 * 1024 * 1024;
export const NO_REPLY = 'This is an automated email. Please do not reply: replies to this address are not received.\n'
  + 'هذه رسالة آلية، يرجى عدم الرد عليها: الردود على هذا العنوان لا تصل.';

export function isMailOn(env) { return !!(env && env.MAIL_SA_JSON && env.MAIL_USER && env.MAIL_FROM); }

const oneLine = (s, n) => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
const wrap76 = (s) => s.replace(/.{76}/g, '$&\r\n');
// RFC 2047 so Arabic subjects and names survive
const word = (s) => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + b64(te.encode(s)) + '?=';
const quoted = (s) => /^[A-Za-z0-9 .'-]*$/.test(s) ? s : word(s.replace(/["\\]/g, ''));

/* Checks what the app sent; returns {error} or the clean message. */
export function checkMessage(b) {
  if (!b || typeof b !== 'object') return { error: 'bad_request' };
  const to = [...new Set((Array.isArray(b.to) ? b.to : []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))];
  if (!to.length) return { error: 'no_recipient' };
  if (to.length > MAX_TO) return { error: 'too_many_recipients' };
  if (to.some((x) => x.length > 254 || !EMAIL_RX.test(x))) return { error: 'bad_email' };
  const subject = oneLine(b.subject, 200);
  if (!subject) return { error: 'no_subject' };
  const text = String(b.text || '').replace(/\r\n?/g, '\n').slice(0, 5000);
  const filename = cleanName(b.filename);
  const pdf = parsePdf(b.pdf);
  if (pdf.error) return pdf;
  return { to, subject, text, filename, pdf, fromName: oneLine(b.fromName, 80) };
}
/* base64 -> PDF bytes, or {error} when it is not a PDF or too big */
export function parsePdf(s) {
  let pdf;
  try { pdf = Uint8Array.from(atob(String(s || '')), (c) => c.charCodeAt(0)); } catch (e) { return { error: 'bad_file' }; }
  if (pdf.length < 5 || pdf.length > MAX_PDF) return { error: pdf.length > MAX_PDF ? 'file_too_big' : 'bad_file' };
  if (String.fromCharCode(...pdf.subarray(0, 5)) !== '%PDF-') return { error: 'bad_file' };
  return pdf;
}
export const cleanName = (s) => { let f = oneLine(s, 120).replace(/[^A-Za-z0-9._-]+/g, '-'); return /\.pdf$/i.test(f) ? f : f + '.pdf'; };

export function buildMime(m, from, boundary, date) {
  boundary = boundary || 'tp' + crypto.randomUUID().replace(/-/g, '');
  const head = [
    'From: ' + (m.fromName ? '"' + quoted(m.fromName) + '" ' : '') + '<' + from + '>',
    'To: ' + m.to.join(', '),
    'Subject: ' + word(m.subject),
    'Date: ' + (date || new Date()).toUTCString().replace('GMT', '+0000'),
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="' + boundary + '"'
  ];
  return head.join('\r\n') + '\r\n\r\n' +
    '--' + boundary + '\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrap76(b64(te.encode((m.text || m.subject).trim() + '\n\n--\n' + NO_REPLY))) + '\r\n' +
    '--' + boundary + '\r\nContent-Type: application/pdf; name="' + m.filename + '"\r\nContent-Disposition: attachment; filename="' + m.filename + '"\r\nContent-Transfer-Encoding: base64\r\n\r\n' + wrap76(b64(m.pdf)) + '\r\n' +
    '--' + boundary + '--\r\n';
}

/* Google access token acting as MAIL_USER (domain-wide delegation, gmail.send only) */
let tokCache = { token: '', exp: 0, user: '' };
async function gmailToken(env, fetchFn) {
  if (tokCache.token && tokCache.user === env.MAIL_USER && tokCache.exp - 60 > Date.now() / 1000) return tokCache.token;
  const sa = JSON.parse(env.MAIL_SA_JSON || '{}');
  if (!sa.client_email || !sa.private_key) throw new Error('no_service_account');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = b64urlJson({ alg: 'RS256', typ: 'JWT' }) + '.' + b64urlJson({ iss: sa.client_email, sub: env.MAIL_USER, scope: 'https://www.googleapis.com/auth/gmail.send', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(unsigned));
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + unsigned + '.' + b64url(sig)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('google_auth_failed');
  tokCache = { token: j.access_token, exp: now + (j.expires_in || 3600), user: env.MAIL_USER };
  return tokCache.token;
}

/* GET /api/mail/status: may this signed-in account send? The app shows the email buttons only then. */
export async function status({ request, env }, fetchFn) {
  fetchFn = fetchFn || fetch;
  const cfg = parseFbConfig(env.FB_CONFIG);
  if (!cfg || !isMailOn(env)) return json({ allowed: false });
  try {
    const claims = await verifyIdToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), cfg.projectId, fetchFn);
    return json({ allowed: allowedUids(env).includes(claims.sub), links: !!env.DOCS });
  } catch (e) { return json({ allowed: false }, 401); }
}
export const allowedUids = (env) => String(env.MAIL_UIDS || '').split(',').map((x) => x.trim()).filter(Boolean);

export async function send({ request, env }, fetchFn) {
  fetchFn = fetchFn || fetch;
  const cfg = parseFbConfig(env.FB_CONFIG);
  if (!cfg || !isMailOn(env)) return json({ error: 'mail_not_set_up' }, 503);
  let claims;
  try { claims = await verifyIdToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), cfg.projectId, fetchFn); }
  catch (e) { return json({ error: 'sign_in_again' }, 401); }
  if (!allowedUids(env).includes(claims.sub)) return json({ error: 'mail_not_allowed' }, 403);
  if (+(request.headers.get('content-length') || 0) > MAX_PDF * 1.4 + 20000) return json({ error: 'file_too_big' }, 413);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const m = checkMessage(b);
  if (m.error) return json(m, 400);
  // shortcut: no per-user rate limit; only allow-listed accounts can send and Gmail caps a mailbox at ~2000 mails a day.
  try {
    const tok = await gmailToken(env, fetchFn);
    const mime = buildMime(m, env.MAIL_FROM);
    const r = await fetchFn('https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media', {
      method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'message/rfc822' }, body: mime
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return json({ error: 'gmail_refused', status: r.status, detail: oneLine(j.error && j.error.message, 200) }, 502);
    return json({ ok: true, id: j.id || '', to: m.to });
  } catch (e) {
    return json({ error: (e && e.message) || 'server_error' }, 502);
  }
}
