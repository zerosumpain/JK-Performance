import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { raw } from './http.mjs';

/**
 * The public page's own files (server/site/): styles, script, fonts, pictures.
 * Read once at start-up, like the studio's. asset('site.css') gives an address
 * that changes whenever the file does, so browsers may keep each one for good.
 * A stylesheet's own url(font.woff2) gets the same version, so a page that
 * preloads the font and the stylesheet that uses it ask for one file, not two.
 */
const DIR = new URL('./site/', import.meta.url);
const TYPES = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', ico: 'image/x-icon', woff2: 'font/woff2', avif: 'image/avif', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
const NAME = /^[a-z0-9-]+\.([a-z0-9]+)$/;
const FILES = new Map();
const NAMES = (existsSync(DIR) ? readdirSync(DIR) : []).filter(n => TYPES[NAME.exec(n)?.[1]]);
for (const n of NAMES.sort((a, b) => a.endsWith('.css') - b.endsWith('.css'))) { // stylesheets last: they name the others
  let body = readFileSync(new URL(n, DIR));
  if (n.endsWith('.css')) body = Buffer.from(body.toString('utf8').replace(/url\(([a-z0-9-]+\.[a-z0-9]+)\)/g, (all, f) => (FILES.has(f) ? `url(${f}?v=${FILES.get(f).version})` : all)));
  FILES.set(n, { body, type: TYPES[NAME.exec(n)[1]], version: createHash('sha256').update(body).digest('hex').slice(0, 10) });
}

export function asset(name) {
  const f = FILES.get(name);
  if (!f) throw new Error(`No server/site/${name}`);
  return `/site/${name}?v=${f.version}`;
}
export const assetFile = name => FILES.get(name);

function serve(_req, ctx) {
  const f = FILES.get(ctx.params.file);
  if (!f) return raw(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }, 'Not found');
  return raw(200, { 'content-type': f.type, 'content-length': String(f.body.length), 'x-content-type-options': 'nosniff',
    'cache-control': ctx.query.v === f.version ? 'public, max-age=31536000, immutable' : 'public, max-age=300' }, f.body);
}

export const siteAssetRoutes = r => r.add('GET', '/site/:file', serve, { public: true });
