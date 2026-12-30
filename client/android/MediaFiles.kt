package com.cocos.game

import android.content.Context
import android.util.Log
import org.json.JSONObject

/** Only content-addressed, local audio paths are accepted from packaged indexes. */
internal fun mediaFiles(context: Context, group: String): Map<String, String> = try {
    require(group == "sfx" || group == "music")
    val index = context.assets.open("rongxia/$group/index.json").bufferedReader(Charsets.UTF_8)
        .use { JSONObject(it.readText()) }
    index.keys().asSequence().associateWith { key ->
        index.getString(key).also { require(it.matches(mediaPath)) }
    }
} catch (error: Exception) {
    Log.w("Rongxia", "Audio index unavailable: $group", error)
    emptyMap()
}

internal val mediaPath = Regex("rongxia/media/[a-f0-9]{24}[.](mp3|ogg)")
