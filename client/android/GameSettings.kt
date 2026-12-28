package com.cocos.game

import android.content.Context
import android.graphics.Color
import android.view.View
import android.widget.Button
import android.widget.ImageView
import io.github.hdppppppp.doudizhu.R

/** One native overlay for both games and lobby. The Cocos game owns persistence. */
internal class GameSettings(context: Context, motion: Boolean,
                            change: (String) -> Unit, dismiss: () -> Unit) {
    val panel = RoomBoard(context, motion)
    private data class Row(val label: String, val control: Button, val state: ImageView)
    private val rows = mutableListOf<Row>()

    init {
        panel.apply {
            setBackgroundColor(0x9907234c.toInt())
            setOnClickListener { dismiss() }
            art(R.drawable.room_panel, 312, 49, 656, 626).isClickable = true
            art(R.drawable.room_settings, 496, 78, 288, 88, "游戏设置")

            fun row(y: Int, name: String, key: String, graphic: Int) {
                place(View(context).apply {
                    background = shape(0xeeffffff.toInt(), 0xffbbdcf5.toInt(), 15f)
                }, 405, y, 470, 87)
                art(graphic, 430, y + 12, 63, 63)
                label(name, 514, y, 110, 87, 33, ink, true).importantForAccessibility =
                    View.IMPORTANT_FOR_ACCESSIBILITY_NO
                val state = art(R.drawable.room_switch_on, 707, y + 12, 140, 64)
                val control = linkButton("", 405, y, 470, 87, 25) { change(key) }
                rows.add(Row(name, control, state))
            }
            row(213, "配音", "voice", R.drawable.lobby_voice)
            row(319, "音效", "sound", R.drawable.lobby_sound)
            row(425, "动效", "motion", R.drawable.lobby_motion)
            action("完成", 458, 538, 364, 92, 36) { dismiss() }.contentDescription = "完成"
        }
    }

    fun update(voice: Boolean, sound: Boolean, motion: Boolean, allowed: Boolean) {
        val values = listOf(voice, sound, motion)
        rows.forEachIndexed { index, row ->
            val enabled = index != 2 || allowed
            val value = values[index]
            row.control.isEnabled = enabled
            row.control.contentDescription = if (!enabled) "系统已关闭动效"
                else row.label + (if (value) "，开" else "，关")
            row.control.text = if (enabled) "" else "系统已关闭"
            row.control.gravity = android.view.Gravity.CENTER_VERTICAL or android.view.Gravity.END
            row.control.setTextColor(panel.muted)
            row.state.visibility = if (enabled) View.VISIBLE else View.INVISIBLE
            row.state.setImageResource(if (value) R.drawable.room_switch_on else R.drawable.room_switch_off)
        }
    }

    companion object {
        fun tableButton(context: Context, open: () -> Unit): RoomBoard =
            RoomBoard(context, false).apply {
                isFocusableInTouchMode = false
                isFocusable = false
                val control = linkButton("设置", 1070, 669, 172, 51, 23, open)
                control.setTextColor(Color.WHITE)
                control.contentDescription = "设置"
                art(R.drawable.room_gear, 1084, 673, 41, 41)
            }
    }
}
