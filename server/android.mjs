import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { exchangeAppleCode } from './apple.mjs';
import { codeMatches, upsertIdentityUser, verifyAppleToken, verifyGoogleToken } from './auth.mjs';
import { finishSignIn } from './second.mjs';
import { fail, raw } from './http.mjs';
import { plainPage } from './pages.mjs';
import { csp, esc, shortPage } from './sitekit.mjs';
import { hash, nowIso } from './store.mjs';

/**
 * What the Android app needs that the iPhone app doesn't:
 * - Sign in with Google (Credential Manager hands the app a Google ID token);
 * - Sign in with Apple on the web: a Custom Tab opens Apple's page, Apple posts
 *   back here, and the server hands the app a one-time code through the
 *   jkperformance:// link, which the app swaps for a session;
 * - a private download page for the APK while there's no Play Store listing.
 */

const APP_SCHEME = 'jkperformance://auth';
const HANDOFF_SECONDS = 120;
const STATE = /^[A-Za-z0-9_-]{16,128}$/;
const callbackUrl = config => `${new URL(config.publicUrl).origin}/api/auth/apple/callback`;

async function signInGoogle(_req, ctx) {
  if (!ctx.config.googleClientIds.length) fail(503, 'Google sign-in is not set up on this server');
  const claims = await verifyGoogleToken(ctx.body.idToken, ctx.config.googleClientIds, { fetchImpl: ctx.config.fetchImpl });
  const fullName = { givenName: claims.given_name ?? ctx.body.fullName?.givenName, familyName: claims.family_name ?? ctx.body.fullName?.familyName };
  const user = upsertIdentityUser(ctx.db, ctx.config, 'google', claims, fullName);
  return finishSignIn(ctx, user);
}

/** Step 1: the app opens this in a Custom Tab with a random `state`; we send the browser to Apple. */
function appleWebStart(_req, ctx) {
  if (!ctx.config.appleServicesId) fail(503, 'Sign in with Apple on Android is not set up on this server');
  const state = String(ctx.query.state ?? '');
  if (!STATE.test(state)) fail(400, 'state is required');
  const url = new URL('https://appleid.apple.com/auth/authorize');
  url.search = new URLSearchParams({
    client_id: ctx.config.appleServicesId, redirect_uri: callbackUrl(ctx.config),
    response_type: 'code id_token', response_mode: 'form_post', scope: 'name email', state,
  }).toString();
  return raw(302, { location: url.toString(), 'cache-control': 'no-store' }, '');
}

/** A page that hands the browser back to the app (a plain redirect to a custom scheme is sometimes blocked). */
function backToApp(params) {
  const link = `${APP_SCHEME}?${new URLSearchParams(params)}`;
  return plainPage(200, params.error ? 'Sign in again' : 'Signed in', `<h1>${params.error ? 'That didn’t work.' : 'Signed in.'}</h1><p>${params.error ? esc(params.error) : 'Returning to the app…'}</p><p><a class="btn btn-steel lit" href="${esc(link)}"><span>Open JK Performance</span></a></p>`,
    { script: `location.replace(${JSON.stringify(link)})` });
}

/**
 * The coach web app (/desk) uses the same Apple flow with a state starting
 * "web-": Apple's answer goes back to /desk instead of the Android app, and
 * only coaches get through (the web never creates a client account).
 */
export const WEB_STATE_PREFIX = 'web-';
const COACH_ONLY = 'The JK Performance website is for coaches. Clients sign in in the iPhone or Android app.';
function backToWeb(params) {
  const location = `/desk#${new URLSearchParams(params)}`;
  return raw(303, { location, 'cache-control': 'no-store' }, '');
}

