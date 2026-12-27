#!/usr/bin/env node
/**
 * Over-the-air updates only carry JavaScript. If native code changed but
 * runtimeVersion didn't, an update would reach store builds that can't run it.
 * This compares a fingerprint of the native side with the one saved for the
 * current runtimeVersion.
 *   npm run check:native             fail if native code changed without a new runtimeVersion
 *   npm run check:native -- --save   after raising runtimeVersion in app.config.ts
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createProjectHashAsync, SourceSkips } from '@expo/fingerprint';

const FILE = 'native-fingerprint.json';
// The same settings everywhere, so a build number or test server never counts as a native change.
const fixed = { JK_API_URL: 'https://jk.strangeramblings.com', JK_BUILD_NUMBER: '1', GOOGLE_SERVICES_FILE: '/none', APPLE_TEAM_ID: '', PROFILE_UUID: '' };
Object.assign(process.env, fixed);
const { runtimeVersion } = JSON.parse(execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { encoding: 'utf8' }));
const now = {};
for (const platform of ['ios', 'android']) now[platform] = await createProjectHashAsync('.', { platforms: [platform], sourceSkips: SourceSkips.PackageJsonScriptsAll | SourceSkips.GitIgnore, ignorePaths: ['modules/*/android/build/**', 'modules/*/ios/build/**', 'android/**', 'ios/**', 'google-services.json', 'dist*/**'] });
let saved = {};
try { saved = JSON.parse(readFileSync(FILE, 'utf8')); } catch { /* first time */ }
if (process.argv.includes('--save')) {
  writeFileSync(FILE, `${JSON.stringify({ runtimeVersion, ...now }, null, 2)}\n`);
  console.log(`Saved the native fingerprint for runtime ${runtimeVersion}.`);
} else {
  const changed = ['ios', 'android'].filter(p => saved[p] !== now[p]);
  if (saved.runtimeVersion === runtimeVersion && !changed.length) console.log(`Native code matches runtime ${runtimeVersion}.`);
  else {
    console.error(`Native code changed (${changed.join(', ') || 'runtimeVersion'}). Raise runtimeVersion in app.config.ts, run "npm run check:native -- --save", and send a store build.`);
    process.exit(1);
  }
}
