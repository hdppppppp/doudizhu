package com.cocos.game

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Shader
import android.graphics.Typeface
import android.graphics.drawable.StateListDrawable
import android.os.Build
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import io.github.hdppppppp.doudizhu.R

/** The same 1280 × 720 coordinate space as the lobby and the table. */
internal class RulesView(
    context: Context,
    private val motion: Boolean,
    dismiss: () -> Unit
) : FrameLayout(context) {
    private val board = RoomBoard(context, motion)
    private val pages = FrameLayout(context)
    private val tabs = mutableListOf<Button>()
    private val sections = listOf("开局出牌", "基础牌型", "顺子飞机", "四带炸弹", "胜负计分", "更多玩法")

    init {
        setBackgroundColor(0xaa07234c.toInt())
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        isSoundEffectsEnabled = false
        setOnClickListener {
            UiSounds.play(it, UiCue.BACK)
            dismiss()
        }
        setOnApplyWindowInsetsListener { _, insets ->
            if (Build.VERSION.SDK_INT >= 28) {
                val cut = insets.displayCutout
                val side = maxOf(cut?.safeInsetLeft ?: 0, cut?.safeInsetRight ?: 0)
                setPadding(side, cut?.safeInsetTop ?: 0, side, cut?.safeInsetBottom ?: 0)
            }
            insets
        }
        addView(board, LayoutParams(-1, -1))
        board.apply {
            isFocusableInTouchMode = false
            isFocusable = false
            art(R.drawable.rules_panel, 0, 0, 1280, 720)
            // Intercept taps on the sheet, preserving the transparent margins for dismissal.
            fun block(x: Int, y: Int, w: Int, h: Int) {
                place(View(context).apply {
                    isClickable = true
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, x, y, w, h)
            }
            block(46, 64, 1188, 632)
            block(356, 15, 568, 120)
            sections.forEachIndexed { index, title ->
                val tab = ruleButton(title) { select(index) }.apply {
                    text = title
                    background = StateListDrawable().apply {
                        addState(intArrayOf(android.R.attr.state_selected), context.getDrawable(R.drawable.rules_tab))
                        addState(intArrayOf(android.R.attr.state_pressed), shape(0x50ffffff))
                        addState(intArrayOf(android.R.attr.state_focused), shape(0x36ffffff))
                    }
                }
                tabs.add(place(tab, 45, 107 + index * 89, 304, 88, 31, bottom = 5))
            }
            art(R.drawable.rules_close, 1151, 31, 98, 98)
            place(ruleButton("关闭玩法说明", UiCue.BACK, dismiss).apply {
                background = StateListDrawable().apply {
                    addState(intArrayOf(android.R.attr.state_pressed), shape(0x55ffffff, radius = 70f))
                    addState(intArrayOf(android.R.attr.state_focused), shape(0x33ffffff, radius = 70f))
                }
            }, 1151, 31, 98, 98)
            place(pages, 0, 0, 1280, 720)
        }
        select(0)
    }

    private fun ruleButton(name: String, cue: UiCue = UiCue.CLICK, click: () -> Unit) = Button(context, null, 0).apply {
        contentDescription = name
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        isFocusable = true
        gravity = Gravity.CENTER
        stateListAnimator = null
        setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        includeFontPadding = false
        isSingleLine = true
        isSoundEffectsEnabled = false
        setOnClickListener {
            UiSounds.play(it, cue)
            click()
        }
    }

    private fun select(index: Int) {
        if (tabs[index].isSelected) return
        tabs.forEachIndexed { i, tab ->
            tab.isSelected = i == index
            tab.setTextColor(if (tab.isSelected) 0xff853b0b.toInt() else Color.WHITE)
            tab.setShadowLayer(2f, 0f, 1.5f, if (tab.isSelected) 0xaafff8d4.toInt() else 0xaa083068.toInt())
        }
        val page = RoomBoard(context, motion).apply {
            isFocusableInTouchMode = false
            isFocusable = false
        }
        when (index) {
            0 -> page.overview()
            1 -> page.basics()
            2 -> page.runs()
            3 -> page.bombs()
            4 -> page.score()
            5 -> page.modes()
        }
        val switching = pages.childCount != 0
        pages.removeAllViews()
        pages.addView(page, LayoutParams(-1, -1))
        page.reveal(switching)
    }

    private fun RoomBoard.line(y: Int) {
        place(View(context).apply { setBackgroundColor(0xffc5e0ef.toInt()) }, 372, y, 808, 2)
    }

    private fun RoomBoard.copy(text: String, x: Int, y: Int, w: Int, h: Int, size: Int = 25,
                               color: Int = ink, bold: Boolean = false) =
        label(text, x, y, w, h, size, color, bold, 2).apply {
            gravity = Gravity.LEFT or Gravity.CENTER_VERTICAL
        }

    private fun RoomBoard.step(y: Int, title: String, body: String) {
        line(y)
        label(title, 365, y + 3, 151, 85, 28, link, true)
        copy(body, 536, y + 3, 658, 85)
    }

    private fun RoomBoard.overview() {
        art(R.drawable.room_pals, 989, 123, 190, 162)
        copy("经典斗地主", 380, 137, 590, 55, 37, ink, true)
        copy("和两位电脑牌友对战。地主独自迎战两位农民，\n任意一人出完手牌，所在的一方就赢。", 380, 193, 605, 78)
        step(288, "叫地主", "每人 17 张，按座位顺序叫或抢。有人抢时，\n首叫者可最后抢回。若放弃，最后抢的人当地主。")
        step(378, "选倍数", "地主收底牌，三家选倍数。发牌后明牌 ×3，\n地主确定后 ×2。确认加倍后锁定，地主先出。")
        step(468, "跟牌", "跟牌要同牌型、同张数，且点数更大。\n炸弹和王炸可以压其他牌型。")
        step(558, "不出", "跟牌时可以点「不出」。连续两家不出，\n上次出牌的人重新领出，牌型不限。")
    }

    private fun RoomBoard.rule(title: String) {
        label(title, 356, 141, 837, 56, 26, link, true)
    }

    // Spaces separate groups in both the hand illustration and the spoken example.
    private fun RoomBoard.hand(row: Int, name: String, ranks: String, detail: String) {
        val y = 201 + row * 89
        line(y)
        label(name, 355, y + 2, 146, 87, 27, ink, true)
        place(Hand(context, ranks), 504, y + 4, 316, 82)
        copy(detail, 839, y + 2, 352, 87, 24)
    }

    private fun RoomBoard.basics() {
        rule("从小到大    3  4  5  6  7  8  9  10  J  Q  K  A  2  小王  大王")
        hand(0, "单张", "A", "任意一张牌。\n只比点数，不分花色。")
        hand(1, "对子", "77", "两张点数相同的牌。")
        hand(2, "三张", "888", "三张点数相同的牌。")
        hand(3, "三带一", "999 5", "三张带一张其他点数的牌。\n只比三张的点数。")
        hand(4, "三带一对", "KKK 66", "三张带一对其他点数的牌。\n只比三张的点数。")
    }

    private fun RoomBoard.runs() {
        rule("连续的部分只能用 3 到 A，跟牌时比连续部分的最高点数。")
        hand(0, "顺子", "34567", "至少 5 张连续的单牌。")
        hand(1, "连对", "44 55 66", "至少 3 对连续的对子。")
        hand(2, "飞机", "555 666", "至少 2 组连续的三张。")
        hand(3, "飞机带单", "555 666 8 J", "每组三张各带一张。\n带牌点数不能与主牌相同。")
        hand(4, "飞机带对", "555 666 88 JJ", "每组三张各带一对。\n各对点数必须不同。")
    }

    private fun RoomBoard.bombs() {
        rule("四张同点的牌单独打出才是炸弹，带牌后按普通牌型比较。")
        hand(0, "四带二", "7777 3 9", "四张同点带两张。\n带的两张也可以是一对。")
        hand(1, "四带两对", "8888 33 99", "四张同点带两对。\n两对的点数必须不同。")
        hand(2, "炸弹", "KKKK", "可压任意普通牌型。\n炸弹之间比点数。")
        hand(3, "王炸", "小 大", "大小王一起出，\n能压过其他所有牌型。")
        line(557)
        label("大小王可以分别单出，不能同时用作带牌。", 360, 562, 830, 79, 25, muted)
    }

    private fun RoomBoard.score() {
        rule("底分为 1 分。每位农民按总倍率计分，地主计两份。")
        step(201, "叫抢", "叫地主不翻倍，每抢一次翻一倍，抢回也算。\n无人叫则重发。三轮无人叫，末轮首家当地主。")
        step(291, "加倍", "不加倍 1 倍、加倍 2 倍、超级加倍卡 4 倍，累乘。\n明牌乘 3 或 2；每次炸弹、王炸再翻倍。")
        step(381, "春天", "地主先出完牌，两位农民都没出过牌，\n结算时再翻一倍。")
        step(471, "反春", "农民先出完牌，地主只出过一手牌，\n结算时再翻一倍。")
        line(561)
        label("金豆按底注乘倍数结算，地主计两份，每人输赢不超过开局金豆。\n地主额度不足时先平分，一方封顶后再分剩余金豆。", 355, 566, 835, 78, 22, link, true, lines = 2)
    }

    private fun RoomBoard.modes() {
        rule("经典斗地主登录后即可开局。单机斗地主免登录，可离线玩。")
        fun mode(row: Int, name: String, text: String) {
            val y = 201 + 111 * row
            line(y)
            label(name, 365, y + 3, 157, 105, 28, link, true)
            copy(text, 536, y + 3, 658, 105)
        }
        mode(0, "好友房", "联网登录后建房，或用好友的 6 位房号加入。\n房主可添加电脑补位，满三人且准备好后开局。")
        mode(1, "残局挑战", "手里只剩 6 张牌，对方打出一对 2。\n试着压过这一手，再把剩下的牌出完。")
        mode(2, "牌型练习", "先试着接顺子。跟顺子或连对时，单向滑选\n可补一张或去掉一张重复牌，滑回则不调整。")
        mode(3, "自由出牌", "不用跟牌，自由搭配手里的 20 张牌。\n尝试不同组合，看看哪些牌能一起打出。")
    }

    /** Draw only the rank and suit that stay visible when cards overlap. */
    private class Hand(context: Context, ranks: String) : View(context) {
        private val groups = ranks.split(' ')
        private val count = ranks.count { it != ' ' }
        private val ink = 0xff1e3658.toInt()
        private val red = 0xffd82e31.toInt()
        private val face = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(0f, 4f, 0f, 76f, Color.WHITE, 0xfffff6e5.toInt(), Shader.TileMode.CLAMP)
        }
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.CENTER
            typeface = Typeface.DEFAULT_BOLD
        }
        // Keep the suit shapes and colours independent of the device's emoji font.
        private val suits = arrayOf(
            Path().apply {
                moveTo(0f, -11f)
                cubicTo(-5f, -5f, -10f, -3f, -10f, 2f)
                cubicTo(-10f, 7f, -4f, 9f, -1f, 4f)
                lineTo(-4f, 10f)
                lineTo(4f, 10f)
                lineTo(1f, 4f)
                cubicTo(4f, 9f, 10f, 7f, 10f, 2f)
                cubicTo(10f, -3f, 5f, -5f, 0f, -11f)
            },
            Path().apply {
                moveTo(0f, 10f)
                cubicTo(-19f, -3f, -7f, -15f, 0f, -6f)
                cubicTo(7f, -15f, 19f, -3f, 0f, 10f)
            },
            Path().apply {
                addCircle(0f, -5f, 5.5f, Path.Direction.CW)
                addCircle(-5f, 2f, 5.5f, Path.Direction.CW)
                addCircle(5f, 2f, 5.5f, Path.Direction.CW)
                moveTo(0f, 0f)
                lineTo(4f, 10f)
                lineTo(-4f, 10f)
                close()
            },
            Path().apply {
                moveTo(0f, -11f)
                lineTo(9f, 0f)
                lineTo(0f, 11f)
                lineTo(-9f, 0f)
                close()
            }
        )

        init {
            contentDescription = "示例，" + groups.joinToString("，") {
                it.toList().joinToString(" ") { rank -> if (rank == '小' || rank == '大') "${rank}王" else rank.toString() }
            }
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        }

        override fun onDraw(canvas: Canvas) {
            canvas.scale(width / 316f, height / 82f)
            val gap = 10f
            val stride = minOf(34f, (254f - gap * (groups.size - 1)) / maxOf(1, count - 1))
            var x = (316f - 53f - (count - 1) * stride - gap * (groups.size - 1)) / 2f
            var index = 0
            for (group in groups) {
                for (rank in group) {
                    val joker = rank == '小' || rank == '大'
                    val suit = index % 4
                    paint.color = 0x50245489
                    canvas.drawRoundRect(x, 6f, x + 53f, 80f, 7f, 7f, paint)
                    paint.color = 0xff8caac3.toInt()
                    canvas.drawRoundRect(x, 2f, x + 53f, 77f, 7f, 7f, paint)
                    canvas.drawRoundRect(x + 1.5f, 3.5f, x + 51.5f, 75.5f, 6f, 6f, face)
                    paint.color = if (rank == '大' || !joker && suit % 2 == 1) red else ink
                    val cx = if (joker) x + 23f else x + minOf(16f, stride / 2f)
                    paint.textSize = if (joker) 24f else 28f
                    canvas.drawText(rank.toString(), cx, 31f, paint)
                    if (joker) {
                        canvas.drawText("王", cx, 59f, paint)
                    } else {
                        canvas.save()
                        canvas.translate(cx, 51f)
                        canvas.drawPath(suits[suit], paint)
                        canvas.restore()
                    }
                    x += stride
                    index++
                }
                x += gap
            }
        }
    }
}
