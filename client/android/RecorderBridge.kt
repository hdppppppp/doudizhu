package com.cocos.game

import java.util.concurrent.ConcurrentLinkedQueue
import org.json.JSONObject

// Keep network calls off both the UI and Cocos game threads. A local game
// retains its ID when retrying an uncertain response, so it consumes at most once.
internal object RecorderBridge {
    private val replies = ConcurrentLinkedQueue<String>()

    @JvmStatic fun start(gameId: String) {
        RoomApi.worker.execute {
            var result = runCatching { RoomApi.startOfflineRecorder(gameId) }
            if (result.isFailure && result.exceptionOrNull() !is RoomError) {
                result = runCatching { RoomApi.startOfflineRecorder(gameId) }
            }
            replies.add(JSONObject().put("gameId", gameId).put("source", result.getOrDefault("none"))
                .put("unavailable", result.isFailure).toString())
        }
    }

    @JvmStatic fun poll(): String = replies.poll() ?: ""
}
