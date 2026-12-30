package com.cocos.game

import org.json.JSONObject
import java.io.File

// Offline hands belong to local records, not to the evictable account cache.
internal class OfflineReplays(private val directory: File) {
    private fun file(id: String) = File(directory, HistoryCache.digest(id) + ".json")

    fun save(id: String, replay: JSONObject): Boolean = runCatching {
        directory.mkdirs()
        val temp = File.createTempFile("hand-", ".tmp", directory)
        try {
            temp.writeText(replay.toString(), Charsets.UTF_8)
            temp.renameTo(file(id))
        } finally { temp.delete() }
    }.getOrDefault(false)

    fun exists(id: String) = file(id).isFile
    fun read(id: String): JSONObject? = runCatching { JSONObject(file(id).readText(Charsets.UTF_8)) }.getOrNull()
    fun remove(id: String) { file(id).delete() }
}
