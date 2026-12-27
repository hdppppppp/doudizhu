package com.cocos.game

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

// A native, landscape waiting room. The Cocos activity stays below it on the back stack.
class RoomActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private lateinit var page: LinearLayout
    private lateinit var note: TextView
    private var room: WaitingRoom? = null
    private var active = false
    private var busy = false
    private val refresh = Runnable { if (active && room?.mine != null && !busy) send("refresh") }
    private val cream = "#FFF3D1"
    private val gold = "#FFCF67"
    private val mint = "#A6EDD5"
    private val muted = "#C1E1D6"

    private fun dp(size: Int) = (size * resources.displayMetrics.density).roundToInt()
    private fun color(hex: String) = Color.parseColor(hex)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = color("#092F31")
        window.navigationBarColor = color("#092F31")
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
        page = column().apply { gravity = Gravity.CENTER_VERTICAL }
        val scroll = ScrollView(this).apply {
            isFillViewport = true
            background = GradientDrawable(GradientDrawable.Orientation.TL_BR,
                intArrayOf(color("#092F31"), color("#155D50"), color("#0E3835")))
            setPadding(dp(22), dp(10), dp(22), dp(10))
            setOnApplyWindowInsetsListener { v, insets ->
                v.setPadding(dp(22) + insets.systemWindowInsetLeft,
                    dp(10) + insets.systemWindowInsetTop, dp(22) + insets.systemWindowInsetRight,
                    dp(10) + insets.systemWindowInsetBottom)
                insets
            }
            addView(page)
        }
        setContentView(scroll)
        room = RoomApi.current
        showPage()
        Log.i("Rongxia", "Native waiting room ready")
    }

    override fun onResume() {
        super.onResume()
        active = true
        if (!busy && RoomApi.current != room && room?.mine != null) {
            room = RoomApi.current
            showPage()
        }
        scheduleRefresh()
    }

    override fun onPause() {
        active = false
        main.removeCallbacks(refresh)
        super.onPause()
    }

    private fun scheduleRefresh() {
        main.removeCallbacks(refresh)
        if (active && room?.mine != null) main.postDelayed(refresh, 1800)
    }

    private fun panel(fill: String, edge: String, radius: Int = 15) = GradientDrawable().apply {
        cornerRadius = dp(radius).toFloat()
        setColor(color(fill))
        setStroke(dp(1), color(edge))
    }

    private fun column() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
    }

    private fun row(height: Int, spacing: Int = 8): LinearLayout {
        val result = LinearLayout(this).apply { gravity = Gravity.CENTER }
        page.addView(result, LinearLayout.LayoutParams(-1, dp(height)).apply { topMargin = dp(spacing) })
        return result
    }

    private fun LinearLayout.cell(view: View, weight: Float = 1f, height: Int = -1) {
        addView(view, LinearLayout.LayoutParams(0, height, weight).apply { setMargins(dp(5), 0, dp(5), 0) })
    }

    private fun caption(value: String, size: Int = 15, ink: String = cream, bold: Boolean = false) =
        TextView(this).apply {
            text = value
            textSize = size.toFloat()
            gravity = Gravity.CENTER
            setTextColor(color(ink))
            if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        }

    private fun button(title: String, fill: String = "#1D5D52", click: () -> Unit) =
        Button(this).apply {
            text = title
            isAllCaps = false
            textSize = 16f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setPadding(0, 0, 0, 0)
            setTextColor(color(when (fill) {
                gold -> "#64310B"
                mint -> "#0D4C40"
                else -> cream
            }))
            background = panel(fill, if (fill == gold) "#FFE4A2" else "#79B9A4", 24)
            setOnClickListener {
                if (!busy) {
                    animate().alpha(.72f).setDuration(50).withEndAction { animate().alpha(1f).setDuration(80) }
                    click()
                }
            }
        }

    private fun showPage() {
        page.removeAllViews()
        val table = room
        row(48, 0).apply {
            cell(button("‹  回牌桌") { finish() })
            val title = if (table == null) "好友房" else "房号   " + table.code
            cell(caption(title, 23, cream, true), 2.4f)
            if (table == null) cell(caption("本机联调", 14, mint))
            else cell(button("复制房号") {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("房号", table.code))
                note.text = "已复制六位房号"
            })
        }
        if (table == null) showEntrance() else showSeats(table)
    }

    private fun showEntrance() {
        row(38, 15).cell(caption("一起坐下，凑齐三位牌友", 20, gold, true))
        row(32, 0).cell(caption("房主可添加电脑补位，目前开放到全员准备。", 14, muted))
        val field = EditText(this).apply {
            hint = "输入 6 位房号"
            inputType = InputType.TYPE_CLASS_NUMBER
            filters = arrayOf(InputFilter.LengthFilter(6))
            gravity = Gravity.CENTER
            textSize = 18f
            setTextColor(color(cream))
            setHintTextColor(color(muted))
            setPadding(dp(10), 0, dp(10), 0)
            background = panel("#0A3C36", "#72B6A5", 12)
            isSingleLine = true
        }
        row(52, 14).apply {
            cell(button("创建房间", gold) { send("create") })
            cell(field, 1.2f)
            cell(button("查看房间", mint) {
                val code = field.text.toString()
                if (code.matches(Regex("[0-9]{6}"))) send("preview", code)
                else note.text = "房号需要 6 位数字，请保留开头的 0"
            })
        }
        note = caption("连接电脑上的 Go 服务，端口 8080。单机练习无需连接。", 14, muted)
        row(46, 10).cell(note)
    }

    private fun showSeats(table: WaitingRoom) {
        val owner = table.mine == 0
        val preview = table.mine == null
        val full = table.seats.size == 3
        val bots = table.seats.count { it.computer }
        val isReady = table.mine?.let { table.seats[it].ready } ?: false
        row(108, 14).apply {
            for (i in 0..2) {
                val seat = table.seats.getOrNull(i)
                val me = i == table.mine
                val name = when {
                    seat == null -> "空位"
                    seat.computer -> "电脑"
                    me -> "我"
                    else -> "好友"
                }
                val state = when {
                    seat == null -> "等待加入"
                    seat.ready -> "已准备"
                    else -> "未准备"
                }
                cell(column().apply {
                    background = if (me) panel("#25584A", gold) else panel("#143F39", "#52887A")
                    addView(caption(if (i == 0) "房主" else "座位 " + (i + 1), 13, if (me) gold else muted))
                    addView(caption(name, 23, cream, true))
                    addView(caption(state, 14, if (seat?.ready == true) mint else muted))
                })
            }
        }
        val info = when {
            preview && full -> "座位已满"
            preview -> "确认房号和座位后加入"
            table.canStart -> "全员已准备 · 发牌功能开发中"
            !full -> "还缺 " + (3 - table.seats.size) + " 人，房主可以添加电脑"
            else -> "还在等好友准备"
        }
        note = caption(info, 15, if (table.canStart) gold else muted, true)
        row(34, 4).cell(note)
        row(48, 6).apply {
            if (preview) {
                cell(button("返回") { room = null; showPage() })
                if (!full) cell(button("确认加入", gold) { send("join") })
            } else {
                cell(button("离开房间") { send("leave") })
                if (owner) {
                    if (bots > 0) cell(button("移除电脑", mint) { send("remove-bot") })
                    if (!full) cell(button("添加电脑", gold) { send("add-bot") })
                } else if (isReady) {
                    cell(button("取消准备", mint) { send("unready") })
                } else cell(button("准备", gold) { send("ready") })
            }
        }
    }

    private fun send(action: String, code: String = "") {
        if (busy) return
        main.removeCallbacks(refresh)
        busy = true
        val previous = room
        if (action != "refresh") {
            val keyboard = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
            keyboard.hideSoftInputFromWindow(page.windowToken, 0)
            note.text = "正在连接…"
        }
        RoomApi.worker.execute {
            val result = runCatching { RoomApi.request(action, previous, code) }
            main.post {
                if (isDestroyed || isFinishing) return@post
                busy = false
                val error = result.exceptionOrNull()
                if (error == null) {
                    room = result.getOrNull()
                    if (room != previous || action != "refresh" || note.tag == "error") showPage()
                    if (room != previous) Log.i("Rongxia", "Room seats=" + (room?.seats?.size ?: 0) +
                        " ready=" + (room?.canStart ?: false))
                } else {
                    val cause = (error as? RoomError)?.reason
                    if (cause in setOf("LOGIN_REQUIRED", "ROOM_NOT_FOUND", "NOT_SEATED")) {
                        room = null
                        showPage()
                    }
                    note.tag = "error"
                    note.text = when (cause) {
                        "LOGIN_REQUIRED" -> "会话已结束，请重新建房或加入"
                        "ROOM_NOT_FOUND" -> "没有找到这间房，请核对房号"
                        "ROOM_FULL" -> "座位已满"
                        "OWNER_ONLY" -> "请让房主调整电脑座位"
                        "NO_BOT" -> "已经没有电脑了"
                        "ALREADY_SEATED" -> "请先离开原房间"
                        "NOT_SEATED" -> "你已离开这间房"
                        "DEMO_FULL" -> "测试服务已满"
                        else -> "连接失败，请检查 Go 服务和 USB 端口转发"
                    }
                }
                scheduleRefresh()
            }
        }
    }
}
