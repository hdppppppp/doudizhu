package com.cocos.game

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.StateListAnimator
import android.view.View
import android.view.animation.DecelerateInterpolator
import java.lang.ref.WeakReference

/** Native press feedback never consumes a touch or delays the click. */
internal object UiMotion {
    private var enabled = true
    private val controls = mutableListOf<WeakReference<View>>()

    fun allowed() = enabled && RongxiaActivity.animationsEnabled()

    fun pressed() = controls.any { ref ->
        ref.get()?.let { it.isPressed && it.isShown && it.hasWindowFocus() } == true
    }

    fun bind(view: View) {
        controls.removeAll { it.get() == null }
        controls.add(WeakReference(view))
        apply(view)
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) = UiMotion.apply(v)
            override fun onViewDetachedFromWindow(v: View) {
                v.stateListAnimator = null
                v.scaleX = 1f
                v.scaleY = 1f
            }
        })
    }

    fun sync(value: Boolean) {
        if (enabled == value) return
        enabled = value
        controls.removeAll { ref ->
            val view = ref.get()
            if (view != null) apply(view)
            view == null
        }
    }

    private fun apply(view: View) {
        view.stateListAnimator = null
        view.scaleX = 1f
        view.scaleY = 1f
        if (!allowed()) return
        view.stateListAnimator = StateListAnimator().apply {
            fun scale(to: Float, ms: Long) = AnimatorSet().apply {
                playTogether(ObjectAnimator.ofFloat(view, View.SCALE_X, to),
                    ObjectAnimator.ofFloat(view, View.SCALE_Y, to))
                duration = ms
                interpolator = DecelerateInterpolator()
            }
            addState(intArrayOf(android.R.attr.state_pressed, android.R.attr.state_enabled), scale(.965f, 100L))
            addState(intArrayOf(), scale(1f, 140L))
        }
    }
}
