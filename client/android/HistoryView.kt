package com.cocos.game

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import io.github.hdppppppp.doudizhu.R
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

internal class HistoryView(
    context: Context, private val motion: Boolean, private val dismiss: () -> Unit,
    private val send: (String) -> Unit, private val login: () -> Unit
) : FrameLayout(context) {
    private val board = RoomBoard(context, motion)
    private val progress = PageLoading(board)
    private val modes = listOf("quick" to "经典斗地主", "friends" to "好友房", "offline" to "单机斗地主")
    private val dim = 0xaa07234c.toInt()
    private val win = 0xffad470a.toInt()
    private var mode = if (RoomApi.username == null) "offline" else "quick"
    private var cursors = listOf<String?>(null)
    private var response: JSONObject? = null
    private var detail: JSONObject? = null
    private var error: String? = null
    @Volatile private var request = 0
    private var loading = false
    private var replayLoading = false
    private var replayError: String? = null
    private var starting = false
    private var controls: ReplayControls? = null

    init {
        setBackgroundColor(dim)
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
        cancelDownload()
        super.onDetachedFromWindow()
    }

    fun back(): Boolean {
        if (controls != null || starting) {
            send("watch:exit")
            return true
        }
        if (detail == null) {
            cancelDownload()
            return false
        }
        cancelDownload()
        detail = null
        draw()
        return true
    }

    private fun cancelDownload() {
        request++
        progress.hide()
        loading = false
        replayLoading = false
        replayError = null
    }

    private fun load(target: List<String?> = cursors) {
        cancelDownload()
        val ticket = request
        val selected = mode
        val before = target.last()
        loading = true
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
                // Keep the current rows and cursor together until the requested page arrives.
                if (result.isSuccess) {
                    response = result.getOrThrow()
                    cursors = target
                } else if (error == "LOGIN_REQUIRED") response = null
                draw()
            }
        }
    }

    private fun openReplay(record: JSONObject) {
        if (starting || replayLoading || !record.optBoolean("replayAvailable")) return
        cancelDownload()
        val ticket = request
        val local = mode == "offline"
        detail = record
        replayLoading = true
        replayError = null
        draw()
        val app = context.applicationContext
        RoomApi.worker.execute {
            if (ticket != request) return@execute
            val result = runCatching {
                val id = record.getString("gameId")
                val data = if (local) JSONObject().put("record", record).put("replay", OfflineHistory(app).replay(id))
                    else RoomApi.replay(id)
                val summary = data.getJSONObject("record")
                check(summary.getString("gameId") == id && summary.getInt("mySeat") == record.getInt("mySeat"))
                "replay:" + data.toString()
            }
            post {
                if (!isAttachedToWindow || ticket != request) return@post
                result.onSuccess { command ->
                    starting = true
                    send(command)
                }.onFailure {
                    cancelDownload()
                    when ((it as? RoomError)?.reason) {
                        "REPLAY_NOT_FOUND" -> {
                            record.put("replayAvailable", false)
                            replayError = "这局没有保存回放"
                        }
                        "LOGIN_REQUIRED" -> {
                            detail = null
                            response = null
                            error = "LOGIN_REQUIRED"
                        }
                        else -> replayError = "读取回放失败，请重试"
                    }
                    draw()
                }
            }
        }
    }

    fun showPlayback(step: Int, last: Int, playing: Boolean, speed: Int): Boolean {
        if (!starting && controls == null) return false
        if (controls == null) {
            starting = false
            progress.hide()
            board.visibility = GONE
            setBackgroundColor(Color.TRANSPARENT)
            controls = ReplayControls(context, motion) { send("watch:$it") }.also {
                addView(it.board, LayoutParams(-1, -1))
                it.board.requestFocus()
            }
            if (Build.VERSION.SDK_INT >= 28) accessibilityPaneTitle = "对局回放"
        }
        controls?.update(step, last, playing, speed)
        return true
    }

    fun finishPlayback(): Boolean {
        if (!starting && controls == null) return false
        cancelDownload()
        if (starting) replayError = "无法播放这局回放，请重试"
        starting = false
        controls?.let { removeView(it.board) }
        controls = null
        board.visibility = VISIBLE
        setBackgroundColor(dim)
        draw()
        return true
    }

    private fun signed(value: Long) = if (value > 0) "+$value" else value.toString()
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
    private fun role(record: JSONObject, seat: Int = record.getInt("mySeat")): String {
        val landlord = record.optInt("landlord", -1)
        return if (landlord < 0) "待定" else if (landlord == seat) "地主" else "农民"
    }

    private fun draw(): Unit = with(board) {
        reset()
        if (Build.VERSION.SDK_INT >= 28) this@HistoryView.accessibilityPaneTitle = if (detail == null) "对局战绩" else "对局详情"
        art(R.drawable.history_panel, 0, 0, 1280, 720)
        art(R.drawable.rules_close, 1151, 31, 98, 98)
        linkButton("", 1151, 31, 98, 98, 24) {
            if (!starting) { cancelDownload(); dismiss() }
        }.contentDescription = "关闭战绩"
        modes.forEachIndexed { i, (key, title) ->
            linkButton(title, 45, 107 + i * 89, 304, 88, 31) {
                if (!starting && (mode != key || detail != null)) {
                    if (mode == key) back() else {
                        mode = key
                        cursors = listOf(null)
                        response = null
                        load()
                    }
                }
            }.apply {
                isSelected = mode == key
                if (isSelected) setBackgroundResource(R.drawable.rules_tab)
                setTextColor(if (isSelected) 0xff853b0b.toInt() else Color.WHITE)
                setShadowLayer(2f, 0f, 1.5f, if (isSelected) 0xaafff8d4.toInt() else 0xaa083068.toInt())
            }
        }
        art(R.drawable.room_pals, 84, 385, 225, 192)
        val owner = if (mode == "offline") "本机保存最近 200 局" else RoomApi.username?.let { "$it 的云端战绩" } ?: "云端战绩"
        label(owner, 74, 576, 245, 51, 22, 0xfffff2ba.toInt(), true)
        val item = detail
        if (item != null) drawDetail(item) else if (loading && response == null) {
            repeat(5) { i -> placeholder(355, 217 + i * 73, 840, 66) }
            val status = label("", 363, 135, 826, 73, 25, muted)
            status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            progress.show(status, "正在读取战绩")
        } else if (error != null && response == null) {
            val needsLogin = error == "LOGIN_REQUIRED"
            label(if (needsLogin) "登录后可查看云端战绩和回放" else "战绩暂时读取失败", 367, 260, 800, 75, 32, ink, true)
            action(if (needsLogin) "登录 / 注册" else "重新读取", 583, 376, 370, 90, 31) {
                if (needsLogin) login() else load()
            }
        } else response?.let { drawList(it) }
    }

    private fun drawList(data: JSONObject): Unit = with(board) {
        val summary = data.getJSONObject("summary")
        val total = summary.getInt("total")
        val wins = summary.getInt("wins")
        val records = data.getJSONArray("records")
        if (total == 0) {
            art(R.drawable.lobby_rules, 710, 218, 122, 122)
            label("还没有已完成的对局", 363, 353, 815, 66, 35, ink, true)
            label(if (mode == "offline") "完成一局单机斗地主，战绩和回放会保存在本机" else "完成对局后，在这里看战绩、回放牌局",
                363, 423, 815, 55, 25, muted)
            return@with
        }
        val rate = (wins * 100.0 / total).toInt()
        val stats = "共 $total 局    $wins 胜 "+(total - wins)+" 负    胜率 $rate%"
        val coins = summary.optInt("coinGames") > 0
        val points = "娱乐分 " + signed(summary.getLong("score"))
        val results = if (coins) "$points    金豆 " + signed(summary.getLong("beans")) else points
        label(if (coins) "$stats\n$results" else "$stats    $results", 363, 135, 826, 73,
            if (coins || stats.length + results.length > 40) 24 else 28, ink, true, 2)
        for (i in 0 until records.length()) {
            val item = records.getJSONObject(i)
            val y = 217 + i * 73
            val won = score(item) > 0
            val color = if (won) win else ink
            val title = result(item) + "，" + amount(item) + "，" + role(item) + "，" + date(item)
            place(View(context).apply { background = shape(if (won) 0xffffefd2.toInt() else 0xffdaecfc.toInt(), radius = 12f) },
                355, y, 840, 66)
            label(result(item), 365, y, 92, 66, 29, color, true)
            label(amount(item), 457, y, 162, 66, if (amount(item).length > 8) 21 else 26, color, true)
            label(role(item), 620, y, 98, 66, 24, muted)
            label(date(item), 718, y, 178, 66, 23, muted)
            label("详情", 902, y, 100, 66, 24, link, true)
            linkButton("", 355, y, 655, 66, 24) {
                cancelDownload()
                detail = item
                draw()
            }.contentDescription = "查看详情，$title"
            if (item.optBoolean("replayAvailable")) {
                action("回放", 1016, y + 2, 166, 65, 25) { openReplay(item) }.contentDescription = "回放，$title"
            } else label("未留存", 1016, y, 166, 66, 22, muted)
        }
        val next = data.optString("next").takeUnless { data.isNull("next") || it.isEmpty() }
        if (next != null || cursors.size > 1) {
            if (cursors.size > 1) action("上一页", 372, 586, 196, 70, 25, false) {
                if (!loading) load(cursors.dropLast(1))
            }.isEnabled = !loading
            val page = label(if (error == null) "第 ${cursors.size} 页" else "第 ${cursors.size} 页 · 翻页失败，请重试",
                582, 586, 390, 65, 24, if (error == null) muted else danger)
            page.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
            if (loading) progress.show(page, "正在翻页")
            if (next != null) action("下一页", 984, 586, 196, 70, 25, false) {
                if (!loading) load(cursors + next)
            }.isEnabled = !loading
        } else if ((0 until records.length()).any { !records.getJSONObject(it).optBoolean("replayAvailable") }) {
            label("未留存的对局仅可查看结算详情", 360, 585, 830, 65, 23, muted)
        }
    }

    private fun drawDetail(record: JSONObject): Unit = with(board) {
        val coins = record.optJSONObject("economy")
        val room = record.optString("roomCode").takeUnless { record.isNull("roomCode") || it.isEmpty() }
        val subtitle = date(record, true) + (room?.let { "    房号 $it" } ?: coins?.let { "    "+it.optString("name") }.orEmpty())
        label(result(record) + "   " + amount(record), 358, 140, 840, 58, 38, if (score(record) > 0) win else ink, true)
        label(subtitle, 358, 198, 840, 45, 24, muted)
        val players = record.getJSONArray("players")
        val scores = record.getJSONArray("scores")
        val deltas = coins?.optJSONArray("deltas")
        val opening = coins?.optJSONArray("openingBalances")
        val me = record.getInt("mySeat")
        for ((row, seat) in listOf(me, (me + 2) % 3, (me + 1) % 3).withIndex()) {
            val player = players.getJSONObject(seat)
            val who = if (seat == me) "我" else if (player.optBoolean("computer")) {
                if (row == 1) "阿橘" else "白团"
            } else player.optString("username", "牌友")
            val y = 252 + row * 72
            if (row == 0) place(View(context).apply { background = shape(0xffdaecfc.toInt(), radius = 12f) }, 365, y, 820, 68)
            art(if (seat == me) R.drawable.lobby_user else if (player.optBoolean("computer")) R.drawable.room_seat_bot
                else R.drawable.room_seat_bunny, 399, y + 4, 60, 60)
            val initial = opening?.optLong(seat)
            val delta = deltas?.optLong(seat)
            label(who, 480, y, 285, if (initial == null) 68 else 38, 26, ink, true)
                .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
            if (initial != null) label("开局 $initial 豆", 480, y + 37, 285, 29, 20, muted)
                .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
            val flag = when {
                initial == null || delta == null -> ""
                delta == initial -> " · 封顶"
                delta == -initial -> " · 破产"
                else -> ""
            }
            label(role(record, seat) + flag, 742, y, 175, 68, 24, muted, true)
            val points = delta ?: scores.getLong(seat)
            val value = when {
                delta != null -> signed(delta) + " 金豆"
                coins == null -> signed(points) + " 分"
                else -> "娱乐分 " + signed(points)
            }
            label(value, 920, y, 246, 68, if (value.length > 12) 20 else 26,
                if (points > 0) win else link, true)
        }
        val spring = when (record.optString("spring")) {
            "spring" -> "    ·    春天"
            "reverse" -> "    ·    反春天"
            else -> ""
        }
        val stake = if (coins == null) "底分 "+record.getInt("baseScore")+"    ·    "+record.getInt("multiplier")+" 倍"
            else "底注 "+coins.getInt("baseCoins")+" 金豆    ·    结算 "+coins.getInt("multiplier")+" 倍"
        label(stake + "    ·    炸弹 " + record.getInt("bombs") + " 次" + spring, 365, 470, 820, 52, 24, muted)
        val available = record.optBoolean("replayAvailable")
        val note = replayError ?: when {
            !available -> "这局未保存回放，只保留了结算记录"
            coins?.optString("reason") == "forfeit" -> "回放保留到认输离桌为止"
            else -> ""
        }
        val status = label(note, 365, 521, 820, 43, 23, if (replayError != null) danger else muted)
        status.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        if (replayLoading) progress.show(status, "正在读取回放")
        action("返回战绩", if (available) 420 else 615, 567, 320, 85, 29, false, UiCue.BACK) { back() }
        if (available) action("查看回放", 807, 567, 320, 85, 29) { openReplay(record) }
            .isEnabled = !replayLoading
    }
}
