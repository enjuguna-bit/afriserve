package com.afriserve.stakeholder.core

/**
 * What each role may see and do, mirroring the web stakeholder routes
 * (design 2026-12-10). The API stays authoritative; this only shapes navigation.
 */
data class Capabilities(
    val reports: Boolean = false,
    val capitalRead: Boolean = false,
    val capitalSubmit: Boolean = false,
    val capitalApprove: Boolean = false,
    /** May submit without a branch (org-wide). */
    val orgWideSubmit: Boolean = false,
    /** Submissions are fixed to the user's assigned branch. */
    val branchLocked: Boolean = false,
) {
    val hasAccess: Boolean get() = reports || capitalRead
}

fun capabilitiesFor(role: String): Capabilities = when (role.trim().lowercase()) {
    "admin" -> Capabilities(reports = true, capitalRead = true, capitalSubmit = true, capitalApprove = true, orgWideSubmit = true)
    "ceo" -> Capabilities(reports = true, capitalRead = true, capitalSubmit = true, orgWideSubmit = true)
    "owner" -> Capabilities(capitalRead = true, capitalSubmit = true, orgWideSubmit = true)
    "finance" -> Capabilities(capitalRead = true, capitalSubmit = true, capitalApprove = true, orgWideSubmit = true)
    "investor" -> Capabilities(reports = true, capitalRead = true, capitalSubmit = true)
    "partner" -> Capabilities(reports = true, capitalRead = true, capitalSubmit = true, branchLocked = true)
    "area_manager" -> Capabilities(reports = true)
    else -> Capabilities()
}

/** Returns a problem with a capital submission, or null when it can be sent. */
fun capitalSubmitProblem(amountText: String, branchId: Long?, capabilities: Capabilities): String? {
    val amount = amountText.toDoubleOrNull()
    return when {
        !capabilities.capitalSubmit -> "Your role cannot submit capital transactions"
        amount == null || amount <= 0.0 -> "Enter an amount greater than zero"
        amount > 1_000_000_000 -> "Amount is too large"
        branchId == null && !capabilities.orgWideSubmit && !capabilities.branchLocked -> "Choose one of your branches"
        else -> null
    }
}

fun roleLabel(role: String): String = when (role.lowercase()) {
    "ceo" -> "CEO"
    "area_manager" -> "Area manager"
    else -> role.replace('_', ' ').replaceFirstChar { it.uppercase() }
}
