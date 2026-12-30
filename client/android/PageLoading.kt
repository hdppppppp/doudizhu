package com.cocos.game

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.Paint
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ReplacementSpan
import android.view.View
import android.view.ViewTreeObserver
import android.view.animation.LinearInterpolator
import android.widget.TextView
import kotlin.math.roundToInt

/** A request borrows the page's status line. It never covers a button or delays a result. */
internal class PageLoading(private val board: RoomBoard? = null) : View.OnAttachStateChangeListener,
    ViewTreeObserver.OnWindowFocusChangeListener {
    private var line: TextView? = null
    private var original: CharSequence? = null
    private var color = 0
    private var message = ""
    private var animator: ValueAnimator? = null
    private val reveal = Runnable {
        val view = line ?: return@Runnable
        if (!view.isShown || !view.hasWindowFocus() || view.windowVisibility != View.VISIBLE) return@Runnable
        original = view.text
        color = view.currentTextColor
        val dots = Dots()
        if (board != null && color == board.danger) view.setTextColor(board.muted)
        view.text = SpannableString(message + "…").apply {
            setSpan(dots, message.length, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        if (board?.motion != false && UiMotion.allowed()) {
            if (original.isNullOrEmpty()) {
                view.alpha = 0f
                view.animate().alpha(1f).setDuration(120L).start()
            }
            animator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 1200L
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    dots.phase = it.animatedFraction * 3f
                    view.invalidate()
                }
                start()
            }
        }
    }

    fun show(target: TextView, text: String) {
        if (line === target && message == text) return
        hide()
        line = target
        message = text
        target.addOnAttachStateChangeListener(this)
        if (target.isAttachedToWindow) onViewAttachedToWindow(target)
    }

    override fun onViewAttachedToWindow(v: View) {
        v.viewTreeObserver.addOnWindowFocusChangeListener(this)
        onWindowFocusChanged(v.hasWindowFocus())
    }

    override fun onViewDetachedFromWindow(v: View) = hide()

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        val view = line ?: return
        restore(view)
        if (hasFocus) view.postDelayed(reveal, 260L)
    }

    private fun restore(view: TextView) {
        view.removeCallbacks(reveal)
        animator?.cancel()
        animator = null
        original?.let {
            view.animate().cancel()
            view.alpha = 1f
            view.text = it
            view.setTextColor(color)
        }
        original = null
    }

    fun hide() {
        val view = line ?: return
        view.removeOnAttachStateChangeListener(this)
        if (view.isAttachedToWindow) view.viewTreeObserver.removeOnWindowFocusChangeListener(this)
        restore(view)
        line = null
    }

    /** Fixed-width ellipsis. Only the dots change opacity, never the words or the layout. */
    private class Dots : ReplacementSpan() {
        var phase = -1f

        override fun getSize(paint: Paint, text: CharSequence, start: Int, end: Int,
                             fm: Paint.FontMetricsInt?) = (paint.textSize * 1.35f).roundToInt()

        override fun draw(canvas: Canvas, text: CharSequence, start: Int, end: Int, x: Float,
                          top: Int, y: Int, bottom: Int, paint: Paint) {
            val opacity = paint.alpha
            val size = paint.textSize
            for (i in 0..2) {
                val distance = kotlin.math.abs(phase - i)
                val weight = if (phase < 0) 1f else 1f - minOf(distance, 3f - distance, 1f)
                paint.alpha = (opacity * (.3f + .7f * weight)).roundToInt()
                canvas.drawCircle(x + size * (.31f + .39f * i), y - size * .32f, size * .105f, paint)
            }
            paint.alpha = opacity
        }
    }
}
