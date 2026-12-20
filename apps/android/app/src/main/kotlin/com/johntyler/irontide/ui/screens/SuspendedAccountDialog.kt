package com.johntyler.irontide.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.jsonObj
import com.johntyler.irontide.online.GoogleSignInHelper
import com.johntyler.irontide.online.OnlineService
import com.johntyler.irontide.online.ServerApiException
import com.johntyler.irontide.online.SuspendedMethod
import com.johntyler.irontide.ui.game.GameDialog
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

object SuspendedCopy {
    const val TITLE = "Account suspended"
    const val SUPPORT_EMAIL = "support@irontide1942.com"
    const val BODY = "This account has been suspended for breaking the Iron Tide community rules. To ask about it, email support@irontide1942.com."
    const val DELETE_BUTTON = "Delete my account"
    const val BACK = "Back to sign-in"
    const val EXPLAIN_TITLE = "Deleting your account"
    const val DELETED_HEADING = "What is deleted"
    val DELETED = listOf(
        "Your account, name, handle, avatar and email address",
        "Your sign-ins and push tokens",
        "Your friends, invitations and blocks",
        "Your record of wars",
    )
    const val KEPT_HEADING = "What we keep"
    val KEPT = listOf(
        "The suspension record, to enforce the suspension: its category, its dates and one-way hashes of your sign-in ids",
        "Your chat messages in past games, shown under your power",
        "Game results",
        "Chat reports about messages, without the link to your account",
        "Gameplay data, under its random id",
        "Backups, for up to 89 days until they expire",
    )
    const val FINALITY = "Deletion happens straight away and can't be undone."
    const val NOT_LIFTED = "Deleting your account doesn't lift the suspension: the same Apple ID, Google account or email address still can't sign in."
    const val CONTINUE = "Continue"
    const val CANCEL = "Cancel"
    const val CONFIRM_TITLE = "Delete permanently?"
    const val CONFIRM_GOOGLE = "Type DELETE, then confirm it's you with Google."
    const val CONFIRM_EMAIL = "Type DELETE, then we'll email a code to confirm it's you."
    const val TYPE_LABEL = "Type DELETE to confirm"
    const val DELETE_PERMANENTLY = "Delete permanently"
    const val SEND_CODE = "Email me a code"
    fun codeSent(email: String) = "We emailed a 6-digit code to $email. It works for 10 minutes."
    const val CODE_LABEL = "6-digit code"
    const val DONE_TITLE = "Your account was deleted"
    const val DONE_BODY = "Your account and its data were deleted as described. The suspension still applies."
    const val DONE = "Done"
    const val RETRY = "Try again"
    const val WORKING = "Deleting your account…"
    const val CHECK_STATUS = "Check status"
    const val UNKNOWN_TITLE = "We couldn't confirm whether your account was deleted"
    const val UNKNOWN_BODY = "The request may have gone through before the connection dropped. Check status to find out; you'll confirm it's you again first."
    const val STATUS_TITLE = "Check whether your account was deleted"
    const val STATUS_GOOGLE = "Confirm it's you with Google to check."
    const val STATUS_EMAIL = "We'll email a code to confirm it's you, then check."
    const val NOT_DELETED = "Your account was not deleted. You can try again."
    const val NO_RECORD = "We don't have an account for that sign-in. If you deleted it before, it has been deleted."
    const val CONFIRM_WORD = "DELETE"
}

data class SuspendedFailure(val message: String, val retry: Boolean)

sealed interface SuspendedStep {
    data object Notice : SuspendedStep
    data object Explain : SuspendedStep
    data object Confirm : SuspendedStep
    data object Working : SuspendedStep
    data object Deleted : SuspendedStep
    data class Failed(val failure: SuspendedFailure) : SuspendedStep
    data object Unknown : SuspendedStep
    data object Status : SuspendedStep
}

/**
 * State machine for suspended-account self-deletion (`POST /auth/delete-suspended` + `/status`).
 * Separated from UI so all transitions and error paths are unit-tested on the JVM.
 */
