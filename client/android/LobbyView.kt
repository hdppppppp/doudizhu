package com.cocos.game

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.Locale
import kotlin.math.roundToInt

// Native controls remain accessible while Cocos owns the table underneath.
// The sky and bands are full bleed. Keep the controls in a centered safe area.
internal class LobbyView(
    context: Context,
    private val onMode: (String) -> Unit,
    onRules: () -> Unit,
    onSettings: () -> Unit,
    onHistory: () -> Unit
) : FrameLayout(context) {
    private val arrange = mutableListOf<(Float, Int, Int) -> Unit>()
    private val sky = ImageView(context).apply {
        setImageResource(R.drawable.lobby_sky)
        scaleType = ImageView.ScaleType.CENTER_CROP
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val header = View(context).apply { setBackgroundColor(0x94255399.toInt()) }
    private val footer = View(context).apply { setBackgroundColor(0x75255399) }
    private val account: FrameLayout
    private val avatar: ImageView
    private val username: TextView
    private val accountAction: TextView
    private val balance: FrameLayout
    private val beans: TextView
    private val syncStatus: TextView
    val gameStatus: TextView
    private var sideInset = 0
    private var topInset = 0
    private var bottomInset = 0

    init {
        isClickable = true
        addView(sky, LayoutParams(-1, -1))
        addView(header, LayoutParams(-1, 1))
        addView(footer, LayoutParams(-1, 1))
        setOnApplyWindowInsetsListener { _, insets ->
            if (Build.VERSION.SDK_INT >= 28) {
                val cut = insets.displayCutout
                // Padding here would also clip the sky and expose the blue
                // launch cover. A one-sided notch must not shift the logo.
                val side = maxOf(cut?.safeInsetLeft ?: 0, cut?.safeInsetRight ?: 0)
                val top = cut?.safeInsetTop ?: 0
                val bottom = cut?.safeInsetBottom ?: 0
                if (sideInset != side || topInset != top || bottomInset != bottom) {
                    sideInset = side
                    topInset = top
                    bottomInset = bottom
                    requestLayout()
                }
            }
            insets
        }
        account = button("登录或注册", 40, 0, 230, 106) { onMode(RoomActivity.ACCOUNT) }
        avatar = art(account, R.drawable.lobby_user, 6, 12, 82, 82)
        username = label(account, "游客", 98, 9, 128, 45, 28, Gravity.START)
        accountAction = label(account, "", 98, 56, 128, 34, 19)
        accountAction.setTextColor(0xffffedaf.toInt())
        accountAction.background = round(0xac1a446e.toInt())

        balance = button("金豆余额", 275, 0, 186, 106) { onMode(RoomActivity.WALLET) }
        place(balance, View(context).apply {
            background = round(0xc7133967.toInt()).apply { setStroke(2, 0x778dc1eb) }
        }, 5, 25, 180, 56)
        art(balance, R.drawable.shop_bean, 14, 34, 38, 38)
        beans = label(balance, "", 57, 24, 116, 58, 26, fitWidth = true)
        beans.setTextColor(0xffffedaf.toInt())
        syncStatus = label(balance, "未同步", 57, 81, 116, 24, 18)

        art(this, R.drawable.lobby_brand, 462, 6, 356, 94).apply {
            contentDescription = "榕下牌局"
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        val rules = button("玩法说明", 873, 0, 218, 106, onRules)
        val pill = View(context).apply { background = GameSettings.entryBackground() }
        place(rules, pill, 4, 22, 208, 62)
        art(rules, R.drawable.lobby_rules, 16, 28, 51, 51)
        label(rules, "玩法说明", 69, 18, 126, 69, 26)

        val gear = button("设置", 1096, 0, 146, 106, onSettings)
        place(gear, View(context).apply { background = GameSettings.entryBackground() }, 3, 22, 138, 62)
        art(gear, R.drawable.room_gear, 12, 27, 52, 52)
        label(gear, "设置", 64, 18, 64, 70, 26)

        mode("经典斗地主", R.drawable.lobby_classic, 47, 138, 530, 462) { onMode(RoomActivity.QUICK) }
        mode("单机斗地主", R.drawable.lobby_offline, 595, 138, 310, 244) { onMode("classic") }
        mode("好友房", R.drawable.lobby_friends, 923, 138, 310, 244) { onMode(RoomActivity.FRIENDS) }
        mode("残局挑战", R.drawable.lobby_endgame, 595, 400, 202, 200) { onMode("endgame") }
        mode("牌型练习", R.drawable.lobby_practice, 813, 400, 202, 200) { onMode("practice") }
        mode("自由出牌", R.drawable.lobby_free, 1031, 400, 202, 200) { onMode("free") }

        gameStatus = label(this, "", 345, 638, 590, 60, 24).apply {
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        }
        val shop = button("商城", 948, 620, 132, 96) { onMode(RoomActivity.SHOP) }
        art(shop, R.drawable.shop_icon, 9, 7, 114, 79)
        val history = button("战绩", 1084, 620, 150, 96, onHistory)
        place(history, View(context).apply { background = GameSettings.entryBackground() }, 0, 17, 150, 62)
        label(history, "战绩 ›", 8, 17, 134, 62, 27)
        refresh()
        // Restore an existing account off the UI thread. A missing or unreachable
        // friend server must never delay entry to the offline game.
        run {
            val app = context.applicationContext
            RoomApi.worker.execute {
                runCatching { if (RoomApi.username == null) RoomApi.restore(app) else RoomApi.refreshWallet() }
                post { refresh() }
            }
        }
    }

    fun refresh() {
        val name = RoomApi.username
        username.text = name ?: "游客"
        accountAction.text = if (name == null) "登录 / 注册 ›" else "账号管理 ›"
        account.contentDescription = if (name == null) "登录或注册" else "$name，管理账号"
        val wallet = RoomApi.wallet
        avatar.setImageResource(shopAvatar(wallet))
        val amount = if (name == null) null else wallet?.getLong("balance")
        val stale = name != null && (amount == null || !RoomApi.walletSynced)
        val display = when {
            name == null -> "登录查看"
            amount == null -> "—"
            amount < 100_000_000L -> String.format(Locale.US, "%,d", amount)
            else -> {
                val large = amount >= 1_000_000_000_000L
                val value = BigDecimal.valueOf(amount, if (large) 12 else 8)
                    .setScale(2, RoundingMode.DOWN).stripTrailingZeros().toPlainString()
                value + if (large) "万亿" else "亿"
            }
        }
        if (beans.text != display) {
            beans.text = display
            // Fixed-size labels can redraw without remeasuring after a wallet push.
            beans.requestLayout()
        }
        syncStatus.visibility = if (stale) VISIBLE else GONE
        if (Build.VERSION.SDK_INT >= 30) {
            val value = amount?.toString() ?: display
            balance.stateDescription = if (stale) "$value，未同步" else value
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        RoomApi.watch(this) { _, _, _ -> post { refresh() } }
    }

    override fun onDetachedFromWindow() {
        RoomApi.unwatch(this)
        super.onDetachedFromWindow()
    }

    private fun mode(name: String, res: Int, x: Int, y: Int,
                     w: Int, h: Int, action: () -> Unit) {
        val shadow = View(context).apply { background = round(0x5525477d, 15f) }
        place(this, shadow, x + 1, y + 8, w - 2, h - 2)
        val control = button(name, x, y, w, h, action)
        art(control, res, 0, 0, w, h)
    }

    private fun button(name: String, x: Int, y: Int, w: Int, h: Int, action: () -> Unit): FrameLayout {
        val view = FrameLayout(context).apply {
            contentDescription = name
            isFocusable = true
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
            foreground = RippleDrawable(ColorStateList.valueOf(0x55ffffff), null, round(Color.WHITE, 14f))
            isSoundEffectsEnabled = false
            setOnClickListener {
                UiSounds.play(it)
                action()
            }
        }
        UiMotion.bind(view)
        place(this, view, x, y, w, h)
        return view
    }

    private fun round(color: Int, radius: Float = 100f) = GradientDrawable().apply {
        cornerRadius = radius * resources.displayMetrics.density
        setColor(color)
    }

    private fun art(parent: FrameLayout, res: Int, x: Int, y: Int, w: Int, h: Int) =
        ImageView(context).apply {
            setImageResource(res)
            scaleType = ImageView.ScaleType.FIT_XY
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            place(parent, this, x, y, w, h)
        }

    private fun label(parent: FrameLayout, title: String, x: Int, y: Int, w: Int, h: Int,
                      size: Int, align: Int = Gravity.CENTER, fitWidth: Boolean = false) = TextView(context).apply {
        text = title
        setTextColor(Color.WHITE)
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        isSingleLine = true
        ellipsize = TextUtils.TruncateAt.END
        gravity = align or Gravity.CENTER_VERTICAL
        includeFontPadding = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setShadowLayer(2f, 0f, 1f, 0x66102e60)
        place(parent, this, x, y, w, h)
        val gauge = if (fitWidth) Paint(paint).apply { textSize = size.toFloat() } else null
        arrange.add { scale, _, _ ->
            val span = gauge?.measureText(text.toString()) ?: 0f
            val px = size * scale * (if (span > w - 6) (w - 6) / span else 1f)
            if (textSize != px) setTextSize(TypedValue.COMPLEX_UNIT_PX, px)
        }
    }

    private fun place(parent: FrameLayout, view: View, x: Int, y: Int, w: Int, h: Int) {
        val params = LayoutParams(1, 1, Gravity.TOP or Gravity.LEFT)
        parent.addView(view, params)
        arrange.add { scale, left, top ->
            params.leftMargin = (x * scale).roundToInt() + (if (parent === this) left else 0)
            params.topMargin = (y * scale).roundToInt() + (if (parent === this) top else 0)
            params.width = (w * scale).roundToInt().coerceAtLeast(1)
            params.height = (h * scale).roundToInt().coerceAtLeast(1)
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        val safeWidth = width - 2 * sideInset
        val safeHeight = height - topInset - bottomInset
        val scale = minOf(safeWidth / 1280f, safeHeight / 720f).coerceAtLeast(.01f)
        val left = ((width - scale * 1280) / 2).roundToInt()
        val top = topInset + ((safeHeight - scale * 720) / 2).roundToInt()
        arrange.forEach { it(scale, left, top) }
        fun band(view: View, y: Int, h: Int) {
            val params = view.layoutParams as LayoutParams
            params.leftMargin = 0
            params.topMargin = y
            params.width = width
            params.height = h
        }
        band(sky, 0, height)
        band(header, 0, top + (106 * scale).roundToInt())
        val footerTop = top + (620 * scale).roundToInt()
        band(footer, footerTop, height - footerTop)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}
