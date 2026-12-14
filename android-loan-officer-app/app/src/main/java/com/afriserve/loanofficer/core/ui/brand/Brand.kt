package com.afriserve.loanofficer.core.ui.brand

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItemColors
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.afriserve.loanofficer.R

/*
 * Afriserve design kit, shared by the officer, customer and stakeholder apps.
 * Keep the three copies identical apart from the package line and HeaderEnd,
 * which gives each app its own header tint (matching its launcher icon).
 */

object BrandColors {
    val Navy = Color(0xFF062B57)
    val NavyDeep = Color(0xFF041D3B)
    val Green = Color(0xFF2A8640)
    val Mint = Color(0xFF52AF5F)
    val Gold = Color(0xFFC99947)
    val GoldSoft = Color(0xFFE9CF98)
    val Ink = Color(0xFF0B1B2E)
    val Canvas = Color(0xFFF3F5F9)
    val Hairline = Color(0xFFE3E8EF)
    val Muted = Color(0xFF5B6B7F)

    /** Per-app header tint: teal, loan officer app. */
    val HeaderEnd = Color(0xFF0A4253)
}

// ── Typography: Manrope (SIL OFL 1.1), one variable font file for every weight ──

val Manrope = FontFamily(
    Font(R.font.manrope, FontWeight.Normal),
    Font(R.font.manrope, FontWeight.Medium),
    Font(R.font.manrope, FontWeight.SemiBold),
    Font(R.font.manrope, FontWeight.Bold),
    Font(R.font.manrope, FontWeight.ExtraBold),
)

private fun style(size: Int, line: Int, weight: FontWeight, tracking: Double = 0.0) = TextStyle(
    fontFamily = Manrope,
    fontSize = size.sp,
    lineHeight = line.sp,
    fontWeight = weight,
    letterSpacing = tracking.sp,
)

val BrandTypography = Typography(
    displayLarge = style(48, 56, FontWeight.Bold, -1.0),
    displayMedium = style(40, 48, FontWeight.Bold, -0.8),
    displaySmall = style(34, 40, FontWeight.Bold, -0.6),
    headlineLarge = style(30, 36, FontWeight.Bold, -0.4),
    headlineMedium = style(26, 32, FontWeight.Bold, -0.3),
    headlineSmall = style(22, 28, FontWeight.Bold, -0.2),
    titleLarge = style(19, 26, FontWeight.Bold, -0.1),
    titleMedium = style(16, 22, FontWeight.SemiBold),
    titleSmall = style(14, 20, FontWeight.SemiBold),
    bodyLarge = style(16, 24, FontWeight.Medium),
    bodyMedium = style(14, 21, FontWeight.Medium),
    bodySmall = style(12, 17, FontWeight.Medium),
    labelLarge = style(14, 20, FontWeight.Bold, 0.1),
    labelMedium = style(12, 16, FontWeight.SemiBold, 0.2),
    labelSmall = style(11, 14, FontWeight.Bold, 0.6),
)

/** Money and figures: tabular digits so amounts line up and don't jitter. */
val MoneyHero = style(36, 42, FontWeight.ExtraBold, -1.0).copy(fontFeatureSettings = "tnum")
val MoneyLarge = style(26, 32, FontWeight.ExtraBold, -0.6).copy(fontFeatureSettings = "tnum")
val MoneyMedium = style(18, 24, FontWeight.Bold, -0.2).copy(fontFeatureSettings = "tnum")
val Figures = TextStyle(fontFeatureSettings = "tnum")

// ── Colour schemes ──

val BrandLightColors = lightColorScheme(
    primary = BrandColors.Navy,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE6EDF7),
    onPrimaryContainer = BrandColors.Navy,
    secondary = BrandColors.Green,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE3F3E6),
    onSecondaryContainer = Color(0xFF14532D),
    tertiary = Color(0xFF9A6F24),
    onTertiary = Color.White,
    tertiaryContainer = Color(0xFFFBF1DE),
    onTertiaryContainer = Color(0xFF5C4110),
    error = Color(0xFFB42318),
    onError = Color.White,
    errorContainer = Color(0xFFFDECEA),
    onErrorContainer = Color(0xFF7A1A12),
    background = BrandColors.Canvas,
    onBackground = BrandColors.Ink,
    surface = Color.White,
    onSurface = BrandColors.Ink,
    surfaceVariant = Color(0xFFEEF2F7),
    onSurfaceVariant = BrandColors.Muted,
    outline = Color(0xFFA3B0C0),
    outlineVariant = BrandColors.Hairline,
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF8FAFC),
    surfaceContainer = Color(0xFFF1F4F8),
    surfaceContainerHigh = Color(0xFFEBEFF5),
    surfaceContainerHighest = Color(0xFFE4E9F0),
)

