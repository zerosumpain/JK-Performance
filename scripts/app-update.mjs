#!/usr/bin/env node
/**
 * Push a new version of the phone app without the stores.
 *
 *   node scripts/app-update.mjs publish  --dest <dir|host:dir> --url <server> -m "What changed"
 *   node scripts/app-update.mjs revert   --dest …              go back to the update before this one
 *   node scripts/app-update.mjs embedded --dest …              go back to the version from the store
 *   node scripts/app-update.mjs status   --dest …
 *
 * --dest is the server's updates folder (<DATA_DIR>/updates), local or over ssh.
 * --key defaults to ~/jk-updates-signing/private-key.pem. It must never leave
 * this machine: the app trusts whatever it signs (app/certs/certificate.pem).
 * --only ios|android limits it to one platform.
 *
 * Only JavaScript, images and fonts can change this way. When native code
 * changes, raise runtimeVersion in app/app.config.ts and send a store build.
 */
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, randomUUID, sign, verify, X509Certificate } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', ttf: 'font/ttf', otf: 'font/otf', json: 'application/json' };

export const assetHash = bytes => createHash('sha256').update(bytes).digest('base64url');
export function signature(body, key, keyid = 'main') {
  return `sig="${sign('RSA-SHA256', Buffer.from(body, 'utf8'), key).toString('base64')}", keyid="${keyid}", alg="rsa-v1_5-sha256"`;
}
/** A release file as server/updates.mjs serves it. */
export function release(kind, content, key, message, at = new Date()) {
  const body = JSON.stringify(content);
  return { kind, id: content.id ?? randomUUID(), createdAt: at.toISOString(), message, body, signature: signature(body, key) };
}
/** Expo's export folder → the manifest for one platform, and the files it names. */
export function buildManifest({ out, platform, meta, runtimeVersion, baseUrl, expoClient, at = new Date() }) {
  const files = [];
  const entry = (path, ext, contentType) => {
    const bytes = readFileSync(join(out, path));
    const hash = assetHash(bytes);
    const name = `${hash}.${ext}`;
    files.push({ name, from: join(out, path) });
    return { hash, key: createHash('md5').update(bytes).digest('hex'), contentType, url: `${baseUrl}/api/updates/assets/${name}` };
  };
  const m = meta.fileMetadata[platform];
  const launchAsset = entry(m.bundle, 'bundle', 'application/javascript');
  const assets = m.assets.map(a => ({ ...entry(a.path, a.ext, TYPES[a.ext] ?? 'application/octet-stream'), fileExtension: `.${a.ext}` }));
  return { manifest: { id: randomUUID(), createdAt: at.toISOString(), runtimeVersion, launchAsset, assets, metadata: {}, extra: { expoClient } }, files };
}

// MARK: - The server's folder, here or over ssh

function remote(dest) {
  const m = /^([A-Za-z0-9_.-]+):(\/[A-Za-z0-9_./-]+)$/.exec(dest);
  if (!m) return {
    read: path => (existsSync(join(dest, path)) ? readFileSync(join(dest, path), 'utf8') : null),
    list: path => (existsSync(join(dest, path)) ? readdirSync(join(dest, path)) : []),
    put: staged => {
      for (const part of ['assets', 'history', 'releases']) {
        const from = join(staged, part);
        if (!existsSync(from)) continue;
        for (const rel of readdirSync(from, { recursive: true, withFileTypes: true }).filter(e => e.isFile())) {
          const src = join(rel.parentPath, rel.name), to = join(dest, src.slice(staged.length + 1));
          mkdirSync(dirname(to), { recursive: true });
          cpSync(src, `${to}.new`); renameSync(`${to}.new`, to);
        }
      }
    },
  };
  const [, host, dir] = m;
  const ssh = (cmd, opts = {}) => execFileSync('ssh', [host, cmd], { encoding: 'utf8', maxBuffer: 1 << 26, ...opts });
  return {
    read: path => ssh(`cat '${dir}/${path}' 2>/dev/null || true`) || null,
    list: path => ssh(`ls '${dir}/${path}' 2>/dev/null || true`).split('\n').filter(Boolean),
    // Files first; the release that names them is last, and rsync renames each into place.
    put: staged => {
      ssh(`mkdir -p '${dir}'`);
      for (const part of ['assets', 'history', 'releases']) {
        if (existsSync(join(staged, part))) execFileSync('rsync', ['-r', '--chmod=D755,F644', join(staged, part), `${host}:${dir}/`], { stdio: 'inherit' });
      }
    },
  };
}

function loadKey(path) {
  const key = createPrivateKey(readFileSync(path));
  const cert = new X509Certificate(readFileSync(join(root, 'app/certs/certificate.pem')));
  const probe = Buffer.from('jk');
  if (!verify('RSA-SHA256', probe, cert.publicKey, sign('RSA-SHA256', probe, key))) throw new Error('That key does not match app/certs/certificate.pem: phones would refuse the update');
  return key;
}

