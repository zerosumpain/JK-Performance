package com.jkperformance.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.semantics.semantics
import com.jkperformance.app.net.Preferences
import com.jkperformance.app.net.TabRouter
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.jkperformance.app.net.APIClient
import com.jkperformance.app.net.ActivitiesResponse
import com.jkperformance.app.net.AppSession
import com.jkperformance.app.net.HealthActivity
import com.jkperformance.app.net.HealthDevices
import com.jkperformance.app.net.Me
import com.jkperformance.app.net.Membership
import com.jkperformance.app.net.MonthCharge
import com.jkperformance.app.net.SessionPlan
import com.jkperformance.app.net.SessionQuote
import com.jkperformance.app.net.Weekdays
import com.jkperformance.app.net.Payments
import com.jkperformance.app.net.Subscription
import com.jkperformance.app.net.Plan
import com.jkperformance.app.net.PlansResponse
import com.jkperformance.app.net.isCancellation
import com.jkperformance.app.net.readable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.ZoneId
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.draw.alpha
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale
import com.jkperformance.app.R
import com.jkperformance.app.design.*
import com.jkperformance.app.design.components.*




// MARK: - Account sheet

private enum class AccountRoute { membership, health, notifications, privacy }

/**
 * Account is a sheet from the avatar on Today (atelier-spec.md, IA): one
 * inset grouped list of eight rows. Membership and the plan tour live only
 * here. Shown in a [Sheet]; TabRouter.showMembership opens it at Membership.
 */
@Composable
fun AccountSheet(openMembership: Boolean = false) {
    val session = AppSession
    val context = LocalContext.current
    val dismiss = LocalDismiss.current
    val nav = LocalNav.current
    val scope = rememberCoroutineScope()
    var editingName by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var exportFile by remember { mutableStateOf<File?>(null) }
    var exporting by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmSignOut by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun open(route: AccountRoute) = nav.push {
        when (route) {
            AccountRoute.membership -> MembershipView()
            AccountRoute.health -> HealthDevicesView()
            AccountRoute.notifications -> NotificationsView()
            AccountRoute.privacy -> PrivacyView()
        }
    }

    LaunchedEffect(Unit) {
        if (openMembership) open(AccountRoute.membership)
    }

    val healthDetail = when {
        !HealthSync.optedIn -> "Not connected"
        session.me?.healthSharing == true -> "Connected · shared with JK"
        else -> "Connected · only you"
    }
    val membershipDetail = session.me?.membership?.takeIf { it.isActive }?.let { m ->
        m.renewsOn?.let { "${m.displayName} · renews ${Fmt.dayMonth(it)}" } ?: m.displayName
    } ?: "No plan · Guides from JK"
    val notificationsDetail = if (!Reminders.enabled) "Off" else Reminders.eveningTime?.let { "On · evening reminder $it" } ?: "On"

    suspend fun saveName() {
        val trimmed = name.trim()
        if (trimmed.isEmpty()) return
        try {
            val fresh: Me = APIClient.send("PATCH", "/api/me", body = mapOf("name" to trimmed))
            session.update(fresh)
            error = null
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        }
    }

    suspend fun export() {
        exporting = true
        try {
            val data = APIClient.data("/api/me/export")
            exportFile = withContext(Dispatchers.IO) {
                val dir = File(context.cacheDir, "export").apply { mkdirs() }
                File(dir, "jk-performance-export-${Day.today}.json").apply { writeBytes(data) }
            }
            error = null
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        } finally {
            exporting = false
        }
    }

    suspend fun deleteAccount() {
        deleting = true
        try {
            session.deleteAccount()
            dismiss()
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        } finally {
            deleting = false
        }
    }

    Column(Modifier.jkScreen()) {
        TopBar(title = "Account", leading = {}) { BarButton("Done", bold = true) { dismiss() } }
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(JKSpace.gutter),
            verticalArrangement = Arrangement.spacedBy(JKSpace.xxl),
        ) {
            if (session.canReturnToCoach) {
                Column(verticalArrangement = Arrangement.spacedBy(JKSpace.s)) {
                    Text("You're looking round as the demo client. Nothing here is a real client's data.",
                        style = JKType.caption, color = JKColors.textSecondary)
                    SecondaryButton("Back to coach", onClick = { scope.launch { session.returnToCoach() } })
                }
            }
            Column(Modifier.jkSurface(SurfaceVariant.Group, padding = 0.dp)) {
                AccountRowLabel(IconKey.account, "Name", session.me?.name ?: "", chevron = false) {
                    name = session.me?.name ?: ""
                    editingName = true
                }
                GroupDivider()
                AccountRowLabel(IconKey.goal, "Membership", membershipDetail) { open(AccountRoute.membership) }
                GroupDivider()
                AccountRowLabel(IconKey.fromHealth, "Health Connect", healthDetail) { open(AccountRoute.health) }
                GroupDivider()
                AccountRowLabel(IconKey.notifications, "Notifications", notificationsDetail) { open(AccountRoute.notifications) }
                GroupDivider()
                val file = exportFile
                if (file != null) {
                    AccountRowLabel(IconKey.download, "Your data", "Share ${file.name}", chevron = false) { shareFile(context, file) }
                } else {
                    AccountRowLabel(
                        IconKey.download, "Your data", if (exporting) "Preparing…" else "Download a copy, as JSON",
                        chevron = false, enabled = !exporting,
                    ) { scope.launch { export() } }
                }
                GroupDivider()
                AccountRowLabel(IconKey.lock, "Privacy", "What we store and why") { open(AccountRoute.privacy) }
            }
            Column(Modifier.jkSurface(SurfaceVariant.Group, padding = 0.dp)) {
                AccountRowLabel(IconKey.close, "Sign out", null, chevron = false) { confirmSignOut = true }
                GroupDivider()
                AccountRowLabel(
                    IconKey.delete, "Delete account",
                    if (deleting) "Deleting…" else "Erases your account, sessions and photos",
                    chevron = false, enabled = !deleting,
                ) { confirmDelete = true }
            }
            error?.let { ErrorBanner(it) }
        }
    }

    if (editingName) {
        NameAlert(
            name = name,
            onNameChange = { name = it },
            onCancel = { editingName = false },
            onSave = {
                editingName = false
                scope.launch { saveName() }
            },
        )
    }
    if (confirmSignOut) {
        ConfirmationDialog(
            title = "Sign out?",
            message = "You can sign back in at any time.",
            destructive = "Sign out",
            onConfirm = {
                confirmSignOut = false
                dismiss()
                scope.launch { session.signOut() }
            },
            onDismiss = { confirmSignOut = false },
        )
    }
    if (confirmDelete) {
        ConfirmationDialog(
            title = "Delete your account?",
            message = "This permanently erases your account and everything stored about you, photos included. It can't be undone.",
            destructive = "Delete account and all data",
            onConfirm = {
                confirmDelete = false
                scope.launch { deleteAccount() }
            },
            onDismiss = { confirmDelete = false },
        )
    }
}

/** A pushed Account screen: the inline bar, then a scrolling column on the gutter. */
@Composable
private fun AccountScreen(spacing: Dp, title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.jkScreen()) {
        TopBar(title = title)
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(JKSpace.gutter),
            verticalArrangement = Arrangement.spacedBy(spacing),
            content = content,
        )
    }
}

