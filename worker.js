// Trading Pro-File on Cloudflare Workers: the app's files come from /public,
// and small services run here: /api/ai (Workers AI), /api/config (sign-in from any phone),
// /api/billing/* (Google Play subscriptions), /api/mail/send (documents by email), /api/doc/link + /d/* (expiring document links for WhatsApp) and /.well-known/assetlinks.json (the Android app).
import { onRequestPost as aiPost } from './ai.js';
import { onRequestGet as configGet } from './config.js';
import { verify as billingVerify, rtdn as billingRtdn } from './billing.js';
import { send as mailSend, status as mailStatus } from './mail.js';
import { create as linkCreate, serve as linkServe } from './doclink.js';

// Digital Asset Links: tells Android that the app from Google Play may open this site full screen.
// Set ASSETLINKS_SHA256 in Cloudflare to the app's signing certificate fingerprint(s), comma separated
// (Play Console → Test and release → App integrity → App signing key certificate → SHA-256).
const TEST_APP_SHA256 = '06:58:61:7F:6E:62:EB:B5:71:35:54:F0:0D:DC:6F:D4:B4:F0:DE:46:C0:D2:05:FA:15:F8:7E:F0:51:D6:94:1E';
function assetLinks(env) {
  const pkg = env.PLAY_PACKAGE, fps = String(env.ASSETLINKS_SHA256 || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  const rel = ['delegate_permission/common.handle_all_urls'];
  const body = pkg && fps.length ? [{ relation: rel, target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps } }] : [];
  // the hand-installed test app (trading-pro-file.apk on this site), so it opens full screen too.
  // shortcut: tied to the key of test build 1.0.2; a test APK built with another key shows the address bar again.
  body.push({ relation: rel, target: { namespace: 'android_app', package_name: 'studio.cedarlabs.tradingprofile.test', sha256_cert_fingerprints: [TEST_APP_SHA256] } });
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=300' } });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/ai') {
      if (request.method === 'POST') return aiPost({ request, env, ctx });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
    }
    if (url.pathname === '/.well-known/assetlinks.json') return assetLinks(env);
    if (url.pathname === '/api/billing/verify' || url.pathname === '/api/billing/rtdn') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
      return url.pathname.endsWith('verify') ? billingVerify({ request, env }) : billingRtdn({ request, env });
    }
    if (url.pathname === '/api/mail/status' && request.method === 'GET') return mailStatus({ request, env });
    if (url.pathname === '/api/mail/send') {
      if (request.method === 'POST') return mailSend({ request, env });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
    }
    if (url.pathname === '/api/doc/link') {
      if (request.method === 'POST') return linkCreate({ request, env });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
    }
    if (url.pathname.startsWith('/d/') && (request.method === 'GET' || request.method === 'HEAD')) return linkServe({ request, env });
    if (url.pathname === '/api/config') {
      if (request.method === 'GET') return configGet({ request, env, ctx });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
    }
    return env.ASSETS.fetch(request);
  }
};
