package com.afriserve.customer

import com.afriserve.customer.core.StepState
import com.afriserve.customer.core.formatKes
import com.afriserve.customer.core.isRequestInProgress
import com.afriserve.customer.core.loanRequestProblem
import com.afriserve.customer.core.normalizeKenyanPhone
import com.afriserve.customer.core.parseBusinessDate
import com.afriserve.customer.core.pinProblem
import com.afriserve.customer.core.requestTimeline
import com.afriserve.customer.data.ProductDto
import java.time.LocalDate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private val product = ProductDto(id = 1, name = "Biashara", minPrincipal = 1000.0, maxPrincipal = 6000.0, minTermWeeks = 4, maxTermWeeks = 12)

    @Test
    fun phoneNumbersNormalizeLikeTheServer() {
        assertEquals("254712345678", normalizeKenyanPhone("0712 345 678"))
        assertEquals("254712345678", normalizeKenyanPhone("+254712345678"))
        assertEquals("254112345678", normalizeKenyanPhone("0112345678"))
        assertEquals("254712345678", normalizeKenyanPhone("712345678"))
        assertNull(normalizeKenyanPhone("12345"))
        assertNull(normalizeKenyanPhone("0812345678"))
    }

    @Test
    fun weakPinsAreRefused() {
        assertNotNull(pinProblem("123"))
        assertNotNull(pinProblem("1234"))
        assertNotNull(pinProblem("7777"))
        assertNotNull(pinProblem("12a4"))
        assertNull(pinProblem("4826"))
        assertNull(pinProblem("482615"))
    }

    @Test
    fun loanRequestsStayWithinTheProductAndLimit() {
        assertNotNull(loanRequestProblem(6500.0, 6, product))
        assertNotNull(loanRequestProblem(500.0, 6, product))
        assertNotNull(loanRequestProblem(5000.0, 2, product))
        assertNotNull(loanRequestProblem(5000.0, 6, null))
        assertNull(loanRequestProblem(6000.0, 12, product))
    }

    @Test
    fun timelineFollowsTheApprovalChain() {
        val review = requestTimeline("officer_review", "Jane")
        assertEquals(StepState.DONE, review[0].state)
        assertEquals(StepState.CURRENT, review[1].state)
        assertTrue(review[1].title.contains("Jane"))
        assertEquals(StepState.PENDING, review.last().state)

        val manager = requestTimeline("manager_approval")
        assertEquals(StepState.CURRENT, manager[2].state)

        val done = requestTimeline("disbursed")
        assertTrue(done.all { it.state == StepState.DONE })

        val declined = requestTimeline("declined", note = "Low turnover")
        assertEquals(StepState.FAILED, declined.last().state)
        assertEquals("Low turnover", declined.last().detail)

        assertTrue(isRequestInProgress("manager_approval"))
        assertTrue(!isRequestInProgress("disbursed"))
    }

    @Test
    fun moneyAndDatesFormatForKenya() {
        assertEquals("KES 6,000", formatKes(6000.0))
        assertEquals("KES 6,069.23", formatKes(6069.23))
        // 22:30 UTC on the 13th is already the 14th in Nairobi.
        assertEquals(LocalDate.of(2026, 12, 14), parseBusinessDate("2026-12-13T22:30:00.000Z"))
        assertEquals(LocalDate.of(2026, 12, 13), parseBusinessDate("2026-12-13"))
    }
}
