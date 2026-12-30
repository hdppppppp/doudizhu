package com.cocos.game

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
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
    private val account: FrameLayout
    private val avatar: ImageView
    private val username: TextView
    private val accountAction: TextView
    private val beans: TextView
    private val supply: TextView
    private var sideInset = 0
    private var topInset = 0
    private var bottomInset = 0

    init {
        isClickable = true
        addView(sky, LayoutParams(-1, -1))
        addView(header, LayoutParams(-1, 1))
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
        account = button("登录或注册", 40, 0, 344, 96) { onMode(RoomActivity.ACCOUNT) }
        avatar = art(account, R.drawable.lobby_user, 6, 9, 78, 78)
        username = label(account, "游客", 96, 4, 234, 48, 29, Gravity.START)
        accountAction = label(account, "", 96, 50, 146, 34, 20)
        accountAction.setTextColor(0xffffedaf.toInt())
        accountAction.background = round(0xac1a446e.toInt())
        art(this, R.drawable.lobby_brand, 450, 0, 380, 100).apply {
            contentDescription = "榕下牌局"
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        val rules = button("玩法说明", 873, 0, 218, 96, onRules)
        val pill = View(context).apply { background = GameSettings.entryBackground() }
        place(rules, pill, 4, 17, 208, 62)
        art(rules, R.drawable.lobby_rules, 16, 23, 51, 51)
        label(rules, "玩法说明", 69, 13, 126, 69, 26)

        val gear = button("设置", 1096, 0, 146, 96, onSettings)
        place(gear, View(context).apply { background = GameSettings.entryBackground() }, 3, 17, 138, 62)
        art(gear, R.drawable.room_gear, 12, 21, 52, 52)
        label(gear, "设置", 64, 12, 64, 70, 26)

        val balance = button("金豆余额", 47, 108, 300, 54) { onMode(RoomActivity.WALLET) }
        balance.background = round(0xc71a446e.toInt(), 18f)
        beans = label(balance, "登录后查看金豆", 12, 0, 276, 54, 24)
        beans.setTextColor(0xffffe8a0.toInt())
        val bonus = button("每日补给", 366, 108, 268, 54) { onMode(RoomActivity.WALLET) }
        bonus.background = round(0xc71a446e.toInt(), 18f)
        supply = label(bonus, "每日补给", 8, 0, 252, 54, 23)
        val shop = button("商城", 648, 96, 100, 76) { onMode(RoomActivity.SHOP) }
        art(shop, R.drawable.shop_icon, 6, 7, 88, 61)

        val history = button("战绩", 1084, 640, 150, 66, onHistory)
        place(history, View(context).apply { background = GameSettings.entryBackground() }, 0, 0, 150, 62)
        label(history, "战绩 ›", 8, 0, 134, 62, 27)

        mode("经典斗地主", R.drawable.lobby_classic, 47, 173, 530, 462) { onMode(RoomActivity.QUICK) }
        mode("单机斗地主", R.drawable.lobby_offline, 595, 173, 310, 244) { onMode("classic") }
        mode("好友房", R.drawable.lobby_friends, 923, 173, 310, 244) { onMode(RoomActivity.FRIENDS) }
        mode("残局挑战", R.drawable.lobby_endgame, 595, 435, 202, 200) { onMode("endgame") }
        mode("牌型练习", R.drawable.lobby_practice, 813, 435, 202, 200) { onMode("practice") }
        mode("自由出牌", R.drawable.lobby_free, 1031, 435, 202, 200) { onMode("free") }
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
        beans.text = if (name == null) "登录后查看金豆" else wallet?.let {
            "金豆  " + String.format(java.util.Locale.US, "%,d", it.getLong("balance")) +
                if (RoomApi.walletSynced) "" else " · 未同步"
        } ?: "我的金豆 ›"
        supply.text = when {
            wallet?.optBoolean("dailyAvailable") == true -> "每日赠豆 +2,000"
            wallet?.optBoolean("reliefAvailable") == true -> "救济金豆可领取"
            else -> "金豆福利与明细 ›"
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
                      size: Int, align: Int = Gravity.CENTER) = TextView(context).apply {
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
        arrange.add { scale, _, _ ->
            val px = size * scale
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
        band(header, 0, top + (94 * scale).roundToInt())
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}
