package com.johntyler.irontide.online

import android.content.Context
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.johntyler.irontide.BuildConfig
import com.johntyler.irontide.ui.layout.findActivity
import kotlinx.coroutines.CancellationException
import java.security.SecureRandom
import java.util.Base64

data class GoogleSignInResult(val idToken: String, val nonce: String)

/** Signs in with Google via Credential Manager and returns an ID token and nonce for `POST /auth/google`. */
object GoogleSignInHelper {
    suspend fun signIn(context: Context, serverClientId: String): Result<GoogleSignInResult> {
        val activityContext: Context = context.findActivity() ?: context
        val nonceBytes = ByteArray(24).also { SecureRandom().nextBytes(it) }
        val nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(nonceBytes)
        val option = GetSignInWithGoogleOption.Builder(serverClientId)
            .setNonce(nonce)
            .build()
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(option)
            .build()
        return try {
            val cm = CredentialManager.create(activityContext)
            val result = cm.getCredential(activityContext, request)
            val cred = result.credential
            if (cred is CustomCredential && cred.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                val googleCred = GoogleIdTokenCredential.createFrom(cred.data)
                Result.success(GoogleSignInResult(googleCred.idToken, nonce))
            } else {
                Result.failure(IllegalStateException("Unexpected credential type: ${cred.type}"))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: GetCredentialCancellationException) {
            if (BuildConfig.DEBUG) Log.w("IronTideAuth", "GSI cancelled: ${e.message}")
            Result.failure(e)
        } catch (e: GetCredentialException) {
            if (BuildConfig.DEBUG) Log.w("IronTideAuth", "GSI credential error (${e::class.java.simpleName}): ${e.message}")
            Result.failure(e)
        } catch (e: Exception) {
            if (BuildConfig.DEBUG) Log.w("IronTideAuth", "GSI error (${e::class.java.simpleName}): ${e.message}")
            Result.failure(e)
        }
    }
}
