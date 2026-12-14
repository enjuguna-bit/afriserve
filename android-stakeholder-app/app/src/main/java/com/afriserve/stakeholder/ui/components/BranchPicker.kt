package com.afriserve.stakeholder.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Store
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.afriserve.stakeholder.data.BranchDto

/**
 * Branch filter pill. On the navy header it is translucent white; in forms it is outlined.
 * The server still limits data to the user's own scope.
 */
@Composable
fun BranchPicker(
    branches: List<BranchDto>,
    selected: BranchDto?,
    onSelect: (BranchDto?) -> Unit,
    modifier: Modifier = Modifier,
    allLabel: String = "All my branches",
    onHeader: Boolean = true,
) {
    var open by remember { mutableStateOf(false) }
    val content = if (onHeader) Color.White else MaterialTheme.colorScheme.onSurface
    val shape = RoundedCornerShape(50)
    val surface = if (onHeader) {
        Modifier.clip(shape).background(Color.White.copy(alpha = 0.12f))
    } else {
        Modifier.clip(shape).border(1.dp, MaterialTheme.colorScheme.outline, shape)
    }
    Box(modifier) {
        Row(
            surface.clickable(role = Role.DropdownList) { open = true }.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.Store, contentDescription = null, tint = content, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text(
                selected?.name ?: allLabel,
                style = MaterialTheme.typography.labelLarge,
                color = content,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.widthIn(max = 220.dp),
            )
            Spacer(Modifier.width(4.dp))
            Icon(Icons.Outlined.ExpandMore, contentDescription = "Choose branch", tint = content, modifier = Modifier.size(18.dp))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text(allLabel) }, onClick = { onSelect(null); open = false })
            branches.forEach { branch ->
                DropdownMenuItem(text = { Text(branch.name) }, onClick = { onSelect(branch); open = false })
            }
        }
    }
}
