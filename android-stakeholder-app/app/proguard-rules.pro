# kotlinx.serialization models used by Retrofit.
-keepattributes *Annotation*, InnerClasses, Signature, Exceptions
-keepclassmembers class kotlinx.serialization.** { *; }
-keep,includedescriptorclasses class com.afriserve.stakeholder.data.**$$serializer { *; }
-keepclassmembers class com.afriserve.stakeholder.data.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keep class com.afriserve.stakeholder.data.** { *; }
# Retrofit service interfaces are created by reflection.
-keep,allowobfuscation interface com.afriserve.stakeholder.data.CustomerApi
-keep,allowobfuscation,allowshrinking class kotlin.coroutines.Continuation
-keep,allowobfuscation,allowshrinking class retrofit2.Response