function expoConfig(env) {
  return JSON.parse(execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { cwd: join(root, 'app'), encoding: 'utf8', env }));
}

function main() {
  const { positionals: [command], values: v } = parseArgs({
    allowPositionals: true,
    options: { dest: { type: 'string' }, url: { type: 'string' }, key: { type: 'string', default: join(homedir(), 'jk-updates-signing/private-key.pem') }, message: { type: 'string', short: 'm' }, only: { type: 'string' } },
  });
  if (!['publish', 'revert', 'embedded', 'status'].includes(command) || !v.dest) { console.error('Usage: app-update.mjs publish|revert|embedded|status --dest <dir|host:dir> [--url <server>] [-m "…"]'); process.exit(2); }
  const platforms = v.only ? [v.only] : ['ios', 'android'];
  const store = remote(v.dest);
  const env = { ...process.env, ...(v.url ? { JK_API_URL: v.url } : {}) };
  const config = expoConfig(env);
  const rv = config.runtimeVersion;
  if (typeof rv !== 'string') throw new Error('runtimeVersion must be a plain string in app.config.ts');
  const live = p => JSON.parse(store.read(`releases/${rv}/${p}.json`) ?? 'null');

  if (command === 'status') {
    for (const p of platforms) { const r = live(p); console.log(`${p} (runtime ${rv}): ${r ? `${r.kind} ${r.id} · ${r.createdAt} · ${r.message ?? ''}` : 'store version only'}`); }
    return;
  }

  const key = loadKey(v.key);
  const staged = mkdtempSync(join(tmpdir(), 'jk-update-'));
  const at = new Date();
  const stage = (p, r) => {
    for (const path of [`history/${rv}/${p}/${r.createdAt.replace(/[:.]/g, '-')}.json`, `releases/${rv}/${p}.json`]) {
      mkdirSync(dirname(join(staged, path)), { recursive: true });
      writeFileSync(join(staged, path), JSON.stringify(r));
    }
    console.log(`${p}: ${r.kind} ${r.id} ${r.message ?? ''}`);
  };
  try {
    if (command === 'publish') {
      if (!v.url || !v.message) throw new Error('publish needs --url and -m');
      const out = join(staged, 'export');
      // Every phone gets this within a day, so it has to pass the same checks as a build.
      for (const check of ['typecheck', 'test']) execFileSync('npm', ['run', '--silent', check], { cwd: join(root, 'app'), stdio: ['ignore', 'ignore', 'inherit'] });
      execFileSync('npx', ['expo', 'export', '--clear', '--output-dir', out, ...platforms.flatMap(p => ['--platform', p])], { cwd: join(root, 'app'), stdio: 'inherit', env });
      const meta = JSON.parse(readFileSync(join(out, 'metadata.json'), 'utf8'));
      mkdirSync(join(staged, 'assets'));
      for (const p of platforms) {
        const { manifest, files } = buildManifest({ out, platform: p, meta, runtimeVersion: rv, baseUrl: v.url.replace(/\/$/, ''), expoClient: config, at });
        for (const f of files) cpSync(f.from, join(staged, 'assets', f.name));
        stage(p, release('manifest', manifest, key, v.message, at));
      }
      rmSync(out, { recursive: true });
    } else if (command === 'embedded') {
      for (const p of platforms) stage(p, release('directive', { type: 'rollBackToEmbedded', parameters: { commitTime: at.toISOString() } }, key, v.message ?? 'Back to the store version', at));
    } else {
      let went = 0;
      for (const p of platforms) {
        const now = live(p);
        const older = store.list(`history/${rv}/${p}`).sort().reverse()
          .map(f => JSON.parse(store.read(`history/${rv}/${p}/${f}`)))
          .find(r => r.kind === 'manifest' && r.createdAt < (now?.revertedTo ?? now?.createdAt ?? ''));
        // One platform with no history mustn't stop the other going back.
        if (!older) { console.warn(`${p}: LEFT AS IT IS, nothing older to go back to. Use "embedded" for the store version.`); continue; }
        went++;
        // Phones take the newest, so the old files go out again under a new id and time.
        const manifest = { ...JSON.parse(older.body), id: randomUUID(), createdAt: at.toISOString() };
        stage(p, { ...release('manifest', manifest, key, `Back to: ${older.message}`, at), revertedTo: older.createdAt });
      }
      if (!went) throw new Error('Nothing was changed.');
    }
    store.put(staged);
  } finally { rmSync(staged, { recursive: true, force: true }); }
  console.log(`Published to ${v.dest}. Phones pick it up the next time the app opens.`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
