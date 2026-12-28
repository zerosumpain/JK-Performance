import { get } from './api';
/** The browser preview only: an ordinary download. */
export async function exportMine() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(await get<unknown>('/api/me/export'), null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: 'jk-performance-export.json' }).click();
  URL.revokeObjectURL(url);
}
