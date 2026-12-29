package com.cocos.game

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import android.widget.EditText
import android.widget.FrameLayout
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin

/** A non-interactive view stays above the native controls and the Cocos SurfaceView. */
internal class TapFeedback(private val host: View) : View(host.context) {
    private val container = host as ViewGroup
    private data class Pulse(val x: Float, val y: Float, val started: Long)
    private val pulses = ArrayList<Pulse>(4)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val curve = DecelerateInterpolator()
    private val density = host.resources.displayMetrics.density
    private val slop = ViewConfiguration.get(host.context).scaledTouchSlop.toFloat()
    private val origin = IntArray(2)
    private val fieldBounds = Rect()
    private var tracking = false
    private var finger = -1
    private var downX = 0f
    private var downY = 0f
    private var started = 0L
    private var control = false
    private var nativeStart = false
    private var recent = 0L
    private var sounded = -1L

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        setWillNotDraw(false)
    }

    // Call after normal dispatch so a native button has its pressed state.
    fun observe(event: MotionEvent, nativeUi: Boolean) {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                tracking = true
                finger = event.getPointerId(0)
                downX = event.rawX
                downY = event.rawY
                started = event.eventTime
                nativeStart = nativeUi
                recent = 0L
                val field = host.findFocus() as? EditText
                control = UiMotion.pressed() || (field != null && field.getGlobalVisibleRect(fieldBounds)
                    && fieldBounds.contains(downX.roundToInt(), downY.roundToInt()))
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
        val dx = event.rawX - downX
        val dy = event.rawY - downY
        return dx * dx + dy * dy > slop * slop
    }

    private fun show(rawX: Float, rawY: Float) {
        if (!host.isShown || !host.hasWindowFocus() || host.width <= 0 || host.height <= 0) return
        host.getLocationOnScreen(origin)
        if (parent == null) {
            container.addView(this, FrameLayout.LayoutParams(-1, -1))
            // Participate in SurfaceView's transparent-region calculation.
            container.requestTransparentRegion(this)
        }
        bringToFront()
        if (pulses.size == 4) pulses.removeAt(0)
        pulses.add(Pulse(rawX - origin[0], rawY - origin[1], SystemClock.uptimeMillis()))
        invalidate()
        Log.d("Rongxia", "Tap feedback ${rawX.roundToInt()},${rawY.roundToInt()}")
    }

    override fun onDraw(canvas: Canvas) {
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
            paint.alpha = (210 * fade).roundToInt()
            canvas.drawCircle(pulse.x, pulse.y, radius, paint)
            paint.color = 0xffffd477.toInt()
            paint.alpha = (190 * fade).roundToInt()
            canvas.drawCircle(pulse.x, pulse.y, radius * .64f, paint)
            paint.style = Paint.Style.FILL
            for (i in 0..3) {
                val angle = Math.PI * (.25 + i * .5)
                canvas.drawCircle(pulse.x + cos(angle).toFloat() * radius,
                    pulse.y + sin(angle).toFloat() * radius, 1.8f * density * fade, paint)
            }
        }
        if (pulses.isNotEmpty()) postInvalidateOnAnimation()
    }

    fun clear() {
        tracking = false
        recent = 0L
        pulses.clear()
        (parent as? ViewGroup)?.removeView(this)
        container.requestTransparentRegion(container)
    }
}
