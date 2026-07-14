# ParentLedger ProGuard / R8 keep rules.
#
# Scope: only the reflective / JNI entry points we know are referenced at
# runtime by SDKs in this app. We intentionally do NOT add app-wide blanket
# keeps so R8 can still shrink unused code paths.

# --- Flutter ---------------------------------------------------------------
-keep class io.flutter.plugins.** { *; }
-keep class io.flutter.plugin.** { *; }
-keep class io.flutter.embedding.** { *; }
-dontwarn io.flutter.embedding.**

# --- Firebase --------------------------------------------------------------
# FirebaseInitializer / model constructors are reflectively instantiated.
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**

# Crashlytics keeps line numbers + source files for symbolicated stack traces.
-keepattributes SourceFile,LineNumberTable
-keep public class * extends java.lang.Exception

# --- RevenueCat (purchases_flutter) ---------------------------------------
# RC parses JSON via reflection on internal model classes.
-keep class com.revenuecat.purchases.** { *; }
-dontwarn com.revenuecat.purchases.**

# --- image_cropper / UCrop ------------------------------------------------
-keep class com.yalantis.ucrop.** { *; }
-dontwarn com.yalantis.ucrop.**

# --- Kotlin coroutines / metadata -----------------------------------------
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault
-dontwarn kotlinx.coroutines.**

# --- Generic safety nets for common Flutter plugin patterns ---------------
# Keep parameterized Parcelable.Creator fields (firebase, several plugins).
-keepclassmembers class * implements android.os.Parcelable {
    public static final ** CREATOR;
}
