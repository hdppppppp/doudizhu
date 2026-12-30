package com.cocos.game

// Matches the wallet service's UTC+8 coinDay. The device clock is used only
// to hide expired preview text. Eligibility always comes from a fresh response.
internal fun sameBeanDay(snapshotMs: Long, nowMs: Long = System.currentTimeMillis()): Boolean {
    fun day(ms: Long) = (ms + 8 * 3_600_000L) / 86_400_000L
    return snapshotMs > 0 && day(snapshotMs) == day(nowMs)
}

internal class LedgerPages<T>(private val pageSize: Int = 6) {
    private val records = mutableListOf<T>()
    var page = 1
        private set
    var loaded = false
        private set
    var nextCursor: String? = null
        private set

    init { require(pageSize > 0) }

    val items: List<T>
        get() = records.drop((page - 1) * pageSize).take(pageSize)
    val hasPrevious: Boolean
        get() = page > 1
    val hasNext: Boolean
        get() = page * pageSize < records.size || nextCursor != null

    fun replace(items: List<T>, cursor: String?) {
        records.clear()
        records.addAll(items)
        page = 1
        loaded = true
        nextCursor = cursor
    }

    fun append(items: List<T>, cursor: String?) {
        records.addAll(items)
        nextCursor = cursor
        next()
    }

    fun previous() {
        if (hasPrevious) page--
    }

    // False means the next page still needs to be fetched from the server.
    fun next(): Boolean {
        if (page * pageSize >= records.size) return false
        page++
        return true
    }
}
