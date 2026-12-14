-keep class com.viluong.ai.business.** { *; }
-keepclassmembers class com.viluong.ai.business.** { *; }
-keep class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }
-keepclassmembers class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.getcapacitor.community.** { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
-keep class * implements android.speech.RecognitionListener { *; }
-keep class * extends android.speech.tts.UtteranceProgressListener { *; }
-keep class * extends android.service.notification.NotificationListenerService { *; }
-keep class * extends android.speech.RecognitionService { *; }
-keep class * extends android.service.voice.VoiceInteractionService { *; }
-keep class * extends android.service.voice.VoiceInteractionSessionService { *; }
