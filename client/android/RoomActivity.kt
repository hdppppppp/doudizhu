package com.cocos.game

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputFilter
import android.text.InputType
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import org.json.JSONObject

// The Cocos activity stays underneath the native account and waiting room.
class RoomActivity : Activity() {
    companion object {
        internal const val FROM_LOBBY = "com.cocos.game.from_lobby"
        internal const val MOTION = "com.cocos.game.motion"
        internal const val ENTRY = "com.cocos.game.entry"
        internal const val FRIENDS = "friends"
        internal const val QUICK = "quick"
        internal const val ACCOUNT = "account"
        internal const val WALLET = "wallet"
        internal const val SHOP = "shop"
    }

    private var entry = FRIENDS
    private val main = Handler(Looper.getMainLooper())
    private lateinit var page: RoomBoard
    private lateinit var scroll: ScrollView
    private lateinit var note: TextView
    private lateinit var taps: TapFeedback
    private var form: AccountForm? = null
    private var room: WaitingRoom? = null
    private var active = false
    private var busy = false
    private var reading = false
    @Volatile private var closed = false
    private var polling = false
    private var recovering = false
    private var selectedTier = "casual"
    private var startRequest = java.util.UUID.randomUUID().toString()
    private var shopProduct = "recorder-round"
    private var shopQuantity = "1"
    private var shopPending: JSONObject? = null
    private var ledgerPages = LedgerPages<JSONObject>()
    private lateinit var loading: PageLoading
    private var requestLabel = "准备牌局"
    private val refresh = Runnable { if (active && room?.mine != null && !busy) send("refresh") }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        entry = savedInstanceState?.getString(ENTRY) ?: intent.getStringExtra(ENTRY) ?: FRIENDS
        shopProduct = savedInstanceState?.getString("shopProduct") ?: shopProduct
        shopQuantity = savedInstanceState?.getString("shopQuantity") ?: shopQuantity
        shopPending = savedInstanceState?.getString("shopPending")?.let { JSONObject(it) }
        selectedTier = getSharedPreferences("bean_economy", MODE_PRIVATE).getString("tier", "casual") ?: "casual"
        UiSounds.prepare(this)
        window.statusBarColor = 0xff488ed7.toInt()
        window.navigationBarColor = 0xff245799.toInt()
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN or
            WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
        page = RoomBoard(this, intent.getBooleanExtra(MOTION, true) && RongxiaActivity.animationsEnabled())
        scroll = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            addView(page, FrameLayout.LayoutParams(-1, -2))
        }
        val root = FrameLayout(this)
        root.addView(ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            setImageResource(R.drawable.lobby_sky)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, FrameLayout.LayoutParams(-1, -1))
        root.addView(scroll, FrameLayout.LayoutParams(-1, -1))
        loading = PageLoading(page)
        fitWindow(root)
        setContentView(root)
        taps = TapFeedback(window.decorView)
        window.drawGameToEdges()
        openPage()
        Log.i("Rongxia", "Native waiting room ready")
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        val handled = super.dispatchTouchEvent(event)
        if (::taps.isInitialized) taps.observe(event, true)
        return handled
    }

    @Suppress("DEPRECATION")
    override fun finish() {
        closed = true
        super.finish()
        val motion = intent.getBooleanExtra(MOTION, true) && UiMotion.allowed()
        overridePendingTransition(if (motion) R.anim.ui_hold else 0, if (motion) R.anim.ui_exit else 0)
    }

    override fun onDestroy() {
        closed = true
        loading.hide()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString(ENTRY, entry)
        outState.putString("shopProduct", shopProduct)
        outState.putString("shopQuantity", shopQuantity)
        shopPending?.let { outState.putString("shopPending", it.toString()) }
        super.onSaveInstanceState(outState)
    }

    // Keep the illustrated board still while the IME opens. Make only the part
    // above the keyboard scrollable, with the focused field always in view.
    private fun fitWindow(root: FrameLayout) {
        var left = 0
        var right = 0
        var top = 0
        var bottom = 0
        var ime = 0
        fun applyInsets() {
            if (root.height <= 0) return
            page.viewport(root.height - top - bottom)
            val edge = maxOf(bottom, ime)
            val side = maxOf(left, right)
            if (scroll.paddingLeft == side && scroll.paddingTop == top &&
                scroll.paddingRight == side && scroll.paddingBottom == edge) return
            scroll.setPadding(side, top, side, edge)
            scroll.post {
                val field = currentFocus
                if (edge == bottom) scroll.scrollTo(0, 0)
                else if (field is EditText) {
                    val available = root.height - edge - top
                    val center = (field.top + field.bottom) / 2
                    scroll.scrollTo(0, (center - available / 2).coerceAtLeast(0))
                }
            }
        }
        root.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> applyInsets() }
        root.setOnApplyWindowInsetsListener { _, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val safe = insets.getInsets(WindowInsets.Type.displayCutout())
                left = safe.left
                top = safe.top
                right = safe.right
                bottom = safe.bottom
                ime = insets.getInsets(WindowInsets.Type.ime()).bottom
            } else {
                left = insets.systemWindowInsetLeft
                top = insets.systemWindowInsetTop
                right = insets.systemWindowInsetRight
                bottom = minOf(insets.stableInsetBottom, insets.systemWindowInsetBottom)
                if (Build.VERSION.SDK_INT >= 28) {
                    insets.displayCutout?.let {
                        left = maxOf(left, it.safeInsetLeft)
                        right = maxOf(right, it.safeInsetRight)
                    }
                }
            }
            applyInsets()
            insets
        }
        if (Build.VERSION.SDK_INT < 30) {
            val frame = Rect()
            root.viewTreeObserver.addOnGlobalLayoutListener {
                root.getWindowVisibleDisplayFrame(frame)
                ime = (root.rootView.height - frame.bottom).coerceAtLeast(0)
                applyInsets()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        active = true
        if (busy) loading.show(note, requestLabel)
        BackgroundMusic.scene(false)
        BackgroundMusic.resume(this)
        RoomApi.watch(this) { latest, error, _ -> main.post {
            if (!active || isDestroyed || isFinishing || busy) return@post
            if (entry == WALLET || entry == SHOP || entry == QUICK && room == null) {
                room = latest
                showPage()
                if (error != null) { note.setTextColor(page.danger); note.text = message(error) }
                return@post
            }
            if (room?.mine == null) return@post
            if (error != null) {
                note.tag = "error"
                note.setTextColor(page.danger)
                note.text = if (error == "LOGIN_REQUIRED") "登录已失效，请重新登录" else "连接中断，正在自动重连…"
                if (error == "LOGIN_REQUIRED") { room = null; showPage() }
            } else if (room != latest || note.tag == "error") {
                room = latest
                showPage()
                Log.i("Rongxia", "Room seats=" + (room?.seats?.size ?: 0) + " ready=" + (room?.canStart ?: false))
            }
        } }
        if (!busy && enterGame()) return
        if (!busy && RoomApi.current != room && room?.mine != null) {
            room = RoomApi.current
            showPage()
        }
        scheduleRefresh()
    }

    override fun onPause() {
        active = false
        loading.hide()
        BackgroundMusic.pause()
        RoomApi.unwatch(this)
        if (::taps.isInitialized) taps.clear()
        form?.conceal()
        main.removeCallbacks(refresh)
        super.onPause()
    }

    private fun scheduleRefresh() {
        main.removeCallbacks(refresh)
        if (entry == FRIENDS && room?.quick == false && active && !isFinishing && !polling &&
            !busy && room?.mine != null) main.postDelayed(refresh, 30_000)
    }

    private fun enterGame(): Boolean {
        val table = room ?: return false
        if (!active || isFinishing || table.mine == null || table.game == null) return false
        if (entry == ACCOUNT || entry == WALLET || entry == SHOP || table.quick != (entry == QUICK)) return false
        RongxiaActivity.enterRoomGame(table)
        finish()
        return true
    }

    private val backTitle get() = if (intent.getBooleanExtra(FROM_LOBBY, false)) "回大厅" else "回牌桌"

    // Use the destination's own frame from the first draw. Never offer a seat or a paid
    // action until the current account and room have actually been checked.
    private fun openPage() {
        page.reset()
        form = null
        recovering = false
        scroll.scrollTo(0, 0)
        page.back(backTitle) { finish() }
        val user = RoomApi.username
        val hasWallet = user != null && RoomApi.wallet != null
        val current = RoomApi.current
        when {
            user == null && !RoomApi.remembered -> {
                page.heading("账号登录", R.drawable.room_login)
                page.placeholder(687, 224, 470, 87)
                page.placeholder(687, 332, 470, 87)
                note = page.label("", 676, 453, 492, 66, 26, page.muted)
            }
            entry == WALLET -> {
                if (hasWallet && RoomApi.walletSynced) RoomApi.ledger?.let { updateLedger(it) }
                showWallet(opening = true)
            }
            entry == SHOP -> showShop(opening = true)
            entry == QUICK && current == null -> showClassic(opening = true)
            user != null -> page.preview {
                when {
                    entry == ACCOUNT || entry == QUICK || current?.quick == true -> showAccount(user, current)
                    current == null -> showEntrance(user)
                    else -> showSeats(current)
                }
            }
            else -> {
                if (entry == FRIENDS) page.heading("好友房", R.drawable.room_friends)
                else page.heading(if (entry == QUICK) "经典斗地主" else "账号管理")
                if (entry == FRIENDS) {
                    page.placeholder(795, 211, 254, 32)
                    page.placeholder(697, 273, 450, 86)
                    page.placeholder(700, 437, 224, 79)
                    page.placeholder(936, 431, 208, 85)
                    note = page.label("", 674, 523, 496, 48, 22, page.muted)
                } else {
                    page.placeholder(867, 186, 110, 110)
                    page.placeholder(795, 312, 254, 32)
                    page.placeholder(697, 428, 450, 86)
                    note = page.label("", 675, 353, 494, 69, 22, page.muted)
                }
            }
        }
        note.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        // The lobby already validated this account. Store and wallet reads do not
        // need another account lookup, wallet activation and waiting-room round trip.
        send(when {
            hasWallet && entry == SHOP -> "shop"
            hasWallet && entry == WALLET -> "wallet"
            else -> "restore"
        })
    }

    private fun showPage(registering: Boolean = false, initialName: String = "", animate: Boolean = false) {
        if (enterGame()) return
        hideKeyboard()
        form = null
        page.reset()
        scroll.scrollTo(0, 0)
        val table = room
        val user = RoomApi.username
        page.back(backTitle) { if (!busy || reading) finish() }
        when {
            recovering && (entry == SHOP || entry == WALLET) -> {
                if (entry == SHOP) {
                    page.art(R.drawable.shop_icon, 228, 21, 88, 61)
                    page.label("商城", 314, 12, 126, 78, 44, Color.WHITE, true)
                    page.place(View(this).apply { background = page.shape(0xf5f2faff.toInt(), Color.WHITE, 22f) },
                        40, 108, 1200, 582)
                } else beanPanel("我的金豆")
                note = page.label("", 190, 245, 900, 88, 26, page.danger, true, 2)
                page.action("重新连接", 415, 362) { if (!busy) openPage() }
                page.linkButton("退出登录", 518, 486, 244, 80, 28) { send("logout") }
            }
            recovering -> {
                if (entry == FRIENDS) page.heading("好友房", R.drawable.room_friends)
                else page.heading(if (entry == QUICK) "经典斗地主" else "账号管理")
                note = page.label("", 681, 224, 482, 92, 25, page.danger, true, 2)
                page.action("重新连接", 697, 346) { if (!busy) openPage() }
                page.linkButton("退出登录", 800, 478, 244, 80, 28) { send("logout") }
            }
            user == null -> {
                shopPending = null
                ledgerPages = LedgerPages()
                val account = AccountForm(page, registering, initialName, { name ->
                    if (!busy) showPage(!registering, name, animate = true)
                }) { username, password ->
                    send(if (registering) "register" else "login", credentials =
                        JSONObject().put("username", username).put("password", password))
                }
                form = account
                note = account.note
                if (entry == QUICK) page.label("登录后选择金豆场次", 670, 169, 504, 45, 23, page.muted)
                if (entry == SHOP) page.label("登录后逛商城", 670, 169, 504, 45, 23, page.muted)
            }
            entry == WALLET -> showWallet()
            entry == SHOP -> showShop(opening = busy && reading)
            entry == QUICK && table == null -> showClassic(opening = busy && reading)
            entry == ACCOUNT || entry == QUICK || table?.quick == true -> showAccount(user, table)
            table == null -> showEntrance(user)
            else -> showSeats(table)
        }
        note.accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        if (busy && reading && active) loading.show(note, requestLabel)
        page.reveal(animate)
    }

    // Opening a different mode must not silently abandon a live deal or a friend's seat.
    private fun showAccount(user: String, table: WaitingRoom?) {
        val quick = table?.quick == true
        val hasGame = table?.game != null
        page.heading(when (entry) {
            ACCOUNT -> "账号管理"
            QUICK -> "经典斗地主"
            else -> "好友房"
        })
        page.art(shopAvatar(RoomApi.wallet), 867, 186, 110, 110)
        page.label(user, 688, 303, 468, 50, 30, page.ink, true)
        note = page.label(when {
            quick -> "你有一局经典斗地主可以继续"
            table != null -> "你已在好友房 " + table.code + "，离开后可开新局"
            !RoomApi.remembered -> "本机无法保存登录状态，重启后请重新登录"
            else -> "已登录，可以直接开始游戏"
        }, 675, 353, 494, 69, 22, page.muted, lines = 2)
        val title = when {
            table == null -> "开始经典斗地主"
            hasGame -> "继续对局"
            else -> "返回好友房"
        }
        page.action(title, 697, 428, size = 34) {
            if (!busy) {
                entry = if (table == null || quick) QUICK else FRIENDS
                openPage()
            }
        }
        if (entry == FRIENDS && quick) {
            page.linkButton("返回本局查看离桌选项", 701, 536, 442, 80, 26) { entry = QUICK; showPage() }
        } else {
            page.linkButton("退出登录", 796, 536, 252, 80, 26) { send("logout") }
        }
    }

    private fun beanPanel(title: String) {
        page.art(R.drawable.lobby_brand, 450, 0, 380, 100, "榕下牌局")
        page.place(View(this).apply { background = page.shape(0xf5eff9ff.toInt(), Color.WHITE, 22f) }, 55, 116, 1170, 548)
        page.label(title, 85, 133, 1110, 57, 35, page.ink, true)
    }

    private fun amount(value: Long) = String.format(java.util.Locale.US, "%,d", value)

    private fun showShop(opening: Boolean = false) {
        val owner = RoomApi.username
        if (owner != null && shopPending?.optString("owner") != owner) shopPending = null
        val order = shopPending?.takeIf { owner != null }
        note = ShopView(page, RoomApi.wallet, RoomApi.walletSynced).show(
            order?.getString("productId") ?: shopProduct, order?.getInt("quantity")?.toString() ?: shopQuantity,
            pending = order != null, opening = opening,
            onSelect = { id ->
                if ((!busy || reading) && shopPending == null && shopProduct != id) {
                    shopProduct = id
                    shopQuantity = "1"
                    showPage()
                }
            },
            onQuantity = { if (!busy && shopPending == null) shopQuantity = it },
            onBuy = { id, count ->
                if (!busy && RoomApi.username == owner) {
                    if (shopPending == null) shopPending = JSONObject().put("productId", id).put("quantity", count)
                        .put("requestId", java.util.UUID.randomUUID().toString()).put("owner", owner)
                    send("purchase", credentials = shopPending)
                }
            },
            onEquip = { send("equip", it.orEmpty()) },
            onDaily = { send("daily") },
            onRefresh = { send("shop") })
    }

    private fun showClassic(opening: Boolean = false) {
        beanPanel("经典斗地主 · 金豆场")
        val wallet = RoomApi.wallet
        val balance = wallet?.optLong("balance") ?: 0L
        page.label("我的金豆  " + (if (wallet == null) "—" else amount(balance)) + if (RoomApi.walletSynced || opening) "" else " · 未同步",
            100, 192, 1080, 46, 27, page.ink, true)
        val tiers = listOf("casual", "standard")
        tiers.forEachIndexed { index, tier ->
            val x = 100 + 550 * index
            val chosen = selectedTier == tier
            page.place(View(this).apply { background = if (chosen) page.shape(0xfffff1c8.toInt(), 0xffd99a25.toInt())
                else page.shape(Color.WHITE, 0xffa2c6e8.toInt()) }, x, 252, 530, 224)
            page.linkButton(if (tier == "casual") "休闲场" else "标准场", x + 25, 263, 480, 61, 32) {
                if (busy && !reading) return@linkButton
                selectedTier = tier; startRequest = java.util.UUID.randomUUID().toString()
                getSharedPreferences("bean_economy", MODE_PRIVATE).edit().putString("tier", tier).apply()
                showPage()
            }
            val base = if (index == 0) 10 else 100
            page.label("底注 $base 金豆 · " + amount(if (index == 0) 2000 else 20000) + " 起", x+15, 335, 500, 45, 27)
            page.label("电脑带豆 " + if (index == 0) "2,000～20,000" else "20,000～200,000", x+10, 389, 510, 43, 24, page.muted)
        }
        val minimum = if (selectedTier == "casual") 2000 else 20000
        page.action(if (selectedTier == "casual") "开始休闲场" else "开始标准场", 420, 496, 440, 91, 32) { send("quick") }
            .apply { isEnabled = !opening && RoomApi.walletSynced && balance >= minimum; alpha = if (isEnabled) 1f else .5f }
        page.linkButton("金豆福利与明细", 94, 506, 300, 75, 25) { if (!busy) { entry = WALLET; openPage() } }
        page.linkButton("刷新余额", 913, 506, 274, 75, 25) { send("wallet") }
        note = page.label(if (opening && wallet == null) "" else if (balance < minimum) "金豆不够啦，领些免费金豆再来玩吧"
            else "倍数不限，最多赢或输自己的开局金豆。暂离后对局继续，超时自动出牌。", 86, 592, 1108, 52, 23, page.muted, lines = 2)
    }

    private fun updateLedger(response: JSONObject, append: Boolean = false) {
        val rows = response.getJSONArray("items")
        val items = List(rows.length()) { rows.getJSONObject(it) }
        val cursor = if (response.isNull("nextCursor")) null else response.getString("nextCursor")
        if (append) ledgerPages.append(items, cursor) else ledgerPages.replace(items, cursor)
    }

    private fun showWallet(opening: Boolean = false) {
        beanPanel("我的金豆")
        val wallet = RoomApi.wallet ?: JSONObject()
        val synced = RoomApi.walletSynced
        page.place(View(this).apply { setBackgroundColor(0xffc7deef.toInt()) }, 557, 211, 2, 405)
        page.label("当前余额", 96, 204, 430, 40, 25, page.muted)
        page.label(if (synced) amount(wallet.optLong("balance")) else "—",
            85, 249, 450, 82, 58, page.ink, true)
        val reserved = wallet.optLong("reserved")
        if (synced && reserved > 0) {
            page.label("可用 " + amount(wallet.optLong("available")) + " · 对局占用 " + amount(reserved),
                86, 331, 450, 40, 21, page.muted)
        }
        page.label("金豆明细", 596, 201, 300, 49, 29, page.ink, true)
            .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
        val benefitsKnown = synced && (!opening || sameBeanDay(wallet.optLong("serverTime")))
        val daily = wallet.optBoolean("dailyAvailable")
        page.action(if (daily || !benefitsKnown) "每日赠豆 +2,000" else "今日已领取", 96, 382, 430, 86, 28) { send("daily") }
            .apply { isEnabled = !opening && synced && daily; alpha = if (isEnabled) 1f else .5f }
        page.label(if (daily || !benefitsKnown) "每天可领一次" else "明天再来领 2,000 金豆",
            96, 470, 430, 33, 21, page.muted)
        val relief = wallet.optBoolean("reliefAvailable")
        val reliefRemaining = (2 - wallet.optInt("reliefUsed")).coerceIn(0, 2)
        page.action("领取救济金豆", 96, 511, 430, 86, 28, false) { send("relief") }
            .apply { isEnabled = !opening && synced && relief; alpha = if (isEnabled) 1f else .5f }
        val reliefHint = when {
            !benefitsKnown -> "不足 2,000 时可补至 3,000"
            reliefRemaining == 0 -> "今天已领完，明天再来"
            wallet.optBoolean("activeGame") -> "请先完成当前对局，再来领取"
            else -> "不足 2,000 时补至 3,000 · 今日剩余 $reliefRemaining 次"
        }
        page.label(reliefHint, 86, 600, 450, 47, 20, page.muted, lines = 2)
        page.linkButton("刷新记录", 990, 198, 180, 57, 23) { send("wallet") }
            .isEnabled = !opening
        if (opening && !ledgerPages.loaded) {
            repeat(6) { i ->
                page.placeholder(596, 273 + i * 44, 302, 21)
                page.placeholder(1040, 273 + i * 44, 118, 21)
            }
            note = page.label("", 578, 536, 596, 64, 23, page.muted)
            return
        }
        val items = ledgerPages.items
        val names = mapOf("welcome" to "新手赠礼", "daily" to "每日赠豆", "relief" to "救济金豆",
            "reserve" to "对局占用", "normal" to "牌局结算", "forfeit" to "认输扣除", "void" to "对局取消", "purchase" to "商城购买")
        val now = System.currentTimeMillis()
        if (items.isEmpty()) page.label(if (!ledgerPages.loaded) "收支记录暂未加载" else "还没有金豆收支记录",
            590, 335, 570, 65, 25, page.muted)
        else for ((i, item) in items.withIndex()) {
            val delta = item.getLong("delta")
            val kind = item.getString("kind")
            val value = if (kind == "reserve") amount(item.getLong("reservedDelta"))
                else (if (delta > 0) "+" else "") + amount(delta)
            val y = 262 + i * 44
            page.label(names[kind] ?: "金豆变动", 596, y, 170, 43, 23, page.ink)
                .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
            page.label(ledgerTime(item.optString("at"), now), 772, y, 230, 43, 20, page.muted)
                .gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
            val color = when {
                delta > 0 -> 0xff137554.toInt()
                delta < 0 -> page.danger
                else -> page.muted
            }
            page.label(value, 1008, y, 150, 43, 26, color, true)
                .gravity = Gravity.RIGHT or Gravity.CENTER_VERTICAL
            page.place(View(this).apply { setBackgroundColor(0xffdbeaf5.toInt()) }, 596, y + 43, 562, 1)
        }
        page.linkButton("上一页", 586, 536, 180, 64, 25) {
            if (!busy && ledgerPages.hasPrevious) { ledgerPages.previous(); showPage() }
        }.apply { isEnabled = !opening && ledgerPages.hasPrevious; alpha = if (ledgerPages.hasPrevious) 1f else .4f }
        page.label("第 ${ledgerPages.page} 页", 776, 536, 192, 64, 23, page.muted)
        page.linkButton("下一页", 978, 536, 180, 64, 25) {
            if (!busy) {
                if (ledgerPages.next()) showPage()
                else ledgerPages.nextCursor?.let { send("entries", it) }
            }
        }.apply { isEnabled = !opening && ledgerPages.hasNext; alpha = if (ledgerPages.hasNext) 1f else .4f }
        note = page.label(when {
            !synced -> "余额暂时无法获取，请刷新重试"
            reserved > 0 -> "对局占用的金豆将在本局结束后结算"
            else -> ""
        }, 578, 606, 596, 40, 21, page.muted, lines = 2)
    }

    private fun showEntrance(user: String) {
        page.heading("好友房", R.drawable.room_friends)
        page.label("欢迎，$user", 676, 196, 492, 61, 31, page.ink, true)
        page.action("创建房间", 697, 273) { send("create") }
        page.label("或输入房号加入", 705, 375, 434, 48, 24, page.muted)
        for (x in listOf(705, 1031)) {
            page.place(View(this).apply { setBackgroundColor(0xffb1d6f1.toInt()) }, x, 398, 108, 2)
        }
        val field = EditText(this).apply {
            hint = "6 位房号"
            contentDescription = "房号"
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_NUMBER
            imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_ACTION_DONE
            filters = arrayOf(InputFilter.LengthFilter(6))
            gravity = Gravity.CENTER
            setTextColor(page.ink)
            setHintTextColor(page.muted)
            background = page.shape(Color.WHITE, 0xff92bbe5.toInt())
        }
        fun preview() {
            val code = field.text.toString()
            if (code.matches(Regex("[0-9]{6}"))) send("preview", code)
            else {
                hideKeyboard()
                note.setTextColor(page.danger)
                note.text = "请输入完整的 6 位房号"
            }
        }
        field.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { preview(); true } else false
        }
        page.place(field, 700, 437, 224, 79, 31, 12, 12)
        page.action("查看房间", 936, 431, 208, 94, 29, false) { preview() }
        note = page.label(if (RoomApi.remembered) "房主可添加电脑补位"
            else "本机无法保存登录状态，重启后请重新登录",
            674, 523, 496, 48, 22, page.muted, lines = 2)
        page.linkButton("退出登录", 819, 565, 206, 70, 26) { send("logout") }
    }

    private fun showSeats(table: WaitingRoom) {
        val owner = table.mine == 0
        val preview = table.mine == null
        val full = table.seats.size == 3
        val bots = table.seats.count { it.computer }
        val isReady = table.mine?.let { table.seats[it].ready } ?: false
        page.art(R.drawable.lobby_brand, 450, 0, 380, 100, "榕下牌局")
        page.place(View(this).apply { background = page.shape(0x55154383, radius = 22f) },
            75, 131, 1130, 536)
        page.place(View(this).apply { background = page.shape(0xf3e6f7ff.toInt(), Color.WHITE, 22f) },
            75, 121, 1130, 536)
        page.label("房号   " + table.code, 378, 133, 524, 80, 42, page.ink, true)
        page.linkButton("复制房号", 955, 133, 221, 80, 26) {
            if (!busy) {
                val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
                clipboard.setPrimaryClip(ClipData.newPlainText("房号", table.code))
                note.setTextColor(page.link)
                note.text = "已复制六位房号"
            }
        }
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
            val avatar = when {
                seat == null -> R.drawable.room_seat_empty
                seat.computer -> R.drawable.room_seat_bot
                me -> shopAvatar(RoomApi.wallet)
                else -> R.drawable.room_seat_bunny
            }
            val x = 115 + i * 356
            page.place(View(this).apply {
                background = if (me) page.shape(0xfffff6d8.toInt(), 0xffffbc42.toInt())
                    else page.shape(0xfaffffff.toInt(), 0xff9ecbf5.toInt())
            }, x, 223, 338, 244)
            page.art(avatar, x + 108, 239, 122, 122)
            page.label(if (i == 0) "房主" else "座位 " + (i + 1), x + 8, 235, 94, 40, 21,
                if (i == 0) 0xffb14e13.toInt() else page.muted, true)
            page.label(name, x + 15, 365, 308, 51, 30, page.ink, true)
            page.label(state, x + 20, 415, 298, 40, 23, when {
                seat?.settling == true -> 0xffb14e13.toInt()
                seat?.ready == true -> 0xff047653.toInt()
                else -> page.muted
            }, true)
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
        note = page.label(info, 104, 472, 1072, 60, 26, page.muted, true)
        val actions = mutableListOf<Pair<String, String>>()
        if (preview) {
            actions.add("返回" to "back")
            if (!full && table.game == null) actions.add("确认加入" to "join")
        } else {
            actions.add("离开房间" to "leave")
            if (owner) {
                if (bots > 0) actions.add("移除电脑" to "remove-bot")
                if (!full) actions.add("添加电脑" to "add-bot")
                if (table.canStart) actions.add("开始游戏" to "start")
            } else if (isReady) actions.add("取消准备" to "unready")
            else actions.add("准备" to "ready")
        }
        actions.forEachIndexed { i, (label, action) ->
            val x = 640 - actions.size * 170 + i * 340 + 13
            page.action(label, x, 538, 314, 94, 32, action in setOf("add-bot", "start", "ready", "join"),
                if (action in setOf("back", "leave", "unready")) UiCue.BACK else UiCue.CLICK) {
                if (!busy && action == "back") { room = null; showPage() }
                else if (!busy) send(action)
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
        "INSUFFICIENT_BEANS" -> if (entry == SHOP) "可用金豆不足，请减少数量或领取金豆补给" else "金豆不够啦，可领取免费金豆或选择休闲场"
        "INVALID_SHOP_PURCHASE" -> "商品或数量无效，请刷新商城重试"
        "FRAME_ALREADY_OWNED" -> "已拥有该头像框，请刷新商城查看"
        "FRAME_NOT_OWNED" -> "尚未拥有该头像框，请刷新商城查看"
        "INVENTORY_LIMIT" -> "记牌器库存已达上限"
        "REQUEST_CONFLICT" -> "购买请求已变更，请刷新商城重试"
        "DAILY_ALREADY_CLAIMED" -> "今天的金豆已领取，明天再来吧"
        "RELIEF_NOT_ELIGIBLE" -> "金豆不足 2,000 且没有进行中的牌局时，可以领取救济金豆"
        "RELIEF_EXHAUSTED" -> "今天的救济金豆已领完，也可以回大厅玩单机"
        "CLIENT_UPDATE_REQUIRED" -> "本局需要更新客户端才能继续"
        "GAME_IN_PROGRESS" -> "这桌正在游戏中"
        "LOBBY_FULL" -> "房间暂时已满，请稍后重试"
        "DATABASE_UNAVAILABLE", "INTERNAL_ERROR" -> "服务暂时不可用，请稍后重试"
        else -> if (API_BASE.startsWith("http://127.0.0.1:"))
            "暂时连不上对局服务，可回大厅玩单机斗地主" else "暂时无法连接服务器，请稍后重试"
    }

    private fun send(action: String, code: String = "", credentials: JSONObject? = null) {
        if (busy) return
        main.removeCallbacks(refresh)
        // Polling must never swallow a player's tap. The worker executes queued
        // actions in order and the newest foreground request owns the UI.
        if (action == "refresh") polling = true else busy = true
        val previous = room
        val readOnly = action in setOf("restore", "wallet", "entries", "shop", "preview", "refresh")
        if (action != "refresh") {
            reading = readOnly
            hideKeyboard()
            form?.loading(true)
            requestLabel = when (action) {
                "restore" -> when {
                    RoomApi.username == null -> "正在检查登录状态"
                    entry == QUICK -> "正在同步场次"
                    entry == WALLET -> "正在读取金豆明细"
                    entry == SHOP -> "正在同步商城"
                    entry == ACCOUNT -> "正在同步账号"
                    else -> "正在检查房间"
                }
                "login" -> "正在登录"
                "register" -> "正在注册"
                "logout" -> "正在退出登录"
                "wallet", "entries" -> if (entry == QUICK) "正在刷新余额" else "正在读取金豆明细"
                "daily", "relief" -> "正在领取金豆"
                "shop" -> "正在同步商城"
                "purchase" -> "正在确认购买"
                "equip" -> "正在更新头像框"
                "quick", "start" -> "正在准备牌局"
                "create" -> "正在创建房间"
                "preview" -> "正在查找房间"
                "join" -> "正在加入房间"
                "leave" -> "正在离开房间"
                else -> "正在更新房间"
            }
            loading.show(note, requestLabel)
        }
        val app = applicationContext
        val quick = entry == QUICK
        val walletPage = entry == WALLET
        val requestedTier = selectedTier
        val requestedStart = startRequest
        RoomApi.worker.execute {
            // The shared worker also serves the next screen. Skip obsolete reads
            // on a quick back tap, but never drop an order or a room mutation.
            if (readOnly && closed) return@execute
            var entries: JSONObject? = null
            val result = runCatching {
                when (action) {
                    "restore" -> RoomApi.restore(app, quick).also { if (!closed && walletPage && RoomApi.username != null) entries = RoomApi.loadEntries() }
                    "login", "register" -> RoomApi.authenticate(action, requireNotNull(credentials), quick).also { if (!closed && walletPage) entries = RoomApi.loadEntries() }
                    "logout" -> RoomApi.logout()
                    "wallet" -> { RoomApi.refreshWallet(); if (!closed && walletPage) entries = RoomApi.loadEntries(); RoomApi.current }
                    "shop" -> { RoomApi.refreshWallet(); RoomApi.current }
                    "equip" -> { RoomApi.equipFrame(code.takeIf { it.isNotEmpty() }); RoomApi.current }
                    "purchase" -> {
                        val purchase = requireNotNull(credentials)
                        RoomApi.purchase(purchase.getString("productId"), purchase.getInt("quantity"), purchase.getString("requestId"))
                        RoomApi.current
                    }
                    "entries" -> { entries = RoomApi.loadEntries(code); RoomApi.current }
                    "daily", "relief" -> { RoomApi.claim(action); if (!closed && walletPage) entries = RoomApi.loadEntries(); RoomApi.current }
                    "quick" -> RoomApi.request(action, previous, body = JSONObject().put("economyVersion", 2)
                        .put("tierId", requestedTier).put("requestId", requestedStart))
                    else -> RoomApi.request(action, previous, code)
                }
            }
            val applyResult = Runnable {
                if (isDestroyed || isFinishing) return@Runnable
                if (action == "refresh") {
                    polling = false
                    if (busy) return@Runnable
                } else {
                    loading.hide()
                    busy = false
                    reading = false
                    form?.loading(false)
                }
                val error = result.exceptionOrNull()
                if (error == null) {
                    if (action == "purchase") { shopPending = null; shopQuantity = "1" }
                    entries?.let { updateLedger(it, append = action == "entries") }
                    recovering = false
                    room = result.getOrNull()
                    if (action == "logout" && entry == ACCOUNT) {
                        finish()
                        return@Runnable
                    }
                    if (room != previous || action != "refresh" || note.tag == "error") {
                        showPage(animate = action in setOf("register", "login", "logout", "create", "join"))
                    }
                    if (entry == SHOP) {
                        val receipt = when (action) {
                            "purchase" -> if (credentials?.optString("productId")?.startsWith("frame-") == true)
                                "购买成功，已佩戴头像框" else "购买成功，记牌器已到账"
                            "equip" -> if (code.isEmpty()) "已卸下头像框" else "已佩戴头像框"
                            "daily" -> "赠送的金豆已到账"
                            else -> null
                        }
                        if (receipt != null) android.widget.Toast.makeText(this, receipt, android.widget.Toast.LENGTH_SHORT).show()
                    }
                    if (room != previous) Log.i("Rongxia", "Room seats=" + (room?.seats?.size ?: 0) +
                        " ready=" + (room?.canStart ?: false))
                } else {
                    val cause = (error as? RoomError)?.reason
                    if (action == "purchase" && cause in setOf("INVALID_SHOP_PURCHASE", "BAD_REQUEST", "INSUFFICIENT_BEANS",
                            "INVENTORY_LIMIT", "REQUEST_CONFLICT", "WALLET_LIMIT", "WALLET_NOT_ACTIVE", "FRAME_ALREADY_OWNED")) {
                        shopPending = null
                    }
                    val authRequest = action in setOf("restore", "login", "register")
                    if (action == "logout" || (authRequest && (action == "restore" || RoomApi.username != null)) ||
                        cause in setOf("LOGIN_REQUIRED", "ROOM_NOT_FOUND", "NOT_SEATED")) {
                        recovering = authRequest && cause != "LOGIN_REQUIRED" &&
                            !(entry in setOf(WALLET, SHOP) && RoomApi.username != null && RoomApi.wallet != null)
                        room = null
                        showPage()
                    } else if (action == "wallet" || entry == SHOP && action in setOf("purchase", "shop", "daily", "equip") ||
                            entry == WALLET && action in setOf("daily", "relief", "entries")) {
                        showPage()
                    }
                    note.tag = "error"
                    val detail = if (action == "logout" && cause != "LOGIN_REQUIRED")
                        "已退出本机，未能通知服务器撤销会话" else message(cause)
                    form?.error(detail, cause) ?: run {
                        note.setTextColor(page.danger)
                        note.text = detail
                    }
                }
                scheduleRefresh()
            }
            main.post(applyResult)
        }
    }
}
