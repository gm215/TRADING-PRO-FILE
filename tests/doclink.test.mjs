// Run: node tests/doclink.test.mjs   (expiring WhatsApp links: upload allow-list, KV expiry, serving, bad tokens)
import assert from 'assert';
import { create, serve, LINK_DAYS } from '../doclink.js';
import worker from '../worker.js';
import { b64url, b64urlJson } from '../billing.js';

const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
const now = Math.floor(Date.now() / 1000);
async function idToken(sub) {
  const u = b64urlJson({ alg: 'RS256', kid: 'k1' }) + '.' + b64urlJson({ aud: 'proj-1', iss: 'https://securetoken.google.com/proj-1', sub, iat: now, exp: now + 600 });
  return u + '.' + b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(u)));
}
const fake = async (url) => { if (String(url).includes('/jwk/')) return new Response(JSON.stringify({ keys: [jwk] })); throw new Error('unexpected ' + url); };
const store = new Map(), puts = [];
const DOCS = {
  async put(k, v, o) { puts.push({ k, o }); store.set(k, { value: v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength), metadata: o.metadata }); },
  async getWithMetadata(k) { return store.get(k) || { value: null, metadata: null }; }
};
const env = { FB_CONFIG: JSON.stringify({ apiKey: 'AIza' + 'x'.repeat(35), projectId: 'proj-1' }), MAIL_UIDS: 'owner1', DOCS };
const PDF = Buffer.from('%PDF-1.4\n%test\n').toString('base64');
const req = async (sub, body) => new Request('https://app.example/api/doc/link', { method: 'POST', headers: { authorization: 'Bearer ' + (await idToken(sub)) }, body: JSON.stringify(body) });

let r = await create({ request: await req('stranger', { filename: 'GRN-0001.pdf', pdf: PDF }), env }, fake);
assert.strictEqual(r.status, 403, 'only allow-listed accounts can upload'); assert.strictEqual(puts.length, 0);
r = await create({ request: await req('owner1', { filename: 'x', pdf: PDF }), env: { ...env, DOCS: undefined } }, fake);
assert.strictEqual(r.status, 503, 'no KV, no links');
r = await create({ request: await req('owner1', { filename: 'x', pdf: Buffer.from('<html>').toString('base64') }), env }, fake);
assert.strictEqual(r.status, 400, 'PDF only');
r = await create({ request: await req('owner1', { filename: 'Delivery Note DN 0001', pdf: PDF }), env }, fake);
assert.strictEqual(r.status, 200, await r.clone().text());
const j = await r.json();
const m = /^https:\/\/app\.example\/d\/([A-Za-z0-9_-]{32})\/Delivery-Note-DN-0001\.pdf$/.exec(j.url);
assert.ok(m, j.url); assert.strictEqual(puts[0].o.expirationTtl, LINK_DAYS * 86400, 'KV deletes it after LINK_DAYS');

// served through the worker router
const res = await worker.fetch(new Request(j.url), env, {});
assert.strictEqual(res.status, 200); assert.strictEqual(res.headers.get('content-type'), 'application/pdf');
assert.ok(/private/.test(res.headers.get('cache-control')) && res.headers.get('x-robots-tag').includes('noindex'));
assert.strictEqual(Buffer.from(await res.arrayBuffer()).toString(), '%PDF-1.4\n%test\n');
for (const bad of ['/d/' + 'A'.repeat(32), '/d/short', '/d/../x', '/d/' + m[1].slice(0, 31) + '!']) {
  const g = await serve({ request: new Request('https://app.example' + bad), env });
  assert.strictEqual(g.status, 404, bad);
}
const post = await worker.fetch(new Request('https://app.example/api/doc/link', { method: 'GET' }), env, {});
assert.strictEqual(post.status, 405);
console.log('all ok');
