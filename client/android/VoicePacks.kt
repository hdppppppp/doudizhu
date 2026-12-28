package com.cocos.game

import android.content.Context
import android.util.Log
import org.json.JSONObject

internal data class VoiceFile(val path: String, val ms: Int)
internal data class VoicePack(val id: String, val label: String, val clips: Map<String, VoiceFile>)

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
                add(VoicePack(id, pack.getString("label"), clips.keys().asSequence().associateWith { key ->
                    val clip = clips.getJSONArray(key)
                    VoiceFile("rongxia/voice/$id/" + clip.getString(0), clip.getInt(1))
                }))
            }
        }.also { require(it.isNotEmpty() && it.first().id == DEFAULT) }
    } catch (error: Exception) {
        Log.w("Rongxia", "Voice index unavailable", error)
        listOf(VoicePack(DEFAULT, "普通话", emptyMap()))
    }

    var selected: VoicePack = packs.firstOrNull { it.id == prefs.getString("selected", DEFAULT) } ?: packs.first()
        private set

    fun select(id: String): VoicePack? {
        val match = packs.firstOrNull { it.id == id } ?: return null
        if (match != selected) {
            selected = match
            prefs.edit().putString("selected", id).apply()
        }
        return match
    }

    companion object { const val DEFAULT = "mandarin" }
}
