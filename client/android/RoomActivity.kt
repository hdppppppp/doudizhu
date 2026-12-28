package com.cocos.game

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.text.TextUtils
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONObject
import kotlin.math.roundToInt

// A native, landscape waiting room. The Cocos activity stays below it on the back stack.
class RoomActivity : Activity() {
    companion object {
        internal const val FROM_LOBBY = "com.cocos.game.from_lobby"
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var page: LinearLayout
    private lateinit var note: TextView
    private var room: WaitingRoom? = null
    private var active = false
    private var busy = false
    private var polling = false
    private var registering = false
    private var recovering = false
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
        note = caption("正在恢复登录…", 16, muted)
        row(48, 0).cell(note)
        send("restore")
        Log.i("Rongxia", "Native waiting room ready")
    }

    override fun onResume() {
        super.onResume()
        active = true
        if (!busy && enterGame()) return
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
        if (active && !isFinishing && !polling && !busy && room?.mine != null) main.postDelayed(refresh, 1800)
    }

    private fun enterGame(): Boolean {
        val table = room ?: return false
        if (!active || isFinishing || table.mine == null || table.game == null) return false
        RongxiaActivity.enterRoomGame(table)
        finish()
        return true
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

    private fun LinearLayout.stack(view: View, height: Int, spacing: Int = 8) {
        addView(view, LinearLayout.LayoutParams(-1, dp(height)).apply { topMargin = dp(spacing) })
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
            background = RippleDrawable(ColorStateList.valueOf(color("#42FFFFFF")),
                panel(fill, if (fill == gold) "#FFE4A2" else "#79B9A4", 24), null)
            setOnClickListener { if (!busy) click() }
        }

    private fun showPage() {
        if (enterGame()) return
        page.removeAllViews()
        val table = room
        val user = RoomApi.username
        row(48, 0).apply {
            val back = if (intent.getBooleanExtra(FROM_LOBBY, false)) "‹  回大厅" else "‹  回牌桌"
            cell(button(back) { finish() })
            val title = if (table == null) "好友房" else "房号   " + table.code
            cell(caption(title, 23, cream, true), 2.4f)
            if (table == null && !recovering && user == null) {
                cell(button(if (registering) "返回登录" else "注册账号") {
                    hideKeyboard()
                    registering = !registering
                    showPage()
                })
            } else if (table == null) cell(button("退出登录") { send("logout") })
            else cell(button("复制房号") {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("房号", table.code))
                note.text = "已复制六位房号"
            })
        }
        when {
            recovering -> {
                row(48, 16).cell(button("重新连接", gold) { send("restore") })
                note = caption("", 15, muted)
                row(48).cell(note)
            }
            user == null -> showAccount()
            table == null -> showEntrance(user)
            else -> showSeats(table)
        }
        note.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    private fun accountField(label: String, secret: Boolean = false) = EditText(this).apply {
        hint = if (secret && registering) "密码（8～128 位）" else label
        contentDescription = label
        isSaveEnabled = false
        isSingleLine = true
        inputType = if (secret) InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            else InputType.TYPE_CLASS_TEXT
        imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or
            (if (secret) EditorInfo.IME_ACTION_DONE else EditorInfo.IME_ACTION_NEXT)
        gravity = Gravity.START or Gravity.CENTER_VERTICAL
        textSize = 17f
        setTextColor(color(cream))
        setHintTextColor(color(muted))
        setPadding(dp(18), 0, dp(18), 0)
        background = panel("#0A3C36", "#72B6A5", 12)
        setOnFocusChangeListener { _, focused ->
            background = panel("#0A3C36", if (focused) gold else "#72B6A5", 12)
        }
    }

    private fun showAccount() {
        val name = accountField("用户名")
        val password = accountField("密码", secret = true)
        val create = registering
        fun submit() {
            if (busy) return
            val user = name.text.toString().trim()
            val secret = password.text.toString()
            when {
                user.codePointCount(0, user.length) !in 3..20 -> note.text = message("INVALID_USERNAME")
                secret.isBlank() || secret.codePointCount(0, secret.length) !in 8..128 ->
                    note.text = message("INVALID_PASSWORD")
                else -> send(if (create) "register" else "login", credentials = JSONObject()
                    .put("username", user).put("password", secret))
            }
        }
        name.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_NEXT) password.requestFocus() else false
        }
        password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { submit(); true } else false
        }
        row(164, 16).apply {
            cell(column().apply {
                val icon = ImageView(context).apply {
                    setImageDrawable(applicationInfo.loadIcon(packageManager))
                    background = panel("#FFDC94", "#FFE7A9", 24)
                    clipToOutline = true
                }
                addView(icon, LinearLayout.LayoutParams(dp(84), dp(84)))
                stack(caption(if (create) "认识新牌友" else "榕下牌局", 21, gold, true), 30)
                stack(caption("单机练习无需登录", 14, muted), 24, 0)
            })
            cell(column().apply {
                stack(name, 48, 0)
                stack(password, 48)
                stack(button(if (create) "创建账号" else "登录", gold) { submit() }, 50)
            }, 1.4f)
        }
        note = caption(if (create) "用户名支持 3～20 位汉字、英文字母、数字或下划线"
            else "登录后即可创建或加入好友房", 14, muted)
        row(42).cell(note)
    }

    private fun showEntrance(user: String) {
        row(38, 15).cell(caption("欢迎，$user", 20, gold, true).apply {
            isSingleLine = true
            ellipsize = TextUtils.TruncateAt.END
        })
        row(32, 0).cell(caption("凑齐三位牌友就能开局，房主也可以添加电脑补位。", 14, muted))
        val field = EditText(this).apply {
            hint = "输入 6 位房号"
            contentDescription = "房号"
            inputType = InputType.TYPE_CLASS_NUMBER
            imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_ACTION_DONE
            filters = arrayOf(InputFilter.LengthFilter(6))
            gravity = Gravity.CENTER
            textSize = 18f
            setTextColor(color(cream))
            setHintTextColor(color(muted))
            setPadding(dp(10), 0, dp(10), 0)
            background = panel("#0A3C36", "#72B6A5", 12)
            isSingleLine = true
        }
        fun preview() {
            val code = field.text.toString()
            if (code.matches(Regex("[0-9]{6}"))) send("preview", code)
            else note.text = "房号需要 6 位数字，请保留开头的 0"
        }
        field.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { preview(); true } else false
        }
        row(52, 14).apply {
            cell(button("创建房间", gold) { send("create") })
            cell(field, 1.2f)
            cell(button("查看房间", mint) { preview() })
        }
        note = caption(if (RoomApi.remembered) "将六位房号分享给好友，邀请他们一起玩"
            else "当前设备无法安全保存登录状态，重启应用后请重新登录", 14, muted)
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
                    me -> "我 · " + (seat.username ?: RoomApi.username.orEmpty())
                    else -> seat.username ?: "好友"
                }
                val state = when {
                    seat == null -> "等待加入"
                    seat.settling -> "查看结算中"
                    seat.ready -> "已准备"
                    else -> "未准备"
                }
                cell(column().apply {
                    background = if (me) panel("#25584A", gold) else panel("#143F39", "#52887A")
                    addView(caption(if (i == 0) "房主" else "座位 " + (i + 1), 13, if (me) gold else muted))
                    stack(caption(name, 19, cream, true).apply {
                        isSingleLine = true
                        ellipsize = TextUtils.TruncateAt.END
                        setPadding(dp(8), 0, dp(8), 0)
                    }, 34, 0)
                    addView(caption(state, 14, when {
                        seat?.settling == true -> gold
                        seat?.ready == true -> mint
                        else -> muted
                    }))
                })
            }
        }
        val info = when {
            table.game != null -> "这桌正在游戏中"
            preview && full -> "座位已满"
            preview -> "确认房号和座位后加入"
            table.seats.any { it.settling } -> "等待牌友确认上一局的分数"
            table.canStart -> if (owner) "全员已准备 · 可以开局了" else "全员已准备 · 等待房主开局"
            !full -> "还缺 " + (3 - table.seats.size) + " 人，房主可以添加电脑"
            else -> "还在等好友准备"
        }
        note = caption(info, 15, if (table.canStart) gold else muted, true)
        row(34, 4).cell(note)
        row(48, 6).apply {
            if (preview) {
                cell(button("返回") { room = null; showPage() })
                if (!full && table.game == null) cell(button("确认加入", gold) { send("join") })
            } else {
                cell(button("离开房间") { send("leave") })
                if (owner) {
                    if (bots > 0) cell(button("移除电脑", mint) { send("remove-bot") })
                    if (!full) cell(button("添加电脑", gold) { send("add-bot") })
                    if (table.canStart) cell(button("开始游戏", gold) { send("start") })
                } else if (isReady) {
                    cell(button("取消准备", mint) { send("unready") })
                } else cell(button("准备", gold) { send("ready") })
            }
        }
    }

    private fun hideKeyboard() {
        val keyboard = getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager
        keyboard.hideSoftInputFromWindow(page.windowToken, 0)
    }

    private fun message(reason: String?): String = when (reason) {
        "INVALID_USERNAME" -> "用户名需为 3～20 位汉字、英文字母、数字或下划线"
        "INVALID_PASSWORD" -> "密码需为 8～128 位，且不能全是空格"
        "USERNAME_TAKEN" -> "该用户名已注册，请换一个或返回登录"
        "INVALID_CREDENTIALS" -> "用户名或密码有误，请重新输入"
        "TOO_MANY_REQUESTS" -> "操作过于频繁，请稍后重试"
        "LOGIN_REQUIRED" -> "登录已过期，请重新登录"
        "ROOM_NOT_FOUND" -> "没有找到这间房，请核对房号"
        "ROOM_FULL" -> "座位已满"
        "OWNER_ONLY" -> "只有房主可以执行此操作"
        "NO_BOT" -> "已经没有电脑了"
        "ALREADY_SEATED" -> "请先离开原房间"
        "NOT_SEATED" -> "你已离开这间房"
        "NOT_READY" -> "还有牌友没准备好"
        "GAME_IN_PROGRESS" -> "这桌正在游戏中"
        "LOBBY_FULL" -> "房间暂时已满，请稍后重试"
        "DATABASE_UNAVAILABLE", "INTERNAL_ERROR" -> "服务暂时不可用，请稍后重试"
        else -> if (API_BASE.startsWith("http://127.0.0.1:"))
            "连接失败，请检查本地服务和 USB 端口转发" else "暂时无法连接服务器，请稍后重试"
    }

    private fun send(action: String, code: String = "", credentials: JSONObject? = null) {
        if (busy) return
        main.removeCallbacks(refresh)
        // Polling must never swallow a player's tap. The worker executes queued
        // actions in order and the newest foreground request owns the UI.
        if (action == "refresh") polling = true else busy = true
        val previous = room
        if (action != "refresh" && action != "restore") {
            hideKeyboard()
            note.text = "正在连接…"
        }
        val app = applicationContext
        RoomApi.worker.execute {
            val result = runCatching {
                when (action) {
                    "restore" -> RoomApi.restore(app)
                    "login", "register" -> RoomApi.authenticate(action, requireNotNull(credentials))
                    "logout" -> RoomApi.logout()
                    else -> RoomApi.request(action, previous, code)
                }
            }
            main.post {
                if (isDestroyed || isFinishing) return@post
                if (action == "refresh") {
                    polling = false
                    if (busy) return@post
                } else busy = false
                val error = result.exceptionOrNull()
                if (error == null) {
                    registering = false
                    recovering = false
                    room = result.getOrNull()
                    if (room != previous || action != "refresh" || note.tag == "error") showPage()
                    if (room != previous) Log.i("Rongxia", "Room seats=" + (room?.seats?.size ?: 0) +
                        " ready=" + (room?.canStart ?: false))
                } else {
                    val cause = (error as? RoomError)?.reason
                    val authRequest = action in setOf("restore", "login", "register")
                    if (action == "logout" || (authRequest && (action == "restore" || RoomApi.username != null)) ||
                        cause in setOf("LOGIN_REQUIRED", "ROOM_NOT_FOUND", "NOT_SEATED")) {
                        registering = false
                        recovering = authRequest && cause != "LOGIN_REQUIRED"
                        room = null
                        showPage()
                    }
                    note.tag = "error"
                    note.text = if (action == "logout" && cause != "LOGIN_REQUIRED")
                        "已退出本机，未能通知服务器撤销会话" else message(cause)
                }
                scheduleRefresh()
            }
        }
    }
}
