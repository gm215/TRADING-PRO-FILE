// Private, expiring links to a document PDF, so WhatsApp can open the customer's chat with the link in the message.
// (A web app cannot attach a file to a chosen WhatsApp chat.)
//
// POST /api/doc/link   header "Authorization: Bearer <Firebase ID token>"   body {filename, pdf: "<base64>"}
//   -> {url}  Only accounts on MAIL_UIDS. The PDF is kept in the DOCS KV namespace for LINK_DAYS, then deleted by KV.
// GET  /d/<token>/<name>.pdf   serves it. The token is 192 random bits; nothing lists the links.
//
// Settings: a KV namespace bound as DOCS (wrangler.jsonc kv_namespaces). Without it the app falls back to sharing the file.

import { parse as parseFbConfig } from './config.js';
import { verifyIdToken, b64url } from './billing.js';
import { allowedUids, parsePdf, cleanName } from './mail.js';

export const LINK_DAYS = 7;
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: HEADERS });
const TOKEN_RX = /^[A-Za-z0-9_-]{32}$/;

export async function create({ request, env }, fetchFn) {
  fetchFn = fetchFn || fetch;
  const cfg = parseFbConfig(env.FB_CONFIG);
  if (!cfg || !env.DOCS) return json({ error: 'links_not_set_up' }, 503);
  let claims;
  try { claims = await verifyIdToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), cfg.projectId, fetchFn); }
  catch (e) { return json({ error: 'sign_in_again' }, 401); }
  if (!allowedUids(env).includes(claims.sub)) return json({ error: 'links_not_allowed' }, 403);
  if (+(request.headers.get('content-length') || 0) > 13 * 1024 * 1024) return json({ error: 'file_too_big' }, 413);
  let b; try { b = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const pdf = parsePdf(b && b.pdf);
  if (pdf.error) return json(pdf, 400);
  const name = cleanName(b.filename), token = b64url(crypto.getRandomValues(new Uint8Array(24)));
  // shortcut: no per-user quota; only allow-listed accounts can upload and KV deletes each file after LINK_DAYS.
  await env.DOCS.put(token, pdf, { expirationTtl: LINK_DAYS * 86400, metadata: { name, uid: claims.sub, at: Date.now() } });
  return json({ ok: true, url: new URL(request.url).origin + '/d/' + token + '/' + name, days: LINK_DAYS });
}

const GONE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link expired</title>' +
  '<body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;text-align:center;line-height:1.6">' +
  '<h2>This link has expired</h2><p>Please ask the sender for the document again.</p><p dir="rtl">انتهت صلاحية هذا الرابط. اطلب المستند من المرسل مرة أخرى.</p></body>';

export async function serve({ request, env }) {
  const m = /^\/d\/([^/]+)(?:\/[^/]*)?$/.exec(new URL(request.url).pathname);
  const priv = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
  const r = m && TOKEN_RX.test(m[1]) && env.DOCS ? await env.DOCS.getWithMetadata(m[1], { type: 'arrayBuffer' }) : null;
  if (!r || !r.value) return new Response(GONE, { status: 404, headers: { ...priv, 'content-type': 'text/html; charset=utf-8' } });
  const name = cleanName((r.metadata || {}).name || 'Document.pdf');
  return new Response(r.value, { headers: { ...priv, 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="' + name + '"' } });
}
