# kotlinx.serialization models used by Retrofit.
-keepattributes *Annotation*, InnerClasses, Signature, Exceptions
-keepclassmembers class kotlinx.serialization.** { *; }
-keep,includedescriptorclasses class com.afriserve.customer.data.**$$serializer { *; }
-keepclassmembers class com.afriserve.customer.data.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class com.afriserve.customer.data.** { *; }
# Retrofit service interfaces are created by reflection.
-keep,allowobfuscation interface com.afriserve.customer.data.CustomerApi
-keep,allowobfuscation,allowshrinking class kotlin.coroutines.Continuation
-keep,allowobfuscation,allowshrinking class retrofit2.Response
