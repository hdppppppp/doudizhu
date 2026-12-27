package com.cocos.game

import android.animation.ValueAnimator
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import android.view.HapticFeedbackConstants
import java.lang.ref.WeakReference

class RongxiaActivity : AppActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = WeakReference(this)
        Log.i("Rongxia", "Kotlin activity ready")
    }

    override fun onDestroy() {
        if (current.get() === this) current.clear()
        super.onDestroy()
    }

    companion object {
        @Volatile private var current = WeakReference<RongxiaActivity>(null)

        @JvmStatic fun animationsEnabled(): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) return ValueAnimator.areAnimatorsEnabled()
            val activity = current.get() ?: return true
            return Settings.Global.getFloat(activity.contentResolver,
                Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f
        }

        @JvmStatic fun openRoom() {
            val activity = current.get() ?: return
            activity.runOnUiThread {
                if (!activity.isDestroyed && activity.hasWindowFocus()) {
                    activity.startActivity(Intent(activity, RoomActivity::class.java))
                }
            }
        }

        // Called on the Cocos game thread. Respect the user's system haptics setting.
        @JvmStatic fun confirmPlay() {
            val activity = current.get() ?: return
            activity.runOnUiThread {
                if (!activity.isDestroyed && activity.hasWindowFocus()) {
                    activity.window.decorView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                    Log.i("Rongxia", "Kotlin confirmPlay")
                }
            }
        }
    }
}
