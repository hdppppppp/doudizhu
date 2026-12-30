package com.cocos.game

import android.animation.ValueAnimator
import android.annotation.TargetApi
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import com.cocos.lib.EngineAudioFocus
import io.github.hdppppppp.doudizhu.R
import java.lang.ref.WeakReference
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt
import org.json.JSONObject

class RongxiaActivity : AppActivity() {
    private data class LobbySettings(val voiceOn: Boolean, val soundOn: Boolean,
                                     val motionOn: Boolean, val allowed: Boolean)

    private var sounds: TableSounds? = null
    private lateinit var voicePacks: VoicePacks
    private lateinit var cover: FrameLayout
    private var lobby: LobbyView? = null
    private var settings: LobbySettings? = null
    private var sheet: GameSettings? = null
    private var voicePicker: VoicePicker? = null
    private var overlay: FrameLayout? = null
    private var closingOverlay = false
    private var closingVoice = false
    private var coinDialog: AlertDialog? = null
    private var returnFocus: View? = null
    private lateinit var tableSettings: RoomBoard
    private lateinit var taps: TapFeedback
    private lateinit var loading: UiLoading
    private var resumed = false
    private var openingRoom = false
    private var switching = false
    private var unregisterBack: (() -> Unit)? = null
    private val pendingLobby = ConcurrentLinkedQueue<String>()
    private val pendingBack = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        current = WeakReference(this)
        super.onCreate(savedInstanceState)
        EngineAudioFocus.release(this)
        UiSounds.prepare(this)
        BackgroundMusic.prepare(this)
        window.drawGameToEdges()
        if (Build.VERSION.SDK_INT >= 31) splashScreen.setOnExitAnimationListener { it.remove() }
        if (Build.VERSION.SDK_INT >= 33) installBackCallback()
        // Leave the engine surface attached and drawing under one opaque native
        // view. This also consumes taps between launcher, lobby and first deal.
        cover = FrameLayout(this).apply {
            isClickable = true
            setBackgroundResource(R.color.rongxia_blue)
        }
        val size = resources.getDimensionPixelSize(R.dimen.rongxia_logo_size)
        cover.addView(ImageView(this).apply {
            setImageResource(R.mipmap.ic_launcher)
            scaleType = ImageView.ScaleType.FIT_CENTER
        }, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
        cover.addView(TextView(this).apply {
            setText(R.string.app_name)
            textSize = 26f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(Color.WHITE)
            letterSpacing = .09f
            setShadowLayer(3f, 0f, 2f, 0x55224069)
            gravity = Gravity.CENTER
            // Top padding moves the text below the logo without moving its center.
            setPadding(0, size + (60 * resources.displayMetrics.density).roundToInt(), 0, 0)
        }, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
        addContentView(cover, FrameLayout.LayoutParams(-1, -1))
        tableSettings = GameSettings.tableButton(this, ::showSettings)
        tableSettings.visibility = View.GONE
        addContentView(tableSettings, FrameLayout.LayoutParams(-1, -1))
        loading = UiLoading(this).apply {
            background = android.graphics.drawable.GradientDrawable().apply {
                setColor(0xf5f7fbff.toInt())
                cornerRadius = 18 * resources.displayMetrics.density
            }
        }
        addContentView(loading, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
            bottomMargin = (20 * resources.displayMetrics.density).roundToInt()
        })
        loading.show("准备牌桌")
        voicePacks = VoicePacks(applicationContext)
        sounds = runCatching { TableSounds(applicationContext, voicePacks.selected) }.getOrElse {
            Log.w("Rongxia", "Audio unavailable", it)
            null
        }
        taps = TapFeedback(window.decorView)
        Log.i("Rongxia", "Kotlin activity ready")
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val handled = super.dispatchTouchEvent(event)
        if (::taps.isInitialized) taps.observe(event,
            cover.visibility == View.VISIBLE || overlay != null || voicePicker != null)
        return handled
    }

