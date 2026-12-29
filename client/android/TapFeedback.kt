package com.cocos.game

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.drawable.Drawable
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import android.widget.EditText
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

/** A window overlay observes completed taps without handling or consuming input. */
internal class TapFeedback(private val host: View) : Drawable() {
    private data class Pulse(val x: Float, val y: Float, val started: Long)
    private val pulses = ArrayList<Pulse>(4)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val curve = DecelerateInterpolator()
    private val density = host.resources.displayMetrics.density
    private val slop = ViewConfiguration.get(host.context).scaledTouchSlop.toFloat()
    private val origin = IntArray(2)
    private val fieldBounds = Rect()
    private val redraw = Runnable { invalidateSelf() }
    private var installed = false
    private var tracking = false
    private var finger = -1
    private var x = 0f
    private var y = 0f
    private var started = 0L
    private var control = false
    private var nativeStart = false
    private var recent = 0L
    private var sounded = -1L
    private var layerAlpha = 255

    // Call after normal dispatch so a native button has its pressed state.
    fun observe(event: MotionEvent, nativeUi: Boolean) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                tracking = true
                finger = event.getPointerId(0)
                x = event.rawX
                y = event.rawY
                started = event.eventTime
                nativeStart = nativeUi
                recent = 0L
                val field = host.findFocus() as? EditText
                control = UiMotion.pressed() || (field != null && field.getGlobalVisibleRect(fieldBounds)
                    && fieldBounds.contains(x.roundToInt(), y.roundToInt()))
            }
            MotionEvent.ACTION_MOVE -> {
                if (event.pointerCount != 1 || moved(event)) tracking = false
            }
            MotionEvent.ACTION_UP -> {
                val tap = tracking && event.getPointerId(0) == finger && !moved(event)
                    && event.eventTime - started < ViewConfiguration.getLongPressTimeout()
                tracking = false
                if (!tap) return
                recent = SystemClock.uptimeMillis()
                if (nativeStart && !control && !UiMotion.pressed()) UiSounds.play(host)
                if (UiMotion.allowed()) show(event.rawX, event.rawY)
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_OUTSIDE,
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP -> {
                tracking = false
                recent = 0L
            }
        }
    }

    // Cocos identifies a blank part of the table. Android still validates that
    // the pointer completed a short, stationary, single-finger tap.
    fun tableSound() {
        if (recent == 0L || recent == sounded || SystemClock.uptimeMillis() - recent > 250L) return
        sounded = recent
        UiSounds.play(host)
    }

    private fun moved(event: MotionEvent): Boolean {
        val dx = event.rawX - x
        val dy = event.rawY - y
        return dx * dx + dy * dy > slop * slop
    }

    private fun show(rawX: Float, rawY: Float) {
        if (!host.isShown || !host.hasWindowFocus() || host.width <= 0 || host.height <= 0) return
        host.getLocationOnScreen(origin)
        if (!installed) {
            host.overlay.add(this)
            installed = true
        }
        setBounds(0, 0, host.width, host.height)
        if (pulses.size == 4) pulses.removeAt(0)
        pulses.add(Pulse(rawX - origin[0], rawY - origin[1], SystemClock.uptimeMillis()))
        invalidateSelf()
        Log.d("Rongxia", "Tap feedback ${rawX.roundToInt()},${rawY.roundToInt()}")
    }

    override fun draw(canvas: Canvas) {
        val now = SystemClock.uptimeMillis()
        if (!UiMotion.allowed()) pulses.clear()
        pulses.removeAll { now - it.started >= 200L }
        for (pulse in pulses) {
            val t = ((now - pulse.started) / 200f).coerceIn(0f, 1f)
            val expand = curve.getInterpolation(t)
            val fade = 1f - t
            val radius = (6f + 22f * expand) * density
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = (2f - .7f * t) * density
            paint.color = 0xffedffff.toInt()
            paint.alpha = (210 * fade * layerAlpha / 255).roundToInt()
            canvas.drawCircle(pulse.x, pulse.y, radius, paint)
            paint.color = 0xffffd477.toInt()
            paint.alpha = (190 * fade * layerAlpha / 255).roundToInt()
            canvas.drawCircle(pulse.x, pulse.y, radius * .64f, paint)
            paint.style = Paint.Style.FILL
            for (i in 0..3) {
                val angle = Math.PI * (.25 + i * .5)
                canvas.drawCircle(pulse.x + cos(angle).toFloat() * radius,
                    pulse.y + sin(angle).toFloat() * radius, 1.8f * density * fade, paint)
            }
        }
        if (pulses.isNotEmpty()) {
            host.removeCallbacks(redraw)
            host.postOnAnimation(redraw)
        }
    }

    fun clear() {
        tracking = false
        recent = 0L
        pulses.clear()
        host.removeCallbacks(redraw)
        if (installed) host.overlay.remove(this)
        installed = false
    }

    override fun setAlpha(alpha: Int) {
        layerAlpha = alpha.coerceIn(0, 255)
        invalidateSelf()
    }
    override fun setColorFilter(filter: ColorFilter?) {
        paint.colorFilter = filter
        invalidateSelf()
    }
    @Deprecated("Drawable opacity is no longer used")
    override fun getOpacity() = PixelFormat.TRANSLUCENT
}
