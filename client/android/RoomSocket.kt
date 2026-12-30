package com.cocos.game

import android.util.Log
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

internal data class StreamFrame(val epoch: Long, val json: JSONObject)

/** One authenticated connection. Commands are never replayed after a failure. */
internal object RoomSocket {
    private class Pending {
        val done = CountDownLatch(1)
        var frame: StreamFrame? = null
        var error: String? = null
    }
    private val lock = Any()
    private val client = OkHttpClient.Builder().connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS).writeTimeout(5, TimeUnit.SECONDS)
        .pingInterval(15, TimeUnit.SECONDS).build()
    private val scheduler = Executors.newSingleThreadScheduledExecutor()
    private val pending = ConcurrentHashMap<String, Pending>()
    private val serial = AtomicLong()
    private var credential: String? = null
    private var socket: WebSocket? = null
    private var generation = 0L
    private var gate = CountDownLatch(1)
    private var ready = false
    private var delay = 1000L
    @Volatile var observe: ((StreamFrame) -> Unit)? = null

    fun isCurrent(epoch: Long) = synchronized(lock) { epoch == generation }

    fun configure(token: String?) {
        synchronized(lock) {
            if (credential == token && (token == null || socket != null)) return
            credential = token
            generation++
            socket?.cancel()
            socket = null
            ready = false
            gate.countDown()
            failPending("NETWORK_ERROR")
            delay = 1000L
            if (token != null) connect()
        }
    }

    private fun connect() {
        val token = credential ?: return
        val ticket = ++generation
        gate = CountDownLatch(1)
        ready = false
        val url = API_BASE.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://") + "live"
        val request = Request.Builder().url(url).header("Authorization", "Bearer $token")
            .header("X-Rongxia-Economy", "2").build()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.length > 256 * 1024) { webSocket.close(1009, "Snapshot too large"); return }
                val json = try { JSONObject(text) } catch (_: Exception) {
                    webSocket.close(1002, "Invalid response"); return
                }
                synchronized(lock) {
                    if (ticket != generation) return
                    val frame = StreamFrame(ticket, json)
                    when (json.optString("type")) {
                        "ready" -> {
                            ready = !json.has("error")
                            delay = 1000L
                            gate.countDown()
                            Log.i("Rongxia", "Room WS ready")
                            observe?.invoke(frame)
                        }
                        "reply" -> pending.remove(json.optString("id"))?.let {
                            it.frame = frame
                            it.done.countDown()
                        }
                        "snapshot", "wallet", "error" -> observe?.invoke(frame)
                    }
                }
            }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { webSocket.close(1003, "Text only") }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(code, null)
                lost(ticket, code == 4001)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { lost(ticket, code == 4001) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                lost(ticket, response?.code == 401)
            }
        })
    }

    private fun failPending(reason: String) {
        for ((id, item) in pending.entries) if (pending.remove(id, item)) {
            item.error = reason
            item.done.countDown()
        }
    }

    private fun lost(ticket: Long, unauthorized: Boolean) {
        synchronized(lock) {
            if (ticket != generation) return
            generation++
            socket?.cancel()
            socket = null
            ready = false
            gate.countDown()
            val error = if (unauthorized) "LOGIN_REQUIRED" else "NETWORK_ERROR"
            failPending(error)
            observe?.invoke(StreamFrame(generation, JSONObject().put("type", "error").put("error", error)))
            if (unauthorized) credential = null
            if (credential == null) return
            val retry = generation
            val wait = delay
            delay = (delay * 2).coerceAtMost(8000L)
            Log.i("Rongxia", "Room WS reconnect in $wait ms")
            scheduler.schedule({ synchronized(lock) {
                if (generation == retry && credential != null && socket == null) connect()
            } }, wait, TimeUnit.MILLISECONDS)
        }
    }

    fun request(action: String, roomId: String?, code: String, body: JSONObject?): StreamFrame {
        val waiting = synchronized(lock) {
            if (credential == null) throw RoomError("LOGIN_REQUIRED")
            gate
        }
        if (!waiting.await(8, TimeUnit.SECONDS)) throw IOException("Connection timeout")
        val item = Pending()
        val id = "r" + serial.incrementAndGet()
        val ticket: Long
        synchronized(lock) {
            if (!ready || socket == null) throw IOException("Connection unavailable")
            ticket = generation
            pending[id] = item
            val request = JSONObject().put("id", id).put("action", action)
            if (roomId != null) request.put("roomId", roomId)
            if (action == "preview") request.put("code", code)
            if (body != null) request.put("body", body)
            if (!socket!!.send(request.toString())) {
                pending.remove(id)
                lost(ticket, false)
                throw IOException("Send failed")
            }
        }
        if (!item.done.await(8, TimeUnit.SECONDS)) {
            pending.remove(id)
            lost(ticket, false)
            throw IOException("Reply timeout")
        }
        item.error?.let { throw RoomError(it) }
        val frame = item.frame ?: throw IOException("Missing reply")
        frame.json.optString("error").takeIf { it.isNotEmpty() }?.let { throw RoomError(it) }
        return frame
    }
}
