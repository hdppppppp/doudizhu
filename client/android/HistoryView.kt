package com.cocos.game

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class HistoryView(
    context: Context, motion: Boolean, private val dismiss: () -> Unit, private val login: () -> Unit
) : FrameLayout(context) {
    private val board = RoomBoard(context, motion)
    private val progress = PageLoading(board)
    private val modes = listOf("quick" to "经典斗地主", "friends" to "好友房", "offline" to "单机斗地主")
    private var mode = if (RoomApi.username == null) "offline" else "quick"
    private var cursors = listOf<String?>(null)
    private var response: JSONObject? = null
    private var detail: JSONObject? = null
    private var error: String? = null
    private var loading = false
    @Volatile private var request = 0

    init {
        setBackgroundColor(0xbb07234c.toInt())
        setOnApplyWindowInsetsListener { _, insets ->
            if (Build.VERSION.SDK_INT >= 28) {
                val cut = insets.displayCutout
                val side = maxOf(cut?.safeInsetLeft ?: 0, cut?.safeInsetRight ?: 0)
                setPadding(side, cut?.safeInsetTop ?: 0, side, cut?.safeInsetBottom ?: 0)
            }
            insets
        }
        addView(board, LayoutParams(-1, -1))
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        load()
    }

    override fun onDetachedFromWindow() {
        request++
        progress.hide()
        super.onDetachedFromWindow()
    }

    fun back(): Boolean {
        if (detail == null) return false
        detail = null
        draw()
        return true
    }

    private fun load(target: List<String?> = cursors) {
        val ticket = ++request
        val selected = mode
        val before = target.last()
        loading = true
        progress.hide()
        error = null
        detail = null
        draw()
        val app = context.applicationContext
        RoomApi.worker.execute {
            if (ticket != request) return@execute
            val result = runCatching {
                if (selected == "offline") OfflineHistory(app).page(before)
                else {
                    if (RoomApi.username == null) RoomApi.restore(app)
                    RoomApi.history(selected, before)
                }
            }
            post {
                if (!isAttachedToWindow || ticket != request) return@post
                loading = false
                progress.hide()
                error = result.exceptionOrNull()?.let { (it as? RoomError)?.reason ?: "NETWORK_ERROR" }
                // Commit the page number together with its rows. A failed turn can
                // be retried without losing the current list or skipping a cursor.
                if (result.isSuccess) {
                    response = result.getOrThrow()
                    cursors = target
                } else if (error == "LOGIN_REQUIRED") response = null
                draw()
            }
        }
    }

    private fun signed(score: Long) = if (score > 0) "+$score" else score.toString()
    private fun date(record: JSONObject, full: Boolean = false): String =
        SimpleDateFormat(if (full) "yyyy-MM-dd HH:mm" else "MM-dd HH:mm", Locale.CHINA)
            .format(Date(record.getLong("completedAt")))
    private fun score(record: JSONObject) = record.optJSONObject("economy")?.getLong("delta")
        ?: record.getJSONArray("scores").getLong(record.getInt("mySeat"))
    private fun result(record: JSONObject) = when {
        record.optJSONObject("economy")?.optString("reason") == "forfeit" -> "认输"
        score(record) > 0 -> "胜利"
        else -> "失利"
    }
    private fun amount(record: JSONObject) = signed(score(record)) +
        if (record.optJSONObject("economy") == null) " 分" else " 金豆"
    private fun role(record: JSONObject): String {
        val landlord = record.optInt("landlord", -1)
        return if (landlord < 0) "待定" else if (landlord == record.getInt("mySeat")) "地主" else "农民"
    }

    private fun draw() {
        board.reset()
        board.place(FrameLayout(context).apply { background = board.shape(0xfff7fbff.toInt(), 0xffb7daed.toInt(), 22f) },
            38, 26, 1204, 668)
        board.label(if (detail == null) "对局战绩" else "对局详情", 83, 43, 360, 64, 38, board.ink, true)
            .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
        board.linkButton("关闭", 1082, 44, 110, 64, 28, dismiss)
        modes.forEachIndexed { i, (key, title) ->
            board.linkButton(title, 81 + i * 368, 123, 358, 64, 29) {
                if (mode != key || detail != null) {
                    mode = key
                    cursors = listOf(null)
                    response = null
                    load()
                }
            }.apply {
                isSelected = key == mode
                setTextColor(if (isSelected) Color.WHITE else board.link)
                if (isSelected) background = board.shape(0xff2678bd.toInt(), radius = 14f)
            }
        }
        val record = detail
        if (record != null) return drawDetail(record)
        if (loading && response == null) {
            repeat(5) { i ->
                board.placeholder(83, 262 + i * 66, 1114, 58)
            }
            val status = board.label("", 83, 199, 1114, 53, 27, board.muted)
            status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            progress.show(status, "正在读取战绩")
            return
        }
        if (error != null && response == null) {
            val needsLogin = error == "LOGIN_REQUIRED"
            val message = if (needsLogin) "登录后可查看账号的经典局和好友房战绩" else "战绩暂时读取失败，请稍后重试"
            board.label(message, 98, 298, 1084, 100, 30, board.muted, lines = 2)
            board.action(if (needsLogin) "登录 / 注册" else "重新读取", 440, 428, 400, 86, 30) {
                if (needsLogin) login() else load()
            }
            return
        }
        val data = response ?: return
        val summary = data.getJSONObject("summary")
        val total = summary.getInt("total")
        val wins = summary.getInt("wins")
        val rate = if (total == 0) "—" else "${(wins * 100.0 / total).toInt()}%"
        val stats = "$total 局    $wins 胜 ${total - wins} 负    胜率 $rate"
        if (summary.optInt("coinGames") > 0) {
            board.label(stats + "\n娱乐分 ${signed(summary.getLong("score"))}    金豆 ${signed(summary.getLong("beans"))}",
                83, 195, 1114, 62, 23, board.ink, true, 2)
        } else board.label(stats + "    娱乐分 ${signed(summary.getLong("score"))}",
            83, 199, 1114, 53, 27, board.ink, true)
        val records = data.getJSONArray("records")
        if (records.length() == 0) {
            board.label("还没有已完成的对局", 98, 320, 1084, 72, 33, board.ink, true)
            board.label("完成一局后，胜负和得分会自动保存在这里", 98, 393, 1084, 64, 27, board.muted)
        }
        for (i in 0 until records.length()) {
            val item = records.getJSONObject(i)
            val points = score(item)
            val title = "${result(item)}    ${amount(item)}    ·    ${role(item)}    ·    ${date(item)}    ›"
            board.place(Button(context, null, 0).apply {
                text = title
                isAllCaps = false
                isSingleLine = true
                stateListAnimator = null
                background = board.shape(0xffe7f2fa.toInt(), radius = 10f)
                setTextColor(if (points > 0) 0xffa64612.toInt() else board.ink)
                setTypeface(Typeface.DEFAULT, Typeface.BOLD)
                isSoundEffectsEnabled = false
                setOnClickListener {
                    if (loading) {
                        request++
                        loading = false
                        progress.hide()
                    }
                    UiSounds.play(it)
                    detail = item
                    draw()
                }
                UiMotion.bind(this)
            }, 83, 262 + i * 66, 1114, 58, 27)
        }
        board.linkButton("上一页", 79, 600, 180, 60, 26) {
            if (!loading && cursors.size > 1) load(cursors.dropLast(1))
        }.apply {
            isEnabled = !loading && cursors.size > 1
            alpha = if (cursors.size > 1) 1f else .35f
        }
        val page = board.label(if (error == null) "第 ${cursors.size} 页" else "第 ${cursors.size} 页 · 翻页失败，请重试",
            300, 600, 680, 60, 25, if (error == null) board.muted else board.danger)
        page.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        if (loading) progress.show(page, "正在翻页")
        val next = data.optString("next").takeUnless { data.isNull("next") || it.isEmpty() }
        board.linkButton("下一页", 1019, 600, 180, 60, 26) {
            if (!loading && next != null) load(cursors + next)
        }.apply {
            isEnabled = !loading && next != null
            alpha = if (next != null) 1f else .35f
        }
        board.label(if (mode == "offline") "仅本机 · 保存最近 200 局，统计以保存记录为准"
            else "${RoomApi.username ?: ""} · 账号战绩 · 从更新后完成的对局开始记录",
            280, 654, 720, 28, 19, board.muted)
    }

    private fun drawDetail(record: JSONObject) {
        val points = score(record)
        board.label("${result(record)}    ${amount(record)}    ·    ${role(record)}",
            83, 209, 1114, 62, 34, if (points > 0) 0xffa64612.toInt() else board.ink, true)
        val room = record.optString("roomCode").takeUnless { record.isNull("roomCode") || it.isEmpty() }
        board.label(date(record, true) + (room?.let { "    ·    房号 $it" } ?: ""),
            83, 276, 1114, 48, 25, board.muted)
        val players = record.getJSONArray("players")
        val scores = record.getJSONArray("scores")
        val coins = record.optJSONObject("economy")
        val deltas = coins?.optJSONArray("deltas")
        val opening = coins?.optJSONArray("openingBalances")
        for (i in 0..2) {
            val player = players.getJSONObject(i)
            val who = if (i == record.getInt("mySeat")) "我"
                else if (player.optBoolean("computer")) "电脑 ${i + 1}" else player.optString("username", "牌友")
            val landlord = record.optInt("landlord", -1)
            val identity = if (landlord < 0) "待定" else if (i == landlord) "地主" else "农民"
            val initial = opening?.optLong(i)
            val delta = deltas?.optLong(i)
            val flag = when {
                initial == null || delta == null -> ""
                delta == initial -> "    ·    封顶"
                delta == -initial -> "    ·    破产"
                else -> ""
            }
            val stake = initial?.let { "    ·    开局 $it 豆" } ?: ""
            board.label("$who    ·    $identity$stake$flag", 110, 342 + i * 66, 750, 58, 25, board.ink, true)
            val pointsLabel = when {
                delta != null -> "${signed(delta)} 金豆"
                coins == null -> "${signed(scores.getLong(i))} 分"
                else -> "娱乐分 ${signed(scores.getLong(i))}"
            }
            board.label(pointsLabel, 865, 342 + i * 66, 306, 58, 27, board.link, true)
        }
        val spring = when (record.optString("spring")) {
            "spring" -> "    ·    春天"
            "reverse" -> "    ·    反春天"
            else -> ""
        }
        val stake = if (coins == null) "底分 ${record.getInt("baseScore")}    ·    ${record.getInt("multiplier")} 倍"
            else "底注 ${coins.getInt("baseCoins")} 金豆    ·    结算 ${coins.getInt("multiplier")} 倍"
        board.label(stake + "    ·    炸弹 ${record.getInt("bombs")} 次$spring",
            83, 551, 1114, 53, 26, board.muted)
        board.linkButton("‹ 返回战绩", 480, 614, 320, 60, 27) { detail = null; draw() }
    }
}
