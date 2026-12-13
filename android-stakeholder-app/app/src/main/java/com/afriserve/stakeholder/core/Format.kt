package com.afriserve.stakeholder.core

import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val NAIROBI: ZoneId = ZoneId.of("Africa/Nairobi")
private val dayFormat = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)
private val monthFormat = DateTimeFormatter.ofPattern("MMMM yyyy", Locale.ENGLISH)

fun formatMoney(amount: Double, currency: String = "KES"): String {
    val format = NumberFormat.getNumberInstance(Locale.US).apply {
        maximumFractionDigits = if (amount % 1.0 == 0.0) 0 else 2
    }
    return "$currency ${format.format(amount)}"
}

/** Compact figure for summary tiles: 1.2M, 450K. */
fun formatCompact(amount: Double): String {
    val abs = kotlin.math.abs(amount)
    val sign = if (amount < 0) "-" else ""
    return when {
        abs >= 1_000_000_000 -> "$sign${"%.1f".format(Locale.US, abs / 1_000_000_000)}B"
        abs >= 1_000_000 -> "$sign${"%.1f".format(Locale.US, abs / 1_000_000)}M"
        abs >= 10_000 -> "$sign${"%.0f".format(Locale.US, abs / 1_000)}K"
        else -> formatMoney(amount, "").trim()
    }
}

fun parseDay(raw: String?): LocalDate? {
    val value = raw?.trim().orEmpty()
    if (value.length < 10) return null
    return runCatching {
        if (value.contains('T') && value.endsWith("Z")) Instant.parse(value).atZone(NAIROBI).toLocalDate()
        else LocalDate.parse(value.take(10))
    }.getOrNull()
}

fun formatDay(raw: String?): String = parseDay(raw)?.format(dayFormat) ?: "—"

fun formatMonth(month: YearMonth): String = month.format(monthFormat)

fun currentMonth(): YearMonth = YearMonth.now(NAIROBI)

/** Share of a part in a whole, 0..1, safe for zero totals. */
fun share(part: Double, whole: Double): Float = if (whole <= 0.0) 0f else (part / whole).toFloat().coerceIn(0f, 1f)

fun humanize(value: String?): String = value.orEmpty().replace('_', ' ').trim()
    .replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.ENGLISH) else it.toString() }
