package com.cocos.game

import android.graphics.Canvas
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.os.SystemClock
import android.util.Log
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.widget.EditText
import android.widget.FrameLayout
import io.github.hdppppppp.doudizhu.R
import kotlin.math.roundToInt

/** A non-interactive view stays above the native controls and the Cocos SurfaceView. */
internal class TapFeedback(private val host: View) : View(host.context) {
    private val container = host as ViewGroup
    private data class Pulse(val x: Float, val y: Float, val started: Long)
    private val pulses = ArrayList<Pulse>(4)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val destination = RectF()
    private val center = BitmapFactory.decodeResource(resources, R.drawable.tap_center)
    private val ring = BitmapFactory.decodeResource(resources, R.drawable.tap_ring)
    private val additive = PorterDuffXfermode(PorterDuff.Mode.ADD)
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
        pulses.removeAll { now - it.started >= 700L }
        val unit = minOf(width / 1280f, height / 720f)
        for (pulse in pulses) {
            val t = (now - pulse.started) / 1000f
            // Existing click_effect textures and linear keys, see tap-source.json.
            image(canvas, center, pulse, unit, 1f - t / .5f, false)
            if (t < 13f / 30f) {
                val scale = if (t <= .2f) .1f + .4f * t / .2f
                    else .5f + .2f * (t - .2f) / (7f / 30f)
                image(canvas, ring, pulse, unit * scale, 1f - t / (13f / 30f), true)
            }
            if (t >= 5f / 30f) {
                val progress = ((t - 5f / 30f) / (16f / 30f)).coerceIn(0f, 1f)
                image(canvas, ring, pulse, unit * (.1f + .6f * progress), 1f - progress, true)
            }
        }
        if (pulses.isNotEmpty()) postInvalidateOnAnimation()
    }

    private fun image(canvas: Canvas, bitmap: Bitmap, pulse: Pulse, scale: Float, alpha: Float, add: Boolean) {
        if (alpha <= 0f) return
        val halfWidth = bitmap.width * scale / 2f
        val halfHeight = bitmap.height * scale / 2f
        destination.set(pulse.x - halfWidth, pulse.y - halfHeight, pulse.x + halfWidth, pulse.y + halfHeight)
        paint.alpha = (255 * alpha.coerceIn(0f, 1f)).roundToInt()
        paint.xfermode = if (add) additive else null
        canvas.drawBitmap(bitmap, null, destination, paint)
        paint.xfermode = null
    }

    fun clear() {
        tracking = false
        recent = 0L
        pulses.clear()
        (parent as? ViewGroup)?.removeView(this)
        container.requestTransparentRegion(container)
    }
}
