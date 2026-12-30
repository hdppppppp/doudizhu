package com.cocos.game

import android.animation.AnimatorSet
import android.animation.ObjectAnimator
import android.animation.StateListAnimator
import android.view.View
import android.view.ViewTreeObserver
import android.view.animation.DecelerateInterpolator
import java.lang.ref.WeakReference

/** Native press feedback never consumes a touch or delays the click. */
internal object UiMotion {
    private var enabled = true
    private val controls = mutableListOf<WeakReference<View>>()
    private val transitions = mutableMapOf<View, Transition>()
    private val easing = DecelerateInterpolator()
    private const val enterMs = 200L
    private const val exitMs = 140L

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
        val changed = enabled != value
        enabled = value
        UiLoading.syncMotion()
        if (!value || !RongxiaActivity.animationsEnabled()) {
            transitions.values.toList().forEach { it.finish() }
        }
        if (!changed) return
        controls.removeAll { ref ->
            val view = ref.get()
            if (view != null) apply(view)
            view == null
        }
    }

    /** Wait for layout before starting, so inflation and the first measure cannot eat the entrance. */
    fun enter(view: View, motion: Boolean, slide: Boolean = true, end: () -> Unit = {}) {
        val interrupted = transitions.containsKey(view)
        cancel(view)
        if (!motion || !allowed()) {
            reset(view)
            end()
            return
        }
        if (!interrupted) {
            view.alpha = 0f
            view.translationY = if (slide) view.resources.displayMetrics.density * 7f else 0f
        }
        Transition(view, true, slide, end).start()
    }

    fun exit(view: View, motion: Boolean, slide: Boolean = true, end: () -> Unit) {
        cancel(view)
        if (!motion || !allowed() || !view.isAttachedToWindow || view.visibility != View.VISIBLE) {
            reset(view)
            end()
            return
        }
        Transition(view, false, slide, end).start()
    }

    fun cancel(view: View) {
        transitions.remove(view)?.dispose()
        view.animate().withEndAction(null).cancel()
    }

    fun reset(view: View) {
        cancel(view)
        view.alpha = 1f
        view.translationY = 0f
    }

    private class Transition(val view: View, val entering: Boolean, val slide: Boolean, val end: () -> Unit) :
        ViewTreeObserver.OnPreDrawListener, View.OnAttachStateChangeListener {
        private var observer: ViewTreeObserver? = null

        fun start() {
            transitions[view] = this
            view.addOnAttachStateChangeListener(this)
            if (view.isAttachedToWindow) prepare()
        }

        private fun prepare() {
            observer = view.viewTreeObserver.also { it.addOnPreDrawListener(this) }
            view.invalidate()
        }

        private fun removePreDraw() {
            observer?.takeIf { it.isAlive }?.removeOnPreDrawListener(this)
            observer = null
        }

        override fun onPreDraw(): Boolean {
            removePreDraw()
            if (transitions[view] !== this) return true
            if (!allowed()) { finish(); return true }
            // Cache this panel only for the transition; do not redraw its text and art every frame.
            view.animate().alpha(if (entering) 1f else 0f)
                .translationY(if (entering || !slide) 0f else view.resources.displayMetrics.density * 7f)
                .setStartDelay(0L).setDuration(if (entering) enterMs else exitMs)
                .setInterpolator(easing).withLayer().withEndAction { finish() }.start()
            return true
        }

        fun finish() {
            if (transitions[view] !== this) return
            transitions.remove(view)
            dispose()
            view.alpha = if (entering) 1f else 0f
            view.translationY = 0f
            end()
        }

        fun dispose() {
            removePreDraw()
            view.removeOnAttachStateChangeListener(this)
            view.animate().withEndAction(null).cancel()
        }

        override fun onViewAttachedToWindow(v: View) = prepare()
        override fun onViewDetachedFromWindow(v: View) {
            if (transitions[view] === this) transitions.remove(view)
            dispose()
            view.alpha = 1f
            view.translationY = 0f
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
