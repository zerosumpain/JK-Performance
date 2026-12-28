import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Small secrets kept encrypted in the database (AES-256-GCM), so a copy of the
 * database alone gives none away. The key is a file beside it, made on first use.
 */
const keys = new Map(); // file -> key
function keyFor(config) {
  if (!config?.dataDir) throw new Error('No data directory for the sign-in key');
  const dir = join(config.dataDir, 'secrets'), file = join(dir, 'sign-in.key');
  if (keys.has(file)) return keys.get(file);
  let key;
  try { key = readFileSync(file); } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { writeFileSync(file, randomBytes(32), { mode: 0o600, flag: 'wx' }); } catch (w) { if (w.code !== 'EEXIST') throw w; }
    key = readFileSync(file);
  }
  if (key.length !== 32) throw new Error('The sign-in key file is damaged');
  keys.set(file, key);
  return key;
}

export function seal(config, bytes) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyFor(config), iv);
  const body = Buffer.concat([c.update(bytes), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function unseal(config, text) {
  const b = Buffer.from(text, 'base64'), d = createDecipheriv('aes-256-gcm', keyFor(config), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
