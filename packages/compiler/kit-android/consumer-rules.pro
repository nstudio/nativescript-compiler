# Material is compileOnly: present only in apps that use core's Material-drawn views.
-dontwarn com.google.android.material.**
# The kit's own classes are kept by the app's proguard-rules.pro (android.ts kitKeepRules), whole or narrowed.
# Core checks for Material by this name before drawing a TabView's navigation with it.
-keepnames class com.google.android.material.navigation.NavigationBarView
# Core reads theme attributes by name (Utils.android.resources.getPaletteColor).
-keep class androidx.appcompat.R$attr { public static <fields>; }
# Strip Kotlin compiler-inserted null-check Intrinsics in release builds: JS runtime checks throw JSException(JSTypeError) explicitly.
-assumenosideeffects class kotlin.jvm.internal.Intrinsics {
    public static void checkNotNullParameter(java.lang.Object, java.lang.String);
    public static void checkParameterIsNotNull(java.lang.Object, java.lang.String);
    public static void checkExpressionValueIsNotNull(java.lang.Object, java.lang.String);
    public static void checkNotNullExpressionValue(java.lang.Object, java.lang.String);
    public static void checkReturnedValueIsNotNull(java.lang.Object, java.lang.String);
    public static void checkFieldIsNotNull(java.lang.Object, java.lang.String);
}
