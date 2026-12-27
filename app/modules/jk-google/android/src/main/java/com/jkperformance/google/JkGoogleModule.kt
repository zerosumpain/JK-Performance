package com.jkperformance.google

import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Google's own account sheet (Credential Manager). Carried over from the native app's SignIn.kt. */
class JkGoogleModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("JkGoogle")

    /** The Google ID token for the chosen account, or null if the person backs out. */
    AsyncFunction("signIn") Coroutine { clientId: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      val request = GetCredentialRequest.Builder()
        .addCredentialOption(GetSignInWithGoogleOption.Builder(clientId).build())
        .build()
      val credential = try {
        CredentialManager.create(activity).getCredential(activity, request).credential
      } catch (e: GetCredentialCancellationException) {
        return@Coroutine null
      } catch (e: NoCredentialException) {
        throw CodedException("ERR_GOOGLE", "No Google account is set up on this phone. Add one in Settings, then try again.", e)
      } catch (e: GetCredentialException) {
        throw CodedException("ERR_GOOGLE", "Google couldn't sign you in. Try again.", e)
      }
      if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        throw CodedException("ERR_GOOGLE", "Google couldn't sign you in. Try again.", null)
      }
      return@Coroutine GoogleIdTokenCredential.createFrom(credential.data).idToken
    }
  }
}
