package com.johntyler.irontide.online

import com.johntyler.irontide.ui.screens.SuspendedCopy
import com.johntyler.irontide.ui.screens.SuspendedDeletionFlow
import com.johntyler.irontide.ui.screens.SuspendedStep
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SuspendedDeletionTest {

    @Test
    fun googleFlowDeletesAccountAndClearsSession() = runTest {
        var cleared = false
        var sentProvider: String? = null
        val flow = SuspendedDeletionFlow(
            method = SuspendedMethod.Google,
            proveGoogle = { "id-tok" to "nonce-1" },
            startEmail = {},
            sendDelete = { body -> sentProvider = body["provider"]?.toString()?.trim('"') },
            checkStatus = { "deleted" },
            clearSession = { cleared = true },
        )

        assertEquals(SuspendedStep.Notice, flow.step)
        flow.askToDelete()
        assertEquals(SuspendedStep.Explain, flow.step)
        flow.proceed()
        assertEquals(SuspendedStep.Confirm, flow.step)
        assertFalse(flow.canDelete)

        flow.typed = "DELETE"
        assertTrue(flow.canDelete)

        flow.deletePermanently()
        assertEquals("google", sentProvider)
        assertTrue(cleared)
        assertEquals(SuspendedStep.Deleted, flow.step)
    }

    @Test
    fun emailFlowHandlesUnknownAndStatusRecovery() = runTest {
        var cleared = false
        val flow = SuspendedDeletionFlow(
            method = SuspendedMethod.Email("user@example.com"),
            proveGoogle = { error("unused") },
            startEmail = {},
            sendDelete = { throw ServerApiException(502, "Bad gateway") },
            checkStatus = { "deleted" },
            clearSession = { cleared = true },
        )

        flow.askToDelete()
        flow.proceed()
        flow.typed = "DELETE"
        assertFalse(flow.canDelete)
        flow.sendCode()
        flow.code = "123456"
        assertTrue(flow.canDelete)

        flow.deletePermanently()
        assertEquals(SuspendedStep.Unknown, flow.step)
        assertFalse(cleared)

        flow.askStatus()
        assertEquals(SuspendedStep.Status, flow.step)
        flow.sendCode()
        flow.code = "654321"
        flow.deletePermanently()
        assertTrue(cleared)
        assertEquals(SuspendedStep.Deleted, flow.step)
    }

    @Test
    fun failureMappingMatchesServerCodes() {
        val notSuspended = SuspendedDeletionFlow.failureFor(409, "not_suspended")
        assertFalse(notSuspended.retry)
        assertTrue(notSuspended.message.contains("Account > Delete account"))

        val inProgress = SuspendedDeletionFlow.failureFor(409, "in_progress")
        assertTrue(inProgress.retry)

        val rateLimited = SuspendedDeletionFlow.failureFor(429, null)
        assertTrue(rateLimited.retry)

        assertEquals(SuspendedCopy.UNKNOWN_TITLE, SuspendedDeletionFlow.failureFor(503, null).message)
    }
}