class SuspendedDeletionFlow(
    val method: SuspendedMethod,
    private val proveGoogle: suspend () -> Pair<String, String>,
    private val startEmail: suspend (String) -> Unit,
    private val sendDelete: suspend (JsonObject) -> Unit,
    private val checkStatus: suspend (JsonObject) -> String,
    private val clearSession: () -> Unit,
) {
    var step by mutableStateOf<SuspendedStep>(SuspendedStep.Notice)
        private set
    var typed by mutableStateOf("")
    var code by mutableStateOf("")
    var codeSent by mutableStateOf(false)
        private set
    var proofError by mutableStateOf<String?>(null)
        private set

    val typedOk: Boolean get() = typed.trim() == SuspendedCopy.CONFIRM_WORD
    val checking: Boolean get() = step == SuspendedStep.Status
    val canDelete: Boolean
        get() {
            if (step != SuspendedStep.Status && !(typedOk && step == SuspendedStep.Confirm)) return false
            return if (method is SuspendedMethod.Email) codeSent && code.trim().length == 6 else true
        }

    fun askToDelete() {
        if (step == SuspendedStep.Notice) step = SuspendedStep.Explain
    }

    fun proceed() {
        if (step == SuspendedStep.Explain) step = SuspendedStep.Confirm
    }

    fun cancel() {
        when (step) {
            SuspendedStep.Explain -> step = SuspendedStep.Notice
            SuspendedStep.Confirm -> { step = SuspendedStep.Explain; resetProof() }
            is SuspendedStep.Failed -> { step = SuspendedStep.Notice; resetProof() }
            SuspendedStep.Status -> { step = SuspendedStep.Unknown; resetProof() }
            SuspendedStep.Unknown -> step = SuspendedStep.Notice
            else -> Unit
        }
    }

    fun retry() {
        val f = (step as? SuspendedStep.Failed)?.failure ?: return
        if (f.retry) {
            step = SuspendedStep.Confirm
            resetProof()
        }
    }

    fun askStatus() {
        if (step == SuspendedStep.Unknown) {
            step = SuspendedStep.Status
            resetProof()
        }
    }

    private fun resetProof() {
        code = ""
        codeSent = false
        proofError = null
    }

    suspend fun sendCode() {
        val m = method as? SuspendedMethod.Email ?: return
        if (!typedOk && step != SuspendedStep.Status) return
        proofError = null
        try {
            startEmail(m.email)
            codeSent = true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            val api = e as? ServerApiException
            proofError = if (api?.status == 429) {
                failureFor(429, null).message
            } else {
                "We couldn't send the code. Check your connection and try again."
            }
        }
    }

    suspend fun deletePermanently() {
        if (!canDelete) return
        val checkOnly = step == SuspendedStep.Status
        val body = when (method) {
            SuspendedMethod.Google -> {
                try {
                    val (idToken, nonce) = proveGoogle()
                    jsonObj("provider" to "google", "idToken" to idToken, "nonce" to nonce)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Throwable) {
                    proofError = "Google didn't confirm it was you. Try again."
                    return
                }
            }
            is SuspendedMethod.Email -> jsonObj("provider" to "email", "email" to method.email, "code" to code.trim())
        }
        step = SuspendedStep.Working
        if (checkOnly) {
            try {
                when (checkStatus(body)) {
                    "deleted" -> {
                        clearSession()
                        step = SuspendedStep.Deleted
                    }
                    "exists" -> step = SuspendedStep.Failed(SuspendedFailure(SuspendedCopy.NOT_DELETED, retry = true))
                    else -> step = SuspendedStep.Failed(SuspendedFailure(SuspendedCopy.NO_RECORD, retry = false))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Throwable) {
                step = SuspendedStep.Unknown
            }
            return
        }
        try {
            sendDelete(body)
            clearSession()
            step = SuspendedStep.Deleted
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            val api = t as? ServerApiException
            when {
                api == null || api.status == 0 || api.status >= 500 -> step = SuspendedStep.Unknown
                api.status == 404 && api.code == "already_deleted" -> {
                    clearSession()
                    step = SuspendedStep.Deleted
                }
                else -> step = SuspendedStep.Failed(failureFor(api.status, api.code))
            }
        }
    }

    companion object {
        fun failureFor(status: Int, code: String?): SuspendedFailure = when {
            status == -1 -> SuspendedFailure("You're offline, so nothing was sent and nothing was deleted. Check your connection and try again.", retry = true)
            status == 404 -> SuspendedFailure("There's no account for that sign-in, so there's nothing to delete.", retry = false)
            status == 409 && code == "in_progress" -> SuspendedFailure("A deletion for this account is already under way. Wait a moment, then check again.", retry = true)
            status == 409 -> SuspendedFailure("This account isn't suspended. Sign in and use Account > Delete account instead.", retry = false)
            status == 429 -> SuspendedFailure("Too many attempts, so nothing was sent. Wait a minute, then try again.", retry = true)
            status == 400 || status == 401 -> SuspendedFailure("We couldn't confirm it was you, so nothing was deleted. Try again.", retry = true)
            else -> SuspendedFailure(SuspendedCopy.UNKNOWN_TITLE, retry = false)
        }
    }
}

@Composable
fun SuspendedAccountDialog(
    method: SuspendedMethod,
    online: OnlineService,
    onDone: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val flow = remember(method) {
        SuspendedDeletionFlow(
            method = method,
            proveGoogle = {
                val clientId = online.state.value.authConfig.google?.clientId
                    ?: online.client.authConfig().google?.clientId
                    ?: error("Google sign-in not configured")
                val res = GoogleSignInHelper.signIn(context, clientId).getOrThrow()
                res.idToken to res.nonce
            },
            startEmail = { email -> online.client.startEmailSignIn(email) },
            sendDelete = { body -> online.client.deleteSuspended(body) },
            checkStatus = { body -> online.client.deleteSuspendedStatus(body) },
            clearSession = { online.signOut(notifyServer = false) },
        )
    }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = IronTheme.brass,
        unfocusedBorderColor = IronTheme.line,
        focusedTextColor = IronTheme.text,
        unfocusedTextColor = IronTheme.text,
    )

    val title = when (flow.step) {
        SuspendedStep.Deleted -> SuspendedCopy.DONE_TITLE
        SuspendedStep.Confirm -> SuspendedCopy.CONFIRM_TITLE
        SuspendedStep.Status -> SuspendedCopy.STATUS_TITLE
        else -> SuspendedCopy.TITLE
    }

    GameDialog(
        badge = "Account",
        title = title,
        maxWidth = 540.dp,
        onClose = { if (flow.step != SuspendedStep.Working) onDone() },
    ) {
        when (val s = flow.step) {
            SuspendedStep.Deleted -> {
                Text(SuspendedCopy.DONE_BODY, fontSize = 13.sp, color = IronTheme.text)
                BrassButton(onClick = onDone, prominent = true, modifier = Modifier.fillMaxWidth()) {
                    Text(SuspendedCopy.DONE)
                }
            }
            SuspendedStep.Notice -> {
                Text(SuspendedCopy.BODY, fontSize = 13.sp, color = IronTheme.text)
                BrassButton(
                    onClick = {
                        runCatching {
                            context.startActivity(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:${SuspendedCopy.SUPPORT_EMAIL}")))
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(SuspendedCopy.SUPPORT_EMAIL, fontSize = 12.sp) }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(onClick = onDone, modifier = Modifier.weight(1f)) { Text(SuspendedCopy.BACK) }
                    BrassButton(onClick = { flow.askToDelete() }, modifier = Modifier.weight(1f)) {
                        Text(SuspendedCopy.DELETE_BUTTON, color = IronTheme.bad)
                    }
                }
            }
            SuspendedStep.Explain -> {
                Text(SuspendedCopy.DELETED_HEADING, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                for (line in SuspendedCopy.DELETED) Text("• $line", fontSize = 12.sp, color = IronTheme.text)
                Text(SuspendedCopy.KEPT_HEADING, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                for (line in SuspendedCopy.KEPT) Text("• $line", fontSize = 12.sp, color = IronTheme.dim)
                Text(SuspendedCopy.FINALITY, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.bad)
                Text(SuspendedCopy.NOT_LIFTED, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(onClick = { flow.cancel() }, modifier = Modifier.weight(1f)) { Text(SuspendedCopy.CANCEL) }
                    BrassButton(onClick = { flow.proceed() }, modifier = Modifier.weight(1f)) {
                        Text(SuspendedCopy.CONTINUE, color = IronTheme.bad)
                    }
                }
            }
            SuspendedStep.Confirm, SuspendedStep.Status -> {
                val isEmail = method is SuspendedMethod.Email
                Text(
                    when {
                        flow.checking && isEmail -> SuspendedCopy.STATUS_EMAIL
                        flow.checking -> SuspendedCopy.STATUS_GOOGLE
                        isEmail -> SuspendedCopy.CONFIRM_EMAIL
                        else -> SuspendedCopy.CONFIRM_GOOGLE
                    },
                    fontSize = 13.sp,
                    color = IronTheme.text,
                )
                if (!flow.checking) {
                    Text("${SuspendedCopy.FINALITY} ${SuspendedCopy.NOT_LIFTED}", fontSize = 11.5.sp, color = IronTheme.dim)
                    OutlinedTextField(
                        value = flow.typed,
                        onValueChange = { if (it.length <= 12) flow.typed = it },
                        label = { Text(SuspendedCopy.TYPE_LABEL, fontSize = 11.sp) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (method is SuspendedMethod.Email) {
                    if (!flow.codeSent) {
                        BrassButton(
                            onClick = { scope.launch { flow.sendCode() } },
                            enabled = flow.typedOk || flow.checking,
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text(SuspendedCopy.SEND_CODE) }
                    } else {
                        Text(SuspendedCopy.codeSent(method.email), fontSize = 11.5.sp, color = IronTheme.dim)
                        OutlinedTextField(
                            value = flow.code,
                            onValueChange = { if (it.length <= 8) flow.code = it },
                            label = { Text(SuspendedCopy.CODE_LABEL, fontSize = 11.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, autoCorrectEnabled = false),
                            colors = fieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                flow.proofError?.let { err ->
                    Text(err, fontSize = 12.sp, color = IronTheme.bad)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(onClick = { flow.cancel() }, modifier = Modifier.weight(1f)) { Text(SuspendedCopy.CANCEL) }
                    BrassButton(
                        onClick = { scope.launch { flow.deletePermanently() } },
                        enabled = flow.canDelete,
                        modifier = Modifier.weight(1f),
                    ) {
                        Text(
                            if (flow.checking) SuspendedCopy.CHECK_STATUS else SuspendedCopy.DELETE_PERMANENTLY,
                            color = if (flow.canDelete && !flow.checking) IronTheme.bad else IronTheme.text,
                        )
                    }
                }
            }
            SuspendedStep.Working -> {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                ) {
                    CircularProgressIndicator(color = IronTheme.brass)
                    Text(SuspendedCopy.WORKING, fontSize = 13.sp, color = IronTheme.text)
                }
            }
            SuspendedStep.Unknown -> {
                Column(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                        .border(1.dp, IronTheme.brass.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                        .padding(10.dp),
                ) {
                    Text(SuspendedCopy.UNKNOWN_TITLE, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                    Text(SuspendedCopy.UNKNOWN_BODY, fontSize = 12.sp, color = IronTheme.dim)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(onClick = { flow.cancel() }, modifier = Modifier.weight(1f)) { Text(SuspendedCopy.CANCEL) }
                    BrassButton(onClick = { flow.askStatus() }, prominent = true, modifier = Modifier.weight(1f)) {
                        Text(SuspendedCopy.CHECK_STATUS)
                    }
                }
            }
            is SuspendedStep.Failed -> {
                Text(s.failure.message, fontSize = 13.sp, color = IronTheme.bad)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(onClick = { flow.cancel() }, modifier = Modifier.weight(1f)) { Text(SuspendedCopy.CANCEL) }
                    if (s.failure.retry) {
                        BrassButton(onClick = { flow.retry() }, prominent = true, modifier = Modifier.weight(1f)) {
                            Text(SuspendedCopy.RETRY)
                        }
                    }
                }
            }
        }
    }
}
