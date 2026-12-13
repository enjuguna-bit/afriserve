package com.afriserve.loanofficer.core.util

import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val nairobi: ZoneId = ZoneId.of("Africa/Nairobi")
private val dayFormatter: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

/** "KES 12,500" (cents shown only when present). */
fun formatKes(amount: Double?): String {
    val value = amount ?: 0.0
    val format = NumberFormat.getNumberInstance(Locale.ENGLISH).apply {
        minimumFractionDigits = if (value % 1.0 == 0.0) 0 else 2
        maximumFractionDigits = 2
    }
    return "KES ${format.format(value)}"
}

/** Parses the backend's ISO timestamps or plain dates to a Nairobi calendar day. */
fun parseBusinessDate(raw: String?): LocalDate? {
    val text = raw?.trim().orEmpty()
    if (text.isEmpty()) return null
    return runCatching { OffsetDateTime.parse(text).atZoneSameInstant(nairobi).toLocalDate() }
        .recoverCatching { Instant.parse(text).atZone(nairobi).toLocalDate() }
        .recoverCatching { LocalDate.parse(text.take(10)) }
        .getOrNull()
}

fun formatDay(raw: String?): String = parseBusinessDate(raw)?.format(dayFormatter) ?: "—"

fun todayInNairobi(): LocalDate = LocalDate.now(nairobi)

/** "pending_approval" → "Pending approval". */
fun humanize(raw: String?): String {
    val text = raw?.trim().orEmpty().replace('_', ' ').replace('-', ' ')
    if (text.isEmpty()) return "—"
    return text.lowercase(Locale.ENGLISH).replaceFirstChar { it.titlecase(Locale.ENGLISH) }
}
