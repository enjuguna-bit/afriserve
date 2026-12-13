package com.afriserve.stakeholder

import com.afriserve.stakeholder.core.capabilitiesFor
import com.afriserve.stakeholder.core.capitalSubmitProblem
import com.afriserve.stakeholder.core.formatCompact
import com.afriserve.stakeholder.core.formatMoney
import com.afriserve.stakeholder.core.parseDay
import com.afriserve.stakeholder.core.share
import com.afriserve.stakeholder.data.CapitalTransactionDto
import com.afriserve.stakeholder.data.MonthlyIncomeDto
import java.time.LocalDate
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false; coerceInputValues = true }

    @Test
    fun roleMatrixMatchesDesign() {
        assertTrue(capabilitiesFor("admin").capitalApprove)
        assertTrue(capabilitiesFor("finance").capitalApprove)
        assertTrue(capabilitiesFor("finance").capitalSubmit)
        assertFalse(capabilitiesFor("finance").reports)
        assertFalse(capabilitiesFor("ceo").capitalApprove)
        assertTrue(capabilitiesFor("ceo").reports)
        assertFalse(capabilitiesFor("investor").capitalApprove)
        assertFalse(capabilitiesFor("investor").orgWideSubmit)
        assertTrue(capabilitiesFor("partner").branchLocked)
        assertTrue(capabilitiesFor("area_manager").reports)
        assertFalse(capabilitiesFor("area_manager").capitalRead)
        assertFalse(capabilitiesFor("loan_officer").hasAccess)
        assertFalse(capabilitiesFor("cashier").hasAccess)
    }

    @Test
    fun submissionRules() {
        val investor = capabilitiesFor("investor")
        assertNotNull(capitalSubmitProblem("1000", null, investor))
        assertNull(capitalSubmitProblem("1000", 4L, investor))
        assertNotNull(capitalSubmitProblem("0", 4L, investor))
        assertNotNull(capitalSubmitProblem("abc", 4L, investor))
        assertNull(capitalSubmitProblem("1000", null, capabilitiesFor("ceo")))
        assertNull(capitalSubmitProblem("1000", null, capabilitiesFor("partner")))
        assertNotNull(capitalSubmitProblem("1000", 4L, capabilitiesFor("area_manager")))
    }

    @Test
    fun amountsDecodeFromStringsAndNumbers() {
        val fromPostgres = json.decodeFromString(
            CapitalTransactionDto.serializer(),
            """{"id":1,"transaction_type":"deposit","status":"pending","amount":"2500.5000","cashflow_net_at_submission":null}""",
        )
        assertEquals(2500.5, fromPostgres.amount, 0.0001)
        assertNull(fromPostgres.cashflowNetAtSubmission)
        val income = json.decodeFromString(
            MonthlyIncomeDto.serializer(),
            """{"interest_income":1200,"fee_income":"300","total_income":1500,"interest_by_product":{"Weekly":{"label":"Weekly","amount":"1200","loanCount":3}}}""",
        )
        assertEquals(300.0, income.feeIncome, 0.0)
        assertEquals(1200.0, income.interestByProduct.getValue("Weekly").amount, 0.0)
    }

    @Test
    fun formatting() {
        assertEquals("KES 12,500", formatMoney(12500.0))
        assertEquals("KES 12,500.5", formatMoney(12500.5))
        assertEquals("1.5M", formatCompact(1_500_000.0))
        assertEquals(0f, share(10.0, 0.0))
        assertEquals(LocalDate.of(2026, 12, 14), parseDay("2026-12-13T22:30:00.000Z"))
        assertEquals(LocalDate.of(2026, 12, 1), parseDay("2026-12-01"))
        assertNull(parseDay("bad"))
    }
}
