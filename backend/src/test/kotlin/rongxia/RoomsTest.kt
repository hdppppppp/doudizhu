package rongxia

import io.ktor.client.request.*
import io.ktor.client.statement.*
import io.ktor.http.*
import io.ktor.server.testing.testApplication
import kotlinx.serialization.json.Json
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import kotlin.test.*

class RoomsTest {
    private val rooms = Rooms { 721 }
    private fun guest() = rooms.identify(rooms.guest().token)
    private val owner = guest()
    private val friend = guest()
    private val id = rooms.create(owner).roomId

    @Test fun joinRetryAndLineupChange() {
        val preview = rooms.preview("000721", friend)
        assertNull(preview.mySeat)
        assertEquals(id, preview.roomId)
        assertEquals(1, rooms.act(id, friend, "join").mySeat)
        rooms.act(id, friend, "ready")
        assertFalse(rooms.act(id, owner, "add-bot").canStart)
        val ready = rooms.act(id, friend, "ready")
        assertTrue(ready.canStart)
        assertEquals(ready, rooms.act(id, friend, "join"))
        assertEquals(listOf(false, false, true), ready.seats.map { it.computer })
        assertFalse(rooms.act(id, owner, "remove-bot").seats[1].ready)
    }

    @Test fun soloPracticeAndThreeHumans() {
        rooms.act(id, owner, "add-bot")
        assertTrue(rooms.act(id, owner, "add-bot").canStart)
        repeat(2) { rooms.act(id, owner, "remove-bot") }
        val third = guest()
        rooms.act(id, friend, "join")
        rooms.act(id, third, "join")
        assertFalse(rooms.act(id, friend, "ready").canStart)
        assertTrue(rooms.act(id, third, "ready").canStart)
        assertFalse(rooms.act(id, friend, "unready").canStart)
    }

    @Test fun lastSeatIsAtomic() {
        rooms.act(id, friend, "join")
        val third = guest()
        val gate = CyclicBarrier(2)
        val pool = Executors.newFixedThreadPool(2)
        try {
            val results = listOf(owner to "add-bot", third to "join").map { (player, action) ->
                pool.submit<String> {
                    gate.await()
                    try {
                        rooms.act(id, player, action)
                        "OK"
                    } catch (error: RoomError) {
                        error.reason
                    }
                }
            }
            assertEquals(listOf("OK", "ROOM_FULL"), results.map { it.get() }.sorted())
            assertEquals(3, rooms.preview("000721", owner).seats.size)
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun httpSessionAndOwnerRole() = testApplication {
        application { lobby(rooms) }
        assertEquals(HttpStatusCode.OK, client.get("/health").status)
        assertEquals(HttpStatusCode.Unauthorized, client.post("/v1/rooms").status)
        val guest = client.post("/v1/guests")
        assertEquals(HttpStatusCode.Created, guest.status)
        val token = Json.decodeFromString<Guest>(guest.bodyAsText()).token
        val preview = client.get("/v1/rooms/000721") { bearerAuth(token) }
        assertEquals(HttpStatusCode.OK, preview.status)
        assertFalse(preview.bodyAsText().contains("token"))
        val joined = client.post("/v1/rooms/$id/join") { bearerAuth(token) }
        assertEquals(1, Json.decodeFromString<RoomView>(joined.bodyAsText()).mySeat)
        val denied = client.post("/v1/rooms/$id/add-bot") { bearerAuth(token) }
        assertEquals(HttpStatusCode.Forbidden, denied.status)
        assertTrue(denied.bodyAsText().contains("OWNER_ONLY"))
        val stale = client.post("/v1/rooms/missing/join") { bearerAuth(token) }
        assertEquals(HttpStatusCode.NotFound, stale.status)
    }
}