/** One row of the Account sheet: glyph, title, one quiet line. */
@Composable
fun AccountRowLabel(
    icon: IconKey,
    title: String,
    detail: String?,
    chevron: Boolean = true,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = JKSize.touchTarget)
            .clickable(enabled = enabled, onClick = onClick)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = JKSpace.l, vertical = JKSpace.m),
        horizontalArrangement = Arrangement.spacedBy(JKSpace.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Glyph(icon, tint = JKColors.textSecondary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(JKSpace.xs)) {
            Text(title, style = JKType.body, color = JKColors.text)
            if (!detail.isNullOrEmpty()) Text(detail, style = JKType.caption, color = JKColors.textSecondary)
        }
        if (chevron) Glyph(IconKey.chevron, size = JKSize.iconSmall, tint = JKColors.textSecondary)
    }
}

// MARK: - Notifications

/** On or off, plus one evening reminder time. Never countdown copy. */
@Composable
fun NotificationsView() {
    val session = AppSession
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val saved = session.me?.preferences?.eveningReminderTime ?: Reminders.eveningTime
    var on by remember { mutableStateOf(Reminders.enabled) }
    var evening by remember { mutableStateOf(saved != null) }
    var time by remember { mutableStateOf(saved ?: "20:30") }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun save() {
        val hhmm = if (evening) time else null
        Reminders.setEveningTime(hhmm)
        Reminders.refresh(session.gate, Preferences(notificationsOn = Reminders.enabled, eveningReminderTime = hhmm))
        // A null time switches the evening reminder off, so it is sent explicitly.
        val body = buildJsonObject {
            put("notificationsOn", Reminders.enabled)
            put("eveningReminderTime", hhmm?.let { JsonPrimitive(it) } ?: JsonNull)
        }
        if (runCatching { APIClient.send<Preferences, JsonObject>("PUT", "/api/me/preferences", body) }.isSuccess) {
            session.refreshMe()
        }
    }

    suspend fun setOn(value: Boolean) {
        if (value) {
            if (!Reminders.enable(checkIn = session.gate.checkin)) {
                error = "Notifications are off for JK Performance. Turn them on in Settings › Notifications."
                on = Reminders.enabled
                return
            }
        } else {
            Reminders.disable()
        }
        on = Reminders.enabled
        error = null
        save()
    }

    AccountScreen(spacing = JKSpace.xxl, title = "Notifications") {
        Column(Modifier.jkSurface(SurfaceVariant.Group, padding = 0.dp)) {
            SwitchRow("Notifications", "JK's replies and letters, and an hour before each session", on) { scope.launch { setOn(it) } }
            if (on) {
                GroupDivider()
                SwitchRow("An evening reminder", null, evening) {
                    evening = it
                    scope.launch { save() }
                }
                if (evening) {
                    GroupDivider()
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = JKSize.touchTarget)
                            .clickable {
                                val (h, m) = time.split(":").let { (it.getOrNull(0)?.toIntOrNull() ?: 20) to (it.getOrNull(1)?.toIntOrNull() ?: 30) }
                                android.app.TimePickerDialog(context, { _, hour, minute ->
                                    time = "%02d:%02d".format(hour, minute)
                                    scope.launch { save() }
                                }, h, m, true).show()
                            }
                            .padding(JKSpace.l),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Time", style = JKType.body, color = JKColors.text, modifier = Modifier.weight(1f))
                        Text(time, style = JKType.body.monospacedDigit(), color = JKColors.textSecondary)
                    }
                }
            }
        }
        error?.let { ErrorBanner(it) }
    }
}

@Composable
private fun SwitchRow(title: String, detail: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = JKSize.touchTarget).padding(JKSpace.l),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(JKSpace.m),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(JKSpace.xs)) {
            Text(title, style = JKType.body, color = JKColors.text)
            if (detail != null) Text(detail, style = JKType.caption, color = JKColors.textSecondary)
        }
        JKSwitch(checked = checked, onCheckedChange = onChange)
    }
}

// MARK: - Privacy

@Composable
fun PrivacyView() {
    val uriHandler = LocalUriHandler.current
    AccountScreen(spacing = JKSpace.l, title = "Privacy") {
        Text(
            "Your account, sessions, habits, check-ins, messages and photos are stored so JK can coach you. " +
                "Health Connect data is read only with your permission and shared with JK only if you say so. " +
                "Photos are private to you and JK.",
            style = JKType.body, color = JKColors.text,
        )
        // F19: a client's voice-note transcription choice (absent on a server that predates it).
        if (!AppSession.isCoach && AppSession.me?.features?.voiceTranscription != null) VoicePrivacySection()
        TextButton("Read the privacy policy", onClick = { runCatching { uriHandler.openUri(APIClient.privacyURL) } })
        Text(
            "Acknowledgements",
            style = JKType.callout,
            color = JKColors.text,
            modifier = Modifier.heightIn(min = JKSize.touchTarget).navLink { AcknowledgementsView() }.padding(vertical = JKSpace.m),
        )
    }
}

/** The iPhone's ShareLink: the system share sheet with the export file. */
private fun shareFile(context: Context, file: File) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.export", file)
    val send = Intent(Intent.ACTION_SEND)
        .setType("application/json")
        .putExtra(Intent.EXTRA_STREAM, uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try {
        context.startActivity(Intent.createChooser(send, null))
    } catch (_: ActivityNotFoundException) {
        // Nothing on the phone can receive a file; the row stays for another try.
    }
}

/** `.alert("Your name")` with a text field, Cancel and Save. */
@Composable
private fun NameAlert(name: String, onNameChange: (String) -> Unit, onCancel: () -> Unit, onSave: () -> Unit) {
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("Your name", style = JKType.headline, color = JKColors.text) },
        text = {
            val style = JKType.body.copy(color = JKColors.text)
            BasicTextField(
                value = name,
                onValueChange = onNameChange,
                singleLine = true,
                textStyle = style,
                cursorBrush = SolidColor(JKColors.text),
                modifier = Modifier.fillMaxWidth(),
                decorationBox = { field ->
                    Box(Modifier.fillMaxWidth().background(JKColors.raised, JKShape.chip).padding(horizontal = 10.dp, vertical = 8.dp)) {
                        if (name.isEmpty()) Text("Name", style = style, color = JKColors.textTertiary)
                        field()
                    }
                },
            )
        },
        dismissButton = { TextButton(onClick = onCancel) { Text("Cancel", style = JKType.body, color = JKColors.text) } },
        confirmButton = { TextButton(onClick = onSave) { Text("Save", style = JKType.body.semibold(), color = JKColors.text) } },
        containerColor = JKColors.raised,
        shape = JKShape.card,
    )
}

/**
 * `.confirmationDialog(titleVisibility: .visible)` with a message, one
 * destructive action and Cancel — as a dark alert rather than an action sheet.
 */
