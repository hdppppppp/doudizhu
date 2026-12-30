package com.cocos.game

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log

/** Preloaded offline PCM. All calls and load callbacks run on the main thread. */
internal class TableSounds(private val context: Context, initial: VoicePack) {
    private val effectAssets = mediaFiles(context, "sfx")
    private val pool = SoundPool.Builder()
        .setMaxStreams(6)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        .build()
    private val ready = mutableSetOf<Int>()
    private val samples = mutableMapOf<String, Int>()
    private var voices = emptyMap<String, Int>()
    @Volatile private var durations = emptyMap<String, Int>()
    private var voicePack: String? = null
    private var effectsReady = false
    private var voiceReady = false
    private var preview: (() -> Boolean)? = null
    private val effects = IntArray(12)
    private val effectLevels = FloatArray(12)
    private val main = Handler(Looper.getMainLooper())
    private val restoreEffects = Runnable { effectVolumes(false) }
    private var slot = 0
    private var speech = 0
    private var speechUntil = 0L
    private var lastPick = -100L
    private var lastAlert = -1000L
    private var active = false
    private var released = false

    init {
        pool.setOnLoadCompleteListener { _, id, status ->
            if (!released && status == 0) {
                ready.add(id)
                reportReady()
                playPreview()
            } else if (!released && (id in samples.values || id in voices.values)) {
                Log.w("Rongxia", "SFX unavailable $id status $status")
            }
        }
        for ((name, clip) in audioBank) if (!name.startsWith("vo_")) {
            samples[name] = loadAsset(effectAssets[name]).takeIf { it > 0 }
                ?: pool.load(context, clip.resource, 1)
        }
        for (name in listOf("rocketBlast", "endgameDeal", "landlord", "alert", "score", "flip")) {
            loadAsset(effectAssets[name]).takeIf { it > 0 }?.let { samples[name] = it }
        }
        selectVoice(initial)
    }

    // Both compressed audio formats are stored as individual APK entries.
    private fun loadAsset(path: String?): Int = try {
        if (path == null) 0 else context.assets.openFd(path).use { pool.load(it, 1) }
    } catch (_: java.io.IOException) {
        0
    }

    fun selectVoice(pack: VoicePack) {
        if (released || voicePack == pack.id) return
        preview = null
        stopVoice()
        for (id in voices.values.toSet()) {
            pool.unload(id)
            ready.remove(id)
        }
        val loaded = mutableMapOf<String, Int>()
        val ms = mutableMapOf<String, Int>()
        val files = mutableMapOf<String, Int>()
        // Load the short "对二" preview first.
        for ((key, clip) in pack.clips.entries.sortedBy { it.key != "vo_pair_2" }) {
            val id = files.getOrPut(clip.path) { loadAsset(clip.path) }
            if (id > 0) {
                loaded[key] = id
                ms[key] = clip.ms
            }
        }
        for ((name, clip) in audioBank) if (name.startsWith("vo_") && name !in loaded) {
            loaded[name] = pool.load(context, clip.resource, 1)
            ms[name] = clip.speechMs
        }
        voicePack = pack.id
        voices = loaded
        durations = ms
        voiceReady = false
        reportReady()
    }

    private fun reportReady() {
        if (!effectsReady && samples.isNotEmpty() && samples.values.all(ready::contains)) {
            effectsReady = true
            Log.d("Rongxia", "SFX loaded " + samples.size)
        }
        if (!voiceReady && voices.isNotEmpty() && voices.values.all(ready::contains)) {
            voiceReady = true
            Log.d("Rongxia", "Voice loaded $voicePack " + voices.size)
        }
    }

    fun previewVoice(allowed: () -> Boolean) {
        preview = allowed
        playPreview()
    }

    private fun playPreview() {
        val allowed = preview ?: return
        if (voices["vo_pair_2"] !in ready) return
        preview = null
        if (active && allowed()) play("vo_pair_2", audition = true)
    }

    fun speechMs(name: String): Int = durations[name] ?: 0

    fun resume() { active = true }

    fun pause() {
        active = false
        preview = null
        if (released) return
        stopVoice()
        stopEffects()
    }

    private fun stopVoice() {
        if (speech != 0) pool.stop(speech)
        speech = 0
        speechUntil = 0L
        main.removeCallbacks(restoreEffects)
        effectVolumes(false)
    }

    private fun effectVolumes(duck: Boolean) {
        if (released) return
        for (i in effects.indices) if (effects[i] != 0) {
            val level = effectLevels[i] * if (duck) .48f else 1f
            pool.setVolume(effects[i], level, level)
        }
    }

    private fun stopEffects() {
        for (stream in effects) if (stream != 0) pool.stop(stream)
        effects.fill(0)
    }

    fun play(name: String, audition: Boolean = false) {
        if (released) return
        when (name) {
            "stopVoice" -> { preview = null; return stopVoice() }
            "stopEffects" -> return stopEffects()
            "stop" -> { stopVoice(); stopEffects(); return }
        }
        if (!active) return
        val clip = when {
            name == "rocketBlast" && name !in samples -> "blast"
            name == "endgameDeal" && name !in samples -> "deal"
            else -> name
        }
        val id = (if (clip.startsWith("vo_")) voices[clip] else samples[clip]) ?: return
        if (!ready.contains(id)) return
        val now = SystemClock.elapsedRealtime()
        if (name == "alert") {
            if (now - lastAlert < 850) return
            lastAlert = now
        }
        if (name == "pick" || name == "drop") {
            if (now - lastPick < 55) return
            lastPick = now
        }
        val duration = speechMs(clip)
        if ((name == "vo_pass" || name.startsWith("vo_bid")) && now < speechUntil) return
        // At most one speaker. A quick response cuts the previous call, without
        // interrupting a fuse or suppressing the next valid card announcement.
        if (duration > 0) stopVoice()
        val level = when (name) {
            "alert", "score" -> .38f
            "flip" -> .48f
            "landlord" -> .55f
            "throw", "rocket", "plane", "pass" -> .48f
            "blast", "rocketBlast" -> .72f
            else -> .68f
        }
        val volume = when {
            duration > 0 -> .92f
            now < speechUntil -> level * .48f
            else -> level
        }
        val priority = if (duration > 0) 3 else if (name == "blast" || name == "rocketBlast") 2 else 1
        val stream = pool.play(id, volume, volume, priority, 0, 1f)
        if (stream == 0) return
        if (duration > 0) {
            speech = stream
            speechUntil = now + duration
            BackgroundMusic.duckSpeech(duration)
            effectVolumes(true)
            main.postDelayed(restoreEffects, duration.toLong() + 20L)
        } else {
            effects[slot] = stream
            effectLevels[slot] = level
            slot = (slot + 1) % effects.size
        }
        val source = if (duration > 0) " $voicePack" else ""
        Log.d("Rongxia", (if (audition) "Voice preview " else "SFX play ") + "$name $volume$source")
    }

    fun release() {
        released = true
        main.removeCallbacks(restoreEffects)
        pool.setOnLoadCompleteListener(null)
        pool.release()
    }
}
