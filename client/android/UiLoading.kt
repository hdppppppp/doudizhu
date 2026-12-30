package com.cocos.game

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.animation.AccelerateDecelerateInterpolator
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import java.lang.ref.WeakReference
import kotlin.math.roundToInt

/** Shared, delayed feedback. Fast requests never flash a loader or wait for a minimum duration. */
internal class UiLoading(context: Context) : LinearLayout(context) {
    private val cards = mutableListOf<View>()
    private val animators = mutableListOf<ObjectAnimator>()
    private val label = TextView(context).apply {
        setTextColor(0xff456488.toInt())
        textSize = 13f
        includeFontPadding = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    private var requested = false
    private val reveal = Runnable {
        if (requested && isAttachedToWindow) { visibility = VISIBLE; sync() }
    }

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER
        visibility = INVISIBLE
        setPadding(dp(10), dp(5), dp(12), dp(5))
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
        val fan = FrameLayout(context)
        listOf("♠", "♥", "♣").forEachIndexed { i, suit ->
            val card = TextView(context).apply {
                text = suit
                textSize = 10f
                gravity = Gravity.CENTER
                includeFontPadding = false
                setTextColor(if (i == 1) 0xffbd493c.toInt() else 0xff245991.toInt())
                background = GradientDrawable().apply {
                    setColor(0xfff7fbff.toInt())
                    cornerRadius = dp(3).toFloat()
                    setStroke(dp(1), 0xffa2c6e8.toInt())
                }
                rotation = (i - 1) * 8f
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            cards.add(card)
            fan.addView(card, FrameLayout.LayoutParams(dp(15), dp(21), Gravity.CENTER_VERTICAL).apply { leftMargin = dp(2 + i * 12) })
        }
        addView(fan, LayoutParams(dp(46), dp(29)))
        addView(label, LayoutParams(-2, -2).apply { leftMargin = dp(6) })
        instances.removeAll { it.get() == null }
        instances.add(WeakReference(this))
    }

    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    fun show(message: String) {
        label.text = message
        contentDescription = message
        if (requested) return
        requested = true
        if (isAttachedToWindow) postDelayed(reveal, 180L)
    }

    fun hide() {
        requested = false
        removeCallbacks(reveal)
        visibility = INVISIBLE
        stop()
    }

    private fun stop() {
        animators.forEach { it.cancel() }
        animators.clear()
        cards.forEach { it.translationY = 0f }
    }

    private fun sync() {
        if (!isShown || windowVisibility != VISIBLE || !UiMotion.allowed()) { stop(); return }
        if (animators.isNotEmpty()) return
        cards.forEachIndexed { i, card ->
            animators.add(ObjectAnimator.ofFloat(card, View.TRANSLATION_Y, 0f, -dp(3).toFloat(), 0f).apply {
                duration = 840L
                startDelay = i * 100L
                repeatCount = ValueAnimator.INFINITE
                interpolator = AccelerateDecelerateInterpolator()
                start()
            })
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (requested) postDelayed(reveal, 180L)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(reveal)
        stop()
        super.onDetachedFromWindow()
    }

    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (requested) sync()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (requested) sync()
    }

    companion object {
        private val instances = mutableListOf<WeakReference<UiLoading>>()
        fun syncMotion() {
            instances.removeAll { ref -> ref.get()?.also { it.sync() } == null }
        }
    }
}
