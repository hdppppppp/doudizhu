package com.cocos.game

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import kotlin.math.roundToInt

// Match the lobby's 1280 x 720 design space. This board sits inside a scroll
// view. Opening the keyboard reduces the viewport, never the size of its inputs.
internal class RoomBoard(context: Context, val motion: Boolean) : FrameLayout(context) {
    private val arrange = mutableListOf<(Float, Int, Int) -> Unit>()
    private var canvasHeight = 0
    val ink = 0xff213f6b.toInt()
    val muted = 0xff456488.toInt()
    val link = 0xff105fb8.toInt()
    val danger = 0xffb32d21.toInt()

    init {
        isFocusableInTouchMode = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun viewport(height: Int) {
        if (canvasHeight == height) return
        canvasHeight = height
        requestLayout()
    }

    fun reset() {
        UiMotion.reset(this)
        arrange.clear()
        removeAllViews()
        requestFocus()
    }

    fun reveal(enter: Boolean) {
        if (enter) UiMotion.enter(this, motion) else UiMotion.reset(this)
    }

    fun <T : View> place(view: T, x: Int, y: Int, w: Int, h: Int, font: Int = 0,
                         start: Int = 0, end: Int = 0, bottom: Int = 0): T {
        val lp = LayoutParams(1, 1, Gravity.LEFT or Gravity.TOP)
        addView(view, lp)
        arrange.add { unit, left, top ->
            lp.leftMargin = left + (x * unit).roundToInt()
            lp.topMargin = top + (y * unit).roundToInt()
            lp.width = (w * unit).roundToInt().coerceAtLeast(1)
            lp.height = (h * unit).roundToInt().coerceAtLeast(1)
            if (font > 0 && view is TextView) {
                val size = unit * font
                if (view.textSize != size) view.setTextSize(TypedValue.COMPLEX_UNIT_PX, size)
                view.setPadding((start * unit).roundToInt(), 0, (end * unit).roundToInt(),
                    (bottom * unit).roundToInt())
            }
        }
        return view
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        val h = canvasHeight.takeIf { it > 0 }
            ?: MeasureSpec.getSize(heightMeasureSpec).takeIf { MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY }
            ?: (w * 720f / 1280).roundToInt()
        val unit = minOf(w / 1280f, h / 720f).coerceAtLeast(.01f)
        val left = ((w - 1280 * unit) / 2).roundToInt()
        val top = ((h - 720 * unit) / 2).roundToInt()
        arrange.forEach { it(unit, left, top) }
        super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY))
    }

    fun shape(fill: Int, edge: Int = Color.TRANSPARENT, radius: Float = 14f) = GradientDrawable().apply {
        val density = resources.displayMetrics.density
        cornerRadius = density * radius
        setColor(fill)
        if (edge != Color.TRANSPARENT) setStroke((density * 1.6f).roundToInt(), edge)
    }

    fun art(resource: Int, x: Int, y: Int, w: Int, h: Int, name: String? = null) =
        place(ImageView(context).apply {
            setImageResource(resource)
            scaleType = ImageView.ScaleType.FIT_XY
            if (name == null) importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            else contentDescription = name
        }, x, y, w, h)

    fun heading(title: String, graphic: Int? = null) {
        art(R.drawable.lobby_brand, 91, 73, 470, 124, "榕下牌局")
        art(R.drawable.room_pals, 22, 166, 610, 520)
        art(R.drawable.room_panel, 594, 49, 656, 626)
        if (graphic != null) art(graphic, 778, 78, 288, 88, title)
        else label(title, 683, 89, 478, 77, 44, ink, true)
    }

    fun placeholder(x: Int, y: Int, w: Int, h: Int) {
        place(View(context).apply {
            background = shape(0x1a397fbd, radius = 10f)
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }, x, y, w, h)
    }

    // Keep the destination's artwork and text stable. Only controls added inside
    // this block wait for confirmation, leaving navigation outside it usable.
    fun preview(draw: () -> Unit) {
        val first = childCount
        draw()
        for (i in first until childCount) {
            val view = getChildAt(i)
            if (view.isClickable || view.isFocusable) {
                view.isEnabled = false
                if (view is Button) view.alpha = minOf(view.alpha, .65f)
            }
        }
    }

    fun label(title: String, x: Int, y: Int, w: Int, h: Int, size: Int, color: Int = ink,
              bold: Boolean = false, lines: Int = 1): TextView =
        place(TextView(context).apply {
            text = title
            gravity = Gravity.CENTER
            includeFontPadding = false
            maxLines = lines
            ellipsize = TextUtils.TruncateAt.END
            setTextColor(color)
            if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
        }, x, y, w, h, size)

    private fun control(title: String, color: Int, cue: UiCue, click: () -> Unit) =
        Button(context, null, 0).apply {
            text = title
            isAllCaps = false
            gravity = Gravity.CENTER
            setTextColor(color)
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            includeFontPadding = false
            isSingleLine = true
            stateListAnimator = null
            UiMotion.bind(this)
            isSoundEffectsEnabled = false
            setOnClickListener {
                UiSounds.play(it, cue)
                click()
            }
        }

    fun action(title: String, x: Int, y: Int, w: Int = 450, h: Int = 96, size: Int = 36,
               primary: Boolean = true, cue: UiCue = UiCue.CLICK, click: () -> Unit): Button {
        val normal = if (primary) R.drawable.room_action else R.drawable.room_blue
        val shadow = if (primary) 0xffa53e05.toInt() else 0xff1149a5.toInt()
        return place(control(title, Color.WHITE, cue, click).apply {
            background = RippleDrawable(ColorStateList.valueOf(0x60ffffff),
                context.getDrawable(normal), null)
            setShadowLayer(3f, 0f, 2f, shadow)
            letterSpacing = if (title.length == 2) .18f else .04f
        }, x, y, w, h, size, bottom = 11)
    }

    fun linkButton(title: String, x: Int, y: Int, w: Int, h: Int, size: Int,
                   click: () -> Unit): Button = place(control(title, link, UiCue.CLICK, click).apply {
        background = RippleDrawable(ColorStateList.valueOf(0x222380d0), null, shape(Color.WHITE, radius = 40f))
    }, x, y, w, h, size)

    fun back(title: String, click: () -> Unit) {
        place(control(title, Color.WHITE, UiCue.BACK, click).apply {
            background = RippleDrawable(ColorStateList.valueOf(0x55ffffff),
                shape(0xc41b4986.toInt(), 0x77defaff, 40f), null)
        }, 28, 18, 174, 70, 27, start = 39)
        art(R.drawable.room_arrow, 42, 32, 42, 42)
    }
}
