package com.cocos.game

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

internal data class Seat(val computer: Boolean, val ready: Boolean)

internal data class WaitingRoom(
    val id: String, val code: String, val seats: List<Seat>, val mine: Int?, val canStart: Boolean
) {
    companion object {
        fun from(json: JSONObject): WaitingRoom {
            val seats = json.getJSONArray("seats")
            val code = json.getString("code")
            val id = json.getString("roomId")
            require(code.matches(Regex("[0-9]{6}")) && id.matches(Regex("[A-Za-z0-9_-]{1,80}")))
            require(seats.length() in 1..3)
            val index = if (json.isNull("mySeat")) null else json.getInt("mySeat")
            require(index == null || index in 0 until seats.length())
            return WaitingRoom(id, code, List(seats.length()) { i ->
                val seat = seats.getJSONObject(i)
                require(seat.getInt("index") == i)
                Seat(seat.getBoolean("computer"), seat.getBoolean("ready"))
            }, index, json.getBoolean("canStart"))
        }
    }
}

internal class RoomError(val reason: String) : IOException(reason)

// The prototype only contacts a server on the device loopback interface. In CI
// adb reverse forwards that port to the Go process on the same private runner.
internal object RoomApi {
    val worker = Executors.newSingleThreadExecutor()
    @Volatile var current: WaitingRoom? = null
        private set
    private var token: String? = null

    private fun call(path: String, method: String = "POST"): JSONObject {
        val connection = URL("http://127.0.0.1:8080/v1/" + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 3000
            connection.readTimeout = 4000
            connection.useCaches = false
            if (method == "POST") {
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(0)
            }
            token?.let { connection.setRequestProperty("Authorization", "Bearer " + it) }
            if (method == "POST") connection.outputStream.close()
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() } ?: throw IOException("Empty response")
            val json = JSONObject(body)
            if (status !in 200..299) throw RoomError(json.getString("error"))
            return json
        } finally {
            connection.disconnect()
        }
    }

    // Only called on worker. Never log, persist, share, or embed a guest token in an intent.
    fun request(action: String, previous: WaitingRoom?, code: String = ""): WaitingRoom? {
        try {
            if (token == null) token = call("guests").getString("token")
            val json = when (action) {
                "create" -> call("rooms")
                "preview" -> {
                    require(code.matches(Regex("[0-9]{6}")))
                    call("rooms/" + code, "GET")
                }
                "refresh" -> call("rooms/" + requireNotNull(previous).code, "GET")
                else -> call("rooms/" + requireNotNull(previous).id + "/" + action)
            }
            if (action == "leave") {
                current = null
                return null
            }
            val result = WaitingRoom.from(json)
            if (action == "refresh" && (result.id != previous?.id || result.mine == null)) {
                throw RoomError("ROOM_NOT_FOUND")
            }
            current = result.takeIf { it.mine != null }
            return result
        } catch (e: RoomError) {
            if (e.reason == "LOGIN_REQUIRED") token = null
            if (e.reason in setOf("LOGIN_REQUIRED", "ROOM_NOT_FOUND", "NOT_SEATED")) current = null
            throw e
        }
    }
}
