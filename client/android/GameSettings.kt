package com.cocos.game

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.Button
import android.widget.ImageView
import android.widget.Switch
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R

/** The lobby and table share the music, game preferences and voice language row. */
internal class GameSettings(context: Context, motion: Boolean,
                            change: (String) -> Unit, languages: () -> Unit, dismiss: () -> Unit) {
    val panel = RoomBoard(context, motion)
    private data class Row(val label: String, val control: Button, val state: ImageView)
    private val rows = mutableListOf<Row>()
    private val unavailable: TextView
    private val language: TextView
    private val languageButton: Button

    init {
        panel.apply {
            setBackgroundColor(0x9907234c.toInt())
            isSoundEffectsEnabled = false
            setOnClickListener {
                UiSounds.play(this, UiCue.BACK)
                dismiss()
            }
            art(R.drawable.room_panel, 312, 49, 656, 626).isClickable = true
            art(R.drawable.room_settings, 496, 78, 288, 88, "游戏设置")

            fun row(y: Int, name: String, detail: String, key: String, graphic: Int,
                    light: Int, dark: Int) {
                place(View(context).apply {
                    background = shape(0xffacd3ef.toInt(), radius = 15f)
                }, 400, y + 4, 480, 68)
                place(View(context).apply {
                    background = shape(Color.WHITE, 0xffbfdef4.toInt(), 15f)
                }, 400, y, 480, 68)
                // The gold artwork has an ivory outline. Keep it on a saturated field.
                place(View(context).apply {
                    background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                        intArrayOf(light, dark)).apply { shape = GradientDrawable.OVAL }
                }, 422, y + 6, 56, 56)
                art(graphic, 427, y + 11, 46, 46)
                label(name, 508, y + 3, 200, 31, 27, ink, true).apply {
                    gravity = Gravity.START or Gravity.CENTER_VERTICAL
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }
                label(detail, 508, y + 35, 200, 27, 20, muted).apply {
                    gravity = Gravity.START or Gravity.CENTER_VERTICAL
                    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }
                val state = art(R.drawable.room_switch_on, 719, y + 5, 132, 58)
                // One target covers the icon, both labels and the switch. Only update()
                // changes the displayed value, after the game acknowledges the tap.
                val control = linkButton("", 400, y, 480, 68, 25) {
                    performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    change(key)
                }.apply {
                    background = RippleDrawable(ColorStateList.valueOf(0x402580dc),
                        null, shape(Color.WHITE, radius = 15f))
                    setAccessibilityDelegate(switchAccessibility)
                }
                rows.add(Row(name, control, state))
            }
            row(166, "配音", "报牌与余牌提醒", "voice", R.drawable.lobby_voice,
                0xff4793ed.toInt(), 0xff2052ae.toInt())
            place(View(context).apply {
                background = shape(0xffe9f4fc.toInt(), 0xffbfdef4.toInt(), 15f)
            }, 400, 242, 480, 68)
            label("配音语言", 428, 245, 188, 31, 26, ink, true).apply {
                gravity = Gravity.START or Gravity.CENTER_VERTICAL
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            label("切换语言和声线", 428, 277, 188, 27, 20, muted).apply {
                gravity = Gravity.START or Gravity.CENTER_VERTICAL
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            language = label("", 625, 253, 229, 46, 23, link, true).apply {
                background = shape(0xffd5eafa.toInt(), radius = 24f)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            languageButton = linkButton("", 400, 242, 480, 68, 24, languages).apply {
                background = RippleDrawable(ColorStateList.valueOf(0x402580dc),
                    null, shape(Color.WHITE, radius = 15f))
            }
            row(318, "音乐", "大厅与牌桌配乐", "music", R.drawable.lobby_sound,
                0xffe3a747.toInt(), 0xffa5631d.toInt())
            row(394, "音效", "按钮与牌桌声音", "sound", R.drawable.lobby_sound,
                0xff20afbd.toInt(), 0xff08658b.toInt())
            row(470, "动效", "按钮与牌桌动画", "motion", R.drawable.lobby_motion,
                0xff9678ee.toInt(), 0xff5344ad.toInt())
            unavailable = label("系统已关闭", 701, 470, 166, 68, 24, muted, true).apply {
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                visibility = View.INVISIBLE
            }
            action("完成", 458, 553, 364, 86, 34) { dismiss() }.contentDescription = "完成"
        }
    }

    fun updateLanguage(pack: VoicePack, available: Boolean) {
        language.text = pack.label + " · " + pack.speaker + if (available) "  ›" else ""
        languageButton.contentDescription = "配音语言，" + pack.label + "，" + pack.speaker
        languageButton.isEnabled = available
    }

    fun update(voice: Boolean, sound: Boolean, motion: Boolean, allowed: Boolean) {
        val values = listOf(voice, BackgroundMusic.enabled, sound, motion)
        unavailable.visibility = if (allowed) View.INVISIBLE else View.VISIBLE
        rows.forEachIndexed { index, row ->
            val enabled = index != 3 || allowed
            val value = values[index]
            val changed = row.control.contentDescription != null && row.control.isActivated != (enabled && value)
            row.control.isEnabled = enabled
            row.control.isActivated = enabled && value
            row.control.contentDescription = if (!enabled) "系统已关闭动效"
                else row.label + (if (value) "，开" else "，关")
            row.state.visibility = if (enabled) View.VISIBLE else View.INVISIBLE
            row.state.setImageResource(if (value) R.drawable.room_switch_on else R.drawable.room_switch_off)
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