val BrandDarkColors = darkColorScheme(
    primary = Color(0xFF9CC3F5),
    onPrimary = BrandColors.Navy,
    primaryContainer = Color(0xFF17375E),
    onPrimaryContainer = Color(0xFFDCE9FA),
    secondary = Color(0xFF7FD493),
    onSecondary = Color(0xFF0B3A1A),
    secondaryContainer = Color(0xFF1E4D2B),
    onSecondaryContainer = Color(0xFFD5F2DC),
    tertiary = BrandColors.GoldSoft,
    onTertiary = Color(0xFF3A2A08),
    tertiaryContainer = Color(0xFF4A3A17),
    onTertiaryContainer = Color(0xFFFFEBC4),
    error = Color(0xFFF4A29A),
    onError = Color(0xFF5C1A14),
    errorContainer = Color(0xFF5C1A14),
    onErrorContainer = Color(0xFFFFDAD5),
    background = Color(0xFF07111F),
    onBackground = Color(0xFFE8EEF5),
    surface = Color(0xFF0E1B2C),
    onSurface = Color(0xFFE8EEF5),
    surfaceVariant = Color(0xFF16263A),
    onSurfaceVariant = Color(0xFF9FB0C3),
    outline = Color(0xFF50627A),
    outlineVariant = Color(0xFF1F3047),
    surfaceContainerLowest = Color(0xFF050D18),
    surfaceContainerLow = Color(0xFF0B1726),
    surfaceContainer = Color(0xFF0E1B2C),
    surfaceContainerHigh = Color(0xFF142438),
    surfaceContainerHighest = Color(0xFF1A2C42),
)

val HeaderBrush: Brush
    get() = Brush.linearGradient(
        colors = listOf(BrandColors.Navy, BrandColors.NavyDeep, BrandColors.HeaderEnd),
        start = Offset(0f, 0f),
        end = Offset(Float.POSITIVE_INFINITY, Float.POSITIVE_INFINITY),
    )

// ── Tones for status, figures and badges ──

enum class Tone { Positive, Negative, Warning, Info, Neutral, Accent }

@Composable
fun isDarkScheme(): Boolean = MaterialTheme.colorScheme.background.luminance() < 0.4f

@Composable
fun toneColor(tone: Tone): Color {
    val dark = isDarkScheme()
    return when (tone) {
        Tone.Positive -> if (dark) Color(0xFF7FD493) else Color(0xFF1F7A3A)
        Tone.Negative -> if (dark) Color(0xFFF4A29A) else Color(0xFFB42318)
        Tone.Warning -> if (dark) Color(0xFFF2C46D) else Color(0xFF8A5A00)
        Tone.Info -> if (dark) Color(0xFF9CC3F5) else Color(0xFF1D4E89)
        Tone.Neutral -> MaterialTheme.colorScheme.onSurfaceVariant
        Tone.Accent -> if (dark) BrandColors.GoldSoft else Color(0xFF8C6420)
    }
}

@Composable
fun toneBackground(tone: Tone): Color = toneColor(tone).copy(alpha = if (isDarkScheme()) 0.18f else 0.10f)

// ── Layout helpers ──

/** Pulls content up over the bottom of a header (the "card over banner" look). */
fun Modifier.pullUp(amount: Dp): Modifier = layout { measurable, constraints ->
    val placeable = measurable.measure(constraints)
    val px = amount.roundToPx()
    layout(placeable.width, (placeable.height - px).coerceAtLeast(0)) { placeable.place(0, -px) }
}

/** Gradient brand band with a faint ring pattern; sits under the status bar. */
@Composable
fun BrandHeader(
    modifier: Modifier = Modifier,
    bottomSpace: Dp = 28.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Box(
        modifier
            .fillMaxWidth()
            .background(HeaderBrush)
            .drawBehind {
                val center = Offset(size.width * 0.95f, size.height * 0.05f)
                val step = size.minDimension * 0.32f
                for (ring in 1..5) {
                    drawCircle(
                        color = Color.White.copy(alpha = 0.045f),
                        radius = step * ring,
                        center = center,
                        style = Stroke(width = 1.dp.toPx()),
                    )
                }
            },
    ) {
        Column(
            Modifier
                .statusBarsPadding()
                .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = bottomSpace),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            content = content,
        )
    }
}

