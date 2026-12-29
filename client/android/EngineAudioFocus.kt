package com.cocos.lib

import android.content.Context

/** All game audio is played by native adapters with a shared focus owner. */
internal object EngineAudioFocus {
    fun release(context: Context) {
        CocosAudioFocusManager.unregisterAudioFocusListener(context)
    }
}
