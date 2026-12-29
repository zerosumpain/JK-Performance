import { ApiError, OfflineError } from './errors';

/**
 * Two people can have the same thing open, or one person on a phone and in the studio. Before a save, the thing is read again: if it isn't
 * how it was when it was opened, nothing is saved and it says so.
 */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Changed by someone else, that is: not as it was, and not what this save makes of it (one whose answer got lost, pressed again). */
export const clashes = (was: object, now: object, sent: object) => {
  const [a, b, c] = [was, now, sent] as Record<string, unknown>[];
  return Object.keys(a).some(k => !same(a[k], b[k]) && !(k in c && same(b[k], c[k])));
};
/** Only what is different, so a save never puts back a part nobody touched. */
export const changes = <T extends object>(was: T, now: T) => Object.fromEntries(Object.entries(now).filter(([k, v]) => !same((was as Record<string, unknown>)[k], v))) as Partial<T>;

/** Reads it again and throws, in plain words, when it can't be saved over. `what`: "plan", "post". */
export async function check(what: string, look: () => Promise<object | null | undefined>, was: object, sent: object = {}) {
  const now = await look().catch(e => { if (e instanceof ApiError && e.status === 404) return null; throw e; });
  if (!now) throw new Error(`This ${what} has been deleted since you opened it. Go back to see what is there now.`);
  if (clashes(was, now, sent)) throw new Error(`This ${what} was changed somewhere else since you opened it, so nothing was saved. Go back and open it again to see how it is now.`);
}
/** For something new: with no answer it may be there already, and a second press would make two. */
export const unsure = (where: string) => (e: unknown): never => { throw e instanceof OfflineError ? new Error(`No answer, so it may or may not have gone through. Look at ${where} before you try again.`) : e; };
