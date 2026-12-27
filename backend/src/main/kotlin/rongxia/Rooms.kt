package rongxia

import kotlinx.serialization.Serializable
import java.security.SecureRandom
import java.util.UUID

@Serializable data class Guest(val token: String)
@Serializable data class Seat(val index: Int, val computer: Boolean, val ready: Boolean)
@Serializable data class RoomView(
    val roomId: String,
    val code: String,
    val seats: List<Seat>,
    val mySeat: Int?,
    val canStart: Boolean
)

class RoomError(val reason: String) : RuntimeException(reason)

// This is a single-process waiting room. Only the projection above leaves the server.
class Rooms(private val nextCode: () -> Int = SecureRandom().let { { it.nextInt(1_000_000) } }) {
    private class Member(val player: Int?, var ready: Boolean)
    private class Room(val code: String, owner: Int) {
        val id = UUID.randomUUID().toString()
        val members = mutableListOf(Member(owner, true))
        fun view(player: Int): RoomView {
            val seats = members.mapIndexed { index, entry ->
                Seat(index, entry.player == null, entry.ready)
            }
            return RoomView(id, code, seats, members.indexOfFirst { it.player == player }.takeIf { it >= 0 },
                members.size == 3 && members.all { it.ready })
        }
        fun checkOwner(player: Int) {
            if (player != members.first().player) throw RoomError("OWNER_ONLY")
        }
        fun add(player: Int?) {
            if (members.size == 3) throw RoomError("ROOM_FULL")
            members.add(Member(player, player == null))
            resetReady()
        }
        fun resetReady() {
            members.drop(1).forEach { it.ready = it.player == null }
        }
    }

    private val sessions = mutableMapOf<String, Int>()
    private val byCode = mutableMapOf<String, Room>()
    private val byId = mutableMapOf<String, Room>()
    private val active = mutableMapOf<Int, Room>()

    @Synchronized fun guest(): Guest {
        if (sessions.size >= 10_000) throw RoomError("DEMO_FULL")
        val token = UUID.randomUUID().toString()
        sessions[token] = sessions.size + 1
        return Guest(token)
    }

    @Synchronized fun identify(token: String?): Int =
        sessions[token] ?: throw RoomError("LOGIN_REQUIRED")

    @Synchronized fun create(player: Int): RoomView {
        active[player]?.let {
            it.checkOwner(player)
            return it.view(player)
        }
        repeat(32) {
            val code = nextCode().toString().padStart(6, '0')
            if (code !in byCode) {
                val room = Room(code, player)
                byCode[code] = room
                byId[room.id] = room
                active[player] = room
                return room.view(player)
            }
        }
        throw RoomError("DEMO_FULL")
    }

    @Synchronized fun preview(code: String, player: Int): RoomView =
        byCode[code]?.view(player) ?: throw RoomError("ROOM_NOT_FOUND")

    @Synchronized fun act(id: String, player: Int, action: String): RoomView {
        val room = byId[id] ?: throw RoomError("ROOM_NOT_FOUND")
        when (action) {
            "join" -> when (active[player]) {
                room -> Unit // A retried join keeps the original seat even when full.
                null -> {
                    room.add(player)
                    active[player] = room
                }
                else -> throw RoomError("ALREADY_SEATED")
            }
            "add-bot" -> {
                room.checkOwner(player)
                room.add(null)
            }
            "remove-bot" -> {
                room.checkOwner(player)
                val index = room.members.indexOfLast { it.player == null }
                if (index < 0) throw RoomError("NO_BOT")
                room.members.removeAt(index)
                room.resetReady()
            }
            "ready", "unready" -> {
                val member = room.members.find { it.player == player } ?: throw RoomError("NOT_SEATED")
                if (member !== room.members.first()) member.ready = action == "ready"
            }
            else -> throw RoomError("UNKNOWN_ACTION")
        }
        return room.view(player)
    }
}
