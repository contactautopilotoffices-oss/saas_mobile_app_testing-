package com.autopilotoffices.fms.livecard

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

/**
 * Registers LiveCardModule ("LiveTicketCard"); added in MainApplication.
 * BaseReactPackage (not createNativeModules, deprecated under the new architecture in RN 0.88): a classic
 * module without a codegen spec, so isTurboModule = false and React Native loads it through its interop layer.
 */
class LiveCardPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
    if (name == LiveCardModule.NAME) LiveCardModule(reactContext) else null

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider = ReactModuleInfoProvider {
    mapOf(
      LiveCardModule.NAME to ReactModuleInfo(
        LiveCardModule.NAME,
        LiveCardModule::class.java.name,
        false, // canOverrideExistingModule
        false, // needsEagerInit
        false, // isCxxModule
        false, // isTurboModule
      ),
    )
  }
}
