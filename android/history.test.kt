@file:JvmName("HistoryChecks")

package com.cocos.game

import org.json.JSONObject
import java.io.File

// JVM filesystem checks. The real Cocos replay reducer is exercised by replay.test.mjs.
fun main(args: Array<String>) {
    val fixtures = JSONObject(File(args[0]).readText(Charsets.UTF_8))
    val archives = OfflineReplays(File(args[1], "local-" + System.nanoTime()))
    val replay = fixtures.getJSONArray("examples").getJSONObject(0).getJSONObject("replay")
    check(archives.save("classic-1", replay))
    check(archives.exists("classic-1"))
    check(!archives.exists("classic-2"))
    check(archives.read("classic-1")!!.similar(replay))
    archives.remove("classic-1")
    check(archives.read("classic-1") == null)
    val directory = File(args[1], "downloads-" + System.nanoTime()).apply { mkdirs() }
    val cache = HistoryCache(directory)
    val fixture = fixtures.getJSONObject("cache")
    val entry = HistoryCache.Entry(fixture.getString("tag"), fixture.getString("body"))
    check(HistoryCache.tag(entry.body) == entry.tag) { "Android and server hashes must match byte for byte" }
    cache.save("server-a", "account-a", "history", entry)
    check(cache.read("server-a", "account-a", "history") == entry)
    check(cache.read("server-a", "account-b", "history") == null)
    check(cache.read("server-b", "account-a", "history") == null)
    check(cache.read("server-a", "account-a", "history?before=5") == null)
    // A compression proxy may mark the same content hash as a weak ETag.
    val weak = entry.copy(tag = "W/" + entry.tag)
    cache.save("server-a", "account-a", "history", weak)
    check(cache.read("server-a", "account-a", "history") == weak)
    val saved = directory.listFiles()!!.single()
    saved.writeText("{broken")
    check(cache.read("server-a", "account-a", "history") == null)
    cache.save("server-a", "account-a", "history", entry)
    saved.writeText(JSONObject().put("tag", entry.tag).put("body", "{}").toString())
    check(cache.read("server-a", "account-a", "history") == null) { "A corrupt cache must trigger a fresh download" }
    check(runCatching { cache.save("server-a", "account-a", "history", entry.copy(body = "{}")) }.isFailure)
    for (i in 0..70) cache.save("server-a", "account-a", "replay/$i", entry)
    check(directory.listFiles()!!.count { it.extension == "json" } <= 64)
    val blocked = File(args[1], "not-a-directory").apply { writeText("occupied") }
    HistoryCache(blocked).save("server", "account", "history", entry)
    check(HistoryCache(blocked).read("server", "account", "history") == null)
    println("Verified local replay storage; cache hashes, isolation, corruption and eviction passed.")
}
