# Iron Tide Android R8 / ProGuard rules
# Keep serialized models and reflection entry points; libraries ship their own consumer rules.

-keepattributes *Annotation*, InnerClasses, Signature
-keepclassmembers class com.johntyler.irontide.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.johntyler.irontide.engine.**$$serializer { *; }
-keep,includedescriptorclasses class com.johntyler.irontide.online.**$$serializer { *; }
-keep,includedescriptorclasses class com.johntyler.irontide.map.**$$serializer { *; }
-keepclasseswithmembers class com.johntyler.irontide.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# Keep FirebaseMessagingService subclass referenced from AndroidManifest.xml
-keep class com.johntyler.irontide.online.IronTideMessagingService { *; }
