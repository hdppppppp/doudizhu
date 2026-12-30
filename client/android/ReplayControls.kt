package com.cocos.game

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.widget.Button
import android.widget.SeekBar
import android.widget.TextView

/** Transparent, touch-blocking history overlay. All cards and effects are drawn by the real Cocos table. */
internal class ReplayControls(context: Context, motion: Boolean, send: (String) -> Unit) {
    val board = RoomBoard(context, motion)
    private val progress: SeekBar
    private val step: TextView
    private val play: Button
    private val previous: Button
    private val next: Button
    private val speed: Button
    private var playing = false
    private var dragging = false

    init {
        board.isClickable = true
        board.back("返回战绩") { send("exit") }
        board.label("对局回放", 212, 10, 152, 70, 27, 0xffffde89.toInt(), true)
        step = board.label("", 365, 10, 165, 70, 24, Color.WHITE, true)
        progress = board.place(ReplaySeekBar(context).apply {
            contentDescription = "回放进度"
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onStartTrackingTouch(bar: SeekBar) {
                    dragging = true
                    send("pause")
                }
                override fun onProgressChanged(bar: SeekBar, position: Int, user: Boolean) {
                    if (!user) return
                    step.text = "$position / "+bar.max
                    if (!dragging) send(position.toString())
                }
                override fun onStopTrackingTouch(bar: SeekBar) {
                    dragging = false
                    send(bar.progress.toString())
                }
            })
        }, 765, 8, 480, 74)
        previous = board.action("上一步", 200, 380, 196, 76, 26, false) { send("prev") }
        play = board.action("暂停", 416, 380, 216, 76, 29) { send(if (playing) "pause" else "play") }
        next = board.action("下一步", 652, 380, 196, 76, 26, false) { send("next") }
        speed = board.action("倍速 ×1", 868, 380, 208, 76, 26, false) { send("speed") }
    }

    fun update(position: Int, last: Int, running: Boolean, rate: Int) {
        playing = running
        if (!dragging) {
            progress.max = last
            progress.progress = position
            step.text = "$position / $last"
        }
        progress.isEnabled = last > 0
        play.text = if (playing) "暂停" else if (position == last) "重新播放" else "继续播放"
        previous.isEnabled = position > 0
        next.isEnabled = position < last
        for (button in listOf(previous, next)) button.alpha = if (button.isEnabled) 1f else .5f
        speed.text = "倍速 ×$rate"
    }
}

// Keep native touch, keyboard and accessibility seeking, with a slim track
// sized to the table instead of the system theme's density-dependent thumb.
private class ReplaySeekBar(context: Context) : SeekBar(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeCap = Paint.Cap.ROUND }

    init {
        layoutDirection = LAYOUT_DIRECTION_LTR
        background = null
        splitTrack = false
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        setPadding(h / 3, 0, h / 3, 0)
    }

    override fun onDraw(canvas: Canvas) {
        val y = height * .5f
        val start = paddingLeft.toFloat()
        val end = (width - paddingRight).toFloat()
        val x = start + (end - start) * progress / max.coerceAtLeast(1)
        paint.color = 0xff183762.toInt()
        paint.strokeWidth = y * .53f
        canvas.drawLine(start, y, end, y, paint)
        paint.color = 0xff91b4dc.toInt()
        paint.strokeWidth = y * .37f
        canvas.drawLine(start, y, end, y, paint)
        paint.color = 0xffffc13c.toInt()
        canvas.drawLine(start, y, x, y, paint)
        val radius = y * (if (isPressed || isFocused) .54f else .44f)
        paint.color = 0xff9a500a.toInt()
        canvas.drawCircle(x, y + y * .05f, radius + y * .055f, paint)
        paint.color = 0xfffff2ba.toInt()
        canvas.drawCircle(x, y, radius, paint)
        paint.color = 0xffffb327.toInt()
        canvas.drawCircle(x, y, radius * .74f, paint)
    }
}
