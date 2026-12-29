import { awaited } from '@/lib/links';

/**
 * Every jkperformance:// link comes through here. One that brings someone back from signing in with Apple, or from Stripe's page, is
 * already being waited for (openAuthSessionAsync); without this the router would open a page for it as well, on top of the one waiting.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return awaited(path, initial);
}
