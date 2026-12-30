package com.cocos.game

import android.content.Context
import org.json.JSONObject
import java.io.IOException
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

internal data class Seat(val computer: Boolean, val ready: Boolean, val username: String?, val settling: Boolean)

internal data class WaitingRoom(
    val id: String, val code: String, val seats: List<Seat>, val mine: Int?, val canStart: Boolean,
    val game: String? = null, val quick: Boolean = false, val revision: Long = 0, val economy: String? = null
) {
    companion object {
        fun from(json: JSONObject): WaitingRoom {
            json.optJSONObject("wallet")?.let { RoomApi.acceptWallet(it) }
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
                Seat(seat.getBoolean("computer"), seat.getBoolean("ready"),
                    if (seat.isNull("username")) null else seat.getString("username"), seat.optBoolean("settling"))
            }, index, json.getBoolean("canStart"), json.optJSONObject("game")?.toString(), json.optBoolean("quick"), json.optLong("revision"),
                json.optJSONObject("economy")?.toString())
        }
    }
}

internal class RoomError(val reason: String) : IOException(reason)

// RoomActivity and the Cocos bridge share one worker so login, logout and room
// updates cannot race. Neither the Cocos runtime nor an Intent gets the token.
internal object RoomApi {
    val worker = Executors.newSingleThreadExecutor()
    @Volatile var current: WaitingRoom? = null
        private set
    @Volatile var username: String? = null
        private set
    @Volatile var remembered = false
        private set
    @Volatile var wallet: JSONObject? = null
        private set
    @Volatile var walletSynced = false
        private set
    @Volatile var ledger: JSONObject? = null
        private set
    private lateinit var store: SessionStore
    private var token: String? = null
    private var accountId: String? = null
    private var historyCache: HistoryCache? = null
    private var streamEpoch = -1L
    private var streamSequence = -1L
    private val observers = LinkedHashMap<Any, (WaitingRoom?, String?, Boolean) -> Unit>()

    init {
        RoomSocket.observe = { frame -> worker.execute { receive(frame) } }
    }

    fun watch(owner: Any, callback: (WaitingRoom?, String?, Boolean) -> Unit) {
        worker.execute {
            observers[owner] = callback
            // Cover a push that arrived during the Activity-to-Cocos handoff.
            if (current != null) callback(current, null, true)
        }
    }

    fun unwatch(owner: Any) { worker.execute { observers.remove(owner) } }

    private fun receive(frame: StreamFrame) {
        if (!RoomSocket.isCurrent(frame.epoch)) return
        val error = frame.json.optString("error").takeIf { it.isNotEmpty() }
        if (error != null) {
            walletSynced = false
            if (error == "LOGIN_REQUIRED") forget()
            observers.values.toList().forEach { it(current, error, false) }
            return
        }
        if (!accept(frame)) return
        frame.json.optJSONObject("wallet")?.let { acceptWallet(it) }
        if (frame.json.optString("type") == "wallet") {
            val serverTime = wallet?.optLong("serverTime") ?: 0L
            current = current?.let { room -> room.copy(game = room.game?.let { raw ->
                JSONObject(raw).apply { put("serverTime", maxOf(optLong("serverTime"), serverTime)) }.toString()
            }) }
            observers.values.toList().forEach { it(current, null, false) }
            return
        }
        val room = frame.json.optJSONObject("room")?.let { WaitingRoom.from(it) }
        if (room != null && current?.id == room.id && current!!.revision > room.revision) return
        current = room?.takeIf { it.mine != null }
        observers.values.toList().forEach { it(current, null, frame.json.optString("type") == "ready") }
    }

    private fun accept(frame: StreamFrame): Boolean {
        if (!RoomSocket.isCurrent(frame.epoch) || frame.epoch < streamEpoch) return false
        val sequence = frame.json.getLong("seq")
        if (frame.epoch == streamEpoch && sequence <= streamSequence) return false
        streamEpoch = frame.epoch
        streamSequence = sequence
        return true
    }

