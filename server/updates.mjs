import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fail, raw } from './http.mjs';

/**
 * Over-the-air updates for the phone app (Expo Updates protocol 1,
 * docs.expo.dev/technical-specs/expo-updates-1). The app asks on launch and
 * gets the newest JavaScript for its platform and runtime version.
 *
 * This server only hands files over. Releases are built and SIGNED elsewhere
 * (scripts/app-update.mjs); the app checks the signature against the
 * certificate built into it, so a stolen server can't push code to phones.
 *
 *   <DATA_DIR>/updates/releases/<runtimeVersion>/<platform>.json   the live release
 *   <DATA_DIR>/updates/assets/<sha256, base64url>.<ext>            files, named by content
 */
const PLATFORMS = ['ios', 'android'];
const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ASSET = /^[A-Za-z0-9_-]{43}\.[a-z0-9]{1,8}$/;
const TYPES = {
  '.bundle': 'application/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.otf': 'font/otf', '.json': 'application/json',
};
const HEAD = { 'expo-protocol-version': '1', 'expo-sfv-version': '0', 'cache-control': 'private, max-age=0' };

const dir = config => join(config.dataDir, 'updates');

/** {kind:'manifest'|'directive', id, body, signature} for a platform, or null. `body` is the signed text, byte for byte. */
export function liveRelease(config, runtimeVersion, platform) {
  const file = join(dir(config), 'releases', runtimeVersion, `${platform}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function manifest(req, ctx) {
  const platform = String(req.headers['expo-platform'] ?? ctx.query.platform ?? '');
  const runtimeVersion = String(req.headers['expo-runtime-version'] ?? ctx.query.runtimeVersion ?? '');
  if (!PLATFORMS.includes(platform)) fail(400, 'expo-platform must be ios or android');
  if (!RUNTIME.test(runtimeVersion)) fail(400, 'expo-runtime-version is required');
  const release = liveRelease(ctx.config, runtimeVersion, platform);
  // 204 = nothing newer (protocol 1). Also when the phone already runs this release, or it
  // crashed there: the phone has gone back to its last good one, so don't hand it the bad one again.
  const has = name => String(req.headers[name] ?? '').toLowerCase().includes(release.id);
  if (!release || (release.kind === 'manifest' && (has('expo-current-update-id') || has('expo-recent-failed-update-ids')))) return raw(204, HEAD, '');
  const boundary = `jk-${release.id}`;
  const body = [
    `--${boundary}`,
    `content-disposition: form-data; name="${release.kind}"`,
    'content-type: application/json; charset=utf-8',
    `expo-signature: ${release.signature}`,
    '',
    release.body,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return raw(200, { ...HEAD, 'content-type': `multipart/mixed; boundary=${boundary}` }, body);
}

function asset(_req, ctx) {
  if (!ASSET.test(ctx.params.name)) fail(404, 'Not found');
  const file = join(dir(ctx.config), 'assets', ctx.params.name);
  if (!existsSync(file)) fail(404, 'Not found');
  return raw(200, {
    'content-type': TYPES[extname(ctx.params.name)] ?? 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff',
  }, readFileSync(file));
}

export function updateRoutes(r) {
  r.add('GET', '/api/updates/manifest', manifest, { public: true });
  r.add('GET', '/api/updates/assets/:name', asset, { public: true });
}
