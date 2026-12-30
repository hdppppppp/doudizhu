package com.cocos.game

import android.content.Context
import android.util.Log
import org.json.JSONObject

internal data class VoiceFile(val path: String, val ms: Int)
internal data class VoicePack(val id: String, val language: String, val gender: String, val label: String,
                              val clips: Map<String, VoiceFile>) {
    val speaker: String get() = when (gender) {
        "male" -> "男声"
        "female" -> "女声"
        else -> "原声"
    }
}

/** Reads the index generated from the supplied CSVs. The game never downloads voices. */
internal class VoicePacks(context: Context) {
    private val prefs = context.getSharedPreferences("rongxia_voice", Context.MODE_PRIVATE)
    val packs: List<VoicePack> = try {
        val data = context.assets.open("rongxia/voice/index.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
        val list = JSONObject(data).getJSONArray("packs")
        buildList {
            for (i in 0 until list.length()) {
                val pack = list.getJSONObject(i)
                val id = pack.getString("id")
                val clips = pack.getJSONObject("clips")
                add(VoicePack(id, pack.getString("language"), pack.getString("gender"), pack.getString("label"),
                    clips.keys().asSequence().associateWith { key ->
                        val clip = clips.getJSONArray(key)
                        val path = clip.getString(0)
                        require(path.matches(mediaPath))
                        VoiceFile(path, clip.getInt(1))
                    }))
            }
        }.also { require(it.isNotEmpty() && it.first().id == DEFAULT) }
    } catch (error: Exception) {
        Log.w("Rongxia", "Voice index unavailable", error)
        listOf(VoicePack(DEFAULT, DEFAULT, "original", "普通话", emptyMap()))
    }

    val languages = packs.distinctBy { it.language }
    var selected: VoicePack = packs.firstOrNull { it.id == prefs.getString("selected", DEFAULT) } ?: packs.first()
        private set

    // One original-only pack must not erase the preference for other languages.
    private var preferred = prefs.getString("gender", "female")

    fun select(language: String, gender: String?): VoicePack? {
        val match = packs.firstOrNull { it.language == language && it.gender == (gender ?: preferred) }
            ?: packs.firstOrNull { it.language == language && it.gender == "original" } ?: return null
        if (match != selected) {
            selected = match
            if (match.gender != "original") preferred = match.gender
            prefs.edit().putString("selected", match.id).putString("gender", preferred).apply()
        }
        return match
    }

    companion object { const val DEFAULT = "mandarin" }
}
