// Makes the Android project (a Trusted Web Activity) from twa-manifest.json with Bubblewrap,
// pointing it at the site given in SITE_HOST (for example trading-pro-file.example.workers.dev).
// Usage: SITE_HOST=... VERSION_CODE=1 VERSION_NAME=1.0.0 node android/generate.mjs <out-dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
// the test APK shows the site in its own WebView (light, never darkened by the phone's browser)
if (process.env.KIND === 'test') {
  const pkg = json.packageId, jdir = out + '/app/src/main/java/' + pkg.split('.').join('/');
  const tpl = (f) => readFileSync(new URL('./webview/' + f, import.meta.url), 'utf8').split('__PKG__').join(pkg).split('__HOST__').join(host);
  mkdirSync(jdir, { recursive: true }); mkdirSync(out + '/app/src/main/res/xml', { recursive: true });
  writeFileSync(jdir + '/WebActivity.java', tpl('WebActivity.java'));
  writeFileSync(jdir + '/TpFileProvider.java', tpl('TpFileProvider.java'));
  writeFileSync(out + '/app/src/main/res/xml/tp_files.xml', tpl('tp_files.xml'));
  const mf = out + '/app/src/main/AndroidManifest.xml'; let m = readFileSync(mf, 'utf8');
  const launcher = /<intent-filter>\s*<action android:name="android\.intent\.action\.MAIN"\s*\/>\s*<category android:name="android\.intent\.category\.LAUNCHER"\s*\/>\s*<\/intent-filter>/;
  if (!launcher.test(m)) { console.error('AndroidManifest.xml: launcher intent not found'); process.exit(1); }
  // a WebView needs the internet permission (a Trusted Web Activity didn't, the browser had it)
  if (!/android\.permission\.INTERNET"/.test(m)) m = m.replace(/<application\b/, '<uses-permission android:name="android.permission.INTERNET" />\n  <application');
  m = m.replace(launcher, '').replace('</application>',
    '<activity android:name=".WebActivity" android:exported="true" android:label="@string/launcherName" android:theme="@android:style/Theme.Material.Light.NoActionBar" android:configChanges="orientation|screenSize|screenLayout|keyboardHidden|uiMode">' +
    '<intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity>' +
    '<provider android:name=".TpFileProvider" android:authorities="${applicationId}.tpfiles" android:exported="false" android:grantUriPermissions="true">' +
    '<meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/tp_files" /></provider></application>');
  writeFileSync(mf, m);
  const gf = out + '/app/build.gradle'; let g = readFileSync(gf, 'utf8');
  if (!/dependencies\s*\{/.test(g)) { console.error('app/build.gradle: no dependencies block'); process.exit(1); }
  writeFileSync(gf, g.replace(/dependencies\s*\{/, "dependencies {\n    implementation 'androidx.core:core:1.13.1'"));
}
console.log('Android project ready in ' + out + ' for https://' + host + ' (' + json.packageId + ' ' + json.appVersionName + ' / ' + json.appVersionCode + ')');