@Composable
private fun ConfirmationDialog(
    title: String, message: String, destructive: String, onConfirm: () -> Unit, onDismiss: () -> Unit, dismiss: String = "Cancel",
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title, style = JKType.headline, color = JKColors.text) },
        text = { Text(message, style = JKType.caption, color = JKColors.textSecondary) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(destructive, style = JKType.body.semibold(), color = JKColors.text) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(dismiss, style = JKType.body, color = JKColors.textSecondary) } },
        containerColor = JKColors.raised,
        shape = JKShape.card,
    )
}

/** SwiftUI's `Toggle` with `.tint(.green)`: white thumb, green track when on, grey when off. */
@Composable
private fun IOSSwitch(checked: Boolean, enabled: Boolean = true, onCheckedChange: (Boolean) -> Unit) {
    JKSwitch(
        checked = checked,
        onCheckedChange = onCheckedChange,
        enabled = enabled
    )
}

/** An account row: icon tile, title over detail, and a trailing symbol (a spinner while it works). */
@Composable
private fun RowLabel(title: String, detail: String, systemName: String, trailing: String?, modifier: Modifier = Modifier) {
    Row(
        modifier.jkSurface(padding = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RowGlyph(IconKey.fromSymbol(systemName))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = JKType.callout.semibold(), color = JKColors.text)
            Text(detail, style = JKType.caption, color = JKColors.textTertiary)
        }
        if (trailing != null) Glyph(IconKey.fromSymbol(trailing), JKType.caption, JKColors.textTertiary) else ProgressView(tint = JKColors.textSecondary, size = 16.dp)
    }
}

/** A NavigationLink row on the Account screen: icon tile, title over detail, chevron. */
@Composable
fun AccountLink(title: String, detail: String, systemName: String, destination: @Composable () -> Unit) {
    Row(
        Modifier.navLink(destination = destination).jkSurface(padding = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RowGlyph(IconKey.fromSymbol(systemName))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = JKType.callout.semibold(), color = JKColors.text)
            Text(detail, style = JKType.caption, color = JKColors.textTertiary)
        }
        Glyph(IconKey.chevron, JKType.caption, JKColors.textTertiary)
    }
}

// MARK: - Health & devices


/** The unboxed leading glyph for a device row. */
@Composable
private fun GlyphTile(systemName: String, size: Dp) = RowGlyph(IconKey.fromSymbol(systemName), slot = size)

/**
 * Third-party wearables reach JK Performance only through Health Connect,
 * so these rows explain rather than pretend to connect.
 */
private data class Wearable(val name: String, val detail: String, val systemName: String)

private val wearables = listOf(
    Wearable("Pixel or Galaxy Watch", "Fitbit or Samsung Health › Health Connect › on", "applewatch"),
    Wearable("WHOOP", "WHOOP app › Health Connect › on", "bolt.heart"),
    Wearable("Oura", "Oura app › Settings › Health Connect", "circle.circle"),
    Wearable("Garmin", "Garmin Connect › Connected apps › Health Connect", "figure.run"),
)

/**
 * Connect Health Connect, and say yes or no to the coach seeing it. Two
 * separate choices: connecting fills habits and progress for the client;
 * sharing lets the coach see daily figures and workouts too.
 */
@Composable
fun HealthDevicesView() {
    val session = AppSession
    val health = HealthSync
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val requestPermissions = rememberHealthPermissionRequest()
    var devices by remember { mutableStateOf<HealthDevices?>(null) }
    var activities by remember { mutableStateOf<List<HealthActivity>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmErase by remember { mutableStateOf(false) }
    var preview by remember { mutableStateOf<HealthSync.Preview?>(null) }
    val isDemo = session.me?.demo == true
    val coachName = session.me?.coach?.name ?: "your coach"
    val sharing = devices?.sharing ?: session.me?.healthSharing ?: false

    suspend fun load() {
        devices = runCatching { APIClient.get<HealthDevices>("/api/health/devices") }.getOrNull()
        if (health.optedIn) {
            runCatching { APIClient.get<ActivitiesResponse>("/api/health/activities") }.getOrNull()?.let { activities = it.activities }
        }
    }

    suspend fun connect(share: Boolean) {
        busy = true
        try {
            if (health.connect(shareWithCoach = share, request = requestPermissions)) {
                error = null
                session.refreshMe()
                load()
            }
        } finally {
            busy = false
        }
    }

    suspend fun tryOnThisPhone() {
        busy = true
        try {
            health.preview(requestPermissions)?.let { preview = it }
        } finally {
            busy = false
        }
    }

    suspend fun share(on: Boolean) {
        busy = true
        try {
            devices = health.setSharing(on)
            error = null
            session.refreshMe()
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        } finally {
            busy = false
        }
    }

    suspend fun erase() {
        busy = true
        try {
            health.disconnectAndErase()
            activities = emptyList()
            error = null
            session.refreshMe()
            load()
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        } finally {
            busy = false
        }
    }

    LaunchedEffect(Unit) { load() }
    // Health Connect may have been installed from the Play Store meanwhile.
    LifecycleResumeEffect(Unit) {
        health.refreshAvailability()
        onPauseOrDispose {}
    }

    Column(Modifier.jkScreen()) {
        TopBar()
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Health Connect", style = JKType.display, color = JKColors.text)
                Text(
                    if (health.optedIn) "Connected. Your habits and progress fill themselves in."
                    else "Connect once and your steps, sleep and workouts fill themselves in.",
                    style = JKType.caption,
                    color = JKColors.textSecondary,
                )
            }
            when {
                isDemo -> DemoTryIt(
                    preview = preview,
                    busy = busy,
                    onTry = { scope.launch { tryOnThisPhone() } },
                    onInstall = { health.openPlayStore(context) },
                )
                health.optedIn -> Connected(
                    coachName = coachName,
                    sharing = sharing,
                    sharingSince = devices?.sharingSince,
                    activityCount = devices?.activityCount,
                    activities = activities,
                    busy = busy,
                    onShare = { on -> scope.launch { share(on) } },
                    onSync = {
                        scope.launch {
                            health.sync()
                            load()
                        }
                    },
                    onDisconnect = { confirmErase = true },
                )
                else -> ConnectCard(
                    coachName = coachName,
                    busy = busy,
                    onConnect = { share -> scope.launch { connect(share) } },
                    onInstall = { health.openPlayStore(context) },
                )
            }
            (error ?: health.lastError)?.let { ErrorBanner(it) }

            Label(text = "Wearables · through Health Connect")
            Column(Modifier.jkSurface(padding = 2.dp)) {
                wearables.forEach { device ->
                    Row(
                        Modifier.fillMaxWidth().padding(10.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        GlyphTile(device.systemName, 30.dp)
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Text(device.name, style = JKType.caption.semibold(), color = JKColors.text)
                            Text(device.detail, style = JKType.caption, color = JKColors.textTertiary)
                        }
                    }
                }
            }
        }
    }

    if (confirmErase) {
        ConfirmationDialog(
            title = "Disconnect Health Connect?",
            message = "Stops syncing and deletes every day and workout sent so far, for you and $coachName. " +
                "Your Health Connect data itself isn't touched.",
            destructive = "Disconnect and delete synced data",
            onConfirm = {
                confirmErase = false
                scope.launch { erase() }
            },
            onDismiss = { confirmErase = false },
        )
    }
}

