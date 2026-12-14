/**
 * One text size for everyone (owner 2026-12-14: "keep one font size, the user's mobile font size should not
 * affect the app"). The phone's Accessibility → Font size setting is ignored: every Text and TextInput renders
 * at its designed size, so the layouts always look as designed.
 *
 * How: React 19 ignores `defaultProps` on function components (an older version of this file relied on that
 * and did nothing). `react-native` exposes Text / TextInput through configurable getters and compiled imports
 * read `_reactNative.Text` at render time, so swapping the getter for a thin wrapper reaches every Text in the
 * app and in libraries. The wrapper forces allowFontScaling={false}.
 */
import React from 'react';

function fixed(Orig: any, name: string) {
  const Wrapped: any = (props: any) => React.createElement(Orig, { ...props, allowFontScaling: false, maxFontSizeMultiplier: 1 });
  // Keep statics libraries rely on (e.g. TextInput.State.currentlyFocusedInput()).
  for (const key of Object.getOwnPropertyNames(Orig)) {
    if (['length', 'name', 'prototype', 'caller', 'arguments'].includes(key)) continue;
    try {
      Object.defineProperty(Wrapped, key, Object.getOwnPropertyDescriptor(Orig, key)!);
    } catch {
      // read-only static: skip
    }
  }
  Wrapped.displayName = name;
  Wrapped.__fontFixed = true;
  return Wrapped;
}

export function configureGlobalFontScaling() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const RN = require('react-native');
    if (RN.Text?.__fontFixed) return;
    const T = fixed(RN.Text, 'Text');
    const TI = fixed(RN.TextInput, 'TextInput');
    Object.defineProperty(RN, 'Text', { configurable: true, enumerable: true, get: () => T });
    Object.defineProperty(RN, 'TextInput', { configurable: true, enumerable: true, get: () => TI });
  } catch (err) {
    console.warn('[FontScaling] could not fix font size:', err);
  }
}

// Run as soon as this module is imported (app/_layout imports it before any screen renders).
configureGlobalFontScaling();
