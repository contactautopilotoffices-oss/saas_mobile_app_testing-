const fs = require('fs');
const path = require('path');

// 1. Patch ExponentAV.js (Audio)
const exponentAVPath = path.resolve(__dirname, '../node_modules/expo-av/build/ExponentAV.js');
if (fs.existsSync(exponentAVPath)) {
  const content = `import { requireOptionalNativeModule } from 'expo-modules-core';

const nativeModule = requireOptionalNativeModule('ExponentAV');

const fallbackExponentAV = {
  addListener: () => {},
  removeListeners: () => {},
  getPermissionsAsync: async () => ({ status: 'granted', expires: 'never', granted: true, canAskAgain: true }),
  requestPermissionsAsync: async () => ({ status: 'granted', expires: 'never', granted: true, canAskAgain: true }),
  setAudioMode: async () => {},
  getStatusForSound: async () => ({ isLoaded: false }),
  loadForSound: async () => ({ isLoaded: false }),
  unloadForSound: async () => {},
  replaySoundStatus: async () => {},
  getStatusForRecording: async () => ({ canRecord: false, isRecording: false, durationMillis: 0 }),
  prepareAudioRecorder: async () => ({ canRecord: false }),
  startAudioRecording: async () => {},
  pauseAudioRecording: async () => {},
  stopAudioRecording: async () => ({ canRecord: false, isRecording: false, durationMillis: 0 }),
  getAudioRecordingStatus: async () => ({ canRecord: false, isRecording: false, durationMillis: 0 }),
};

export default nativeModule || fallbackExponentAV;
`;
  fs.writeFileSync(exponentAVPath, content, 'utf8');
  console.log('[patch-expo-av] Successfully patched ExponentAV.js.');
}

// 2. Patch ExpoVideoManager.js (Video Native Module)
const videoManagerPath = path.resolve(__dirname, '../node_modules/expo-av/build/ExpoVideoManager.js');
if (fs.existsSync(videoManagerPath)) {
  const videoManagerContent = `import { requireOptionalNativeModule } from 'expo-modules-core';

const nativeModule = requireOptionalNativeModule('ExpoVideoView');

const fallbackExpoVideoManager = {
  ScaleNone: 'none',
  ScaleToFill: 'fill',
  ScaleAspectFit: 'contain',
  ScaleAspectFill: 'cover',
  setFullscreen: async () => {},
};

export default nativeModule || fallbackExpoVideoManager;
`;
  fs.writeFileSync(videoManagerPath, videoManagerContent, 'utf8');
  console.log('[patch-expo-av] Successfully patched ExpoVideoManager.js.');
}

// 3. Patch ExponentVideo.js (Video Native View Manager)
const videoViewPath = path.resolve(__dirname, '../node_modules/expo-av/build/ExponentVideo.js');
if (fs.existsSync(videoViewPath)) {
  const videoViewContent = `import React from 'react';
import { View } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';

let NativeView = null;
try {
  NativeView = requireNativeViewManager('ExpoVideoView');
} catch (e) {
  NativeView = React.forwardRef((props, ref) => React.createElement(View, { ...props, ref }));
}

export default NativeView || React.forwardRef((props, ref) => React.createElement(View, { ...props, ref }));
`;
  fs.writeFileSync(videoViewPath, videoViewContent, 'utf8');
  console.log('[patch-expo-av] Successfully patched ExponentVideo.js.');
}
