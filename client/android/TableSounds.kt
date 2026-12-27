package com.cocos.game

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.SystemClock
import android.util.Log

/** Preloaded offline PCM. All calls and load callbacks run on the main thread. */
internal class TableSounds(context: Context) {
    private val pool = SoundPool.Builder()
        .setMaxStreams(6)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        .build()
    private val ready = mutableSetOf<Int>()
    private val samples = mutableMapOf<String, Int>()
    private val effects = IntArray(12)
    private var slot = 0
    private var speech = 0
    private var speechUntil = 0L
    private var lastPick = -100L
    private var active = false
    private var released = false

    init {
        pool.setOnLoadCompleteListener { _, id, status ->
            if (!released && status == 0) {
                ready.add(id)
                if (ready.size == audioBank.size) Log.d("Rongxia", "SFX loaded " + ready.size)
            } else if (!released) Log.w("Rongxia", "SFX unavailable " + status)
        }
        for ((name, clip) in audioBank) samples[name] = pool.load(context, clip.resource, 1)
    }

    fun resume() { active = true }

    fun pause() {
        active = false
        if (released) return
        stopVoice()
        stopEffects()
    }

    private fun stopVoice() {
        if (speech != 0) pool.stop(speech)
        speech = 0
        speechUntil = 0L
    }

    private fun stopEffects() {
        for (stream in effects) if (stream != 0) pool.stop(stream)
        effects.fill(0)
    }

    fun play(name: String) {
        if (released) return
        when (name) {
            "stopVoice" -> return stopVoice()
            "stopEffects" -> return stopEffects()
            "stop" -> { stopVoice(); stopEffects(); return }
        }
        if (!active) return
        val id = samples[name] ?: return
        if (!ready.contains(id)) return
        val now = SystemClock.elapsedRealtime()
        if (name == "pick" || name == "drop") {
            if (now - lastPick < 55) return
            lastPick = now
        }
        val duration = audioBank.getValue(name).speechMs
        // At most one speaker. A quick response cuts the previous call, without
        // interrupting a fuse or suppressing the next valid card announcement.
        if (duration > 0) stopVoice()
        val level = when (name) {
            "throw", "rocket", "plane", "pass" -> .48f
            "blast" -> .72f
            else -> .68f
        }
        val volume = when {
            duration > 0 -> .92f
            now < speechUntil -> level * .48f
            else -> level
        }
        val priority = if (duration > 0) 3 else if (name == "blast") 2 else 1
        val stream = pool.play(id, volume, volume, priority, 0, 1f)
        if (stream == 0) return
        if (duration > 0) {
            speech = stream
            speechUntil = now + duration
        } else {
            effects[slot] = stream
            slot = (slot + 1) % effects.size
        }
        Log.d("Rongxia", "SFX play $name $volume")
    }

    fun release() {
        released = true
        pool.setOnLoadCompleteListener(null)
        pool.release()
    }
}
