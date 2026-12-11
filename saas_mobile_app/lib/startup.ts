/**
 * "The app is showing" signal (speed work 2026-11-23). Set once when the splash is gone (or on a warm
 * resume). Work that is not needed for the first screen — push registration, live-ticket sync, offline
 * photo upload, unread count — waits for it, so the JS thread spends start-up drawing the home.
 */
import { useEffect, useState } from 'react';

let done = false;
const listeners = new Set<() => void>();

export function markStartupDone() {
  if (done) return;
  done = true;
  for (const l of [...listeners]) l();
  listeners.clear();
}

export function isStartupDone() {
  return done;
}

/** Run `fn` once the app is showing, `delayMs` later. Returns a cancel function. */
export function afterStartup(fn: () => void, delayMs = 0): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let cancelled = false;
  const run = () => {
    if (cancelled) return;
    timer = setTimeout(() => !cancelled && fn(), delayMs);
  };
  if (done) run();
  else listeners.add(run);
  return () => {
    cancelled = true;
    listeners.delete(run);
    if (timer) clearTimeout(timer);
  };
}

/**
 * true once the app is showing (plus `delayMs`). A component mounted after start-up is ready at once —
 * the delay only spaces out work during start-up itself.
 */
export function useStartupDone(delayMs = 0): boolean {
  const [ready, setReady] = useState(done);
  useEffect(() => {
    if (ready) return;
    return afterStartup(() => setReady(true), delayMs);
  }, [ready, delayMs]);
  return ready;
}

/* ---------------------------------------------------------------- home data + splash replay */
// Owner 2026-11-23: "show the splash properly while the backend loads". The splash waits (up to a limit)
// until the home has numbers, at start-up and again right after signing in.

let homeReady = false;
const homeListeners = new Set<() => void>();
const splashListeners = new Set<() => void>();

/** The home screen has data to show (cached or fresh). */
export function markHomeReady() {
  if (homeReady) return;
  homeReady = true;
  for (const l of [...homeListeners]) l();
}

export function useHomeReady(): boolean {
  const [ready, setReady] = useState(homeReady);
  useEffect(() => {
    const l = () => setReady(homeReady);
    homeListeners.add(l);
    l();
    return () => {
      homeListeners.delete(l);
    };
  }, []);
  return ready;
}

/** Show the splash again (after signing in) until the next home has its data. */
export function requestSplash() {
  homeReady = false;
  for (const l of [...homeListeners]) l();
  for (const l of [...splashListeners]) l();
}

export function onSplashRequest(fn: () => void): () => void {
  splashListeners.add(fn);
  return () => {
    splashListeners.delete(fn);
  };
}

/* ---------------------------------------------------------------- sign-in loader */
// Owner 2026-11-23: after tapping Sign in, show a sign-in loader instead of replaying the brand splash.
// Same wait as the splash: until the next home has its data (markHomeReady), or the time limit.

export type SignInLoaderInfo = { name: string | null };
const signInListeners = new Set<(info: SignInLoaderInfo | null) => void>();

/** Show the sign-in loader (after signing in) until the next home has its data. */
export function requestSignInLoader(name?: string | null) {
  homeReady = false;
  for (const l of [...homeListeners]) l();
  const info = { name: name?.trim() ? name.trim() : null };
  for (const l of [...signInListeners]) l(info);
}

/** Sign-in failed after the loader opened: close it at once so the error on the login form shows. */
export function cancelSignInLoader() {
  for (const l of [...signInListeners]) l(null);
}

export function onSignInLoaderRequest(fn: (info: SignInLoaderInfo | null) => void): () => void {
  signInListeners.add(fn);
  return () => {
    signInListeners.delete(fn);
  };
}
