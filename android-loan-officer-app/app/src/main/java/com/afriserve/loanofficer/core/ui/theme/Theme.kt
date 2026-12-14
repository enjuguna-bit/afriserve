package com.afriserve.loanofficer.core.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import com.afriserve.loanofficer.core.ui.brand.BrandDarkColors
import com.afriserve.loanofficer.core.ui.brand.BrandLightColors
import com.afriserve.loanofficer.core.ui.brand.BrandTypography

private val OfficerShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

/** Shared Afriserve look (core/ui/brand/Brand.kt), identical across the three apps. */
@Composable
fun AfriserveOfficerTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) BrandDarkColors else BrandLightColors,
        typography = BrandTypography,
        shapes = OfficerShapes,
        content = content,
    )
}
