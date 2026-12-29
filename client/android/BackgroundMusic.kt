package com.cocos.game

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import org.json.JSONObject

/** One player for scene loops and one-shot settlement music, shared by both activities. */
@Suppress("DEPRECATION")
internal object BackgroundMusic {
    private val main = Handler(Looper.getMainLooper())
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private var app: Context? = null
    private var audio: AudioManager? = null
    private var request: AudioFocusRequest? = null
    private val tracks = mutableMapOf<String, String>()
    private var player: MediaPlayer? = null
    private var ready = false
    private var completed = false
    private var active = false
    private var focused = false
    private var blocked = false
    private var focusDuck = false
    private var speechUntil = 0L
    private var selected = "lobby"
    private var tableScene = "table"
    private var loaded: String? = null
    var enabled = true
        private set
    private val restoreVolume = Runnable { volume() }

    private val listener = AudioManager.OnAudioFocusChangeListener { change ->
        if (!active) return@OnAudioFocusChangeListener
        when (change) {
            AudioManager.AUDIOFOCUS_GAIN -> {
                focused = true
                blocked = false
                focusDuck = false
                update()
            }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                focusDuck = true
                volume()
            }
            AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> {
                blocked = true
                focused = change != AudioManager.AUDIOFOCUS_LOSS
                pausePlayer()
            }
        }
    }

    fun prepare(context: Context) {
        if (app != null) return
        app = context.applicationContext
        audio = app!!.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        enabled = app!!.getSharedPreferences("rongxia_music", Context.MODE_PRIVATE).getBoolean("enabled", true)
        try {
            val index = app!!.assets.open("rongxia/music/index.json").bufferedReader().use { JSONObject(it.readText()) }
            val expected = mapOf("lobby" to "MusicEx_Welcome.mp3",
                "table" to "MusicEx_Normal.mp3", "urgent" to "MusicEx_Normal2.mp3",
                "win" to "MusicEx_Win.mp3", "lose" to "MusicEx_Lose.mp3")
            for ((scene, name) in expected) {
                val file = index.getString(scene)
                require(file == name)
                tracks[scene] = file
            }
        } catch (error: Exception) {
            tracks.clear()
            Log.w("Rongxia", "Music index unavailable", error)
        }
        if (Build.VERSION.SDK_INT >= 26) {
            request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attributes).setOnAudioFocusChangeListener(listener, main)
                .setWillPauseWhenDucked(false).build()
        }
    }

    fun resume(context: Context) {
        prepare(context)
        active = true
        blocked = false
        update()
    }

    fun pause() {
        active = false
        pausePlayer()
        abandonFocus()
        main.removeCallbacks(restoreVolume)
        speechUntil = 0L
    }

    fun scene(table: Boolean) {
        val next = if (table) tableScene else "lobby"
        if (selected == next) return
        selected = next
        releasePlayer()
        update()
    }

    fun urgency(value: Boolean) {
        table(if (value) "urgent" else "table")
    }

    fun table(value: String) {
        if (value !in setOf("table", "urgent", "win", "lose")) return
        tableScene = value
        if (selected != "lobby") scene(true)
    }

    fun setEnabled(value: Boolean) {
        enabled = value
        app?.getSharedPreferences("rongxia_music", Context.MODE_PRIVATE)?.edit()
            ?.putBoolean("enabled", value)?.apply()
        if (!value) {
            releasePlayer()
            abandonFocus()
        } else {
            blocked = false
            update()
        }
        Log.i("Rongxia", "Music enabled $value")
    }

    fun duckSpeech(ms: Int) {
        if (!active || !enabled) return
        speechUntil = maxOf(speechUntil, SystemClock.elapsedRealtime() + ms.coerceIn(0, 6000) + 100)
        main.removeCallbacks(restoreVolume)
        main.postAtTime(restoreVolume, SystemClock.uptimeMillis() + speechUntil - SystemClock.elapsedRealtime())
        volume()
    }

    private fun update() {
        if (!active || !enabled || blocked || completed || selected !in tracks) return
        if (!focused) {
            val result = if (Build.VERSION.SDK_INT >= 26) audio?.requestAudioFocus(request!!)
                else audio?.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
            focused = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
            if (!focused) return
        }
        if (player == null) {
            val fresh = MediaPlayer()
            player = fresh
            ready = false
            loaded = selected
            try {
                fresh.setAudioAttributes(attributes)
                fresh.isLooping = selected != "win" && selected != "lose"
                fresh.setVolume(0f, 0f)
                fresh.setOnPreparedListener {
                    if (player === it) {
                        ready = true
                        update()
                    }
                }
                fresh.setOnCompletionListener {
                    if (player === it) {
                        completed = true
                        Log.i("Rongxia", "Music completed $loaded")
                        abandonFocus()
                    }
                }
                fresh.setOnErrorListener { failed, what, extra ->
                    if (player === failed) {
                        Log.w("Rongxia", "Music unavailable $what/$extra")
                        blocked = true
                        releasePlayer()
                        abandonFocus()
                    }
                    true
                }
                app!!.assets.openFd("rongxia/music/" + tracks.getValue(selected)).use {
                    fresh.setDataSource(it.fileDescriptor, it.startOffset, it.length)
                }
                fresh.prepareAsync()
            } catch (error: Exception) {
                Log.w("Rongxia", "Music unavailable", error)
                blocked = true
                releasePlayer()
                abandonFocus()
            }
        }
        if (ready) {
            volume()
            player?.let {
                if (!it.isPlaying) {
                    it.start()
                    Log.i("Rongxia", "Music playing $loaded")
                }
            }
        }
    }

    private fun volume() {
        if (!ready) return
        val duck = focusDuck || SystemClock.elapsedRealtime() < speechUntil
        val gain = if (duck) .065f else .23f
        player?.setVolume(gain, gain)
    }

    private fun pausePlayer() {
        player?.takeIf { ready && it.isPlaying }?.let {
            it.pause()
            Log.i("Rongxia", "Music paused $loaded")
        }
    }

    private fun releasePlayer() {
        ready = false
        completed = false
        player?.release()
        player = null
        loaded = null
    }

    private fun abandonFocus() {
        if (Build.VERSION.SDK_INT >= 26) request?.let { audio?.abandonAudioFocusRequest(it) }
        else audio?.abandonAudioFocus(listener)
        focused = false
        focusDuck = false
    }
}
