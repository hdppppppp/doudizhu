package com.cocos.game

import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import android.os.SystemClock
import android.util.Log
import io.github.hdppppppp.doudizhu.R

/** Short, offline game sounds. All calls (including load callbacks) are on the main thread. */
internal class TableSounds(context: Context) {
    private val pool = SoundPool.Builder()
        .setMaxStreams(6)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_GAME)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        .build()
    private val ready = mutableSetOf<Int>()
    private val samples = mutableMapOf<String, Int>()
    private val streams = IntArray(12)
    private var slot = 0
    private var lastPick = -100L
    private var active = false
    private var released = false

    init {
        val source = mapOf(
            "pick" to R.raw.rx_pick, "drop" to R.raw.rx_drop, "throw" to R.raw.rx_throw,
            "invalid" to R.raw.rx_invalid, "deal" to R.raw.rx_deal, "pass" to R.raw.rx_pass,
            "single" to R.raw.rx_single, "pair" to R.raw.rx_pair, "triple" to R.raw.rx_triple,
            "attached" to R.raw.rx_attached, "quad" to R.raw.rx_quad, "plane" to R.raw.rx_plane,
            "run" to R.raw.rx_run, "chain" to R.raw.rx_chain, "fuse" to R.raw.rx_fuse,
            "rocket" to R.raw.rx_rocket, "blast" to R.raw.rx_blast,
            "two" to R.raw.rx_two, "one" to R.raw.rx_one,
        )
        pool.setOnLoadCompleteListener { _, id, status ->
            if (!released && status == 0) {
                ready.add(id)
                if (ready.size == source.size) Log.d("Rongxia", "SFX loaded " + ready.size)
            } else if (!released) Log.w("Rongxia", "SFX unavailable " + status)
        }
        for ((name, res) in source) samples[name] = pool.load(context, res, 1)
    }

    fun resume() { active = true }

    fun pause() {
        active = false
        silence()
    }

    fun silence() {
        if (released) return
        for (stream in streams) if (stream != 0) pool.stop(stream)
        streams.fill(0)
    }

    fun play(name: String) {
        if (released || !active) return
        val id = samples[name] ?: return
        if (!ready.contains(id)) return
        if (name == "pick" || name == "drop") {
            val now = SystemClock.elapsedRealtime()
            if (now - lastPick < 55) return
            lastPick = now
        }
        val volume = when (name) {
            "throw", "rocket", "plane", "pass" -> .48f
            "one", "two" -> .72f
            "blast" -> .81f
            else -> .68f
        }
        val priority = if (name == "one" || name == "two") 3 else if (name == "blast") 2 else 1
        val stream = pool.play(id, volume, volume, priority, 0, 1f)
        if (stream == 0) return
        streams[slot] = stream
        slot = (slot + 1) % streams.size
        Log.d("Rongxia", "SFX play $name $volume")
    }

    fun release() {
        released = true
        pool.setOnLoadCompleteListener(null)
        pool.release()
    }
}
