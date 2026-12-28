package com.cocos.game

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.StateListAnimator
import android.app.AlertDialog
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
import android.view.animation.DecelerateInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import kotlin.math.roundToInt

// Native controls remain accessible while Cocos owns the table underneath.
// The sky and bands are full bleed. Keep the controls in a centered safe area.
internal class LobbyView(
    context: Context,
    private val onMode: (String) -> Unit,
    private val onFriends: () -> Unit
) : FrameLayout(context) {
    private val arrange = mutableListOf<(Float, Int, Int) -> Unit>()
    private val buttons = mutableListOf<FrameLayout>()
    private val switches = mutableListOf<Pair<FrameLayout, TextView>>()
    private val sky = ImageView(context).apply {
        setImageResource(R.drawable.lobby_sky)
        scaleType = ImageView.ScaleType.CENTER_CROP
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private val header = View(context).apply { setBackgroundColor(0x94255399.toInt()) }
    private val footer = View(context).apply { setBackgroundColor(0xb11d5495.toInt()) }
    private val account: FrameLayout
    private val username: TextView
    private val accountAction: TextView
    private var animated = false
    private var help: AlertDialog? = null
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
        account = button("登录或注册", 40, 0, 344, 96, onFriends)
        art(account, R.drawable.lobby_user, 6, 9, 78, 78)
        username = label(account, "游客", 96, 4, 234, 48, 29, Gravity.START)
        accountAction = label(account, "", 96, 50, 146, 34, 20)
        accountAction.setTextColor(0xffffedaf.toInt())
        accountAction.background = round(0xac1a446e.toInt())
        art(this, R.drawable.lobby_brand, 450, 0, 380, 100).apply {
            contentDescription = "榕下牌局"
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        val rules = button("玩法说明", 1020, 0, 222, 96) { showRules() }
        val pill = View(context).apply { background = round(0x761c487d) }
        place(rules, pill, 4, 17, 208, 62)
        art(rules, R.drawable.lobby_rules, 16, 23, 51, 51)
        label(rules, "玩法说明", 69, 13, 126, 69, 26)

        mode("经典斗地主", R.drawable.lobby_classic, 47, 126, 530, 462) { onMode("classic") }
        mode("好友房", R.drawable.lobby_friends, 595, 126, action = onFriends)
        mode("残局挑战", R.drawable.lobby_endgame, 923, 126) { onMode("endgame") }
        mode("牌型练习", R.drawable.lobby_practice, 595, 366) { onMode("practice") }
        mode("自由出牌", R.drawable.lobby_free, 923, 366) { onMode("free") }

        setting("配音", "voice", R.drawable.lobby_voice, 288)
        setting("音效", "sound", R.drawable.lobby_sound, 536)
        setting("动效", "motion", R.drawable.lobby_motion, 784)
        for (x in listOf(515, 763)) {
            place(this, View(context).apply { setBackgroundColor(0x54dff7ff) }, x, 646, 2, 46)
        }
        refresh()
        // Restore an existing account off the UI thread. A missing or unreachable
        // friend server must never delay entry to the offline game.
        if (RoomApi.username == null) {
            val app = context.applicationContext
            RoomApi.worker.execute {
                runCatching { RoomApi.restore(app) }
                post { refresh() }
            }
        }
    }

    fun refresh() {
        val name = RoomApi.username
        username.text = name ?: "游客"
        accountAction.text = when {
            name == null -> "登录 / 注册 ›"
            RoomApi.current != null -> "返回房间 ›"
            else -> "已登录 ›"
        }
        account.contentDescription = if (name == null) "登录或注册" else "$name，管理账号"
    }

    fun settings(voiceOn: Boolean, soundOn: Boolean, motionOn: Boolean, allowed: Boolean) {
        if (animated != motionOn) {
            animated = motionOn
            buttons.forEach {
                it.stateListAnimator = if (animated) pressAnimator(it) else null
                it.scaleX = 1f
                it.scaleY = 1f
            }
        }
        val values = listOf(voiceOn, soundOn, motionOn)
        switches.forEachIndexed { index, (button, status) ->
            val enabled = index != 2 || allowed
            val on = values[index]
            val name = button.tag as String
            status.text = if (on) "开" else "关"
            status.setTextColor(if (on) 0xff104b4e.toInt() else Color.WHITE)
            status.background = round(if (on) 0xff9cf6d7.toInt() else 0xff345881.toInt())
            button.isEnabled = enabled
            button.alpha = if (enabled) 1f else .7f
            button.contentDescription = if (enabled) name + "，" + status.text else "系统已关闭动效"
        }
    }

    private fun setting(name: String, key: String, icon: Int, x: Int) {
        val control = button(name, x, 620, 208, 100) { onMode(key) }
        control.tag = name
        art(control, icon, 5, 20, 58, 58)
        label(control, name, 64, 9, 72, 80, 29)
        switches.add(control to label(control, "", 145, 30, 53, 39, 23))
    }

    private fun mode(name: String, res: Int, x: Int, y: Int,
                     w: Int = 310, h: Int = 222, action: () -> Unit) {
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
            setOnClickListener { action() }
        }
        buttons.add(view)
        place(this, view, x, y, w, h)
        return view
    }

    private fun pressAnimator(view: View) = StateListAnimator().apply {
        fun change(scale: Float, ms: Long) = AnimatorSet().apply {
            playTogether(ObjectAnimator.ofFloat(view, View.SCALE_X, scale),
                ObjectAnimator.ofFloat(view, View.SCALE_Y, scale))
            duration = ms
            interpolator = DecelerateInterpolator()
        }
        addState(intArrayOf(android.R.attr.state_pressed), change(.965f, 80L))
        addState(intArrayOf(), change(1f, 140L))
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
        val edge = top + (620 * scale).roundToInt()
        band(footer, edge, height - edge)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }

    private fun showRules() {
        if (help?.isShowing == true) return
        val unit = resources.displayMetrics.density
        val notes = TextView(context).apply {
            val gap = (24 * unit).roundToInt()
            setPadding(gap, gap / 2, gap, gap / 2)
            textSize = 16f
            setLineSpacing(4 * unit, 1f)
            setTextColor(0xff20385a.toInt())
            text = listOf(
                "经典斗地主\n和两位电脑牌友离线对战。三人各发 17 张，留 3 张底牌。依次叫 1、2、3 分或不叫，最高分当地主并收下底牌。叫到 3 分直接定地主。",
                "出牌\n地主先出。点按或滑动选牌，跟牌要同牌型、同张数且点数更大。两家都不出，上次出牌的人重新领出。可用「提示」选一手牌，再点「出牌」确认。",
                "牌型\n单张、对子、三张、三带一、三带一对、顺子、连对、飞机、飞机带单或对、四带两单或两对、炸弹和王炸。顺子至少 5 张，连对至少 3 对，飞机至少两组相连的三张。2 和大小王不能连。",
                "胜负\n任一方先出完就获胜。炸弹能压普通牌型，王炸最大。炸弹、王炸、春天和反春各使分数翻倍。仅计本局娱乐分。",
                "好友房\n需要连接好友房服务。登录后创建房间，或输入好友的六位房号。不满三人时房主可以添加电脑。",
                "练习\n「牌型练习」跟着提示学习接牌，「残局挑战」试着用最后六张牌收官，「自由出牌」可以自行组合手牌。"
            ).joinToString("\n\n")
        }
        val page = ScrollView(context).apply { addView(notes) }
        help = AlertDialog.Builder(context, android.R.style.Theme_Material_Light_Dialog_Alert)
            .setTitle("斗地主玩法").setView(page).setPositiveButton("知道了", null)
            .setOnDismissListener { help = null }.show()
    }

    override fun onDetachedFromWindow() {
        help?.dismiss()
        super.onDetachedFromWindow()
    }
}