/** When Health Connect is missing or out of date: Google's Play Store route to it. */
@Composable
private fun InstallHealthConnect(onInstall: () -> Unit) {
    if (!HealthSync.available && HealthSync.installable) {
        SecondaryButton("Get Health Connect", onClick = onInstall)
    }
}

// MARK: Not connected yet

@Composable
private fun ConnectCard(coachName: String, busy: Boolean, onConnect: (Boolean) -> Unit, onInstall: () -> Unit) {
    val available = HealthSync.available
    Column(Modifier.jkSurface(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ReadRow("figure.walk", "Steps, distance and active energy")
            ReadRow("bed.double", "Sleep")
            ReadRow("heart", "Resting and workout heart rate")
            ReadRow("scalemass", "Body weight")
            ReadRow("figure.run", "Workouts: runs, rides, gym sessions and classes")
        }
        Text("Read only: the app never writes to Health Connect.", style = JKType.caption, color = JKColors.textTertiary)
        PrimaryButton(onClick = { onConnect(true) }, enabled = !busy && available) {
            if (busy) ProgressView() else Text("Connect and share with $coachName")
        }
        SecondaryButton("Connect, but keep it to myself", onClick = { onConnect(false) }, enabled = !busy && available)
        InstallHealthConnect(onInstall)
        Text(
            "Sharing lets $coachName see your daily figures and workouts to tailor your plan. You can change either choice here at any time.",
            style = JKType.caption,
            color = JKColors.textTertiary,
        )
    }
}

@Composable
private fun ReadRow(symbol: String, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(20.dp), contentAlignment = Alignment.Center) {
            Glyph(IconKey.fromSymbol(symbol), tint = JKColors.textSecondary)
        }
        Text(text, style = JKType.callout, color = JKColors.text)
    }
}

// MARK: Demo account: the real flow, kept on this phone

@Composable
private fun DemoTryIt(preview: HealthSync.Preview?, busy: Boolean, onTry: () -> Unit, onInstall: () -> Unit) {
    val available = HealthSync.available
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column(Modifier.jkSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                "This is the shared demo account, so nothing from this phone's Health Connect is sent. You can still try the real permission screen and see what the app would read.",
                style = JKType.caption,
                color = JKColors.textSecondary,
            )
            PrimaryButton(onClick = onTry, enabled = !busy && available) {
                if (busy) ProgressView() else Text(if (preview == null) "Try it on this phone" else "Read again")
            }
            if (!available) {
                Text("Health Connect isn't available on this device.", style = JKType.caption, color = JKColors.textTertiary)
            }
            InstallHealthConnect(onInstall)
        }

        if (preview != null) {
            Label(text = "Read from this phone · last 30 days · not sent")
            if (preview.isEmpty) {
                Text(
                    "Nothing could be read. If you said no to some types, change it in Health Connect › App permissions › JK Performance.",
                    style = JKType.caption,
                    color = JKColors.textTertiary,
                )
            } else {
                Column(Modifier.jkSurface(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    PreviewRow("figure.walk", "Steps", preview.averageSteps?.let { "${Fmt.number(it, digits = 0)} a day · ${preview.stepDays} days" })
                    PreviewRow("bed.double", "Sleep", preview.averageSleepMinutes?.let { "${Fmt.duration(it.toDouble())} a night · ${preview.sleepNights} nights" })
                    PreviewRow("scalemass", "Weight", preview.latestWeight?.let { String.format(Locale.UK, "%.1f kg", it) })
                    PreviewRow("figure.run", "Workouts", if (preview.workouts.isEmpty()) null else "${preview.workouts.size}")
                }
                if (preview.workouts.isNotEmpty()) ActivityList(preview.workouts.take(6))
            }
        }
    }
}

@Composable
private fun PreviewRow(symbol: String, title: String, value: String?) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(20.dp), contentAlignment = Alignment.Center) {
            Glyph(IconKey.fromSymbol(symbol), tint = JKColors.textSecondary)
        }
        Text(title, style = JKType.callout, color = JKColors.text, modifier = Modifier.weight(1f))
        Text(value ?: "None", style = JKType.callout, color = if (value == null) JKColors.textTertiary else JKColors.text)
    }
}

/** Up to six workouts in a card, hairlines between. */
@Composable
private fun ActivityList(items: List<HealthActivity>) {
    Column(Modifier.jkSurface(padding = 4.dp)) {
        items.forEachIndexed { i, a ->
            ActivityRow(activity = a)
            if (i != items.lastIndex) HorizontalDivider(thickness = 0.5.dp, color = JKColors.hairline)
        }
    }
}

// MARK: Connected

@Composable
private fun Connected(
    coachName: String,
    sharing: Boolean,
    sharingSince: java.time.Instant?,
    activityCount: Int?,
    activities: List<HealthActivity>,
    busy: Boolean,
    onShare: (Boolean) -> Unit,
    onSync: () -> Unit,
    onDisconnect: () -> Unit,
) {
    val health = HealthSync
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Column(Modifier.jkSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Share with $coachName", style = JKType.callout.semibold(), color = JKColors.text)
                    Text(
                        if (sharing) "Sees your daily figures and workouts" + (sharingSince?.let { " · since ${Fmt.dayMonth(it)}" } ?: "")
                        else "Only you see your Health Connect data",
                        style = JKType.caption,
                        color = JKColors.textTertiary,
                    )
                }
                IOSSwitch(sharing, enabled = !busy, onCheckedChange = onShare)
            }
            HorizontalDivider(thickness = 0.5.dp, color = JKColors.hairline)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Last synced", style = JKType.caption, color = JKColors.textTertiary)
                    Text(health.lastSync?.let { Fmt.relative(it) } ?: "Not yet", style = JKType.callout, color = JKColors.text)
                }
                SecondaryButton(onClick = onSync, modifier = Modifier.width(110.dp), enabled = !health.syncing) {
                    if (health.syncing) ProgressView(tint = JKColors.textSecondary, size = 16.dp) else Text("Sync now")
                }
            }
        }

        Label(text = "Recent workouts", trailing = if (activities.isEmpty()) null else "${activityCount ?: activities.size} synced")
        if (activities.isEmpty()) {
            Text("No workouts in the last four weeks. Anything your Watch, WHOOP or Garmin records shows up here.",
                style = JKType.caption, color = JKColors.textTertiary)
        } else {
            ActivityList(activities.take(6))
        }

        SecondaryButton("Disconnect Health Connect", onClick = onDisconnect, enabled = !busy)
        Text("To stop Android sharing entirely: Health Connect › App permissions › JK Performance.",
            style = JKType.caption, color = JKColors.textTertiary)
    }
}

/** One Health Connect workout: icon, type, when, and the figures. */
@Composable
fun ActivityRow(activity: HealthActivity) {
    Row(
        Modifier.fillMaxWidth().padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RowGlyph(IconKey.fromSymbol(activitySymbol(activity.type)), slot = 32.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(activity.type, style = JKType.callout.semibold(), color = JKColors.text)
            Text("${Fmt.weekday(activity.start)} ${Fmt.dayMonth(activity.start)} · ${Fmt.time(activity.start)}",
                style = JKType.caption, color = JKColors.textTertiary)
        }
        Text(activity.detail, style = JKType.caption, color = JKColors.textSecondary, textAlign = TextAlign.End)
    }
}

