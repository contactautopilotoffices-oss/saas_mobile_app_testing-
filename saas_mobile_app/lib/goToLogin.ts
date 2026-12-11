/**
 * One way to the sign-in screen (2026-11-24: after "Sign out" the login sheet slid up three times).
 *
 * Signing out used to fire three navigations: the drawer's sign-out handler, the sign-out sheet 800 ms later, and the
 * property layout / screens noticing there is no user. Each `router.replace('/login')` mounts a fresh login screen, so
 * its slide-up played once per call. Every sign-out path now goes through here: a second call while the login screen
 * is already showing, or within a short window of the last call, does nothing.
 */
import React, { useEffect } from 'react';
import { router } from 'expo-router';

let lastCallAt = 0;
let loginVisible = false;
const WINDOW_MS = 2500;

/** The login screen reports whether it is on screen, so redirects aimed at it can be skipped. */
export function setLoginScreenVisible(visible: boolean): void {
  loginVisible = visible;
}

export function goToLogin(): void {
  const now = Date.now();
  if (loginVisible || now - lastCallAt < WINDOW_MS) return;
  lastCallAt = now;
  router.replace('/login' as never);
}

/** Drop-in for `<Redirect href="/login" />` that goes through the same single path. */
export function LoginRedirect(): null {
  useEffect(() => {
    goToLogin();
  }, []);
  return null;
}

export default goToLogin;
// React is imported for the JSX-free component above to keep the hook rules clear in this file.
void React;
