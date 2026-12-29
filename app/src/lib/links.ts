/** Is a page of Stripe's open that we are waiting on? Set by lib/pay. */
let paying = false;
export const setPaying = (on: boolean) => { paying = on; };

/** Where a link should take the app: the link itself, or null to stay put because something is already waiting for it. */
export function awaited(path: string, initial: boolean): string | null {
  const to = path.replace(/^[a-z]+:\/*/i, '').replace(/^\/+/, '').split(/[?#/]/)[0];
  // The app was closed meanwhile, so nobody is waiting for the answer and its code can't be used: start as usual.
  if (to === 'auth') return initial ? '/' : null;
  return to === 'billing' && paying && !initial ? null : path;
}
