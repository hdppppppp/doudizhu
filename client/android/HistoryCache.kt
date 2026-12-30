package com.cocos.game

import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

// Disposable downloads only. Server, account and resource all participate in
// the key; a damaged file is a cache miss and never replaces cloud data.
internal class HistoryCache(private val directory: File) {
    data class Entry(val tag: String, val body: String)

    private fun file(server: String, account: String, path: String) =
        File(directory, digest("$server\n$account\n$path") + ".json")

    fun read(server: String, account: String, path: String): Entry? = runCatching {
        val file = file(server, account, path)
        val data = JSONObject(file.readText(Charsets.UTF_8))
        val entry = Entry(data.getString("tag"), data.getString("body"))
        require(entry.tag.removePrefix("W/") == tag(entry.body))
        JSONObject(entry.body)
        file.setLastModified(System.currentTimeMillis())
        entry
    }.getOrNull()

    fun save(server: String, account: String, path: String, entry: Entry) {
        require(entry.tag.removePrefix("W/") == tag(entry.body))
        // A full disk or cache eviction must not turn a successful read into an error.
        runCatching {
            directory.mkdirs()
            val target = file(server, account, path)
            val temp = File.createTempFile("download-", ".tmp", directory)
            try {
                temp.writeText(JSONObject().put("tag", entry.tag).put("body", entry.body).toString(), Charsets.UTF_8)
                if (!temp.renameTo(target)) {
                    target.delete()
                    check(temp.renameTo(target))
                }
            } finally { temp.delete() }
            directory.listFiles()?.filter { it.extension == "json" }?.sortedByDescending { it.lastModified() }
                ?.drop(64)?.forEach { it.delete() }
        }
    }

    companion object {
        fun digest(value: String): String = MessageDigest.getInstance("SHA-256")
            .digest(value.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it.toInt() and 255) }
        fun tag(body: String) = "\"" + digest(body) + "\""
    }
}
