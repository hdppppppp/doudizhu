package com.cocos.game

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import kotlin.math.roundToInt

/** Fixed dialog chrome; each category owns a scrollable, naturally measured list. */
internal class GameSettings(private val context: Context, motion: Boolean,
                            change: (String) -> Unit, languages: () -> Unit, dismiss: () -> Unit) {
    val panel = RoomBoard(context, motion)
    private data class Tile(val view: FrameLayout, val control: Button, val detail: TextView)
    private data class Row(val key: String, val label: String, val help: String,
                           val tile: Tile, val state: ImageView)
    private val rows = mutableListOf<Row>()
    private val groups = linkedMapOf<String, LinearLayout>()
    private val tabs = linkedMapOf<String, Button>()
    private val offsets = mutableMapOf<String, Int>()
    private val scroll = ScrollView(context).apply {
        isFillViewport = true
        isVerticalScrollBarEnabled = true
        isScrollbarFadingEnabled = false
        scrollBarStyle = View.SCROLLBARS_INSIDE_INSET
        isHorizontalScrollBarEnabled = false
        overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
        isSoundEffectsEnabled = false
    }
    private val contents = FrameLayout(context).apply { isClickable = true }
    private var selected = "sound"
    private val language: Tile
    private val scrollHint: TextView

    init {
        panel.apply {
            setBackgroundColor(0x9907234c.toInt())
            isSoundEffectsEnabled = false
            setOnClickListener {
                UiSounds.play(this, UiCue.BACK)
                dismiss()
            }
            art(R.drawable.room_panel, 252, 49, 776, 626).isClickable = true
            art(R.drawable.room_settings, 496, 78, 288, 88, "游戏设置")
            // The panel image has transparent margins outside its visible frame.
            place(scroll, 480, 198, 456, 330)
            action("完成", 458, 553, 364, 86, 34) { dismiss() }.contentDescription = "完成"
        }
        scrollHint = panel.label("", 480, 532, 456, 20, 18, panel.muted).apply {
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        scroll.setOnScrollChangeListener { _, _, _, _, _ -> updateScrollHint() }
        scroll.viewTreeObserver.addOnGlobalLayoutListener { updateScrollHint() }
        scroll.addView(contents, FrameLayout.LayoutParams(-1, -2))
        fun group(key: String, label: String): LinearLayout {
            val column = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(2), dp(2), dp(5), dp(2))
                isClickable = true
            }
            groups[key] = column
            contents.addView(column, FrameLayout.LayoutParams(-1, -2))
            tabs[key] = panel.linkButton(label, 332, 206 + tabs.size * 86, 128, 72, 27) { select(key) }.apply {
                contentDescription = label + "设置"
            }
            return column
        }
        fun toggle(column: LinearLayout, key: String, title: String, help: String) {
            val state = ImageView(context).apply {
                setImageResource(R.drawable.room_switch_on)
                scaleType = ImageView.ScaleType.FIT_CENTER
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            val tile = tile(title, help, state) {
                panel.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                change(key)
            }
            tile.control.accessibilityDelegate = switchAccessibility
            rows.add(Row(key, title, help, tile, state))
            column.addView(tile.view, itemLayout())
        }
        val sound = group("sound", "声音")
        toggle(sound, "music", "音乐", "大厅与牌桌配乐")
        toggle(sound, "sound", "音效", "按钮与牌桌声音")
        toggle(sound, "voice", "配音", "报牌与余牌提醒")
        language = tile("配音语言", "", text("›", 26f, panel.link, true).apply { gravity = Gravity.CENTER }, languages)
        sound.addView(language.view, itemLayout())
        val experience = group("experience", "体验")
        toggle(experience, "motion", "动效", "按钮与牌桌动画")
        select(selected)
    }

    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()

    private fun text(value: String, size: Float, color: Int, bold: Boolean = false) = TextView(context).apply {
        text = value
        textSize = size
        setTextColor(color)
        includeFontPadding = false
        if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    private fun itemLayout() = LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) }

    private fun tile(title: String, help: String, trailing: View, action: () -> Unit): Tile {
        val detail = text(help, 11f, panel.muted).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
        }
        val view = FrameLayout(context).apply {
            minimumHeight = dp(48)
            background = panel.shape(Color.WHITE, 0xffbfdef4.toInt(), 12f)
        }
        val labels = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            addView(text(title, 15f, panel.ink, true))
            addView(detail, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(3) })
        }
        view.addView(labels, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER_VERTICAL).apply {
            leftMargin = dp(12); rightMargin = dp(82); topMargin = dp(7); bottomMargin = dp(7)
        })
        view.addView(trailing, FrameLayout.LayoutParams(dp(66), dp(29), Gravity.END or Gravity.CENTER_VERTICAL).apply {
            rightMargin = dp(10)
        })
        val control = Button(context, null, 0).apply {
            minWidth = 0
            minHeight = 0
            setPadding(0, 0, 0, 0)
            stateListAnimator = null
            isSoundEffectsEnabled = false
            background = RippleDrawable(ColorStateList.valueOf(0x302580dc), null,
                panel.shape(Color.WHITE, radius = 12f))
            UiMotion.bind(this)
            setOnClickListener { UiSounds.play(it, UiCue.CLICK); action() }
        }
        view.addView(control, FrameLayout.LayoutParams(-1, -1))
        return Tile(view, control, detail)
    }

    private fun select(key: String) {
        offsets[selected] = scroll.scrollY
        selected = key
        groups.forEach { (id, column) -> column.visibility = if (id == key) View.VISIBLE else View.GONE }
        tabs.forEach { (id, tab) ->
            val active = id == key
            tab.isSelected = active
            tab.setTextColor(if (active) Color.WHITE else panel.ink)
            tab.background = RippleDrawable(ColorStateList.valueOf(0x402580dc),
                panel.shape(if (active) 0xff2878c7.toInt() else 0xffe3f0fa.toInt(),
                    if (active) 0xff145ca4.toInt() else 0xffbfdef4.toInt(), 14f), null)
        }
        scroll.contentDescription = if (key == "sound") "声音选项" else "体验选项"
        scroll.post {
            scroll.scrollTo(0, offsets[key] ?: 0)
            updateScrollHint()
        }
    }

    private fun updateScrollHint() {
        val up = scroll.canScrollVertically(-1)
        val down = scroll.canScrollVertically(1)
        val hint = when {
            up && down -> "↑ 上下滑动查看更多 ↓"
            down -> "向下滑动查看更多 ↓"
            up -> "↑ 向上滑动查看"
            else -> ""
        }
        if (scrollHint.text.toString() != hint) scrollHint.text = hint
    }

    fun updateLanguage(pack: VoicePack, available: Boolean) {
        language.detail.text = pack.label + " · " + pack.speaker
        language.control.contentDescription = "配音语言，" + pack.label + "，" + pack.speaker
        language.control.isEnabled = available
    }

    fun update(voice: Boolean, sound: Boolean, motion: Boolean, allowed: Boolean) {
        val values = mapOf("voice" to voice, "music" to BackgroundMusic.enabled, "sound" to sound, "motion" to motion)
        rows.forEach { row ->
            val enabled = row.key != "motion" || allowed
            val value = values.getValue(row.key)
            val control = row.tile.control
            val changed = control.contentDescription != null && control.isActivated != (enabled && value)
            control.isEnabled = enabled
            control.isActivated = enabled && value
            control.contentDescription = if (!enabled) "系统已关闭动效" else row.label + if (value) "，开" else "，关"
            row.tile.detail.text = if (enabled) row.help else "系统已关闭动画"
            row.state.setImageResource(if (enabled && value) R.drawable.room_switch_on else R.drawable.room_switch_off)
            row.state.alpha = if (enabled) 1f else .45f
            row.state.animate().cancel()
            if (changed && motion && allowed) {
                row.state.scaleX = .965f
                row.state.scaleY = .965f
                row.state.animate().scaleX(1f).scaleY(1f).setDuration(140L).start()
            } else {
                row.state.scaleX = 1f
                row.state.scaleY = 1f
            }
        }
    }

    companion object {
        private val switchAccessibility = object : View.AccessibilityDelegate() {
            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.className = Switch::class.java.name
                info.isCheckable = true
                info.isChecked = host.isActivated
            }
        }

        fun entryBackground() = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(0xff4081bf.toInt(), 0xff245991.toInt(), 0xff11396d.toInt())).apply {
            cornerRadius = 1000f
            setStroke(2, 0x9de1f6ff.toInt())
        }

        fun tableButton(context: Context, open: () -> Unit): RoomBoard =
            RoomBoard(context, false).apply {
                isFocusableInTouchMode = false
                isFocusable = false
                // Keep the hit area below the hand so swipes can still start on any card.
                place(View(context).apply { background = entryBackground() }, 1074, 669, 124, 48)
                art(R.drawable.room_gear, 1086, 671, 42, 42)
                label("设置", 1131, 669, 56, 46, 23, Color.WHITE, true).apply {
                    setShadowLayer(2f, 0f, 1f, 0x66102e60)
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }
                linkButton("", 1060, 670, 152, 50, 23, open).apply {
                    contentDescription = "设置"
                    background = RippleDrawable(ColorStateList.valueOf(0x55ffffff),
                        null, shape(Color.WHITE, radius = 40f))
                }
            }
    }
}
