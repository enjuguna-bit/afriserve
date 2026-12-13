package com.afriserve.customer.core

import com.afriserve.customer.data.ProductDto
import java.text.NumberFormat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val NAIROBI: ZoneId = ZoneId.of("Africa/Nairobi")
private val dayFormat = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH)

fun formatKes(amount: Double): String {
    val format = NumberFormat.getNumberInstance(Locale.US).apply {
        maximumFractionDigits = if (amount % 1.0 == 0.0) 0 else 2
        minimumFractionDigits = 0
    }
    return "KES ${format.format(amount)}"
}

/** Business dates come as "2026-12-13" or as an ISO instant; both are shown as Nairobi days. */
fun parseBusinessDate(raw: String?): LocalDate? {
    val value = raw?.trim().orEmpty()
    if (value.length < 10) return null
    return runCatching {
        if (value.contains('T') && (value.endsWith("Z") || value.contains('+'))) {
            Instant.parse(value.replace(Regex("\\+00:00$"), "Z")).atZone(NAIROBI).toLocalDate()
        } else {
            LocalDate.parse(value.take(10))
        }
    }.getOrNull()
}

fun formatDay(raw: String?): String = parseBusinessDate(raw)?.format(dayFormat) ?: "—"

fun today(): LocalDate = LocalDate.now(NAIROBI)

fun humanize(value: String?): String = value.orEmpty()
    .replace('_', ' ')
    .trim()
    .replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.ENGLISH) else it.toString() }

fun firstName(fullName: String): String = fullName.trim().split(Regex("\\s+")).firstOrNull().orEmpty()

/** Accepts 07XXXXXXXX, 01XXXXXXXX, 7XXXXXXXX, +2547XXXXXXXX; returns 2547XXXXXXXX or null. */
fun normalizeKenyanPhone(input: String): String? {
    val digits = input.filter(Char::isDigit)
    val normalized = when {
        digits.length == 12 && digits.startsWith("254") -> digits
        digits.length == 10 && digits.startsWith("0") -> "254${digits.drop(1)}"
        digits.length == 9 && (digits.startsWith("7") || digits.startsWith("1")) -> "254$digits"
        else -> return null
    }
    return if (normalized[3] == '7' || normalized[3] == '1') normalized else null
}

fun displayPhone(phone: String?): String {
    val value = phone.orEmpty()
    return if (value.length == 12 && value.startsWith("254")) "0${value.drop(3)}" else value
}

private val weakPins = setOf("0000", "1111", "1234", "4321", "000000", "111111", "123456", "654321", "121212")

/** Same rule as the server: 4–6 digits, not a repeated digit or an obvious sequence. */
fun pinProblem(pin: String): String? = when {
    !pin.matches(Regex("^\\d{4,6}$")) -> "PIN must be 4 to 6 digits"
    pin in weakPins || pin.all { it == pin.first() } -> "Choose a PIN that is harder to guess"
    else -> null
}

fun loanRequestProblem(principal: Double?, termWeeks: Int?, product: ProductDto?): String? = when {
    product == null -> "Choose a loan product"
    principal == null || principal <= 0.0 -> "Enter the amount you need"
    principal < product.minPrincipal -> "The minimum for ${product.name} is ${formatKes(product.minPrincipal)}"
    principal > product.maxPrincipal -> "Your limit for ${product.name} is ${formatKes(product.maxPrincipal)}"
    termWeeks == null -> "Choose how many weeks you need"
    termWeeks < product.minTermWeeks || termWeeks > product.maxTermWeeks ->
        "Choose between ${product.minTermWeeks} and ${product.maxTermWeeks} weeks"
    else -> null
}

enum class StepState { DONE, CURRENT, PENDING, FAILED }

data class TimelineStep(val title: String, val state: StepState, val detail: String? = null)

/** The approval chain the customer sees: request → officer → branch manager → money sent. */
fun requestTimeline(stage: String, officerName: String? = null, note: String? = null, rejection: String? = null): List<TimelineStep> {
    val officer = officerName?.takeIf { it.isNotBlank() } ?: "Your loan officer"
    val order = listOf("submitted", "officer_review", "manager_approval", "awaiting_disbursement", "disbursed")
    val titles = listOf(
        "Request sent",
        "$officer reviews",
        "Branch manager approves",
        "Money is being sent",
        "Money sent",
    )
    return when (stage) {
        "declined" -> listOf(
            TimelineStep(titles[0], StepState.DONE),
            TimelineStep("$officer declined", StepState.FAILED, note),
        )
        "rejected" -> listOf(
            TimelineStep(titles[0], StepState.DONE),
            TimelineStep(titles[1], StepState.DONE),
            TimelineStep("Branch manager declined", StepState.FAILED, rejection),
        )
        "cancelled" -> listOf(
            TimelineStep(titles[0], StepState.DONE),
            TimelineStep("You cancelled this request", StepState.FAILED),
        )
        else -> {
            val current = order.indexOf(stage).coerceAtLeast(1)
            order.indices.filter { it != 3 || current >= 3 }.map { index ->
                val state = when {
                    index < current -> StepState.DONE
                    index == current -> if (stage == "disbursed") StepState.DONE else StepState.CURRENT
                    else -> StepState.PENDING
                }
                TimelineStep(titles[index], state)
            }
        }
    }
}

fun requestHeadline(stage: String): String = when (stage) {
    "officer_review" -> "Waiting for your loan officer"
    "manager_approval" -> "Waiting for branch manager approval"
    "awaiting_disbursement" -> "Approved — money on the way"
    "disbursed" -> "Money sent"
    "declined" -> "Not recommended"
    "rejected" -> "Not approved"
    "cancelled" -> "Cancelled"
    else -> humanize(stage)
}

fun isRequestInProgress(stage: String): Boolean = stage in setOf("officer_review", "manager_approval", "awaiting_disbursement")

val RUNNING_LOAN_STATUSES = setOf("active", "overdue", "restructured")
