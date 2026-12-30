package com.cocos.game

import java.time.Instant

fun main() {
    val midnight = Instant.parse("2026-12-30T16:00:00Z").toEpochMilli()
    check(!sameBeanDay(midnight - 1, midnight))
    check(sameBeanDay(midnight, midnight + 86_399_999L))
    check(!sameBeanDay(midnight, midnight + 86_400_000L))
    check(!sameBeanDay(0, midnight))

    val pages = LedgerPages<Int>(2)
    pages.replace(listOf(1, 2), "more")
    check(pages.hasNext && !pages.next())
    check(pages.page == 1 && pages.items == listOf(1, 2) && pages.nextCursor == "more")
    pages.append(listOf(3), null)
    check(pages.page == 2 && pages.items == listOf(3) && !pages.hasNext)
    pages.previous()
    check(pages.page == 1 && pages.next() && pages.page == 2)
    pages.replace(listOf(4, 1), "new")
    check(pages.page == 1 && pages.items == listOf(4, 1) && !pages.hasPrevious)
    println("Wallet preview rollover and ledger navigation passed.")
}
