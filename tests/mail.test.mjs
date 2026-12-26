// Run: node tests/mail.test.mjs   (the /api/mail/send checks, with Google faked)
import assert from 'assert';
import { checkMessage, buildMime, send, status, NO_REPLY } from '../mail.js';
import { b64url, b64urlJson } from '../billing.js';

const PDF = Buffer.from('%PDF-1.4\n%test\n').toString('base64');
const ok = { to: ['A@x.com', 'a@x.com', 'b@y.co'], subject: 'GRN GRN-0001\r\nBcc: evil@z.com', text: 'hi', filename: 'GRN 0001', pdf: PDF, fromName: 'شركة' };
const m = checkMessage(ok);
assert.deepStrictEqual(m.to, ['a@x.com', 'b@y.co'], 'lower-cased, no repeats');
assert.ok(!/[\r\n]/.test(m.subject), 'no new line in the subject (no header injection)');
assert.strictEqual(m.filename, 'GRN-0001.pdf');
assert.strictEqual(checkMessage({ ...ok, to: [] }).error, 'no_recipient');
assert.strictEqual(checkMessage({ ...ok, to: ['x@y.com\r\nBcc: z@z.com'] }).error, 'bad_email');
assert.strictEqual(checkMessage({ ...ok, to: Array.from({ length: 11 }, (_, i) => i + '@x.com') }).error, 'too_many_recipients');
assert.strictEqual(checkMessage({ ...ok, pdf: Buffer.from('<html>').toString('base64') }).error, 'bad_file');

const mime = buildMime(m, 'noreply@technotouch.info', 'BND', new Date(Date.UTC(2026, 11, 26)));
const head = mime.split('\r\n\r\n')[0];
assert.ok(head.includes('From: "=?UTF-8?B?'), 'Arabic sender name is encoded');
assert.ok(head.includes('<noreply@technotouch.info>') && !/^Reply-To:/mi.test(head), 'no Reply-To: replies go nowhere');
const body = Buffer.from(mime.split('Content-Transfer-Encoding: base64\r\n\r\n')[1].split('\r\n--')[0].replace(/\r\n/g, ''), 'base64').toString();
assert.ok(body.startsWith('hi') && body.endsWith(NO_REPLY), 'the do-not-reply line is always added');
assert.ok(head.includes('To: a@x.com, b@y.co') && !/^Bcc:/m.test(head));
assert.ok(mime.includes('filename="GRN-0001.pdf"') && mime.includes(PDF.slice(0, 20)));

// whole request: a real signed Firebase token, Google token + Gmail faked
const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
const pk8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64');
const now = Math.floor(Date.now() / 1000);
async function idToken(sub) {
  const u = b64urlJson({ alg: 'RS256', kid: 'k1' }) + '.' + b64urlJson({ aud: 'proj-1', iss: 'https://securetoken.google.com/proj-1', sub, iat: now, exp: now + 600 });
  return u + '.' + b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(u)));
}
const env = { FB_CONFIG: JSON.stringify({ apiKey: 'AIza' + 'x'.repeat(35), projectId: 'proj-1' }), MAIL_SA_JSON: JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\n' + pk8 + '\n-----END PRIVATE KEY-----' }), MAIL_USER: 'gm@technotouch.info', MAIL_FROM: 'noreply@technotouch.info', MAIL_UIDS: 'owner1, owner2' };
const calls = [];
const fake = async (url, opt) => {
  calls.push({ url, opt });
  if (url.includes('/jwk/')) return new Response(JSON.stringify({ keys: [jwk] }));
  if (url.includes('oauth2')) return new Response(JSON.stringify({ access_token: 'T', expires_in: 3600 }));
  if (url.includes('gmail')) return new Response(JSON.stringify({ id: 'msg1' }));
  throw new Error('unexpected ' + url);
};
const req = async (sub, body) => new Request('https://x/api/mail/send', { method: 'POST', headers: { authorization: 'Bearer ' + (await idToken(sub)) }, body: JSON.stringify(body) });

let r = await send({ request: await req('stranger', ok), env }, fake);
assert.strictEqual(r.status, 403, 'a user not on MAIL_UIDS cannot send');
assert.ok(!calls.some((c) => c.url.includes('gmail')));
r = await send({ request: await req('owner2', ok), env: { ...env, MAIL_FROM: '' } }, fake);
assert.strictEqual(r.status, 503, 'not set up');
r = await send({ request: new Request('https://x', { method: 'POST', headers: { authorization: 'Bearer junk' }, body: '{}' }), env }, fake);
assert.strictEqual(r.status, 401);
r = await send({ request: await req('owner2', ok), env }, fake);
assert.strictEqual(r.status, 200, await r.clone().text());
const g = calls.find((c) => c.url.includes('gmail'));
assert.ok(g.url.includes('/upload/gmail/v1/users/me/messages/send') && g.opt.headers['content-type'] === 'message/rfc822');
const tokCall = calls.find((c) => c.url.includes('oauth2'));
const claims = JSON.parse(Buffer.from(new URLSearchParams(tokCall.opt.body).get('assertion').split('.')[1], 'base64url'));
assert.strictEqual(claims.sub, 'gm@technotouch.info'); assert.strictEqual(claims.scope, 'https://www.googleapis.com/auth/gmail.send');
const st = async (sub) => (await (await status({ request: new Request('https://x/api/mail/status', { headers: { authorization: 'Bearer ' + (await idToken(sub)) } }), env }, fake)).json()).allowed;
assert.strictEqual(await st('owner1'), true, 'allowed account sees the buttons');
assert.strictEqual(await st('reviewer'), false, 'any other account does not');
console.log('all ok');
