import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';

/** Small files on the phone. Names are fixed strings from this app, never from a person. */
const dir = () => { const d = new Directory(Paths.document, 'jk'); if (!d.exists) d.create({ intermediates: true }); return d; };

export function readFile(name: string): string | null {
  try { const f = new File(dir(), name); return f.exists ? f.textSync() : null; } catch { return null; }
}
export function writeFile(name: string, text: string) {
  const f = new File(dir(), name);
  if (!f.exists) f.create();
  f.write(text);
}
export function removeFile(name: string) { try { const f = new File(dir(), name); if (f.exists) f.delete(); } catch { /* gone already */ } }

/** The session token: Keychain on iPhone, Keystore-encrypted on Android. */
const opts = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
export const secretGet = (key: string) => SecureStore.getItemAsync(key, opts).catch(() => null);
export const secretSet = (key: string, value: string | null) => (value === null ? SecureStore.deleteItemAsync(key, opts) : SecureStore.setItemAsync(key, value, opts));
