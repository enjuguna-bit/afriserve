package com.afriserve.loanofficer.core.ui.brand

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.TopAppBarColors
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** Navy top bar for the officer app's detail screens (matches BrandTopBar in the other apps). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun brandTopAppBarColors(): TopAppBarColors = TopAppBarDefaults.topAppBarColors(
    containerColor = BrandColors.Navy,
    scrolledContainerColor = BrandColors.Navy,
    titleContentColor = Color.White,
    navigationIconContentColor = Color.White,
    actionIconContentColor = Color.White,
)
