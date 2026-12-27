import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { assetHash, buildManifest, release } from '../../scripts/app-update.mjs';
import { createApp } from '../app.mjs';
import { seedCatalogue } from '../catalogue.mjs';
import { openStore } from '../store.mjs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const bundle = Buffer.from('/* the app */'), icon = Buffer.from('not really a png');
let server, base, dir, live;
const ask = (headers, path = '/api/updates/manifest') => fetch(base + path, { headers: { 'expo-protocol-version': '1', ...headers } });
const phone = { 'expo-platform': 'ios', 'expo-runtime-version': '1' };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'jk-updates-'));
  const out = join(dir, 'export');
  mkdirSync(out);
  writeFileSync(join(out, 'app.hbc'), bundle); writeFileSync(join(out, 'icon'), icon);
  const { manifest, files } = buildManifest({
    out, platform: 'ios', runtimeVersion: '1', baseUrl: 'https://jk.example.com', expoClient: { name: 'JK Performance · é' },
    meta: { fileMetadata: { ios: { bundle: 'app.hbc', assets: [{ path: 'icon', ext: 'png' }] } } },
  });
  live = release('manifest', manifest, privateKey, 'First');
  mkdirSync(join(dir, 'updates/assets'), { recursive: true });
  mkdirSync(join(dir, 'updates/releases/1'), { recursive: true });
  for (const f of files) writeFileSync(join(dir, 'updates/assets', f.name), f.name.endsWith('.bundle') ? bundle : icon);
  writeFileSync(join(dir, 'updates/releases/1/ios.json'), JSON.stringify(live));
  const db = openStore(':memory:');
  seedCatalogue(db);
  server = createApp(db, { dataDir: dir, coachEmails: [], supportEmail: 's@example.com', publicUrl: 'https://jk.example.com', googleClientIds: [], fetchImpl: () => { throw new Error('no network'); } });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('a phone gets the signed manifest, and the signature covers exactly what was sent', async () => {
  const res = await ask(phone);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('expo-protocol-version'), '1');
  const boundary = /boundary=(\S+)/.exec(res.headers.get('content-type'))[1];
  const part = Buffer.from(await res.arrayBuffer()).toString('utf8').split(`--${boundary}`)[1];
  const [head, body] = part.replace(/^\r\n|\r\n$/g, '').split('\r\n\r\n');
  assert.match(head, /name="manifest"/);
  const sig = /sig="([^"]+)", keyid="main", alg="rsa-v1_5-sha256"/.exec(head)[1];
  assert.ok(verify('RSA-SHA256', Buffer.from(body, 'utf8'), publicKey, Buffer.from(sig, 'base64')));
  const m = JSON.parse(body);
  assert.equal(m.runtimeVersion, '1');
  assert.equal(m.launchAsset.hash, assetHash(bundle));
  assert.equal(m.assets[0].fileExtension, '.png');
  // Every file it names is served, unchanged and cacheable for good.
  for (const a of [m.launchAsset, ...m.assets]) {
    const file = await fetch(base + new URL(a.url).pathname);
    assert.equal(file.headers.get('content-type'), a.contentType);
    assert.match(file.headers.get('cache-control'), /immutable/);
    assert.equal(createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('base64url'), a.hash);
  }
});

test('nothing new: the same update, another platform or another runtime version', async () => {
  for (const h of [{ ...phone, 'expo-current-update-id': live.id.toUpperCase() }, { ...phone, 'expo-platform': 'android' }, { ...phone, 'expo-runtime-version': '2' }]) {
    const res = await ask(h);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('expo-protocol-version'), '1');
  }
});

test('a phone the update crashed on is not offered it again', async () => {
  const failed = ids => ask({ ...phone, 'expo-recent-failed-update-ids': ids }).then(r => r.status);
  assert.equal(await failed(`"11111111-1111-4111-8111-111111111111", "${live.id.toUpperCase()}"`), 204);
  assert.equal(await failed('"11111111-1111-4111-8111-111111111111"'), 200);
});
test('going back to the store version is a signed directive', async () => {
  mkdirSync(join(dir, 'updates/releases/9'), { recursive: true });
  writeFileSync(join(dir, 'updates/releases/9/ios.json'), JSON.stringify(release('directive', { type: 'rollBackToEmbedded', parameters: { commitTime: new Date().toISOString() } }, privateKey, 'Back')));
  const text = await (await ask({ ...phone, 'expo-runtime-version': '9' })).text();
  assert.match(text, /name="directive"/);
  assert.match(text, /rollBackToEmbedded/);
});

test('bad requests cannot reach other files', async () => {
  assert.equal((await ask({ ...phone, 'expo-platform': 'web' })).status, 400);
  assert.equal((await ask({ ...phone, 'expo-runtime-version': '../..' })).status, 400);
  for (const name of ['..%2F..%2Fjk.sqlite', 'jk.sqlite', `${'a'.repeat(43)}.png`]) assert.equal((await fetch(`${base}/api/updates/assets/${name}`)).status, 404);
});
