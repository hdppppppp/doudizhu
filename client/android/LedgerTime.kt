package com.cocos.game

import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

internal fun ledgerTime(value: String, now: Long = System.currentTimeMillis(),
                        zone: TimeZone = TimeZone.getDefault()): String {
    val date = listOf("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'")
        .firstNotNullOfOrNull { pattern ->
            val position = ParsePosition(0)
            SimpleDateFormat(pattern, Locale.US).apply {
                timeZone = TimeZone.getTimeZone("UTC")
                isLenient = false
            }.parse(value, position)?.takeIf { position.index == value.length }
        } ?: return "—"
    val today = Calendar.getInstance(zone).apply { timeInMillis = now }
    val record = Calendar.getInstance(zone).apply { time = date }
    val yesterday = (today.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }
    fun sameDay(a: Calendar, b: Calendar) = a.get(Calendar.ERA) == b.get(Calendar.ERA) &&
        a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR)
    val pattern = when {
        sameDay(record, today) -> "'今天' HH:mm"
        sameDay(record, yesterday) -> "'昨天' HH:mm"
        record.get(Calendar.YEAR) == today.get(Calendar.YEAR) -> "M月d日 HH:mm"
        else -> "yyyy年M月d日 HH:mm"
    }
    return SimpleDateFormat(pattern, Locale.CHINA).apply { timeZone = zone }.format(date)
}
