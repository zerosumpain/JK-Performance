import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.mjs';
import { seedCatalogue } from '../catalogue.mjs';
import { openStore } from '../store.mjs';
import { makeWorld } from './helpers.mjs';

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
let w;
before(async () => { w = await makeWorld(); });
after(() => { servers.forEach(s => s.close()); w.close(); });
const home = async headers => { const r = await w.call('GET', '/', { headers }); return { r, html: r.body.toString() }; };
const setPlan = (id, body) => w.ok('PUT', `/api/coach/plans/${id}`, { as: w.coach, body });

const page = async (base, path = '/', headers = {}) => {
  const res = await fetch(base + path, { headers: { accept: 'text/html', ...headers }, redirect: 'manual' });
  return { res, html: await res.text() };
};

test('landing: only our own files, and a policy that allows nothing else', async () => {
  const { base } = await start();
  const { res, html } = await page(base);
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /font-src 'self'/);
  assert.doesNotMatch(csp, /unsafe|https?:|\*/);
  // No script or style is written in the page; the one inline block is the description for search engines, allowed by its hash.
  assert.doesNotMatch(html, /\sstyle="|<style|\son[a-z]+="/i);
  const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(inline.length, 1);
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline[0][1]).digest('base64')}'`), 'the hash in the policy is the hash of the block');
  assert.equal(JSON.parse(inline[0][1])['@context'], 'https://schema.org');
  // Everything the page loads comes from here and is there.
  const files = new Set([...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => m[1]).filter(u => u.startsWith('/site/')));
  for (const [, set] of html.matchAll(/srcset="([^"]+)"/g)) for (const part of set.split(',')) files.add(part.trim().split(' ')[0]);
  assert.ok(files.size > 10);
  for (const f of files) {
    assert.match(f, /^\/site\//);
    assert.equal((await fetch(base + f)).status, 200, f);
  }
  for (const [, css] of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) {
    for (const [, u] of (await (await fetch(base + css)).text()).matchAll(/url\(["']?([^"')]+)/g)) assert.equal((await fetch(new URL(u, base + css))).status, 200, u);
  }
});

test('landing: the ways in are there, and the old addresses still lead somewhere', async () => {
  const { base } = await start();
  const { html } = await page(base);
  assert.match(html, /id="client"/);
  assert.match(html, /href="[^"]*\/desk"[^>]*>(?:<[^>]+>)*Coach sign in/);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`), `#${id} exists`);
  assert.equal(html.match(/<h1/g).length, 1);
  const ios = await page(base, '/ios');
  assert.equal(ios.res.status, 200);
  assert.match(ios.html, /JK Performance for iPhone/);
});

test('landing: says nothing the trainer has not said, and escapes what he has', async () => {
  const { html } = await home();
  assert.doesNotMatch(html, /In their words|Where I coach|instagram|\/site\/photo\//i);
  assert.doesNotMatch(html.replace(/^<!doctype html>|<script[\s\S]*?<\/script>|<[^>]+>/g, ' '), /[—!]/, 'no em dashes and no exclamation marks in the words');
  await setPlan('foundation', { name: '<img src=x> "Co"' });
  const odd = (await home()).html;
  assert.doesNotMatch(odd, /<img src=x>/);
  assert.match(odd, /&lt;img src=x&gt;/);
  await setPlan('foundation', { name: 'Foundation' });
});

test('landing: an unchanged page is not sent twice', async () => {
  const tag = (await home()).r.headers.get('etag');
  assert.ok(tag);
  assert.equal((await home({ 'if-none-match': tag })).r.status, 304);
  await setPlan('foundation', { name: 'Another' });
  assert.equal((await home({ 'if-none-match': tag })).r.status, 200);
});

test('landing: with nothing on sale there is no price list and nothing points at one', async () => {
  assert.match((await home()).html, /id="prices"/);
  for (const p of ['foundation', 'performance', 'elite', 'session']) await setPlan(p, { listed: false });
  const { html } = await home();
  assert.doesNotMatch(html, /id="prices"|#prices|£/);
  assert.match(html, /id="enquire"/);
});

test('landing: the Android button downloads the published APK; an App Store link replaces the holding page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jk-landing-apk-'));
  mkdirSync(join(dir, 'android'));
  writeFileSync(join(dir, 'android', 'jk-performance.apk'), Buffer.alloc(2 * 1048576, 1));
  writeFileSync(join(dir, 'android', 'version.json'), JSON.stringify({ version: '0.1.14', builtAt: '2026-11-24T08:54:11Z' }));
  const { base } = await start({ dataDir: dir, androidDownloadToken: 'download-token-123456', iosAppUrl: 'https://apps.apple.com/app/id1' });
  const { html } = await page(base);
  assert.match(html, /<a[^>]+href="\/android\/download-token-123456\/jk-performance\.apk"[^>]*>(?:<[^>]+>)*Download for Android/);
  assert.match(html, /version 0\.1\.14, 2 MB|version 0\.1\.14, 2\.0 MB/i);
  assert.match(html, /<a[^>]+href="https:\/\/apps\.apple\.com\/app\/id1"[^>]*>(?:<[^>]+>)*Download for iPhone/);
  const apk = await fetch(base + '/android/download-token-123456/jk-performance.apk');
  assert.equal(apk.status, 200);
  assert.equal(apk.headers.get('content-type'), 'application/vnd.android.package-archive');
  const ios = await page(base, '/ios');
  assert.equal(ios.res.status, 302);
  assert.equal(ios.res.headers.get('location'), 'https://apps.apple.com/app/id1');
});

test('landing: a token with no build yet is never shown', async () => {
  const { base } = await start({ androidDownloadToken: 'download-token-123456' });
  const { html } = await page(base);
  assert.doesNotMatch(html, /download-token-123456|Download for Android/);
});

test('a page that is not there: a page for people, JSON for the app', async () => {
  const { base } = await start();
  const { res, html } = await page(base, '/nowhere');
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(html, /name="robots" content="noindex/);
  for (const [path, accept] of [['/nowhere', '*/*'], ['/api/nowhere', 'text/html']]) {
    const r = await fetch(base + path, { headers: { accept } });
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type'), /application\/json/, path);
  }
});

test('search engines get a map, a picture and an icon', async () => {
  const { base } = await start();
  assert.match(await (await fetch(base + '/robots.txt')).text(), /Sitemap: \S+\/sitemap\.xml/);
  assert.match(await (await fetch(base + '/sitemap.xml')).text(), /<loc>[^<]+\/privacy<\/loc>/);
  assert.equal((await fetch(base + '/favicon.ico')).headers.get('content-type'), 'image/x-icon');
  const { html } = await page(base);
  const share = html.match(/property="og:image" content="([^"]+)"/)[1];
  assert.equal((await fetch(base + new URL(share).pathname)).headers.get('content-type'), 'image/jpeg');
});

const words = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const pick = (html, from, to) => { const i = html.indexOf(from); assert.ok(i >= 0, `${from} is on the page`); return words(html.slice(i, html.indexOf(to, i))); };

test('landing: a pack says what it is as well as what the trainer says, at one price wherever it is quoted', async () => {
  const x = await makeWorld();
  await x.ok('POST', '/api/billing/packages', { as: x.coach, body: { name: 'Ten pack', description: 'Great value.', sessions: 10, pricePence: 45000, validDays: 60, bookingKind: 'video', listed: true } });
  await x.ok('POST', '/api/news', { as: x.coach, body: { kind: 'offer', title: 'New year', off: 'percent', value: 1000, appliesTo: 'any', endsOn: '2099-01-31' } });
  const html = (await x.call('GET', '/')).body.toString();
  const pack = pick(html, '<ul class="packs', '</li>');
  assert.match(pack, /£405 .*usually £450 .*Great value\. 10 sessions by video\. Use them within 60 days\./);
  assert.match(pick(html, 'Live by video', '</li>'), /£405 for ten/);
  x.close();
});

test('landing: an offer shows on a plan with no monthly or yearly price', async () => {
  const x = await makeWorld();
  for (const [name, price] of [['Winter Block', { every: 'quarter', pence: 24000 }], ['Twelve weeks', { every: 'once', pence: 36000, lasts: { count: 12, unit: 'week' } }]]) await x.ok('POST', '/api/coach/plans', { as: x.coach, body: { name, detail: 'One goal', prices: [price], features: ['programme'] } });
  await x.ok('POST', '/api/news', { as: x.coach, body: { kind: 'offer', title: 'New year', off: 'percent', value: 1000, appliesTo: 'any', endsOn: '2099-01-31' } });
  const page = (await x.call('GET', '/')).body.toString(), list = pick(page, 'id="prices"', '</section>');
  assert.match(list, /New year: £216 for your first [^.]*, then £240\./);
  assert.match(list, /New year: £324 instead of £360\./);
  x.close();
});

test('landing: it speaks as the coach, in words the standard plans share, and leaves the trainer\'s own alone', async () => {
  const x = await makeWorld();
  const list = async () => pick((await x.call('GET', '/')).body.toString(), 'id="prices"', '</section>');
  assert.doesNotMatch(await list(), /your coach|a coach a message|with JK a month/);
  assert.match(await list(), /Message me .*2 sessions with me a month/);
  await x.ok('PUT', '/api/coach/plans/foundation', { as: x.coach, body: { pitch: 'Ask your coach anything.' } });
  assert.match(await list(), /Ask your coach anything\./);
  x.close();
});

test('landing: says which phones the app is on today, and offers no download that is not there', async () => {
  const none = (await page((await start()).base)).html;
  assert.doesNotMatch(words(none), /For iPhone and Android|runs on iPhone|Get the app|Download it/);
  assert.match(words(none), /Ask me about it/);
  const dir = mkdtempSync(join(tmpdir(), 'jk-landing-one-'));
  mkdirSync(join(dir, 'android'));
  writeFileSync(join(dir, 'android', 'jk-performance.apk'), Buffer.alloc(1000, 1));
  const one = words((await page((await start({ dataDir: dir, androidDownloadToken: 'download-token-123456' })).base)).html);
  assert.match(one, /On Android now, iPhone coming soon/);
  assert.match(one, /Get the app/);
  assert.match(one, /Download it for Android and sign in there\. The iPhone app is on its way\./);
});

test('landing: every address on a page is kept from being hidden by the network in front of it', async () => {
  const x = await makeWorld();
  await x.ok('PUT', '/api/coach/site', { as: x.coach, body: { about: 'Write to me at coach.me@example.org any time.' } });
  await x.ok('PUT', '/api/leads/form', { as: x.coach, body: { slug: 'say-hello', title: 'Say hello', intro: 'Or write to coach.me@example.org.', active: true } });
  for (const path of ['/', '/enquire/say-hello', '/support', '/privacy', '/ios']) {
    const html = (await x.call('GET', path)).body.toString().replace(/<head>[\s\S]*?<\/head>/, '');
    assert.doesNotMatch(html.replace(/<!--email_off-->[\s\S]*?<!--\/email_off-->/g, ''), /[\w.]+@[\w.]+/, path);
  }
  x.close();
});

test('HEAD is GET without the body, for pages and files; the API is as it was', async () => {
  const { base } = await start();
  for (const path of ['/', '/privacy', '/robots.txt']) {
    const res = await fetch(base + path, { method: 'HEAD' });
    assert.equal(res.status, 200, path);
    assert.equal(await res.text(), '');
  }
  assert.equal((await fetch(base + '/nowhere', { method: 'HEAD', headers: { accept: 'text/html' } })).status, 404);
  assert.equal((await fetch(base + '/api/plans', { method: 'HEAD' })).status, 405);
});