    override fun onResume() {
        super.onResume()
        EngineAudioFocus.release(this)
        resumed = true
        openingRoom = false
        if (cover.visibility == View.VISIBLE) {
            lobby?.refresh()
            applySettings()
        }
        sounds?.resume()
        BackgroundMusic.scene(cover.visibility != View.VISIBLE)
        BackgroundMusic.resume(this)
    }

    override fun onPause() {
        loading.hide()
        coinDialog?.dismiss()
        resumed = false
        if (::taps.isInitialized) taps.clear()
        sounds?.pause()
        BackgroundMusic.pause()
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) EngineAudioFocus.release(this)
    }

    override fun onDestroy() {
        if (::taps.isInitialized) taps.clear()
        if (current.get() === this) current.clear()
        unregisterBack?.invoke()
        unregisterBack = null
        closeOverlay(immediate = true)
        UiMotion.reset(cover)
        cover.removeAllViews()
        lobby = null
        sounds?.release()
        sounds = null
        super.onDestroy()
    }

    private fun displayLobby() {
        loading.hide()
        pendingBack.set(false)
        val entering = cover.visibility != View.VISIBLE || cover.alpha < 1f
        switching = entering
        sounds?.play("stop")
        // Playback borrows the table surface, keeping the original history page
        // and its cursor attached until the user explicitly dismisses it.
        val restoreHistory = (overlay as? HistoryView)?.finishPlayback() == true
        if (!restoreHistory) closeOverlay(immediate = true)
        tableSettings.visibility = View.GONE
        val view = lobby ?: LobbyView(this, ::chooseMode, ::showRules, ::showSettings, ::showHistory).also {
            lobby = it
            cover.removeAllViews()
            cover.addView(it, FrameLayout.LayoutParams(-1, -1))
        }
        cover.visibility = View.VISIBLE
        BackgroundMusic.scene(false)
        view.refresh()
        applySettings()
        if (entering) UiMotion.enter(cover, settings?.motionOn ?: true, slide = false) { switching = false }
        Log.i("Rongxia", "Native lobby ready")
    }

    private fun applySettings() {
        val value = settings ?: return
        UiMotion.sync(value.motionOn)
        sheet?.update(value.voiceOn, value.soundOn, value.motionOn, value.allowed)
        sheet?.updateLanguage(voicePacks.selected, voicePacks.languages.size > 1)
        voicePicker?.update(voicePacks.selected, value.voiceOn)
    }

    private fun canOpen() = resumed && !switching && !openingRoom && overlay == null

    private fun showRules() {
        if (!canOpen() || cover.visibility != View.VISIBLE) return
        val motion = settings?.motionOn ?: animationsEnabled()
        showOverlay(RulesView(this, motion, ::closeOverlay), "玩法说明")
    }

    private fun showHistory() {
        if (!canOpen() || cover.visibility != View.VISIBLE) return
        showOverlay(HistoryView(this, settings?.motionOn ?: animationsEnabled(), ::closeOverlay, { command ->
            if (command.startsWith("replay:")) switching = true
            pendingLobby.add(command)
        }) {
            closeOverlay(immediate = true)
            launchRoom(true, RoomActivity.ACCOUNT)
        }, "对局战绩")
    }

    private fun showSettings() {
        if (!canOpen()) return
        val prefs = settings ?: return
        val controls = GameSettings(this, prefs.motionOn, { key ->
            if (resumed && sheet != null) {
                if (key == "music") {
                    BackgroundMusic.setEnabled(!BackgroundMusic.enabled)
                    applySettings()
                } else pendingLobby.add(key)
            }
        }, ::showVoicePicker, ::closeOverlay)
        sheet = controls
        applySettings()
        showOverlay(controls.panel, "游戏设置")
    }

    private fun showVoicePicker() {
        val prefs = settings ?: return
        if (!resumed || closingOverlay || closingVoice || voicePicker != null || sheet == null || voicePacks.languages.size < 2) return
        val picker = VoicePicker(this, prefs.motionOn, voicePacks.languages, voicePacks.selected, prefs.voiceOn,
            { language, gender ->
                val pack = voicePacks.select(language, gender)
                if (pack != null && voicePicker != null) {
                    sounds?.selectVoice(pack)
                    applySettings()
                    Log.i("Rongxia", "Voice selected " + pack.id)
                    sounds?.previewVoice {
                        voicePicker != null && settings?.voiceOn == true && hasWindowFocus()
                    }
                }
            }, ::closeVoicePicker)
        voicePicker = picker
        addContentView(picker.panel, FrameLayout.LayoutParams(-1, -1))
        if (Build.VERSION.SDK_INT >= 28) picker.panel.accessibilityPaneTitle = "配音语言"
        picker.panel.requestFocus()
        UiMotion.enter(picker.panel, prefs.motionOn) { overlay?.visibility = View.GONE }
    }

    private fun closeVoicePicker(immediate: Boolean = false) {
        val picker = voicePicker ?: return
        if (closingVoice && !immediate) return
        closingVoice = true
        sounds?.play("stopVoice")
        UiMotion.cancel(picker.panel)
        overlay?.visibility = View.VISIBLE
        val remove = {
            (picker.panel.parent as? ViewGroup)?.removeView(picker.panel)
            voicePicker = null
            closingVoice = false
            overlay?.requestFocus()
            Unit
        }
        if (immediate) remove() else UiMotion.exit(picker.panel, settings?.motionOn ?: true, end = remove)
    }

    // The panels share one slot. Block both D-pad and accessibility traversal
    // to the lobby or table while the panel owns input.
    private fun showOverlay(view: FrameLayout, title: String) {
        overlay = view
        returnFocus = currentFocus
        cover.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        tableSettings.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
        cover.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        tableSettings.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        view.isClickable = true
        view.isFocusableInTouchMode = true
        if (Build.VERSION.SDK_INT >= 28) view.accessibilityPaneTitle = title
        addContentView(view, FrameLayout.LayoutParams(-1, -1))
        view.requestFocus()
        view.requestApplyInsets()
        UiMotion.enter(view, settings?.motionOn ?: true)
    }

    private fun closeOverlay(immediate: Boolean = false) {
        val view = overlay ?: return
        if (closingOverlay && !immediate) return
        closingOverlay = true
        closeVoicePicker(immediate = true)
        UiMotion.cancel(view)
        val remove = {
            (view.parent as? ViewGroup)?.removeView(view)
            overlay = null
            sheet = null
            closingOverlay = false
            cover.descendantFocusability = ViewGroup.FOCUS_BEFORE_DESCENDANTS
            tableSettings.descendantFocusability = ViewGroup.FOCUS_BEFORE_DESCENDANTS
            cover.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            tableSettings.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            returnFocus?.takeIf { resumed && it.isShown }?.requestFocus()
            returnFocus = null
        }
        if (immediate) remove() else UiMotion.exit(view, settings?.motionOn ?: true, end = remove)
    }

    private fun chooseMode(mode: String) {
        if (!canOpen() || cover.visibility != View.VISIBLE) return
        if (mode in roomEntries) return launchRoom(true, mode)
        if (mode !in modes) return
        switching = true
        pendingLobby.add(mode)
        Log.i("Rongxia", "Lobby mode $mode")
    }

    private fun launchRoom(fromLobby: Boolean, entry: String = RoomActivity.FRIENDS) {
        if (!canOpen()) return
        // Don't pause the game thread ahead of queued preference changes.
        if (fromLobby && pendingLobby.isNotEmpty()) {
            switching = true
            pendingLobby.add(entry)
            return
        }
        pendingBack.set(false)
        openingRoom = true
        startActivity(Intent(this, RoomActivity::class.java)
            .putExtra(RoomActivity.ENTRY, entry)
            .putExtra(RoomActivity.FROM_LOBBY, fromLobby)
            .putExtra(RoomActivity.MOTION, settings?.motionOn ?: true))
        @Suppress("DEPRECATION")
        overridePendingTransition(if (UiMotion.allowed()) R.anim.ui_enter else 0,
            if (UiMotion.allowed()) R.anim.ui_hold else 0)
    }

    private fun handleBack() {
        if (voicePicker != null) {
            UiSounds.play(window.decorView, UiCue.BACK)
            return closeVoicePicker()
        }
        if (overlay != null) {
            if (closingOverlay) return
            UiSounds.play(window.decorView, UiCue.BACK)
            if ((overlay as? HistoryView)?.back() == true) return
            return closeOverlay()
        }
        if (!resumed || switching || openingRoom) return
        UiSounds.play(window.decorView, UiCue.BACK)
        if (cover.visibility == View.VISIBLE) moveTaskToBack(true)
        else pendingBack.set(true)
    }

    @Suppress("OVERRIDE_DEPRECATION")
    override fun onBackPressed() = handleBack()

    @TargetApi(33)
    private fun installBackCallback() {
        val callback = OnBackInvokedCallback { handleBack() }
        val dispatcher = onBackInvokedDispatcher
        dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback)
        unregisterBack = { dispatcher.unregisterOnBackInvokedCallback(callback) }
    }

    // Older GameActivity versions dispatch hardware Back to native code before
    // onBackPressed. Intercept the completed key gesture once, at the boundary.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) handleBack()
        return true
    }

    companion object {
        @Volatile private var current = WeakReference<RongxiaActivity>(null)
        private val roomEntries = setOf(RoomActivity.FRIENDS, RoomActivity.QUICK, RoomActivity.ACCOUNT, RoomActivity.WALLET, RoomActivity.SHOP)
        private val modes = setOf("classic", "practice", "endgame", "free")

        private fun withActivity(run: (RongxiaActivity) -> Unit) {
            val activity = current.get() ?: return
            activity.runOnUiThread {
                if (current.get() === activity && !activity.isFinishing && !activity.isDestroyed) run(activity)
            }
        }

        @JvmStatic fun tableReady() = withActivity {
            if (it.lobby == null) it.displayLobby()
        }

        @JvmStatic fun pollLobby(): String {
            val owner = current.get() ?: return ""
            val command = owner.pendingLobby.poll() ?: return ""
            if (command !in roomEntries) return command
            withActivity {
                if (it === owner) {
                    it.switching = false
                    it.launchRoom(true, command)
                }
            }
            return ""
        }

        @JvmStatic fun lobbySettings(voiceOn: Boolean, soundOn: Boolean, motionOn: Boolean, allowed: Boolean) =
            withActivity {
                it.settings = LobbySettings(voiceOn, soundOn, motionOn, allowed)
                UiSounds.sync(it, soundOn)
                it.applySettings()
            }

        @JvmStatic fun pollBack(): Boolean = current.get()?.pendingBack?.getAndSet(false) == true

        @JvmStatic fun showLobby() = withActivity { it.displayLobby() }

        // The first notification comes after Cocos has drawn the opening deal.
        @JvmStatic fun replayState(step: Int, last: Int, playing: Boolean, speed: Int) = withActivity { owner ->
            val history = owner.overlay as? HistoryView ?: return@withActivity
            if (!history.showPlayback(step, last, playing, speed)) return@withActivity
            if (owner.cover.visibility == View.VISIBLE) {
                owner.cover.visibility = View.GONE
                owner.switching = false
                BackgroundMusic.scene(true)
            }
        }

        @JvmStatic fun tableLoading(message: String) = withActivity {
            if (message.isEmpty() || !it.resumed || it.cover.visibility == View.VISIBLE && !it.switching) it.loading.hide()
            else it.loading.show(message)
        }

        @JvmStatic fun confirmCoinLeave(payload: String) = withActivity { owner ->
            if (!owner.resumed || owner.coinDialog != null) return@withActivity
            val loss = runCatching { JSONObject(payload).getLong("confirmLoss") }.getOrNull() ?: return@withActivity
            owner.coinDialog = AlertDialog.Builder(owner).setTitle("认输并离桌？")
                .setMessage("本局将扣除 " + String.format(java.util.Locale.US, "%,d", loss) +
                    " 金豆。\n暂离会保留牌局，超时由系统代出。")
                .setNegativeButton("继续对局") { _, _ -> }
                .setPositiveButton("认输离桌 · -$loss") { _, _ -> LiveBridge.send("leave", payload) }
                .create().apply { setOnDismissListener { owner.coinDialog = null }; show() }
        }

        @JvmStatic fun recordOffline(payload: String) {
            val context = current.get()?.applicationContext ?: return
            RoomApi.worker.execute {
                runCatching { OfflineHistory(context).save(payload) }.onFailure {
                    Log.w("Rongxia", "Offline history unavailable", it)
                }
            }
        }

        @JvmStatic fun hideLobby() = withActivity {
            val owner = it
            owner.switching = true
            UiMotion.exit(owner.cover, owner.settings?.motionOn ?: true, slide = false) {
                owner.cover.visibility = View.GONE
                UiMotion.reset(owner.cover)
                owner.tableSettings.visibility = View.VISIBLE
                owner.switching = false
            }
            BackgroundMusic.scene(true)
            Log.i("Rongxia", "Native lobby hidden")
        }

        // Keep the cover until the engine acknowledges the first live frame.
        // A process restored directly into RoomActivity may not have an engine
        // activity yet, so enqueue the snapshot even if current is unavailable.
        internal fun enterRoomGame(table: WaitingRoom) {
            current.get()?.let {
                it.switching = true
                it.pendingBack.set(false)
            }
            LiveBridge.enter(table)
        }

        @JvmStatic fun speechMs(name: String): Int = current.get()?.sounds?.speechMs(name) ?: 0

        @JvmStatic fun musicUrgent(urgent: Boolean) = withActivity {
            BackgroundMusic.urgency(urgent)
        }

        @JvmStatic fun musicScene(scene: String) = withActivity {
            BackgroundMusic.table(scene)
        }

        @JvmStatic fun emptyTap() = withActivity {
            if (it.resumed && it.overlay == null && it.voicePicker == null &&
                it.cover.visibility != View.VISIBLE) it.taps.tableSound()
        }

        @JvmStatic fun sound(name: String) {
            val activity = current.get() ?: return
            activity.runOnUiThread {
                if (name == "uiClick" || name == "uiBack") {
                    if (activity.resumed && activity.overlay == null && activity.cover.visibility != View.VISIBLE)
                        UiSounds.play(activity.window.decorView, if (name == "uiBack") UiCue.BACK else UiCue.CLICK)
                    return@runOnUiThread
                }
                if (name.startsWith("stop") || (activity.voicePicker == null && activity.hasWindowFocus() &&
                    (activity.cover.visibility != View.VISIBLE || activity.switching))) activity.sounds?.play(name)
            }
        }

        @JvmStatic fun animationsEnabled(): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) return ValueAnimator.areAnimatorsEnabled()
            val activity = current.get() ?: return true
            return Settings.Global.getFloat(activity.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }

        @JvmStatic fun openRoom() = withActivity {
            it.launchRoom(it.cover.visibility == View.VISIBLE)
        }

        // Called on the Cocos game thread. Respect the user's system haptics setting.
        @JvmStatic fun confirmPlay() {
            val activity = current.get() ?: return
            activity.runOnUiThread {
                if (!activity.isDestroyed && activity.hasWindowFocus()) {
                    activity.window.decorView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    Log.i("Rongxia", "Kotlin confirmPlay")
                }
            }
        }
    }
}
