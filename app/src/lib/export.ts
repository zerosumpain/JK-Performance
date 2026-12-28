import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { get } from './api';

/** Everything JK's server holds about this person, as a file they can save or send. The copy on the phone goes once the sheet closes. */
export async function exportMine() {
  const data = await get<unknown>('/api/me/export');
  const f = new File(Paths.cache, `jk-performance-export-${new Date().toISOString().slice(0, 10)}.json`);
  if (f.exists) f.delete();
  f.create();
  try {
    f.write(JSON.stringify(data, null, 2));
    await Sharing.shareAsync(f.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle: 'Your data' });
  } finally { if (f.exists) f.delete(); }
}
