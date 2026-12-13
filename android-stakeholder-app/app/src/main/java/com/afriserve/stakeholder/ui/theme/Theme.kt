package com.afriserve.stakeholder.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val MidnightBlue = Color(0xFF062B57)
val HarborBlue = Color(0xFF184A78)
val ForestGreen = Color(0xFF2A8640)
val MeadowGreen = Color(0xFF52AF5F)
val GoldOchre = Color(0xFFC99947)
val GoldMist = Color(0xFFF3E2BF)
val MistSurface = Color(0xFFF5F8F3)
val SageSurface = Color(0xFFE7EFE5)
val ErrorRed = Color(0xFFB93C3C)

private val LightColors = lightColorScheme(
    primary = MidnightBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFDCE7F5),
    onPrimaryContainer = MidnightBlue,
    secondary = ForestGreen,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFDCEFD9),
    onSecondaryContainer = Color(0xFF173C1E),
    tertiary = GoldOchre,
    tertiaryContainer = GoldMist,
    onTertiaryContainer = Color(0xFF4B3613),
    error = ErrorRed,
    errorContainer = Color(0xFFF8DAD8),
    onErrorContainer = Color(0xFF5F1515),
    background = MistSurface,
    onBackground = Color(0xFF111827),
    surface = Color.White,
    surfaceVariant = SageSurface,
    onSurface = Color(0xFF111827),
    onSurfaceVariant = HarborBlue,
    outline = Color(0xFF9BAAB1),
)

private val DarkColors = darkColorScheme(
    primary = Color.White,
    onPrimary = MidnightBlue,
    primaryContainer = HarborBlue,
    onPrimaryContainer = Color.White,
    secondary = MeadowGreen,
    secondaryContainer = Color(0xFF275936),
    onSecondaryContainer = Color(0xFFE0F4DF),
    tertiary = GoldOchre,
    tertiaryContainer = Color(0xFF5F471B),
    onTertiaryContainer = Color(0xFFFFE9C0),
    error = Color(0xFFF29A9A),
    errorContainer = Color(0xFF7E2525),
    onErrorContainer = Color(0xFFFFE6E6),
    background = Color(0xFF081B34),
    onBackground = Color.White,
    surface = Color(0xFF102A49),
    surfaceVariant = Color(0xFF173452),
    onSurface = Color.White,
    onSurfaceVariant = Color(0xFFBDD2DF),
    outline = Color(0xFF7990A4),
)

private val base = Typography()
private val AppTypography = base.copy(
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.SemiBold),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.SemiBold),
)

val AmountStyle = TextStyle(fontSize = 32.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp)

@Composable
fun AfriserveStakeholderTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        typography = AppTypography,
        content = content,
    )
}
