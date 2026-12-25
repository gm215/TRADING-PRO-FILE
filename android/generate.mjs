// Makes the Android project (a Trusted Web Activity) from twa-manifest.json with Bubblewrap,
// pointing it at the site given in SITE_HOST (for example trading-pro-file.example.workers.dev).
// Usage: SITE_HOST=... VERSION_CODE=1 VERSION_NAME=1.0.0 node android/generate.mjs <out-dir>
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TwaManifest, TwaGenerator, ConsoleLog } from '@bubblewrap/core';

const host = String(process.env.SITE_HOST || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) { console.error('Set SITE_HOST to the site address, e.g. trading-pro-file.example.workers.dev'); process.exit(1); }
const out = resolve(process.argv[2] || 'twa-build');
const raw = readFileSync(new URL('./twa-manifest.json', import.meta.url), 'utf8').split('__SITE_HOST__').join(host);
const json = JSON.parse(raw);
if (process.env.VERSION_CODE) json.appVersionCode = Number(process.env.VERSION_CODE);
if (process.env.VERSION_NAME) json.appVersionName = json.appVersion = process.env.VERSION_NAME;
// a test APK to install by hand: its own package, opens the site as on the web (no Google Play billing)
if (process.env.KIND === 'test') {
  Object.assign(json, { packageId: json.packageId + '.test', name: json.name + ' (test)', startUrl: '/' });
  json.features = {};
}
const manifest = new TwaManifest(json);
const err = manifest.validate();
if (err) { console.error('twa-manifest.json: ' + err); process.exit(1); }
await new TwaGenerator().createTwaProject(out, manifest, new ConsoleLog('generate'));
console.log('Android project ready in ' + out + ' for https://' + host + ' (' + json.packageId + ' ' + json.appVersionName + ' / ' + json.appVersionCode + ')');
