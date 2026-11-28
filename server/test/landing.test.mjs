import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createApp } from '../app.mjs';
import { seedCatalogue } from '../catalogue.mjs';
import { openStore } from '../store.mjs';

const servers = [];
async function start(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jk-landing-'));
  const db = openStore(':memory:');
  seedCatalogue(db);
  const server = createApp(db, {
    dataDir: dir, appleAudience: 'com.jkperformance.app', coachEmails: [], primaryCoachEmail: null,
    supportEmail: 's@example.com', publicUrl: 'https://jk.example.com', gateServices: false, payments: false,
    demoCode: null, demoCoachCode: null, googleClientIds: [], appleServicesId: null,
    androidDownloadToken: null, iosAppUrl: null, fetchImpl: fetch, ...extra,
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  return { dir, base: `http://127.0.0.1:${server.address().port}` };
}
after(() => servers.forEach(s => s.close()));

test('landing: client and coach logins, no script, our fonts allowed', async () => {
  const { base } = await start();
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /font-src 'self'/);
  assert.doesNotMatch(csp, /script-src/);
  const html = await res.text();
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /href="#client">Client login</);
  assert.match(html, /href="\/desk">Coach login</);
  // No token configured: no APK link, Android is "coming soon", iPhone goes to the holding page.
  assert.doesNotMatch(html, /\/android\//);
  assert.match(html, /Android <small>coming soon/);
  assert.match(html, /href="\/ios">iPhone/);
  // The mark is set in the app icon's face, served from our own origin.
  assert.match(html, /\/desk\/fonts\/inter-display-extrabold\.woff2/);
  const font = await fetch(base + '/desk/fonts/inter-display-extrabold.woff2');
  assert.equal(font.status, 200);
  const ios = await fetch(base + '/ios');
  assert.equal(ios.status, 200);
  assert.match(await ios.text(), /JK Performance for iPhone/);
});

test('landing: the Android button downloads the published APK; an App Store link replaces the holding page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jk-landing-apk-'));
  mkdirSync(join(dir, 'android'));
  writeFileSync(join(dir, 'android', 'jk-performance.apk'), Buffer.alloc(2 * 1048576, 1));
  writeFileSync(join(dir, 'android', 'version.json'), JSON.stringify({ version: '0.1.14', builtAt: '2026-11-24T08:54:11Z' }));
  const { base } = await start({ dataDir: dir, androidDownloadToken: 'download-token-123456', iosAppUrl: 'https://apps.apple.com/app/id1' });
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /href="\/android\/download-token-123456\/jk-performance.apk" rel="nofollow" download>Download for Android/);
  assert.match(html, /Version 0\.1\.14 · 2\.0 MB/);
  assert.match(html, /href="https:\/\/apps.apple.com\/app\/id1">Download for iPhone/);
  const apk = await fetch(base + '/android/download-token-123456/jk-performance.apk');
  assert.equal(apk.status, 200);
  assert.equal(apk.headers.get('content-type'), 'application/vnd.android.package-archive');
});

test('landing: a token with no build yet still says coming soon', async () => {
  const { base } = await start({ androidDownloadToken: 'download-token-123456' });
  const html = await (await fetch(base + '/')).text();
  assert.doesNotMatch(html, /download-token-123456/);
  assert.match(html, /Android <small>coming soon/);
});
