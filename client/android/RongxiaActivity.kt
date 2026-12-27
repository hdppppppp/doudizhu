package com.cocos.game

import android.os.Bundle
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
