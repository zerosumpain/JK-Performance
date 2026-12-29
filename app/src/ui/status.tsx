import { outbox, useOutboxError, useStillWaiting } from '@/lib/outbox';
import { useMe } from '@/lib/session';
import { restart, useUpdateReady } from '@/lib/updates';
import { Note } from './kit';

/** Quiet lines at the top of a screen, only when there is something to say. */
export function Status({ offline = false, updates = true }: { offline?: boolean; updates?: boolean }) {
  const waiting = useStillWaiting(), refused = useOutboxError(), ready = useUpdateReady(), coach = useMe()?.role === 'coach';
  if (refused) return <Note icon="offline" action="OK" onPress={() => outbox.clearError()}>{refused}</Note>;
  if (waiting) return <Note icon="update">{`${waiting === 1 ? '1 change is' : `${waiting} changes are`} saved on this phone and will send when you're back online.`}</Note>;
  if (offline) return <Note icon="offline">{coach ? 'No signal. This is how it was when you last looked.' : "No signal, but you can still log workouts and tick habits. They'll send when you're back online."}</Note>;
  if (updates && ready) return <Note icon="update" action="Restart" onPress={() => { void restart(); }}>A new version is ready.</Note>;
  return null;
}
