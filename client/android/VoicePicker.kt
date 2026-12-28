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

/** One language grid, with a separate choice of speaker when both recordings exist. */
internal class VoicePicker(context: Context, motion: Boolean, languages: List<VoicePack>,
                           current: VoicePack, voiceOn: Boolean, choose: (String, String?) -> Unit, back: () -> Unit) {
    val panel = RoomBoard(context, motion)
    private val options = mutableMapOf<String, Button>()
    private val speakers = mutableMapOf<String, Button>()
    private val original: TextView
    private var language = current.language
    private val note: TextView

    init {
        require(languages.size in 2..20)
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
            }, 158, 44, 964, 632)
            label("配音语言", 210, 78, 350, 55, 40, ink, true).gravity = Gravity.START or Gravity.CENTER_VERTICAL
            note = label("", 210, 136, 845, 40, 22, muted).apply {
                gravity = Gravity.START or Gravity.CENTER_VERTICAL
            }
            original = label("仅提供原声", 763, 77, 305, 56, 25, muted, true)
            speakers["female"] = linkButton("女声", 756, 73, 150, 62, 26) { choose(language, "female") }
            speakers["male"] = linkButton("男声", 920, 73, 150, 62, 26) { choose(language, "male") }
            languages.forEachIndexed { i, pack ->
                val x = 209 + i % 4 * 219
                val y = 189 + i / 4 * 71
                options[pack.language] = linkButton(pack.label, x, y, 204, 60, 26) { choose(pack.language, null) }
            }
            action("返回设置", 455, 563, 370, 80, 32, cue = UiCue.BACK, click = back)
        }
        update(current, voiceOn)
    }

    fun update(selected: VoicePack, voiceOn: Boolean) = panel.run {
        language = selected.language
        note.text = if (voiceOn) "选择后自动保存，点选可试听「对二」" else "配音已关闭，开启后可试听"
        val single = selected.gender == "original"
        original.visibility = if (single) View.VISIBLE else View.GONE
        fun mark(button: Button, active: Boolean) {
            button.isSelected = active
            button.contentDescription = button.text.toString() + if (active) "，已选" else ""
            button.setTypeface(Typeface.DEFAULT, if (active) Typeface.BOLD else Typeface.NORMAL)
            button.setTextColor(if (active) Color.WHITE else ink)
            val fill = if (active) 0xff225fb2.toInt() else 0xffe7f2fc.toInt()
            val border = if (active) 0xff165195.toInt() else 0xffc5e0f8.toInt()
            button.background = RippleDrawable(ColorStateList.valueOf(0x442883da), shape(fill, border, 15f), null)
            button.gravity = Gravity.CENTER
        }
        for ((id, button) in options) mark(button, id == selected.language)
        for ((gender, button) in speakers) {
            button.visibility = if (single) View.GONE else View.VISIBLE
            mark(button, gender == selected.gender)
        }
    }
}
