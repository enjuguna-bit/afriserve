package com.afriserve.stakeholder.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import com.afriserve.stakeholder.ui.brand.BrandDarkColors
import com.afriserve.stakeholder.ui.brand.BrandLightColors
import com.afriserve.stakeholder.ui.brand.BrandTypography
import com.afriserve.stakeholder.ui.brand.MoneyLarge

// Brand colours (see ui/brand/Brand.kt for the full design kit).
val MidnightBlue = Color(0xFF062B57)
val HarborBlue = Color(0xFF184A78)
val ForestGreen = Color(0xFF2A8640)
val MeadowGreen = Color(0xFF52AF5F)
val GoldOchre = Color(0xFFC99947)
val GoldMist = Color(0xFFF3E2BF)
val MistSurface = Color(0xFFF3F5F9)
val SageSurface = Color(0xFFEEF2F7)
val ErrorRed = Color(0xFFB42318)

val AmountStyle: TextStyle = MoneyLarge

private val BrandShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

@Composable
fun AfriserveStakeholderTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) BrandDarkColors else BrandLightColors,
        typography = BrandTypography,
        shapes = BrandShapes,
        content = content,
    )
}
