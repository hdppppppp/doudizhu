package com.cocos.game

import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque

// RoomActivity enters on the UI thread, Cocos calls the static methods on the
// game thread, and RoomApi serializes network operations on its own worker.
internal object LiveBridge {
    private val lock = Any()
    private val messages = ArrayDeque<String>()
    private var generation = 0L
    private var roomId: String? = null
    private val actions = setOf("refresh", "bid", "double", "play", "pass", "use-prop", "reveal", "next", "leave")

    fun enter(table: WaitingRoom) {
        synchronized(lock) {
            generation++
            messages.clear()
            roomId = table.id
            messages.addLast(message("enter", table))
        }
        RoomApi.watch(this) { latest, error, resync ->
            synchronized(lock) {
                val target = roomId ?: return@synchronized
                val response = if (error != null) failure("connection", error)
                    else message("snapshot", latest?.takeIf { it.id == target }, resync)
                // Bound delivery while the game thread is paused. A later
                // snapshot is sufficient to restore the entire private view.
                if (messages.size > 32) messages.removeAll { JSONObject(it).optString("action") == "snapshot" }
                messages.addLast(response)
            }
        }
    }

    @JvmStatic fun detach() {
        RoomApi.unwatch(this)
        synchronized(lock) {
            generation++
            messages.clear()
            roomId = null
        }
    }

    @JvmStatic fun poll(): String = synchronized(lock) { messages.pollFirst() ?: "" }

    @JvmStatic fun send(action: String, payload: String) {
        if (action !in actions) return
        synchronized(lock) {
            val target = roomId ?: return
            val ticket = generation
            RoomApi.worker.execute {
                if (synchronized(lock) { ticket != generation }) return@execute
                val response = try {
                    // Read the latest snapshot *after* any earlier refresh. A stale
                    // action must never follow the player into a different room.
                    val previous = RoomApi.current
                    if (previous == null || previous.id != target || previous.mine == null || previous.game == null) {
                        message(action, null)
                    } else {
                        val body = if (action == "refresh" || payload.isEmpty()) null else JSONObject(payload)
                        val table = RoomApi.request(action, previous, body = body)
                        message(action, table?.takeIf { it.id == target })
                    }
                } catch (e: RoomError) {
                    if (action == "refresh" && (e.reason == "ROOM_NOT_FOUND" || e.reason == "NOT_SEATED")) {
                        message(action, null)
                    } else failure(action, e.reason)
                } catch (_: Exception) {
                    failure(action, "NETWORK_ERROR")
                }
                synchronized(lock) {
                    if (ticket == generation) messages.addLast(response)
                }
            }
        }
    }

    private fun failure(action: String, reason: String): String =
        JSONObject().put("action", action).put("error", reason).toString()

    private fun message(action: String, table: WaitingRoom?, resync: Boolean = false): String {
        val result = JSONObject().put("action", action).put("resync", resync)
        if (table?.game == null || table.mine == null) return result.put("done", true).toString()
        val seats = JSONArray()
        for (seat in table.seats) {
            seats.put(JSONObject().put("computer", seat.computer).put("username", seat.username ?: JSONObject.NULL))
        }
        val snapshot = JSONObject().put("code", table.code).put("mySeat", table.mine)
            .put("quick", table.quick).put("seats", seats).put("game", JSONObject(table.game))
        table.economy?.let { snapshot.put("economy", JSONObject(it)) }
        RoomApi.wallet?.let { snapshot.put("wallet", it) }
        return result.put("table", snapshot).toString()
    }
}