/** Header for a top-level tab: eyebrow, large title, optional subtitle and trailing action. */
@Composable
fun ScreenHeader(
    title: String,
    modifier: Modifier = Modifier,
    eyebrow: String? = null,
    subtitle: String? = null,
    bottomSpace: Dp = 28.dp,
    trailing: (@Composable () -> Unit)? = null,
    extra: (@Composable ColumnScope.() -> Unit)? = null,
) {
    BrandHeader(modifier, bottomSpace = bottomSpace) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                eyebrow?.let { Text(it.uppercase(), style = MaterialTheme.typography.labelSmall, color = BrandColors.GoldSoft) }
                Text(title, style = MaterialTheme.typography.headlineSmall, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.72f)) }
            }
            trailing?.invoke()
        }
        extra?.invoke(this)
    }
}

/** Branded top bar for pushed (detail) screens. */
@Composable
fun BrandTopBar(
    title: String,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Box(modifier.fillMaxWidth().background(HeaderBrush)) {
        Row(
            Modifier.statusBarsPadding().padding(horizontal = 4.dp, vertical = 6.dp).fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (onBack != null) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back", tint = Color.White)
                }
            } else {
                Spacer(Modifier.width(16.dp))
            }
            Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                Text(title, style = MaterialTheme.typography.titleLarge, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.72f)) }
            }
            Row(verticalAlignment = Alignment.CenterVertically, content = actions)
        }
    }
}

// ── Surfaces ──

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrandCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    containerColor: Color = MaterialTheme.colorScheme.surface,
    elevated: Boolean = false,
    contentPadding: PaddingValues = PaddingValues(18.dp),
    spacing: Dp = 10.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    val shape = RoundedCornerShape(20.dp)
    val plain = containerColor == MaterialTheme.colorScheme.surface
    val border = if (plain) BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant) else null
    val shadowModifier = if (elevated) {
        Modifier.shadow(14.dp, shape, ambientColor = BrandColors.Navy.copy(alpha = 0.10f), spotColor = BrandColors.Navy.copy(alpha = 0.16f))
    } else {
        Modifier
    }
    val inner: @Composable () -> Unit = {
        Column(Modifier.padding(contentPadding), verticalArrangement = Arrangement.spacedBy(spacing), content = content)
    }
    if (onClick != null) {
        Surface(
            onClick = onClick,
            modifier = modifier.fillMaxWidth().then(shadowModifier),
            shape = shape,
            color = containerColor,
            border = border,
            content = inner,
        )
    } else {
        Surface(
            modifier = modifier.fillMaxWidth().then(shadowModifier),
            shape = shape,
            color = containerColor,
            border = border,
            content = inner,
        )
    }
}

@Composable
fun SectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Row(modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onBackground, modifier = Modifier.weight(1f))
        if (actionLabel != null && onAction != null) {
            TextButton(onClick = onAction) { Text(actionLabel, style = MaterialTheme.typography.labelLarge) }
        }
    }
}

@Composable
fun IconBadge(
    icon: ImageVector,
    modifier: Modifier = Modifier,
    tone: Tone = Tone.Info,
    size: Dp = 40.dp,
) {
    Box(
        modifier.size(size).clip(RoundedCornerShape(size * 0.3f)).background(toneBackground(tone)),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = toneColor(tone), modifier = Modifier.size(size * 0.5f))
    }
}

/** Row for lists inside a card: icon badge, title/subtitle, trailing figure. */
@Composable
fun ListRow(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    iconTone: Tone = Tone.Info,
    trailingTitle: String? = null,
    trailingSubtitle: String? = null,
    trailingTone: Tone? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val clickModifier = if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
    Row(
        modifier.fillMaxWidth().then(clickModifier).padding(horizontal = 16.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            IconBadge(icon, tone = iconTone)
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            subtitle?.let {
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (trailingTitle != null || trailingSubtitle != null) {
            Spacer(Modifier.width(10.dp))
            Column(horizontalAlignment = Alignment.End) {
                trailingTitle?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.titleSmall.merge(Figures),
                        color = trailingTone?.let { tone -> toneColor(tone) } ?: MaterialTheme.colorScheme.onSurface,
                    )
                }
                trailingSubtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            }
        }
        trailing?.let {
            Spacer(Modifier.width(10.dp))
            it()
        }
    }
}