    private fun call(path: String, method: String = "POST", body: JSONObject? = null,
                     bearer: String? = token, cached: Boolean = false): JSONObject {
        val account = accountId
        val entry = if (cached && account != null) historyCache?.read(API_BASE, account, path) else null
        val connection = URL(API_BASE + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 3000
            connection.readTimeout = 4000
            connection.useCaches = false
            connection.setRequestProperty("X-Rongxia-Economy", "2")
            if (entry != null) connection.setRequestProperty("If-None-Match", entry.tag)
            if (path != "auth/login" && path != "auth/register") {
                val session = bearer ?: throw RoomError("LOGIN_REQUIRED")
                connection.setRequestProperty("Authorization", "Bearer $session")
            }
            if (method == "POST") {
                val data = body?.toString()?.toByteArray() ?: byteArrayOf()
                connection.doOutput = true
                connection.setFixedLengthStreamingMode(data.size)
                if (body != null) connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { it.write(data) }
            }
            val status = connection.responseCode
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED) {
                return JSONObject(entry?.body ?: throw IOException("Missing cached response"))
            }
            if (status == 401) {
                if (path == "auth/login" || path == "auth/register") throw RoomError("INVALID_CREDENTIALS")
                forget()
                throw RoomError("LOGIN_REQUIRED")
            }
            if (cached && status in 502..504) throw IOException("History service unavailable")
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val raw = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: throw IOException("Empty response")
            val json = JSONObject(raw)
            if (status !in 200..299) throw RoomError(json.getString("error"))
            if (cached && account != null) connection.getHeaderField("ETag")?.takeIf {
                // Older servers send an unrelated Express validator; skip caching that response.
                it.removePrefix("W/").matches(Regex("\"[a-f0-9]{64}\""))
            }?.let { tag ->
                if (tag.removePrefix("W/") != HistoryCache.tag(raw)) throw IOException("History hash mismatch")
                historyCache?.save(API_BASE, account, path, HistoryCache.Entry(tag, raw))
            }
            return json
        } catch (e: IOException) {
            if (!cached && e !is RoomError) walletSynced = false
            throw e
        } finally {
            connection.disconnect()
        }
    }

    fun restore(context: Context, quick: Boolean = false): WaitingRoom? {
        if (historyCache == null) historyCache = HistoryCache(File(context.cacheDir, "cloud-history"))
        if (!::store.isInitialized) {
            store = SessionStore(context)
            token = store.read()
            remembered = token != null
        }
        if (token == null) return null
        // The lobby already established this session. Still check for an active
        // seat through the authenticated socket before offering another game.
        if (username != null && walletSynced && wallet != null) {
            RoomSocket.configure(token)
            if (quick) refreshWallet()
            return findRoom(quick)
        }
        val user = call("auth/me", "GET").getJSONObject("user")
        username = user.getString("username")
        accountId = user.getString("id")
        RoomSocket.configure(token)
        refreshWallet(true)
        return findRoom(quick)
    }

    fun authenticate(action: String, credentials: JSONObject, quick: Boolean = false): WaitingRoom? {
        require(action == "login" || action == "register")
        val response = call("auth/$action", body = credentials)
        val session = response.getString("token")
        username = response.getJSONObject("user").getString("username")
        accountId = response.getJSONObject("user").getString("id")
        token = session
        remembered = store.save(session)
        RoomSocket.configure(token)
        refreshWallet(true)
        return findRoom(quick)
    }

    fun logout(): WaitingRoom? {
        // A slow server or a process exit during revocation must not restore
        // this account on next launch. Keep only this request's local copy.
        val revoking = token
        forget()
        if (revoking != null) call("auth/logout", bearer = revoking)
        return null
    }

    fun history(mode: String, before: String?): JSONObject {
        require(mode == "quick" || mode == "friends")
        require(before == null || before.matches(Regex("[1-9][0-9]{0,18}")))
        return readHistory("rooms/history?mode=$mode" + (before?.let { "&before=$it" } ?: ""))
    }

    fun replay(gameId: String): JSONObject {
        require(gameId.matches(Regex("[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")))
        return readHistory("rooms/history/$gameId/replay")
    }

    // Retry a dropped connection once, only for these two idempotent reads.
    // A rejected session or missing archive must never fall back to disk.
    private fun readHistory(path: String): JSONObject = try {
        call(path, "GET", cached = true)
    } catch (e: IOException) {
        if (e is RoomError || e is javax.net.ssl.SSLException) throw e
        call(path, "GET", cached = true)
    }

    private fun forget() {
        RoomSocket.configure(null)
        token = null
        accountId = null
        username = null
        current = null
        wallet = null
        ledger = null
        walletSynced = false
        remembered = false
        store.clear()
    }

    private fun findRoom(quick: Boolean): WaitingRoom? {
        // Opening the mode only resumes a seat. A paid deal requires the
        // explicit tier selection and start button in RoomActivity.
        return try {
            request("refresh", null)
        } catch (e: RoomError) {
            if (e.reason != "ROOM_NOT_FOUND") throw e
            null
        }
    }

    fun acceptWallet(value: JSONObject) {
        val version = wallet?.getLong("version")
        if (version == null || value.getLong("version") > version) ledger = null
        if (version == null || value.getLong("version") >= version) wallet = value
        walletSynced = true
    }

    fun refreshWallet(activate: Boolean = false): JSONObject {
        try {
            acceptWallet(if (activate) call("wallet/activate") else call("wallet", "GET"))
            return requireNotNull(wallet)
        } catch (e: Exception) { walletSynced = false; throw e }
    }

    fun loadEntries(cursor: String? = null): JSONObject {
        val suffix = if (cursor == null) "" else "?cursor=" + java.net.URLEncoder.encode(cursor, "UTF-8")
        // A later page must never be shown as page one on the next visit.
        return call("wallet/entries" + suffix, "GET").also { if (cursor == null) ledger = it }
    }

    fun claim(kind: String) {
        require(kind == "daily" || kind == "relief")
        val current = requireNotNull(wallet)
        val ordinal = if (kind == "relief") "_" + (current.getInt("reliefUsed") + 1) else ""
        val id = kind + "_" + current.getString("day") + ordinal
        acceptWallet(call("wallet/claims/" + kind, body = JSONObject().put("requestId", id)))
    }

    fun purchase(productId: String, quantity: Int, requestId: String) {
        acceptWallet(call("wallet/purchases", body = JSONObject().put("productId", productId)
            .put("quantity", quantity).put("requestId", requestId)))
    }

    fun equipFrame(productId: String?) {
        acceptWallet(call("wallet/avatar-frame", body = JSONObject().put("productId", productId ?: JSONObject.NULL)))
    }

    fun startOfflineRecorder(gameId: String): String {
        if (username == null) return "none"
        val response = call("wallet/recorder/start", body = JSONObject().put("requestId", gameId))
        acceptWallet(response.getJSONObject("wallet"))
        return response.getString("source")
    }

    fun request(action: String, previous: WaitingRoom?, code: String = "", body: JSONObject? = null): WaitingRoom? {
        try {
            if (action == "preview") require(code.matches(Regex("[0-9]{6}")))
            val input = if (action in setOf("next", "leave") && previous?.quick == true && previous.game != null) {
                val game = JSONObject(previous.game)
                val result = JSONObject(body?.toString() ?: "{}")
                    .put("requestId", action + "_" + game.getString("gameId"))
                if (action == "next" && previous.economy != null) result.put("economyVersion", 2)
                    .put("tierId", JSONObject(previous.economy).getString("tierId"))
                result
            } else body
            val frame = RoomSocket.request(action, previous?.id, code, input)
            val fresh = accept(frame)
            if (action == "leave") {
                if (fresh) current = null
                return null
            }
            val json = frame.json.getJSONObject("room")
            val result = WaitingRoom.from(json)
            if (action == "refresh" && ((previous != null && result.id != previous.id) || result.mine == null)) {
                throw RoomError("ROOM_NOT_FOUND")
            }
            if (fresh && action != "preview" && (current?.id != result.id || current!!.revision <= result.revision)) {
                current = result.takeIf { it.mine != null }
            }
            return if (action != "preview" && current?.id == result.id) current else result
        } catch (e: RoomError) {
            if (e.reason == "LOGIN_REQUIRED") forget()
            if (e.reason in setOf("LOGIN_REQUIRED", "ROOM_NOT_FOUND", "NOT_SEATED")) current = null
            throw e
        }
    }
}
