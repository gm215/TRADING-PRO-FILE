// Trading Pro-File on Cloudflare Workers: the app's files come from /public,
// and small services run here: /api/ai (Workers AI), /api/config (sign-in from any phone),
// /api/billing/* (Google Play subscriptions) and /.well-known/assetlinks.json (the Android app).
import { onRequestPost as aiPost } from './ai.js';
import { onRequestGet as configGet } from './config.js';
import { verify as billingVerify, rtdn as billingRtdn } from './billing.js';

// Digital Asset Links: tells Android that the app from Google Play may open this site full screen.
// Set ASSETLINKS_SHA256 in Cloudflare to the app's signing certificate fingerprint(s), comma separated
// (Play Console → Test and release → App integrity → App signing key certificate → SHA-256).
function assetLinks(env) {
  const pkg = env.PLAY_PACKAGE, fps = String(env.ASSETLINKS_SHA256 || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  const body = pkg && fps.length ? [{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps } }] : [];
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
    if (url.pathname === '/api/config') {
      if (request.method === 'GET') return configGet({ request, env, ctx });
      return new Response('Method not allowed', { status: 405, headers: { allow: 'GET' } });
    }
    return env.ASSETS.fetch(request);
  }
};
