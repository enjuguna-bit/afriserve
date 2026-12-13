package com.afriserve.stakeholder.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.Store
import androidx.compose.material3.AssistChip
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import com.afriserve.stakeholder.data.BranchDto

/** Filter chip for reports and capital; the server still applies the user's scope. */
@Composable
fun BranchPicker(
    branches: List<BranchDto>,
    selected: BranchDto?,
    onSelect: (BranchDto?) -> Unit,
    modifier: Modifier = Modifier,
    allLabel: String = "All my branches",
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        AssistChip(
            onClick = { open = true },
            label = { Text(selected?.name ?: allLabel, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            leadingIcon = { Icon(Icons.Outlined.Store, contentDescription = null) },
            trailingIcon = { Icon(Icons.Outlined.ArrowDropDown, contentDescription = "Choose branch") },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            DropdownMenuItem(text = { Text(allLabel) }, onClick = { onSelect(null); open = false })
            branches.forEach { branch ->
                DropdownMenuItem(text = { Text(branch.name) }, onClick = { onSelect(branch); open = false })
            }
        }
    }
}
