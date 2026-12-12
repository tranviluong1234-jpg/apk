-keep class com.viluong.ai.business.** { *; }
-keep class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }
-keep class com.capacitorjs.plugins.** { *; }
-keep class com.getcapacitor.community.** { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
