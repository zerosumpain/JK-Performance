import { requireOptionalNativeModule } from 'expo';

const native = requireOptionalNativeModule<{ signIn(clientId: string): Promise<string | null> }>('JkGoogle');
/** Android only. Null when the person backs out. */
export async function googleIdToken(clientId: string): Promise<string | null> {
  if (!native) throw new Error("Google sign-in isn't in this version of the app.");
  return native.signIn(clientId);
}
