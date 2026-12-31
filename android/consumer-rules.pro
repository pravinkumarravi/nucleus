# Keep Nucleus JS bridge interface methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
