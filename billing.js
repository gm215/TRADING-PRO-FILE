// Google Play subscriptions for the Android app (Trusted Web Activity).
//
// POST /api/billing/verify  body {purchaseToken, itemId}, header "Authorization: Bearer <Firebase ID token>"
//   The app calls this right after a purchase in Google Play (and on "restore").
//   We ask Google whether the purchase is real, acknowledge it (Google refunds purchases that are
//   not acknowledged within 3 days), and write the result to users/{uid}/billing/status in Firestore.
//   The app only reads that document; the Firestore rules let no user write it.
//
// POST /api/billing/rtdn?k=<RTDN_KEY>  (Google Cloud Pub/Sub push, "real-time developer notifications")
//   Google calls this when a subscription renews, is cancelled, expires or a payment fails,
//   so the status stays right without the app being open.
//
// Settings, once, in the Cloudflare dashboard (Worker → Settings → Variables and secrets):
//   GOOGLE_SA_JSON  (secret) the JSON key of a Google Cloud service account that has
//                   (1) access to the app in Play Console (Users and permissions → "View financial data"
//                   and "Manage orders and subscriptions") and (2) the role "Cloud Datastore User"
//                   on the Firebase project.
//   PLAY_PACKAGE    the Android package name, e.g. studio.cedarlabs.tradingprofile
//   RTDN_KEY        (secret) any long random text; the same text goes at the end of the Pub/Sub push URL.
//   FB_CONFIG       already set: the Firebase web settings (the project id is read from it).

import { parse as parseFbConfig } from './config.js';

const PRODUCTS = ['pro_monthly', 'pro_yearly'];
const ACTIVE_STATES = ['SUBSCRIPTION_STATE_ACTIVE', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'];
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: HEADERS });

