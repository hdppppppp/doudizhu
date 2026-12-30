package com.cocos.game

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import kotlin.math.roundToInt

/** Keep the icon aligned with Android's launch window while the engine starts. */
internal class LaunchView(context: Context) : FrameLayout(context) {
    private val size = resources.getDimensionPixelSize(R.dimen.rongxia_logo_size)
    private val caption = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
    }
    val status = TextView(context).apply {
        setTextColor(Color.WHITE)
        textSize = 15f
        isSingleLine = true
        gravity = Gravity.CENTER
        accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
    }

    init {
        addView(ImageView(context).apply {
            setImageResource(R.mipmap.ic_launcher)
            scaleType = ImageView.ScaleType.FIT_CENTER
        }, LayoutParams(size, size, Gravity.CENTER))
        caption.addView(TextView(context).apply {
            setText(R.string.app_name)
            textSize = 26f
            setTypeface(Typeface.DEFAULT, Typeface.BOLD)
            setTextColor(Color.WHITE)
            letterSpacing = .09f
            setShadowLayer(3f, 0f, 2f, 0x55224069)
            gravity = Gravity.CENTER
        })
        caption.addView(status, LinearLayout.LayoutParams(-1, -2))
        addView(caption, LayoutParams(-1, -2, Gravity.TOP))
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        val gap = (12 * resources.displayMetrics.density).roundToInt()
        val start = minOf((height + size) / 2 + gap, height - caption.height - gap)
        caption.offsetTopAndBottom(start - caption.top)
    }
}