/** Step 2: Apple form-posts the identity token here; the app gets a two-minute, single-use code. */
async function appleWebCallback(_req, ctx) {
  const form = new URLSearchParams(ctx.rawBody?.toString('utf8') ?? '');
  const state = form.get('state') ?? '';
  if (!STATE.test(state)) fail(400, 'state is missing');
  const web = state.startsWith(WEB_STATE_PREFIX);
  const back = web ? backToWeb : backToApp;
  if (form.get('error')) return back({ state, error: form.get('error') === 'user_cancelled_authorize' ? 'Sign-in cancelled' : 'Apple could not sign you in' });
  let claims;
  try {
    claims = await verifyAppleToken(form.get('id_token'), [ctx.config.appleServicesId], { fetchImpl: ctx.config.fetchImpl });
  } catch (e) {
    return back({ state, error: e.message });
  }
  // Apple sends the name only on the very first sign-in, as JSON in `user`.
  let name = null;
  try { const u = JSON.parse(form.get('user') ?? 'null'); name = u?.name ? { givenName: u.name.firstName, familyName: u.name.lastName } : null; } catch { /* no name */ }
  const user = upsertIdentityUser(ctx.db, ctx.config, 'apple', claims, name, { createClients: !web });
  if (web && user?.role !== 'coach') return back({ state, error: COACH_ONLY });
  const refresh = await exchangeAppleCode(ctx.config, form.get('code'), { clientId: ctx.config.appleServicesId, redirectUri: callbackUrl(ctx.config) });
  if (refresh) ctx.db.prepare('UPDATE users SET apple_refresh=?, apple_refresh_client=? WHERE id=?').run(refresh, ctx.config.appleServicesId, user.id);
  const code = randomBytes(24).toString('base64url');
  ctx.db.prepare('DELETE FROM auth_handoffs WHERE expires_at<?').run(Date.now());
  ctx.db.prepare('INSERT INTO auth_handoffs (hash, user_id, expires_at, created_at) VALUES (?,?,?,?)').run(hash(code), user.id, Date.now() + HANDOFF_SECONDS * 1000, nowIso());
  return back({ state, code });
}

/** Step 3: the app (or /desk, with `web: true`) swaps the one-time code for a session. */
function appleWebFinish(_req, ctx) {
  const row = ctx.db.prepare('SELECT * FROM auth_handoffs WHERE hash=?').get(hash(String(ctx.body.code ?? '')));
  if (!row || row.expires_at < Date.now()) fail(401, 'That sign-in has expired. Try again.');
  ctx.db.prepare('DELETE FROM auth_handoffs WHERE hash=?').run(row.hash);
  const user = ctx.db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id);
  const web = ctx.body.web === true;
  if (web && user.role !== 'coach') fail(403, COACH_ONLY);
  return finishSignIn(ctx, user, web ? 'web' : 'app');
}

/** The coach web app's Google button: an ID token from Google Identity Services. Coaches only. */
async function signInGoogleWeb(_req, ctx) {
  if (!ctx.config.googleClientIds.length) fail(503, 'Google sign-in is not set up on this server');
  const claims = await verifyGoogleToken(ctx.body.idToken, ctx.config.googleClientIds, { fetchImpl: ctx.config.fetchImpl });
  const fullName = { givenName: claims.given_name, familyName: claims.family_name };
  const user = upsertIdentityUser(ctx.db, ctx.config, 'google', claims, fullName, { createClients: false });
  if (user?.role !== 'coach') fail(403, COACH_ONLY);
  return finishSignIn(ctx, user, 'web');
}

/** The web app's demo code: DEMO_COACH_CODE gives a web session as the demo coach. */
let webCodeFailures = [];
function signInCodeWeb(_req, ctx) {
  const now = Date.now();
  webCodeFailures = webCodeFailures.filter(t => now - t < 10 * 60_000);
  if (webCodeFailures.length >= 30) fail(429, 'Too many tries. Wait a few minutes.');
  const code = String(ctx.body.code ?? '').trim();
  if (codeMatches(code, ctx.config.demoCode)) fail(403, COACH_ONLY);
  if (!codeMatches(code, ctx.config.demoCoachCode)) {
    webCodeFailures.push(now);
    fail(401, 'That code is not valid');
  }
  const user = ctx.db.prepare("SELECT * FROM users WHERE apple_sub='demo-coach'").get();
  if (!user) fail(503, 'The demo account is not set up');
  return finishSignIn(ctx, user, 'web');
}

