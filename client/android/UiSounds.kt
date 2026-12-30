package com.cocos.game

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.SystemClock
import android.util.Log
import android.view.View
import io.github.hdppppppp.doudizhu.R

internal enum class UiCue(val key: String, val resource: Int) {
    CLICK("uiClick", R.raw.rx_pick),
    BACK("uiBack", R.raw.rx_drop)
}

/** Short button cues for both Android activities and the native Cocos table. */
internal object UiSounds {
    private const val PREFS = "rongxia_ui_audio"
    private const val ENABLED = "effects"
    private var pool: SoundPool? = null
    private val ids = mutableMapOf<UiCue, Int>()
    private val ready = mutableSetOf<Int>()
    private var enabled = true
    private var stream = 0
    private var last = -100L

    // All entry points run on the main thread. Keep two tiny samples in one
    // process-wide pool so navigating between activities can finish the click.
    fun prepare(context: Context) {
        if (pool != null) return
        val app = context.applicationContext
        enabled = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(ENABLED, true)
        val sound = SoundPool.Builder().setMaxStreams(1)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build()
        sound.setOnLoadCompleteListener { _, id, status ->
            if (status == 0) ready.add(id)
        }
        val assets = mediaFiles(app, "sfx")
        for (cue in UiCue.entries) {
            val supplied = try {
                assets[cue.key]?.let { path -> app.assets.openFd(path).use { sound.load(it, 1) } } ?: 0
            } catch (_: java.io.IOException) {
                0
            }
            ids[cue] = if (supplied > 0) supplied else sound.load(app, cue.resource, 1)
        }
        pool = sound
    }

    fun sync(context: Context, value: Boolean) {
        prepare(context)
        if (enabled == value) return
        enabled = value
        if (!value && stream != 0) {
            pool?.stop(stream)
            stream = 0
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(ENABLED, value).apply()
    }

    fun play(view: View, cue: UiCue = UiCue.CLICK) {
        if (!enabled || !view.isShown || !view.hasWindowFocus()) return
        val id = ids[cue] ?: return
        val now = SystemClock.elapsedRealtime()
        if (id !in ready || now - last < 60) return
        if (stream != 0) pool?.stop(stream)
        stream = pool?.play(id, .64f, .64f, 1, 0, 1f) ?: 0
        if (stream != 0) {
            last = now
            Log.d("Rongxia", "UI play " + cue.key)
        }
    }
}
