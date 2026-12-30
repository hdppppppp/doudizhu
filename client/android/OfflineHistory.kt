package com.cocos.game

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

// All access is serialized by RoomApi.worker, including game-thread deliveries.
internal class OfflineHistory(context: Context) {
    private val prefs = context.getSharedPreferences("offline-history", Context.MODE_PRIVATE)
    private val archives = OfflineReplays(File(context.filesDir, "offline-replays"))

    private fun records(): JSONArray = runCatching {
        JSONArray(prefs.getString("records", "[]"))
    }.getOrElse { JSONArray() }

    fun save(payload: String) {
        val record = JSONObject(payload)
        require(record.getString("mode") == "offline")
        require(record.getInt("mySeat") == 0 && record.getJSONArray("scores").length() == 3)
        require(record.getInt("landlord") in 0..2 && record.getInt("winner") in 0..2)
        val id = record.getString("gameId")
        require(id.isNotBlank() && id.length <= 80)
        val previous = records()
        for (i in 0 until previous.length()) if (previous.getJSONObject(i).getString("gameId") == id) return
        // Keep the small, backwards-compatible index separate from the private hands.
        val replay = record.remove("replay") as? JSONObject
        record.put("replayAvailable", replay != null && archives.save(id, replay))
        val updated = JSONArray().put(record)
        for (i in 0 until minOf(previous.length(), 199)) updated.put(previous.getJSONObject(i))
        check(prefs.edit().putString("records", updated.toString()).commit()) { "History write failed" }
        for (i in 199 until previous.length()) archives.remove(previous.getJSONObject(i).getString("gameId"))
    }

    fun replay(id: String): JSONObject = archives.read(id) ?: throw RoomError("REPLAY_NOT_FOUND")

    fun page(before: String?): JSONObject {
        val records = records()
        val start = before?.toInt() ?: 0
        val page = JSONArray()
        var wins = 0
        var score = 0L
        for (i in 0 until records.length()) {
            val record = records.getJSONObject(i)
            val points = record.getJSONArray("scores").getInt(0)
            if (points > 0) wins++
            score += points
            if (i in start until start + 5) {
                if (record.optBoolean("replayAvailable") && !archives.exists(record.getString("gameId"))) {
                    record.put("replayAvailable", false)
                }
                page.put(record)
            }
        }
        return JSONObject().put("records", page)
            .put("next", if (start + 5 < records.length()) (start + 5).toString() else JSONObject.NULL)
            .put("summary", JSONObject().put("total", records.length()).put("wins", wins).put("score", score))
    }
}
