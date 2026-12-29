import { router } from 'expo-router';
import { useMe } from '@/lib/session';
import { Empty, Head, Page } from '@/ui/kit';

/** A link to something that isn't there, or isn't theirs to see. */
export default function NotFound() {
  const me = useMe();
  return <Page><Head /><Empty title="That page isn't here" action="Go to the start" onPress={() => router.replace(!me ? '/' : me.role === 'coach' ? '/day' : '/today')}>The link may be an old one.</Empty></Page>;
}