/** The SF Symbol for a workout type (Swift `ActivityRow.symbol`). */
fun activitySymbol(type: String): String = when (type) {
    "Running" -> "figure.run"
    "Walking", "Hiking" -> "figure.walk"
    "Cycling" -> "figure.outdoor.cycle"
    "Swimming" -> "figure.pool.swim"
    "Rowing" -> "figure.rower"
    "Yoga", "Pilates", "Flexibility", "Cooldown" -> "figure.mind.and.body"
    "Strength training", "Functional strength", "Core training", "Cross training" -> "dumbbell"
    "HIIT", "Mixed cardio" -> "bolt.heart"
    "Boxing", "Kickboxing", "Martial arts" -> "figure.boxing"
    else -> "figure.mixed.cardio"
}

// MARK: - Membership

private enum class Billing(val label: String, val interval: String) {
    monthly("Monthly", "month"), annual("Annual", "year");

    companion object {
        fun of(interval: String?): Billing = if (interval == "year") annual else monthly
    }
}

/** "£149 / month", "£990 / year", or "£45 / session" for Per session (monthly only). */
private fun priceLine(p: Plan, billing: Billing): String {
    if (p.isPerSession) return "${Fmt.pounds(p.sessionPence ?: 0)} / session"
    val pence = if (billing == Billing.monthly) p.monthlyPence else p.annualPence
    return "${Fmt.pounds(pence)} / ${billing.interval}"
}

/** "December" for "2026-12". */
private fun monthName(month: String): String = Day.date("$month-01")?.let { Fmt.month(it) } ?: month

/** The 1st of next month in London, when schedule changes and flat ↔ Per session switches start: "1 Jan". */
private fun nextFirst(): String =
    Fmt.dayMonth(LocalDate.now(ZoneId.of("Europe/London")).plusMonths(1).withDayOfMonth(1))

/** "December: 10 sessions · £450". */
private fun monthLine(m: MonthCharge): String =
    "${monthName(m.month)}: ${if (m.sessions == 1) "1 session" else "${m.sessions} sessions"} · ${Fmt.pounds(m.pence)}"

/** What the schedule step's button does. */
private enum class ScheduleMode {
    /** Payments off: picked free through `POST /api/me/membership`. */
    test,
    /** No subscription: Stripe Checkout. */
    subscribe,
    /** Already on Per session: a new schedule from the 1st. */
    change,
    /** On a monthly plan: switch to Per session from the 1st (or Checkout without a saved card). */
    switchTo,
}

/**
 * Membership, from /api/plans and /api/payments (docs/design/stripe.md, "Apps").
 * With payments off it is the testing picker (`POST /api/me/membership`, no
 * charge). With Stripe on: Subscribe through Checkout in a Custom Tab, or for
 * a subscriber the renewal line, switching plan, cancel or keep, and Manage
 * billing (the Stripe portal). The Per session plan adds a schedule step
 * ([SessionScheduleView]). See [Payments].
 */
