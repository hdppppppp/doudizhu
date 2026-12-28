package com.cocos.game

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.RippleDrawable
import android.content.res.ColorStateList
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.TextView

/** A landscape grid keeps all available packs visible without scrolling. */
internal class VoicePicker(context: Context, motion: Boolean, packs: List<VoicePack>,
                           current: VoicePack, voiceOn: Boolean, choose: (String) -> Unit, back: () -> Unit) {
    val panel = RoomBoard(context, motion)
    private val options = mutableMapOf<VoicePack, Button>()
    private val note: TextView

    init {
        require(packs.size in 2..20)
        panel.apply {
            setBackgroundColor(0x9907234c.toInt())
            isSoundEffectsEnabled = false
            setOnClickListener {
                UiSounds.play(this, UiCue.BACK)
                back()
            }
            place(View(context).apply {
                isClickable = true
                background = shape(0xfff4faff.toInt(), 0xffc8e3ff.toInt(), 27f)
            }, 158, 54, 964, 612)
            label("配音语言", 366, 79, 548, 57, 44, ink, true)
            note = label("", 264, 139, 752, 42, 23, muted)
            packs.forEachIndexed { i, pack ->
                val x = 209 + i % 4 * 219
                val y = 197 + i / 4 * 70
                val button = linkButton(pack.label, x, y, 204, 60, 26) { choose(pack.id) }
                options[pack] = button
            }
            action("返回设置", 455, 563, 370, 80, 32, cue = UiCue.BACK, click = back)
        }
        update(current, voiceOn)
    }

    fun update(selected: VoicePack, voiceOn: Boolean) = panel.run {
        note.text = if (voiceOn) "点选立即生效，并试听一段报牌" else "配音已关闭。开启后可听到所选语言"
        for ((pack, button) in options) {
            val active = pack.id == selected.id
            button.isSelected = active
            button.contentDescription = pack.label + if (active) "，已选" else ""
            button.setTypeface(Typeface.DEFAULT, if (active) Typeface.BOLD else Typeface.NORMAL)
            button.setTextColor(if (active) Color.WHITE else ink)
            val fill = if (active) 0xff225fb2.toInt() else 0xffe7f2fc.toInt()
            val border = if (active) 0xff165195.toInt() else 0xffc5e0f8.toInt()
            button.background = RippleDrawable(ColorStateList.valueOf(0x442883da), shape(fill, border, 15f), null)
            button.gravity = Gravity.CENTER
        }
    }
}
