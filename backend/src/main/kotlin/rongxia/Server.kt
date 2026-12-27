package rongxia

import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.route
import io.ktor.server.routing.routing

fun main() {
    val port = System.getenv("PORT")?.toInt() ?: 8080
    val host = System.getenv("HOST") ?: "127.0.0.1"
    embeddedServer(Netty, port = port, host = host) { lobby() }.start(wait = true)
}

fun Application.lobby(rooms: Rooms = Rooms()) {
    install(ContentNegotiation) { json() }
    install(StatusPages) {
        exception<RoomError> { call, error ->
            val status = when (error.reason) {
                "LOGIN_REQUIRED" -> HttpStatusCode.Unauthorized
                "OWNER_ONLY", "NOT_SEATED" -> HttpStatusCode.Forbidden
                "ROOM_NOT_FOUND", "UNKNOWN_ACTION" -> HttpStatusCode.NotFound
                "DEMO_FULL" -> HttpStatusCode.ServiceUnavailable
                else -> HttpStatusCode.Conflict
            }
            call.respond(status, mapOf("error" to error.reason))
        }
    }
    fun ApplicationCall.player(): Int {
        response.header(HttpHeaders.CacheControl, "no-store")
        val header = request.headers[HttpHeaders.Authorization]
        return rooms.identify(header?.takeIf { it.startsWith("Bearer ") }?.substring(7))
    }

    routing {
        get("/health") { call.respond(mapOf("status" to "ok")) }
        route("/v1") {
            post("/guests") {
                call.response.header(HttpHeaders.CacheControl, "no-store")
                call.respond(HttpStatusCode.Created, rooms.guest())
            }
            post("/rooms") { call.respond(rooms.create(call.player())) }
            get("/rooms/{code}") {
                call.respond(rooms.preview(call.parameters["code"]!!, call.player()))
            }
            post("/rooms/{id}/{action}") {
                call.respond(rooms.act(call.parameters["id"]!!, call.player(), call.parameters["action"]!!))
            }
        }
    }
}