/* ---------- small helpers ---------- */
const te = new TextEncoder();
export function b64url(bytes) {
  let s = ''; const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlJson(o) { return b64url(te.encode(JSON.stringify(o))); }
function unb64url(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256Hex(s) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function pemToDer(pem) {
  const body = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(body), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/* ---------- Firebase ID token (who is calling) ---------- */
const JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwkCache = { at: 0, keys: [] };
async function firebaseKeys(fetchFn) {
  if (Date.now() - jwkCache.at < 3600e3 && jwkCache.keys.length) return jwkCache.keys;
  const r = await fetchFn(JWK_URL);
  if (!r.ok) throw new Error('jwk_fetch_failed');
  const j = await r.json();
  jwkCache = { at: Date.now(), keys: j.keys || [] };
  return jwkCache.keys;
}
export async function verifyIdToken(token, projectId, fetchFn, nowSec) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('bad_token');
  const head = JSON.parse(new TextDecoder().decode(unb64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  if (head.alg !== 'RS256') throw new Error('bad_token');
  const jwk = (await firebaseKeys(fetchFn)).find((k) => k.kid === head.kid);
  if (!jwk) throw new Error('bad_token');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(parts[2]), te.encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('bad_token');
  const now = nowSec || Math.floor(Date.now() / 1000);
  if (claims.aud !== projectId || claims.iss !== 'https://securetoken.google.com/' + projectId) throw new Error('bad_token');
  if (!claims.sub || typeof claims.sub !== 'string' || claims.exp < now || claims.iat > now + 300) throw new Error('bad_token');
  return claims;
}

/* ---------- Google access token for the service account ---------- */
let saCache = { at: 0, token: '', exp: 0 };
async function googleToken(env, fetchFn) {
  if (saCache.token && saCache.exp - 60 > Date.now() / 1000) return saCache.token;
  const sa = JSON.parse(env.GOOGLE_SA_JSON || '{}');
  if (!sa.client_email || !sa.private_key) throw new Error('no_service_account');
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 };
  const unsigned = b64urlJson({ alg: 'RS256', typ: 'JWT' }) + '.' + b64urlJson(claims);
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(unsigned));
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') + '&assertion=' + unsigned + '.' + b64url(sig)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error('google_auth_failed');
  saCache = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return saCache.token;
}

/* ---------- Firestore through its REST API (the service account is not limited by the rules) ---------- */
function fsValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}
function fsFields(o) { const f = {}; for (const k of Object.keys(o)) f[k] = fsValue(o[k]); return { fields: f }; }
function fsPlain(doc) {
  const o = {}; const f = (doc && doc.fields) || {};
  for (const k of Object.keys(f)) { const v = f[k]; o[k] = 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'booleanValue' in v ? v.booleanValue : 'doubleValue' in v ? v.doubleValue : null; }
  return o;
}
function fsUrl(projectId, path) { return 'https://firestore.googleapis.com/v1/projects/' + projectId + '/databases/(default)/documents/' + path; }
async function fsGet(projectId, path, tok, fetchFn) {
  const r = await fetchFn(fsUrl(projectId, path), { headers: { authorization: 'Bearer ' + tok } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('firestore_read_failed');
  return fsPlain(await r.json());
}
async function fsSet(projectId, path, data, tok, fetchFn) {
  const r = await fetchFn(fsUrl(projectId, path), { method: 'PATCH', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify(fsFields(data)) });
  if (!r.ok) throw new Error('firestore_write_failed');
}

/* ---------- Google Play ---------- */
const PLAY = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/';
async function playGet(env, token, tok, fetchFn) {
  const r = await fetchFn(PLAY + encodeURIComponent(env.PLAY_PACKAGE) + '/purchases/subscriptionsv2/tokens/' + encodeURIComponent(token), { headers: { authorization: 'Bearer ' + tok } });
  if (r.status === 404 || r.status === 410 || r.status === 400) return null;
  if (!r.ok) throw new Error('play_read_failed');
  return r.json();
}
async function playAck(env, productId, token, tok, fetchFn) {
  const r = await fetchFn(PLAY + encodeURIComponent(env.PLAY_PACKAGE) + '/purchases/subscriptions/' + encodeURIComponent(productId) + '/tokens/' + encodeURIComponent(token) + ':acknowledge', { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: '{}' });
  if (!r.ok && r.status !== 409) throw new Error('play_ack_failed');
}

/* What the app needs to know, from Google's answer. */
export function summarize(sub, nowMs) {
  const items = (sub && sub.lineItems) || [];
  const item = items.slice().sort((a, b) => Date.parse(b.expiryTime || 0) - Date.parse(a.expiryTime || 0))[0] || {};
  const expiry = Date.parse(item.expiryTime || '') || 0;
  const state = (sub && sub.subscriptionState) || 'SUBSCRIPTION_STATE_UNSPECIFIED';
  const now = nowMs || Date.now();
  // a cancelled subscription keeps working until the end of the period already paid for
  const active = (ACTIVE_STATES.includes(state) || state === 'SUBSCRIPTION_STATE_CANCELED') && expiry > now;
  const offer = (item.offerDetails || {});
  return {
    active, expiry, state,
    product: item.productId || '',
    basePlan: offer.basePlanId || '',
    trial: /trial/i.test(offer.offerId || '') || (Array.isArray(offer.offerTags) && offer.offerTags.indexOf('trial') >= 0),
    autoRenew: !!(item.autoRenewingPlan && item.autoRenewingPlan.autoRenewEnabled),
    test: !!sub.testPurchase,
    ackPending: sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING',
    linked: sub.linkedPurchaseToken || ''
  };
}

async function saveStatus(projectId, uid, tokenHash, s, tok, fetchFn) {
  // a note about an older, replaced purchase must not switch off a newer one that is still running
  if (!s.active) {
    const cur = await fsGet(projectId, 'users/' + uid + '/billing/status', tok, fetchFn);
    if (cur && cur.token && cur.token !== tokenHash && cur.active && cur.expiry > Date.now()) return false;
  }
  await fsSet(projectId, 'users/' + uid + '/billing/status', {
    active: s.active, expiry: s.expiry, state: s.state, product: s.product, basePlan: s.basePlan,
    trial: s.trial, autoRenew: s.autoRenew, test: s.test, source: 'google_play', token: tokenHash, updated: Date.now()
  }, tok, fetchFn);
  return true;
}

export async function verify({ request, env }, fetchFn) {
  fetchFn = fetchFn || fetch;
  const cfg = parseFbConfig(env.FB_CONFIG);
  if (!cfg || !env.PLAY_PACKAGE || !env.GOOGLE_SA_JSON) return json({ error: 'billing_not_set_up' }, 503);
  let claims;
  try { claims = await verifyIdToken((request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), cfg.projectId, fetchFn); }
  catch (e) { return json({ error: 'sign_in_again' }, 401); }
  let b = {}; try { b = await request.json(); } catch (e) { return json({ error: 'bad_request' }, 400); }
  const purchaseToken = String(b.purchaseToken || '');
  if (!purchaseToken || purchaseToken.length > 4096 || (b.itemId && !PRODUCTS.includes(String(b.itemId)))) return json({ error: 'bad_request' }, 400);
  const uid = claims.sub;
  try {
    const tok = await googleToken(env, fetchFn);
    // staff accounts use the owner's subscription; only the owner buys
    if (await fsGet(cfg.projectId, 'staff/' + uid, tok, fetchFn)) return json({ error: 'staff_cannot_buy' }, 403);
    const sub = await playGet(env, purchaseToken, tok, fetchFn);
    if (!sub) return json({ error: 'purchase_not_found' }, 404);
    const s = summarize(sub);
    if (!PRODUCTS.includes(s.product)) return json({ error: 'unknown_product' }, 400);
    const h = await sha256Hex(purchaseToken);
    const map = await fsGet(cfg.projectId, 'billingTokens/' + h, tok, fetchFn);
    if (map && map.uid && map.uid !== uid) return json({ error: 'purchase_belongs_to_another_account' }, 409);
    if (s.ackPending && s.active) await playAck(env, s.product, purchaseToken, tok, fetchFn);
    await fsSet(cfg.projectId, 'billingTokens/' + h, { uid, product: s.product, updated: Date.now() }, tok, fetchFn);
    // an upgrade or re-subscribe replaces an older purchase: point the older one at the same account
    if (s.linked) await fsSet(cfg.projectId, 'billingTokens/' + (await sha256Hex(s.linked)), { uid, product: s.product, replacedBy: h, updated: Date.now() }, tok, fetchFn);
    await saveStatus(cfg.projectId, uid, h, s, tok, fetchFn);
    return json({ active: s.active, expiry: s.expiry, product: s.product, trial: s.trial, autoRenew: s.autoRenew });
  } catch (e) {
    return json({ error: (e && e.message) || 'server_error' }, 502);
  }
}

export async function rtdn({ request, env }, fetchFn) {
  fetchFn = fetchFn || fetch;
  const url = new URL(request.url);
  if (!env.RTDN_KEY || url.searchParams.get('k') !== env.RTDN_KEY) return json({ error: 'forbidden' }, 403);
  const cfg = parseFbConfig(env.FB_CONFIG);
  if (!cfg || !env.PLAY_PACKAGE || !env.GOOGLE_SA_JSON) return json({ error: 'billing_not_set_up' }, 503);
  let note = {};
  try { const b = await request.json(); note = JSON.parse(new TextDecoder().decode(unb64url((b.message && b.message.data) || ''))); } catch (e) { return json({ ok: true, ignored: 'unreadable' }); }
  const sn = note.subscriptionNotification;
  if (!sn || !sn.purchaseToken || (note.packageName && note.packageName !== env.PLAY_PACKAGE)) return json({ ok: true, ignored: note.testNotification ? 'test' : 'not_subscription' });
  try {
    const tok = await googleToken(env, fetchFn);
    const h = await sha256Hex(sn.purchaseToken);
    const map = await fsGet(cfg.projectId, 'billingTokens/' + h, tok, fetchFn);
    // not linked to an account yet: the app links it when the buyer opens it (verify)
    if (!map || !map.uid) return json({ ok: true, ignored: 'unknown_token' });
    const sub = await playGet(env, sn.purchaseToken, tok, fetchFn);
    if (!sub) return json({ ok: true, ignored: 'gone' });
    const s = summarize(sub);
    if (s.ackPending && s.active) await playAck(env, s.product, sn.purchaseToken, tok, fetchFn);
    await saveStatus(cfg.projectId, map.uid, h, s, tok, fetchFn);
    return json({ ok: true });
  } catch (e) {
    // a 5xx makes Pub/Sub retry later
    return json({ error: (e && e.message) || 'server_error' }, 500);
  }
}