/** Which sign-in buttons the web app shows. */
const webConfig = (_req, ctx) => ({
  google: ctx.config.googleClientIds.length > 0, googleClientId: ctx.config.googleClientIds[0] ?? null,
  apple: !!ctx.config.appleServicesId, demo: !!ctx.config.demoCoachCode,
});

/** Which sign-in buttons the Android app should show. */
const androidConfig = (_req, ctx) => ({ google: ctx.config.googleClientIds.length > 0, googleClientId: ctx.config.googleClientIds[0] ?? null, apple: !!ctx.config.appleServicesId });

// MARK: - APK download (private link while testing)

const apkDir = config => join(config.dataDir, 'android');
export function apkInfo(config) {
  const file = join(apkDir(config), 'jk-performance.apk');
  if (!existsSync(file)) return null;
  let meta = {};
  try { meta = JSON.parse(readFileSync(join(apkDir(config), 'version.json'), 'utf8')); } catch { /* optional */ }
  const st = statSync(file);
  return { file, bytes: st.size, builtAt: meta.builtAt ?? st.mtime.toISOString(), version: meta.version ?? null, commit: meta.commit ?? null };
}

function checkToken(ctx) {
  if (!ctx.config.androidDownloadToken || ctx.params.token !== ctx.config.androidDownloadToken) fail(404, 'Not found');
}

function downloadPage(_req, ctx) {
  checkToken(ctx);
  const info = apkInfo(ctx.config);
  const built = info ? new Date(info.builtAt).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' }) : null;
  const body = `<h1>JK Performance for Android</h1>
${info ? `<p><a class="btn btn-steel lit" href="/android/${esc(ctx.params.token)}/jk-performance.apk" rel="nofollow" download><span>Download the app</span></a></p>
<p class="meta">Version ${esc(info.version ?? '')}, built ${esc(built)}, ${(info.bytes / 1048576).toFixed(1)} MB</p>
<div class="parts"><section class="part"><h2>How to install it</h2><div><ol><li>Tap Download the app, then open the file.</li><li>If Android asks, allow your browser to install unknown apps.</li><li>Open JK Performance and sign in.</li></ol></div></section>
<section class="part"><h2>Updating</h2><div><p>Installing a newer version over the top keeps you signed in.</p></div></section></div>` : '<p>No build yet. Check back soon.</p>'}`;
  return raw(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'content-security-policy': csp() }, shortPage({ title: 'Android', body }));
}

function downloadApk(_req, ctx) {
  checkToken(ctx);
  const info = apkInfo(ctx.config);
  if (!info) fail(404, 'No build yet');
  return raw(200, {
    'content-type': 'application/vnd.android.package-archive',
    'content-disposition': 'attachment; filename="jk-performance.apk"',
    'cache-control': 'no-store', 'x-robots-tag': 'noindex',
  }, readFileSync(info.file));
}

export function androidRoutes(r) {
  r.add('POST', '/api/auth/google', signInGoogle, { public: true });
  r.add('GET', '/api/auth/apple/web', appleWebStart, { public: true });
  r.add('POST', '/api/auth/apple/callback', appleWebCallback, { public: true, rawBody: 16 * 1024 });
  r.add('POST', '/api/auth/apple/finish', appleWebFinish, { public: true });
  r.add('GET', '/api/android/config', androidConfig, { public: true });
  r.add('GET', '/api/auth/web/config', webConfig, { public: true });
  r.add('POST', '/api/auth/web/google', signInGoogleWeb, { public: true });
  r.add('POST', '/api/auth/web/code', signInCodeWeb, { public: true });
  r.add('GET', '/android/:token', downloadPage, { public: true });
  r.add('GET', '/android/:token/jk-performance.apk', downloadApk, { public: true });
}