@Composable
fun RowDivider(inset: Dp = 68.dp) {
    HorizontalDivider(Modifier.padding(start = inset), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
fun StatusChip(text: String, tone: Tone, modifier: Modifier = Modifier) {
    val color = toneColor(tone)
    Row(
        modifier.clip(RoundedCornerShape(50)).background(toneBackground(tone)).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(6.dp).clip(CircleShape).background(color))
        Spacer(Modifier.width(6.dp))
        Text(text, style = MaterialTheme.typography.labelMedium, color = color, maxLines = 1)
    }
}

/** Small figure tile: label, value, optional caption. */
@Composable
fun KpiTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    caption: String? = null,
    tone: Tone = Tone.Neutral,
    icon: ImageVector? = null,
) {
    BrandCard(modifier, contentPadding = PaddingValues(16.dp), spacing = 6.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            icon?.let { Icon(it, contentDescription = null, tint = toneColor(tone), modifier = Modifier.size(18.dp)) }
        }
        Text(value, style = MoneyMedium, color = MaterialTheme.colorScheme.onSurface, maxLines = 1)
        caption?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = toneColor(tone)) }
    }
}

/** Round shortcut with label, for the quick-action row on home screens. */
@Composable
fun QuickAction(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.clip(RoundedCornerShape(16.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier.size(52.dp).clip(RoundedCornerShape(16.dp)).background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(24.dp))
        }
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurface, textAlign = TextAlign.Center, maxLines = 2)
    }
}

@Composable
fun Avatar(
    name: String,
    modifier: Modifier = Modifier,
    size: Dp = 44.dp,
    onHeader: Boolean = true,
) {
    val initials = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2)
        .joinToString("") { it.first().uppercase() }.ifEmpty { "A" }
    val background = if (onHeader) Color.White.copy(alpha = 0.14f) else MaterialTheme.colorScheme.primaryContainer
    val foreground = if (onHeader) Color.White else MaterialTheme.colorScheme.onPrimaryContainer
    Box(modifier.size(size).clip(CircleShape).background(background), contentAlignment = Alignment.Center) {
        Text(initials, style = MaterialTheme.typography.titleSmall, color = foreground)
    }
}

/** The Afriserve mark on its app-coloured tile (same art as the launcher icon). */
@Composable
fun BrandMark(modifier: Modifier = Modifier, size: Dp = 56.dp) {
    Box(
        modifier.size(size).clip(RoundedCornerShape(size * 0.28f)).background(HeaderBrush),
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(R.drawable.ic_launcher_foreground),
            contentDescription = "Afriserve",
            contentScale = ContentScale.Fit,
            modifier = Modifier.requiredSize(size * 1.5f),
        )
    }
}

@Composable
fun TrustNote(text: String, modifier: Modifier = Modifier, onHeader: Boolean = false) {
    val color = if (onHeader) Color.White.copy(alpha = 0.7f) else MaterialTheme.colorScheme.onSurfaceVariant
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Lock, contentDescription = null, tint = color, modifier = Modifier.size(14.dp))
        Spacer(Modifier.width(6.dp))
        Text(text, style = MaterialTheme.typography.bodySmall, color = color)
    }
}

// ── Actions ──