@Composable
fun MembershipView(preselect: String? = null) {
    val session = AppSession
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var billing by remember { mutableStateOf(Billing.monthly) }
    var plans by remember { mutableStateOf<List<Plan>?>(null) }
    var featureNames by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var picked by remember { mutableStateOf(preselect) }
    var showTour by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf<String?>(null) }
    var confirmSwitch by remember { mutableStateOf(false) }
    var confirmCancel by remember { mutableStateOf(false) }
    var scheduleMode by remember { mutableStateOf<ScheduleMode?>(null) }

    val membership = session.me?.membership
    val current = membership?.plan ?: "none"
    val subscription = membership?.subscription?.takeIf { it.isLive }
    val payments = Payments.status
    val sessionPlanOffer = plans?.firstOrNull { it.isPerSession }
    val onPerSession = plans?.firstOrNull { it.id == current }?.isPerSession == true || membership?.sessionPlan != null

    suspend fun load() {
        try {
            val (reply, _) = coroutineScope {
                val p = async { APIClient.get<PlansResponse>("/api/plans") }
                val s = async { Payments.load() }
                // The plan may have changed in the portal or on the desk since /api/me was read.
                launch { session.refreshMe() }
                p.await() to s.await()
            }
            featureNames = reply.features.associate { it.id to it.title }
            session.me?.membership?.subscription?.let { billing = Billing.of(it.interval) }
            plans = reply.plans
            error = null
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            error = e.readable
        }
    }

    /** Runs one payment action with the button's spinner and the error line under it. */
    fun act(work: suspend () -> Unit) {
        scope.launch {
            saving = true
            saveError = null
            try {
                work()
            } catch (e: Exception) {
                if (e.isCancellation) throw e
                saveError = e.readable
            } finally {
                saving = false
            }
        }
    }

    fun openPortal() = act { Payments.open(context, Payments.portal()) }

    /** Picking a plan card; Per session can't be picked while Annual is showing. */
    fun pick(p: Plan) {
        if (p.isPerSession && billing == Billing.annual) return
        picked = p.id
    }

    LaunchedEffect(Unit) { load() }
    LaunchedEffect(membership) { Payments.settle(membership) }

    Column(Modifier.jkScreen()) {
        TopBar("Membership")
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(JKSpace.xs)) {
                Text("Membership", style = JKType.display, color = JKColors.text)
                if (payments != null && !payments.enabled) {
                    Text("Testing build: switching plans takes no payment.", style = JKType.caption, color = JKColors.textSecondary)
                }
            }
            if (subscription?.isPastDue == true) {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(JKSpace.s)) {
                    ErrorBanner("Your last payment failed")
                    SecondaryButton("Update card", onClick = { openPortal() }, enabled = !saving)
                }
            }
            // Your plan, JK's rhythm for it in one quiet line, and what it includes.
            Column(Modifier.fillMaxWidth().jkSurface(padding = JKSpace.l), verticalArrangement = Arrangement.spacedBy(JKSpace.s)) {
                Text(membership?.displayName ?: "No plan", style = JKType.headline, color = JKColors.text)
                Text(membershipRhythm(current), style = quoteStyle(inSheet = true), color = JKColors.text)
                val plan = plans?.firstOrNull { it.id == current }
                if (plan != null && plan.featureIds.isNotEmpty()) {
                    Text(
                        plan.featureIds.mapNotNull { id -> featureNames[id] }.joinToString(" · "),
                        style = JKType.caption, color = JKColors.textSecondary,
                    )
                }
            }
            if (Payments.confirming) {
                Row(
                    Modifier.fillMaxWidth().jkSurface(padding = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ProgressView(tint = JKColors.text)
                    Text("Confirming your payment…", style = JKType.callout, color = JKColors.text)
                }
            } else if (Payments.stillConfirming) {
                Text(
                    "Still confirming — it'll show here shortly.",
                    style = JKType.caption, color = JKColors.textSecondary, modifier = Modifier.fillMaxWidth(),
                )
            }

            Row(
                Modifier.clip(JKShape.card).clickable { showTour = true }.jkSurface(padding = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RowGlyph(IconKey.guide)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Take the tour", style = JKType.callout.semibold(), color = JKColors.text)
                    Text("What each plan includes, step by step", style = JKType.caption, color = JKColors.textTertiary)
                }
                Glyph(IconKey.chevron, JKType.caption, JKColors.textTertiary)
            }

            Loadable(plans, error, retry = { load() }) { list ->
                val status = payments ?: Payments.Status()
                val paid = list.filter { !it.isFree }
                @Composable
                fun cards(shown: List<Plan>, target: String?) {
                    Segmented(Billing.entries, billing, { billing = it }) { it.label }
                    shown.forEach { p ->
                        PlanCard(
                            p, billing = billing, current = current, selected = target == p.id,
                            sessionPlan = membership?.sessionPlan?.takeIf { p.id == current },
                        ) { pick(p) }
                    }
                }
                when {
                    // 2. Payments off: the testing picker, as before. Per session goes through the schedule step.
                    !status.enabled -> {
                        val target = picked ?: current
                        cards(list, target)
                        membership?.takeIf { it.isActive }?.let { MembershipFacts(it, subscription = null) }
                        saveError?.let { ErrorBanner(it) }
                        val targetPlan = list.firstOrNull { it.id == target }
                        if (targetPlan?.isPerSession == true) {
                            PrimaryButton(onClick = { scheduleMode = ScheduleMode.test }, enabled = !saving) {
                                Text(if (target == current) "Change schedule (test, no charge)" else "Choose your sessions")
                            }
                        } else {
                            val buttonTitle = if (target == current) "Current plan" else {
                                "Switch to ${targetPlan?.name ?: Fmt.planName(target)} (test, no charge)"
                            }
                            PrimaryButton(
                                onClick = {
                                    act {
                                        val fresh: Me = APIClient.send("POST", "/api/me/membership", body = mapOf("plan" to target))
                                        session.update(fresh)
                                        picked = null
                                    }
                                },
                                enabled = !saving && target != current,
                            ) {
                                if (saving) ProgressView() else Text(buttonTitle)
                            }
                        }
                        Text(
                            "No charge is made while payments are off.",
                            style = JKType.caption,
                            color = JKColors.textTertiary,
                            textAlign = TextAlign.Center,
                        )
                    }

                    // 4–5. Subscribed: renewal, switch, cancel or keep, the portal; Per session adds its schedule.
                    subscription != null -> {
                        membership?.let { MembershipFacts(it, subscription) }
                        val m = membership
                        val sw = m?.switch
                        if (m != null && sw != null) {
                            Column(Modifier.fillMaxWidth().jkSurface(), verticalArrangement = Arrangement.spacedBy(JKSpace.s)) {
                                Text("From ${Fmt.dayMonth(sw.from)}: ${sw.summary}", style = JKType.callout.semibold(), color = JKColors.text)
                                Text("${m.displayName} carries on until then.", style = JKType.caption, color = JKColors.textSecondary)
                                SecondaryButton(
                                    "Keep current plan",
                                    onClick = {
                                        // The current plan again (with its interval and schedule) calls the switch off.
                                        val sp = m.sessionPlan
                                        act {
                                            Payments.change(current, subscription.interval, sp?.let { Payments.Schedule(it.perWeek, it.days) })
                                        }
                                    },
                                    enabled = !saving,
                                    small = true,
                                )
                            }
                        }
                        if (onPerSession && status.canPurchase && !subscription.cancelAtPeriodEnd) {
                            SecondaryButton("Change schedule", onClick = { scheduleMode = ScheduleMode.change }, enabled = !saving)
                        }
                        if (status.canPurchase) {
                            val target = picked ?: current
                            val plan = paid.firstOrNull { it.id == target }
                            val changing = target != current || (plan?.isPerSession == false && billing.interval != subscription.interval)
                            cards(paid, target)
                            saveError?.let { ErrorBanner(it) }
                            if (changing && plan != null) {
                                PrimaryButton(
                                    onClick = { if (plan.isPerSession) scheduleMode = ScheduleMode.switchTo else confirmSwitch = true },
                                    enabled = !saving,
                                ) {
                                    if (saving) ProgressView() else Text("Switch to ${plan.name} — ${priceLine(plan, billing)}")
                                }
                            }
                        } else {
                            saveError?.let { ErrorBanner(it) }
                        }
                        if (subscription.cancelAtPeriodEnd) {
                            PrimaryButton(
                                onClick = { act { Payments.change(current, subscription.interval) } },
                                enabled = !saving,
                            ) { if (saving) ProgressView() else Text("Keep membership") }
                        }
                        SecondaryButton("Manage billing", onClick = { openPortal() }, enabled = !saving)
                        if (!subscription.cancelAtPeriodEnd) {
                            TextButton(onClick = { confirmCancel = true }, enabled = !saving) {
                                Text("Cancel membership", color = JKColors.textSecondary)
                            }
                        }
                    }

                    // 3. No subscription: choose a plan and pay through Stripe Checkout.
                    status.canPurchase -> {
                        val target = picked?.takeIf { id -> paid.any { it.id == id } }
                            ?: current.takeIf { id -> paid.any { it.id == id } }
                            ?: paid.firstOrNull { it.isFeatured }?.id
                            ?: paid.firstOrNull()?.id
                        cards(paid, target)
                        if (Payments.lastReturn == "cancelled") {
                            Text("Payment cancelled. Nothing was charged.", style = JKType.caption, color = JKColors.textSecondary)
                        }
                        saveError?.let { ErrorBanner(it) }
                        val plan = paid.firstOrNull { it.id == target }
                        if (plan != null) {
                            PrimaryButton(
                                onClick = {
                                    if (plan.isPerSession) scheduleMode = ScheduleMode.subscribe
                                    else act { Payments.open(context, Payments.checkout(plan.id, billing.interval)) }
                                },
                                enabled = !saving && !Payments.confirming,
                            ) {
                                if (saving) ProgressView() else Text("Subscribe — ${priceLine(plan, billing)}")
                            }
                        }
                        Text(
                            "Paid by card through Stripe. Cancel any time.",
                            style = JKType.caption,
                            color = JKColors.textTertiary,
                            textAlign = TextAlign.Center,
                        )
                    }

                    // 6. Purchasing hidden for this platform: the plan and the portal only.
                    else -> {
                        membership?.takeIf { it.isActive }?.let { MembershipFacts(it, subscription = null) }
                        saveError?.let { ErrorBanner(it) }
                        if (current == "none") {
                            Text("Ask JK how to join", style = JKType.callout, color = JKColors.textSecondary)
                        } else {
                            SecondaryButton("Manage billing", onClick = { openPortal() }, enabled = !saving)
                        }
                    }
                }
            }
        }
    }

    if (showTour) {
        // Choosing a plan at the end of the tour picks it here.
        Sheet(onDismiss = { showTour = false }) {
            PlanTourView(onChoose = { id ->
                picked = id
                if (plans?.firstOrNull { it.id == id }?.isPerSession == true) billing = Billing.monthly
                showTour = false
            })
        }
    }

    val mode = scheduleMode
    if (mode != null && sessionPlanOffer != null) {
        val existing = membership?.sessionPlan
        val start = existing?.pending?.let { Payments.Schedule(it.perWeek, it.days) }
            ?: existing?.let { Payments.Schedule(it.perWeek, it.days) }
        Sheet(onDismiss = { scheduleMode = null }) {
            SessionScheduleView(
                plan = sessionPlanOffer,
                initial = start,
                mode = mode,
                sessionPence = existing?.sessionPence ?: sessionPlanOffer.sessionPence ?: 0,
            ) { schedule ->
                when (mode) {
                    ScheduleMode.test -> {
                        val fresh: Me = APIClient.send(
                            "POST", "/api/me/membership", body = Payments.body("session", interval = null, schedule = schedule),
                        )
                        session.update(fresh)
                    }
                    ScheduleMode.subscribe -> Payments.open(context, Payments.checkout("session", "month", schedule))
                    ScheduleMode.change -> Payments.change("session", interval = null, schedule = schedule)
                    ScheduleMode.switchTo -> try {
                        Payments.change("session", "month", schedule)
                    } catch (e: Exception) {
                        if (!Payments.needsCheckout(e)) throw e
                        Payments.open(context, Payments.checkout("session", "month", schedule))
                    }
                }
                picked = null
                scheduleMode = null
            }
        }
    }

    val switchTo = plans?.firstOrNull { it.id == (picked ?: current) }
    if (confirmSwitch && subscription != null && switchTo != null) {
        ConfirmationDialog(
            title = "Switch to ${switchTo.name} — ${priceLine(switchTo, billing)}",
            // Per session ↔ a monthly plan changes on the 1st; monthly ↔ monthly is prorated now.
            message = if (onPerSession) "Your switch starts on ${nextFirst()}."
            else "You pay or are credited the difference for the rest of this billing period.",
            destructive = "Switch",
            onConfirm = {
                confirmSwitch = false
                act {
                    try {
                        Payments.change(switchTo.id, billing.interval)
                    } catch (e: Exception) {
                        if (!Payments.needsCheckout(e)) throw e
                        Payments.open(context, Payments.checkout(switchTo.id, billing.interval))
                    }
                    picked = null
                }
            },
            onDismiss = { confirmSwitch = false },
        )
    }
    if (confirmCancel && subscription != null) {
        val ends = Fmt.dayMonth(membership?.renewsOn ?: subscription.currentPeriodEnd)
        ConfirmationDialog(
            title = "Cancel membership?",
            message = "${membership?.displayName ?: "Your plan"} carries on until $ends, then stops. Nothing more is charged.",
            destructive = "Cancel membership",
            dismiss = "Keep membership",
            onConfirm = {
                confirmCancel = false
                act { Payments.change("none", subscription.interval) }
            },
            onDismiss = { confirmCancel = false },
        )
    }
}

