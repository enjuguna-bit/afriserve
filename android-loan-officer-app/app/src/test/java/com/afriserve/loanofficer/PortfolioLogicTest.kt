package com.afriserve.loanofficer

import com.afriserve.loanofficer.core.util.formatKes
import com.afriserve.loanofficer.core.util.humanize
import com.afriserve.loanofficer.core.util.parseBusinessDate
import com.afriserve.loanofficer.data.network.dto.LoanProductDto
import com.afriserve.loanofficer.presentation.viewmodel.validateApplication
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class PortfolioLogicTest {
    private val product = LoanProductDto(
        id = 1,
        name = "Biashara",
        minPrincipal = 1_000.0,
        maxPrincipal = 50_000.0,
        minTermWeeks = 4,
        maxTermWeeks = 26,
    )

    @Test
    fun `application within product limits is valid`() {
        assertNull(validateApplication(5_000.0, 10, product))
    }

    @Test
    fun `application needs an amount and a term`() {
        assertTrue(validateApplication(null, 10, product)!!.contains("amount"))
        assertTrue(validateApplication(5_000.0, null, product)!!.contains("term"))
    }

    @Test
    fun `application outside product limits names the limit`() {
        assertTrue(validateApplication(500.0, 10, product)!!.contains("minimum"))
        assertTrue(validateApplication(60_000.0, 10, product)!!.contains("maximum"))
        assertTrue(validateApplication(5_000.0, 2, product)!!.contains("shortest"))
        assertTrue(validateApplication(5_000.0, 52, product)!!.contains("longest"))
    }

    @Test
    fun `application without a product only needs positive values`() {
        assertNull(validateApplication(5_000.0, 10, null))
    }

    @Test
    fun `money is shown in shillings with grouping`() {
        assertEquals("KES 12,500", formatKes(12_500.0))
        assertEquals("KES 1,234.50", formatKes(1_234.5))
        assertEquals("KES 0", formatKes(null))
    }

    @Test
    fun `timestamps resolve to the Nairobi business day`() {
        // 22:30 UTC is already the next day in Nairobi (UTC+3).
        assertEquals(LocalDate.of(2026, 3, 2), parseBusinessDate("2026-03-01T22:30:00.000Z"))
        assertEquals(LocalDate.of(2026, 3, 1), parseBusinessDate("2026-03-01"))
        assertNull(parseBusinessDate(""))
    }

    @Test
    fun `status codes become readable labels`() {
        assertEquals("Pending approval", humanize("pending_approval"))
        assertEquals("—", humanize(null))
    }

    @Test
    fun recommendStaysWithinCustomerLimit() {
        assertNotNull(com.afriserve.loanofficer.presentation.viewmodel.recommendProblem(7000.0, 6, 6000.0))
        assertNotNull(com.afriserve.loanofficer.presentation.viewmodel.recommendProblem(null, 6, 6000.0))
        assertNotNull(com.afriserve.loanofficer.presentation.viewmodel.recommendProblem(5000.0, 0, 6000.0))
        assertNull(com.afriserve.loanofficer.presentation.viewmodel.recommendProblem(6000.0, 6, 6000.0))
    }
}
