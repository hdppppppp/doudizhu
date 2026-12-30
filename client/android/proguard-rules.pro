# Cocos invokes these engine classes and methods from native code.
-keep class com.cocos.lib.** { *; }
-keep class com.cocos.game.AppActivity { *; }

# TypeScript calls these static entry points by their binary names. The
# activities themselves are also roots in AndroidManifest.xml.
-keep class com.cocos.game.RongxiaActivity { public static <methods>; }
-keep class com.cocos.game.LiveBridge { public static <methods>; }
-keep class com.cocos.game.RecorderBridge { public static <methods>; }

# Optional providers are not bundled; OkHttp uses the Android TLS provider.
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