/**
 * The Per session schedule step: sessions a week (1…maxPerWeek), exactly that
 * many weekdays, and a live quote from `/api/plans/session-quote` — this
 * month's first charge and the months ahead. `submit` does the mode's work
 * (Checkout, a schedule change, a switch, or the testing pick) and closes.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SessionScheduleView(
    plan: Plan,
    initial: Payments.Schedule?,
    mode: ScheduleMode,
    sessionPence: Int,
    submit: suspend (Payments.Schedule) -> Unit,
) {
    val dismiss = LocalDismiss.current
    val scope = rememberCoroutineScope()
    val max = (plan.maxPerWeek ?: 3).coerceIn(1, 5)
    var perWeek by remember { mutableIntStateOf((initial?.perWeek ?: minOf(2, max)).coerceIn(1, max)) }
    // Kept in the order chosen, so a tap past the limit drops the oldest pick.
    var days by remember { mutableStateOf(initial?.days.orEmpty().take(perWeek)) }
    var quote by remember { mutableStateOf<SessionQuote?>(null) }
    var quoteError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf(false) }

    val schedule = Payments.Schedule(perWeek, days)
    val unchanged = initial != null && initial.perWeek == perWeek && initial.days.toSet() == days.toSet()

    LaunchedEffect(perWeek, days) {
        quote = null
        quoteError = null
        if (!schedule.isComplete) return@LaunchedEffect
        delay(350) // debounce: a quick run of taps asks once
        try {
            quote = Payments.quote(schedule)
        } catch (e: Exception) {
            if (e.isCancellation) throw e
            quoteError = e.readable
        }
    }

    fun run() {
        scope.launch {
            saving = true
            error = null
            try {
                submit(schedule)
            } catch (e: Exception) {
                if (e.isCancellation) throw e
                error = e.readable
            } finally {
                saving = false
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar("Your sessions", leading = { BarButton("Cancel") { dismiss() } })
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(JKSpace.xs)) {
                Text(plan.name, style = JKType.display, color = JKColors.text)
                Text(
                    "${Fmt.pounds(sessionPence)} a session, charged on the 1st for that month's sessions.",
                    style = JKType.caption, color = JKColors.textSecondary,
                )
            }
            Column(Modifier.fillMaxWidth().jkSurface(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                CoachStepper(
                    label = if (perWeek == 1) "1 session a week" else "$perWeek sessions a week",
                    value = perWeek, range = 1..max,
                    onValueChange = { n ->
                        perWeek = n
                        if (days.size > n) days = days.takeLast(n)
                    },
                )
                Text(
                    if (days.size == perWeek) "Your days" else "Choose ${perWeek - days.size} more ${if (perWeek - days.size == 1) "day" else "days"}",
                    style = JKType.caption, color = JKColors.textSecondary,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(JKSpace.s), verticalArrangement = Arrangement.spacedBy(JKSpace.s)) {
                    Weekdays.codes.forEach { code ->
                        Chip(Weekdays.short(code), selected = code in days) {
                            days = when {
                                code in days -> days - code
                                days.size < perWeek -> days + code
                                else -> days.drop(1) + code
                            }
                        }
                    }
                }
            }

            // The quote: what is charged now, then the months ahead.
            Column(Modifier.fillMaxWidth().jkSurface(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val q = quote
                when {
                    !schedule.isComplete -> Text("Pick your days to see the price.", style = JKType.caption, color = JKColors.textTertiary)
                    quoteError != null -> Text(quoteError ?: "", style = JKType.caption, color = JKColors.textSecondary)
                    q == null -> ProgressView(tint = JKColors.text)
                    else -> {
                        q.months.firstOrNull()?.let { Text(monthLine(it), style = JKType.callout.semibold(), color = JKColors.text) }
                        q.months.drop(1).forEach { Text(monthLine(it), style = JKType.caption, color = JKColors.textSecondary) }
                        val firstDay = q.months.firstOrNull()?.let { Fmt.dayMonth("${it.month}-01") } ?: nextFirst()
                        val first = when (mode) {
                            ScheduleMode.subscribe ->
                                if (q.first.sessions > 0) {
                                    "Today: ${Fmt.pounds(q.first.pence)} for ${if (q.first.sessions == 1) "1 session" else "${q.first.sessions} sessions"} this month"
                                } else {
                                    "Nothing to pay until $firstDay"
                                }
                            ScheduleMode.change -> "Your new schedule starts on $firstDay."
                            ScheduleMode.switchTo -> "Your switch starts on $firstDay."
                            ScheduleMode.test -> "No charge is made while payments are off."
                        }
                        Text(first, style = JKType.caption, color = JKColors.text)
                    }
                }
            }

            error?.let { ErrorBanner(it) }
            val title = when (mode) {
                ScheduleMode.subscribe -> "Subscribe — ${Fmt.pounds(sessionPence)} / session"
                ScheduleMode.change -> "Change schedule"
                ScheduleMode.switchTo -> "Switch to ${plan.name} — ${Fmt.pounds(sessionPence)} / session"
                ScheduleMode.test -> "Save (test, no charge)"
            }
            PrimaryButton(
                onClick = { if (mode == ScheduleMode.switchTo) confirm = true else run() },
                enabled = !saving && schedule.isComplete && !(mode == ScheduleMode.change && unchanged),
            ) {
                if (saving) ProgressView() else Text(title)
            }
            Text(
                "No refunds: a session cancelled in time can be rebooked that month; credits don't roll over.",
                style = JKType.caption, color = JKColors.textTertiary, textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }

    if (confirm) {
        ConfirmationDialog(
            title = "Switch to ${plan.name} — ${Fmt.pounds(sessionPence)} / session",
            message = "Your switch starts on ${nextFirst()}.",
            destructive = "Switch",
            onConfirm = {
                confirm = false
                run()
            },
            onDismiss = { confirm = false },
        )
    }
}

/** Renews or ends, how it is billed, the session credits, and a Per session schedule with this and next month. */
@Composable
private fun MembershipFacts(m: Membership, subscription: Subscription?) {
    Column(Modifier.fillMaxWidth().jkSurface(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        @Composable
        fun fact(label: String, value: String) {
            Row {
                Text(label, style = JKType.caption, color = JKColors.textSecondary, modifier = Modifier.weight(1f))
                Text(value, style = JKType.caption, color = JKColors.textSecondary, textAlign = TextAlign.End)
            }
        }
        m.sessionPlan?.let { sp ->
            fact("Schedule", Weekdays.schedule(sp.perWeek, sp.days))
            sp.thisMonth?.let { fact(monthName(it.month), "${it.sessions} sessions · ${Fmt.pounds(it.pence)}") }
            sp.nextMonth?.let { fact(monthName(it.month), "${it.sessions} sessions · ${Fmt.pounds(it.pence)}") }
        }
        val day = m.renewsOn ?: subscription?.currentPeriodEnd
        day?.let { fact(if (subscription?.cancelAtPeriodEnd == true) "Ends" else "Renews", Fmt.dayMonth(it)) }
        if (subscription != null) fact("Billed", if (subscription.interval == "year") "Annually" else "Monthly")
        val left = m.creditsLeft
        val total = m.creditsTotal
        if (left != null && total != null) fact("Session credits", "$left of $total")
        m.sessionPlan?.pending?.let { p ->
            Text(
                "From ${Fmt.dayMonth(p.from)}: ${Weekdays.schedule(p.perWeek, p.days)}",
                style = JKType.caption.semibold(), color = JKColors.text,
            )
        }
    }
}

@Composable
private fun PlanCard(
    p: Plan,
    billing: Billing,
    current: String,
    selected: Boolean,
    sessionPlan: SessionPlan? = null,
    onPick: () -> Unit,
) {
    val shape = JKShape.card
    // Per session is monthly only: under Annual it stays, greyed, with "Monthly only".
    val unavailable = p.isPerSession && billing == Billing.annual
    Row(
        Modifier
            .fillMaxWidth()
            .alpha(if (unavailable) 0.45f else 1f)
            .clip(shape)
            .clickable(enabled = !unavailable, onClick = onPick)
            .background(JKColors.surface, shape)
            .border(BorderStroke(if (selected) 1.5.dp else 1.dp, if (selected) JKColors.text else JKColors.hairline), shape)
            .padding(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(p.name, style = JKType.callout.semibold(), color = JKColors.text)
                if (p.isFeatured) PopularBadge()
                if (p.id == current) {
                    Text(
                        "Current",
                        style = JKType.caption.semibold(),
                        color = JKColors.primaryLabel,
                        modifier = Modifier.background(JKColors.text, CircleShape).padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            Text(p.detail, style = JKType.caption, color = JKColors.textTertiary)
            if (p.credits > 0) Text("${p.credits} session credits / month", style = JKType.caption, color = JKColors.textTertiary)
            if (p.isPerSession) {
                if (sessionPlan != null) {
                    Text(Weekdays.schedule(sessionPlan.perWeek, sessionPlan.days), style = JKType.caption, color = JKColors.textSecondary)
                    sessionPlan.thisMonth?.let { Text(monthLine(it), style = JKType.caption, color = JKColors.textTertiary) }
                    sessionPlan.nextMonth?.let { Text(monthLine(it), style = JKType.caption, color = JKColors.textTertiary) }
                } else {
                    Text("1 to ${p.maxPerWeek ?: 3} sessions a week, on your days", style = JKType.caption, color = JKColors.textTertiary)
                }
            }
        }
        Spacer(Modifier.width(8.dp))
        Column(horizontalAlignment = Alignment.End) {
            if (p.isPerSession) {
                Text(Fmt.pounds(p.sessionPence ?: 0), style = JKType.headline, color = JKColors.text)
                Text(if (unavailable) "Monthly only" else "/ session", style = JKType.caption, color = JKColors.textTertiary)
            } else {
                val pence = if (billing == Billing.monthly) p.monthlyPence else p.annualPence
                Text(if (pence == 0) "Free" else Fmt.pounds(pence), style = JKType.headline, color = JKColors.text)
                if (pence > 0) {
                    Text(if (billing == Billing.monthly) "/ month" else "/ year", style = JKType.caption, color = JKColors.textTertiary)
                }
            }
        }
    }
}

/** JK's rhythm for each plan (decisions.md). */
fun membershipRhythm(plan: String): String = when (plan) {
    "elite" -> "A weekly letter from JK, with a voice or video note"
    "performance" -> "A weekly written letter from JK"
    "foundation" -> "Messages with JK, any day"
    "session" -> "1:1 sessions with JK, on your days"
    else -> "Guides from JK"
}

// MARK: - Acknowledgements

/** Privacy › Acknowledgements: the licence texts the app must carry (Newsreader, OFL 1.1). */
@Composable
fun AcknowledgementsView() {
    val context = LocalContext.current
    val ofl = remember { context.resources.openRawResource(R.raw.newsreader_ofl).bufferedReader().use { it.readText() } }
    AccountScreen(spacing = JKSpace.l, title = "Acknowledgements") {
        Text("Newsreader", style = JKType.title, color = JKColors.text)
        Text(
            "The serif for your coach's words is Newsreader by Production Type, used under the SIL Open Font Licence 1.1.",
            style = JKType.body,
            color = JKColors.textSecondary,
        )
        Text(ofl, style = JKType.caption, color = JKColors.textSecondary, modifier = Modifier.jkSurface(padding = JKSpace.l))
    }
}
