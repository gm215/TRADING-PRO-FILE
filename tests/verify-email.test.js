const assert = require('assert'); const fs = require('fs');
// Run: node tests/verify-email.test.js  (pulls needVerify out of index.html)
const s = fs.readFileSync(__dirname + '/../index.html', 'utf8'), pick = (re) => s.match(re)[0];
const src = [/var STAFF_RX = [^\n]+/, /var REVIEW_RX = [^\n]+/, /function hasPw\(u\)[^\n]+/, /var VERIFY_FROM[^\n]+/, /function needVerify\(u\) \{[\s\S]*?\n  \}/].map(pick).join('\n');
const needVerify = new Function(src + '; return needVerify;')();
const pw = [{ providerId: 'password' }], NEW = 'Fri, 25 Dec 2026 08:05:00 GMT', OLD = 'Mon, 21 Dec 2026 08:05:00 GMT';
const u = (o) => Object.assign({ providerData: pw, emailVerified: false, email: 'a@b.c', metadata: { creationTime: NEW } }, o);
assert.strictEqual(needVerify(u({})), true, 'new unconfirmed email account is asked');
assert.strictEqual(needVerify(u({ emailVerified: true })), false, 'confirmed account goes in');
assert.strictEqual(needVerify(u({ metadata: { creationTime: OLD } })), false, 'accounts made before build 90 are not asked');
assert.strictEqual(needVerify(u({ email: 'x@staff.tradingpro.app' })), false, 'staff logins are not asked');
assert.strictEqual(needVerify(u({ providerData: [{ providerId: 'phone' }] })), false, 'phone accounts are not asked');
assert.strictEqual(needVerify(u({ email: 'KidsGiggleBeat@gmail.com' })), false, 'the Play reviewer account is not asked');
assert.strictEqual(needVerify(u({ email: 'xkidsgigglebeat@gmail.com' })), true, 'only that exact address is exempt');
console.log('all ok');