@Composable
fun BrandButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
    secondary: Boolean = false,
) {
    val colors = if (secondary) {
        ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.primaryContainer,
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
        )
    } else {
        ButtonDefaults.buttonColors()
    }
    Button(
        onClick = onClick,
        enabled = enabled && !loading,
        shape = RoundedCornerShape(16.dp),
        colors = colors,
        contentPadding = PaddingValues(horizontal = 20.dp),
        modifier = modifier.fillMaxWidth().height(54.dp),
    ) {
        if (loading) {
            CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = LocalContentColor.current)
        } else {
            icon?.let {
                Icon(it, contentDescription = null, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
            }
            Text(text, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
fun brandNavItemColors(): NavigationBarItemColors = NavigationBarItemDefaults.colors(
    selectedIconColor = MaterialTheme.colorScheme.onPrimaryContainer,
    selectedTextColor = MaterialTheme.colorScheme.onSurface,
    indicatorColor = MaterialTheme.colorScheme.primaryContainer,
    unselectedIconColor = MaterialTheme.colorScheme.onSurfaceVariant,
    unselectedTextColor = MaterialTheme.colorScheme.onSurfaceVariant,
)

/** Bottom navigation on a white bar with a hairline on top. */
@Composable
fun BrandNavigationBar(content: @Composable RowScope.() -> Unit) {
    Column {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        NavigationBar(containerColor = MaterialTheme.colorScheme.surface, tonalElevation = 0.dp, content = content)
    }
}

// ── Loading, empty and error states ──

@Composable
fun shimmerBrush(): Brush {
    val transition = rememberInfiniteTransition(label = "shimmer")
    val x by transition.animateFloat(
        initialValue = -400f,
        targetValue = 1400f,
        animationSpec = infiniteRepeatable(tween(1300, easing = LinearEasing)),
        label = "shimmer-x",
    )
    val base = MaterialTheme.colorScheme.surfaceVariant
    val highlight = MaterialTheme.colorScheme.surface
    return Brush.linearGradient(listOf(base, highlight, base), start = Offset(x - 400f, 0f), end = Offset(x, 0f))
}

@Composable
fun SkeletonBlock(modifier: Modifier = Modifier, height: Dp = 16.dp, radius: Dp = 10.dp) {
    Box(modifier.height(height).clip(RoundedCornerShape(radius)).background(shimmerBrush()))
}

/** Placeholder page shown while a screen loads: header band, hero card and rows. */
@Composable
fun SkeletonScreen(modifier: Modifier = Modifier, withHeader: Boolean = true) {
    Column(modifier.fillMaxSize()) {
        if (withHeader) {
            BrandHeader(bottomSpace = 56.dp) {
                Box(Modifier.width(120.dp).height(12.dp).clip(RoundedCornerShape(6.dp)).background(Color.White.copy(alpha = 0.18f)))
                Box(Modifier.width(200.dp).height(26.dp).clip(RoundedCornerShape(8.dp)).background(Color.White.copy(alpha = 0.18f)))
            }
        }
        Column(
            Modifier.padding(horizontal = 20.dp).then(if (withHeader) Modifier.pullUp(36.dp) else Modifier.padding(top = 20.dp)),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            SkeletonBlock(Modifier.fillMaxWidth(), height = 140.dp, radius = 20.dp)
            SkeletonBlock(Modifier.fillMaxWidth(0.4f), height = 18.dp)
            repeat(3) { SkeletonBlock(Modifier.fillMaxWidth(), height = 68.dp, radius = 16.dp) }
        }
    }
}

@Composable
fun EmptyState(
    title: String,
    message: String,
    icon: ImageVector,
    modifier: Modifier = Modifier,
    tone: Tone = Tone.Info,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        IconBadge(icon, tone = tone, size = 64.dp)
        Spacer(Modifier.height(4.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        Text(message, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        if (actionLabel != null && onAction != null) {
            Spacer(Modifier.height(6.dp))
            OutlinedButton(onClick = onAction, shape = RoundedCornerShape(14.dp)) { Text(actionLabel) }
        }
    }
}

// ── Charts ──

/** Ring chart: proportions of a whole, with content in the middle. */
@Composable
fun DonutChart(
    slices: List<Pair<Double, Color>>,
    modifier: Modifier = Modifier,
    size: Dp = 132.dp,
    stroke: Dp = 16.dp,
    center: @Composable () -> Unit = {},
) {
    val total = slices.sumOf { it.first.coerceAtLeast(0.0) }
    val track = MaterialTheme.colorScheme.surfaceVariant
    Box(modifier.size(size), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val width = stroke.toPx()
            val inset = width / 2f
            val arcSize = Size(this.size.width - width, this.size.height - width)
            drawArc(color = track, startAngle = 0f, sweepAngle = 360f, useCenter = false, topLeft = Offset(inset, inset), size = arcSize, style = Stroke(width))
            if (total > 0.0) {
                var start = -90f
                slices.forEach { (value, color) ->
                    val sweep = (value.coerceAtLeast(0.0) / total * 360.0).toFloat()
                    if (sweep > 0.5f) {
                        drawArc(
                            color = color,
                            startAngle = start,
                            sweepAngle = (sweep - 1.5f).coerceAtLeast(0.5f),
                            useCenter = false,
                            topLeft = Offset(inset, inset),
                            size = arcSize,
                            style = Stroke(width, cap = StrokeCap.Butt),
                        )
                    }
                    start += sweep
                }
            }
        }
        center()
    }
}

/** Legend row for charts: colour key, label, value and share. */
@Composable
fun LegendRow(color: Color, label: String, value: String, share: String? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(color))
        Spacer(Modifier.width(10.dp))
        Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium.merge(Figures), fontWeight = FontWeight.SemiBold)
        share?.let {
            Spacer(Modifier.width(8.dp))
            Text(it, style = MaterialTheme.typography.bodySmall.merge(Figures), color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** Horizontal bar for comparing a few values (e.g. money in vs money out). */
@Composable
fun ValueBar(label: String, valueText: String, fraction: Float, color: Color, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f))
            Text(valueText, style = MaterialTheme.typography.bodyMedium.merge(Figures), fontWeight = FontWeight.Bold)
        }
        Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(MaterialTheme.colorScheme.surfaceVariant)) {
            Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(10.dp).clip(RoundedCornerShape(5.dp)).background(color))
        }
    }
}
