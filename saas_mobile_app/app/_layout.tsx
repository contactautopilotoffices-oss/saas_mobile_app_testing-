// @ts-nocheck
import React, { useEffect, Component, ReactNode, useState, useCallback, useRef } from 'react';
import { initSentry, Sentry } from '@/lib/sentry';
import { Stack, usePathname, useSegments } from 'expo-router';
import { startAnalytics, trackScreen } from '@/lib/analytics';
import { StatusBar } from 'expo-status-bar';
import * as Font from 'expo-font';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { AuthProvider, ThemeProvider, useTheme } from '@/context';
import { View, Text, StyleSheet, AppState, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePushNotifications } from '@/hooks/usePushNotifications';
import NotificationBanner from '@/components/notifications/NotificationBanner';
import { PersistGate } from '@/components/PersistGate';
import { perfMark, startHeapLog } from '@/lib/perf';
import { markStartupDone, useHomeReady, onSplashRequest, onSignInLoaderRequest, type SignInLoaderInfo } from '@/lib/startup';
import { isOpsHomeRole, isPropertyAdminHome } from '@/hooks/useOpsDashboard';
perfMark('layout module loaded');
import { focusManager, onlineManager } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { AppToast } from '@/components/ui/AppToast';
import NetworkPill from '@/components/shared/NetworkPill';
import { AppDialogHost, installAppDialog } from '@/components/ui/AppDialog';
import { SuccessHost, markMotionReady } from '@/components/ops/Motion';
import { preloadSounds } from '@/lib/sounds';
import LiveTicketsHost from '@/components/liveTickets/LiveTicketsHost';

// Every Alert.alert in the app uses the app-styled dialog (audit 2026-11-20).
installAppDialog();
import { AnimatedSplash } from '@/components/splash/AnimatedSplash';
import { SignInLoader } from '@/components/splash/SignInLoader';
import { useAuth } from '@/hooks/useAuth';
import '@/utils/fontScaling';
import { showNetworkErrorToast } from '@/utils/networkToast';
import { useNetworkMonitor } from '@/hooks/useNetworkMonitor';
import { useOfflineMediaSync } from '@/hooks/useOfflineMediaSync';
import OfflineBanner from '@/components/ui/OfflineBanner';
import SessionExpiredModal from '@/components/ui/SessionExpiredModal';

// Initialize Sentry crash reporting before anything else
initSentry();

// Global error handler to catch silent crashes and network glitches
if (typeof window !== 'undefined') {
  const originalOnError = window.onerror;
  window.onerror = (msg, src, line, col, err) => {
    console.log('[GLOBAL ERROR]', msg, 'at', src, 'line:', line, 'col:', col, err?.stack);
    const msgStr = String(msg || err?.message || '').toLowerCase();
    if (msgStr.includes('network') || msgStr.includes('failed to fetch') || msgStr.includes('timeout') || msgStr.includes('aborted')) {
      showNetworkErrorToast('Network connection is slow or unavailable.');
      return true; // Suppress crash for network glitches
    }
    if (originalOnError) return originalOnError(msg, src, line, col, err);
    return false;
  };
  const originalOnUnhandledRejection = window.onunhandledrejection;
  window.onunhandledrejection = (e: PromiseRejectionEvent) => {
    console.log('[UNHANDLED REJECTION]', e.reason);
    const reasonStr = String(e?.reason?.message || e?.reason || '').toLowerCase();
    if (reasonStr.includes('network') || reasonStr.includes('failed to fetch') || reasonStr.includes('timeout') || reasonStr.includes('aborted')) {
      showNetworkErrorToast('Network connection is slow or unavailable.');
      return undefined; // Suppress unhandled network promise rejection crash
    }
    if (originalOnUnhandledRejection) return originalOnUnhandledRejection.call(window, e);
    return undefined;
  };
}

// Keep splash screen visible while loading
SplashScreen.preventAutoHideAsync();

// Error boundary: network errors become a toast; anything else shows a friendly,
// themed "Something went wrong" screen with "Try again" (resets the boundary).
// The raw error/stack is logged (console + Sentry), never shown to the user.
class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode }, { hasError: boolean; error?: Error }> {
  constructor(props: { children: ReactNode; fallback?: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(error: Error) {
    const msg = String(error?.message || '').toLowerCase();
    if (msg.includes('network') || msg.includes('failed to fetch') || msg.includes('timeout') || msg.includes('aborted')) {
      showNetworkErrorToast('Network is slow or disconnected.');
      return { hasError: false };
    }
    return { hasError: true, error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ErrorBoundary] Caught:', error?.message, error?.stack, info?.componentStack);
    try {
      Sentry.captureException(error, { extra: { componentStack: info?.componentStack } });
    } catch {
      // reporting must never throw from the boundary
    }
  }
  reset = () => {
    this.setState({ hasError: false, error: undefined });
  };
  render() {
    if (this.state.hasError) {
      // The boundary sits outside the app's ThemeProvider, so give the fallback its own.
      return (
        <ThemeProvider>
          <ErrorFallback onRetry={this.reset} />
        </ThemeProvider>
      );
    }
    return this.props.children;
  }
}

function ErrorFallback({ onRetry }: { onRetry: () => void }) {
  const { colors, isDark } = useTheme();
  return (
    <View style={[styles.errorContainer, { backgroundColor: colors.background }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <View style={[styles.errorIcon, { backgroundColor: colors.error + '1F' }]}>
        <Ionicons name="alert-circle-outline" size={34} color={colors.error} />
      </View>
      <Text style={[styles.errorTitle, { color: colors.textPrimary }]}>Something went wrong</Text>
      <Text style={[styles.errorMsg, { color: colors.textSecondary }]}>
        The app hit an unexpected problem. Your data is safe — try again, and if it keeps
        happening, restart the app.
      </Text>
      <Pressable
        onPress={onRetry}
        accessibilityRole="button"
        accessibilityLabel="Try again"
        hitSlop={8}
        style={({ pressed }) => [styles.errorButton, { backgroundColor: colors.primaryFill, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={styles.errorButtonText}>Try again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  errorContainer: { flex: 1, padding: 24, justifyContent: 'center', alignItems: 'center' },
  errorIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  errorTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 20, marginBottom: 8, textAlign: 'center' },
  errorMsg: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 320, marginBottom: 24 },
  errorButton: { minHeight: 48, minWidth: 160, paddingHorizontal: 24, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  errorButtonText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});

function RootLayoutInner() {
  perfMark('root layout first render');
  const [appReady, setAppReady] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [splashAnimationComplete, setSplashAnimationComplete] = useState(false);

  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [fontError, setFontError] = useState<Error | null>(null);

  // Load custom fonts (Consistently on both Web and Native with try-catch safety)
  useEffect(() => {
    async function loadFonts() {
      try {
        await Promise.race([
          Font.loadAsync({
            'Poppins-Regular': require('../assets/fonts/Poppins-Regular.ttf'),
            'Poppins-Medium': require('../assets/fonts/Poppins-Medium.ttf'),
            'Poppins-SemiBold': require('../assets/fonts/Poppins-SemiBold.ttf'),
            'Poppins-Bold': require('../assets/fonts/Poppins-Bold.ttf'),
            // One static file per weight. The old single Urbanist.ttf was a variable font, so on Android
            // every name below drew at its default weight (400) and "Bold" text looked Regular.
            'Urbanist-Regular': require('../assets/fonts/Urbanist-Regular.ttf'),
            'Urbanist-Medium': require('../assets/fonts/Urbanist-Medium.ttf'),
            'Urbanist-SemiBold': require('../assets/fonts/Urbanist-SemiBold.ttf'),
            'Urbanist-Bold': require('../assets/fonts/Urbanist-Bold.ttf'),
            'PressStart2P': require('../assets/fonts/PressStart2P.ttf'),
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Font loading timed out after 3000ms')), 3000)
          ),
        ]);
        setFontsLoaded(true);
        perfMark('fonts loaded');
      } catch (err: any) {
        console.warn('[RootLayout] Font loading failed or timed out, using system fallback fonts:', err.message);
        setFontError(err);
        setFontsLoaded(true); // Proceed with system font fallbacks to prevent crash
      }
    }
    loadFonts();
  }, []);

  // Tell React Query when the connection drops / comes back, so failed screens refetch on reconnect
  // instead of staying on "couldn't load" until a manual pull-to-refresh.
  useEffect(() => {
    return onlineManager.setEventListener((setOnline) =>
      NetInfo.addEventListener((state) => {
        setOnline(state.isConnected !== false && state.isInternetReachable !== false);
      }),
    );
  }, []);

  // Wire up React Query focus manager to AppState changes
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      focusManager.setFocused(status === 'active');
    });
    return () => subscription.remove();
  }, []);

  // Mark app ready when fonts are loaded (or errored)
  useEffect(() => {
    if (fontsLoaded || fontError) {
      setAppReady(true);
    }
  }, [fontsLoaded, fontError]);

  // Track hydration completion from PersistGate
  const handleHydrationComplete = useCallback(() => {
    perfMark('cache restored');
    setIsHydrated(true);
  }, []);

  return (
    <ErrorBoundary>
      <PersistGate onReady={handleHydrationComplete}>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SafeAreaProvider>
            <ThemeProvider>
              <AuthProvider>
                <BottomSheetModalProvider>
                  <AppContent
                    appReady={appReady}
                    isHydrated={isHydrated}
                    splashAnimationComplete={splashAnimationComplete}
                    setSplashAnimationComplete={setSplashAnimationComplete}
                  />
                </BottomSheetModalProvider>
              </AuthProvider>
            </ThemeProvider>
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </PersistGate>
    </ErrorBoundary>
  );
}

export default Sentry.wrap(RootLayoutInner);

interface AppContentProps {
  appReady: boolean;
  isHydrated: boolean;
  splashAnimationComplete: boolean;
  setSplashAnimationComplete: (value: boolean) => void;
}

function AppContent({
  appReady,
  isHydrated,
  splashAnimationComplete,
  setSplashAnimationComplete,
}: AppContentProps) {
  // Register push notifications inside AuthProvider context
  usePushNotifications();
  // Register offline media sync for checklists
  useOfflineMediaSync();
  // Monitor real-time network connectivity changes with toast notifications
  useNetworkMonitor();

  const { isLoading: isAuthLoading, isMembershipLoading, membership } = useAuth();
  // StatusBar follows the IN-APP theme (ThemeContext), not the OS scheme.
  const { isDark } = useTheme();

  // Track whether the app has been backgrounded so we can skip the animated splash on resume
  const hasBeenInactive = useRef(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'background' || nextAppState === 'inactive') {
        hasBeenInactive.current = true;
      } else if (nextAppState === 'active' && hasBeenInactive.current) {
        // Warm resume from background: hide splash immediately instead of replaying it.
        markMotionReady();
        markStartupDone();
        setSplashAnimationComplete(true);
        SplashScreen.hideAsync().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [setSplashAnimationComplete]);

  // Handle animated splash completion - this is when we finally hide the animated splash
  const handleAnimatedSplashComplete = useCallback(() => {
    console.log('[RootLayout] Animated splash complete');
    perfMark('splash done');
    markMotionReady(); // count-ups animate only once the home is visible
    preloadSounds(); // submit tap / success chime ready with no first-play delay
    startAnalytics(); // usage events → our server (lib/analytics)
    markStartupDone(); // background jobs may start now (lib/startup)
    setSplashAnimationComplete(true);
  }, [setSplashAnimationComplete]);

  // Show animated splash while app is initializing and until animation finishes
  const showAnimatedSplash = !splashAnimationComplete;

  // Sign-in asks for the splash again (lib/startup requestSplash) so the user sees the brand, not a blank
  // screen, while access and the home's numbers load.
  useEffect(() => onSplashRequest(() => setSplashAnimationComplete(false)), [setSplashAnimationComplete]);

  // Email sign-in and OAuth show the sign-in loader instead (owner 2026-11-23: not the splash again).
  const [signInLoader, setSignInLoader] = useState<SignInLoaderInfo | null>(null);
  const hideSignInLoader = useCallback(() => setSignInLoader(null), []);

  // The splash also waits for the home's data (Ops home roles), at most HOME_WAIT_MS, so a slow network
  // shows the splash and then the skeletons — never an endless splash.
  const HOME_WAIT_MS = 4500;
  const homeReady = useHomeReady();
  // Homes that report their data (markHomeReady): the Ops / property-admin home and the MST home.
  const waitsForHome =
    !!membership &&
    (isOpsHomeRole(membership) || isPropertyAdminHome(membership) || (membership.properties ?? []).some((p: any) => String(p.role || '').toLowerCase() === 'mst'));
  const [homeWaitOver, setHomeWaitOver] = useState(false);
  // Reset the time limit in the same render as the loader opens; a limit left over from start-up would
  // otherwise count as "done" and close the loader at once.
  useEffect(
    () =>
      onSignInLoaderRequest((info) => {
        setHomeWaitOver(false);
        setSignInLoader(info);
      }),
    [],
  );
  useEffect(() => {
    if (!showAnimatedSplash) return;
    setHomeWaitOver(false);
    const t = setTimeout(() => setHomeWaitOver(true), HOME_WAIT_MS);
    return () => clearTimeout(t);
  }, [showAnimatedSplash]);
  const homeGate = !waitsForHome || homeReady || homeWaitOver;

  // Sign-in loader closing rules (2026-11-24: on a slow server a fixed time limit faded it back to the
  // login form mid-sign-in):
  //  - still on the login / OAuth callback screen: keep it (login cancels it on an error; 30 s safety);
  //  - arrived on a home that reports its data: close when the data is there, at most 6 s after arriving;
  //  - arrived anywhere else (property choice, approval wait, HR…): close at once.
  const pathname = usePathname() || '';
  const segments = useSegments() as string[];
  // Usage analytics: one screen_view per route change (route pattern, ids removed).
  const segKey = segments.join('/');
  useEffect(() => {
    trackScreen(pathname, segments);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segKey, pathname]);
  const onAuthScreen = pathname === '/login' || pathname.startsWith('/callback');
  const onHomeRoute = pathname.startsWith('/property/') || pathname.startsWith('/super-admin');
  const [loaderArrivalOver, setLoaderArrivalOver] = useState(false);
  const [loaderSafetyOver, setLoaderSafetyOver] = useState(false);
  useEffect(() => {
    if (!signInLoader) return;
    setLoaderSafetyOver(false);
    const t = setTimeout(() => setLoaderSafetyOver(true), 30_000);
    return () => clearTimeout(t);
  }, [signInLoader]);
  const arrived = !!signInLoader && !onAuthScreen;
  useEffect(() => {
    if (!arrived) return;
    setLoaderArrivalOver(false);
    const t = setTimeout(() => setLoaderArrivalOver(true), 6_000);
    return () => clearTimeout(t);
  }, [arrived]);
  const signInLoaderDone =
    loaderSafetyOver || (arrived && (!onHomeRoute || !waitsForHome || homeReady || loaderArrivalOver));

  // Splash stays until fonts, hydration, and auth/membership are all resolved
  // A cached membership is enough to start (AuthContext refreshes it in the background); waiting for the
  // server kept the splash up ~2.5 s longer on every start (start-up audit 2026-11-22).
  const startupComplete = appReady && isHydrated && !isAuthLoading && (!isMembershipLoading || !!membership) && homeGate;
  if (startupComplete) { perfMark('startup complete'); startHeapLog(); }
  else perfMark('startup waiting', `app=${appReady} hydrated=${isHydrated} auth=${!isAuthLoading} member=${!isMembershipLoading || !!membership}`);

  return (
    <>
      <OfflineBanner />
      <NotificationBanner />
      <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <SessionExpiredModal />
      {/* Themed toast host; on iOS it sits in a FullWindowOverlay above native modals.
          AppSheet mounts its own host on Android (modals are separate windows there). */}
      <AppToast overlay />
      <NetworkPill />
      <AppDialogHost />
      <SuccessHost />
      <LiveTicketsHost />

      {/* Premium Animated Splash - renders over the app until startup completes
          and the logo zoom-out animation finishes */}
      {showAnimatedSplash && (
        <AnimatedSplash
          startupComplete={startupComplete}
          onAnimationComplete={handleAnimatedSplashComplete}
        />
      )}
      {signInLoader && !showAnimatedSplash ? (
        <SignInLoader name={signInLoader.name} done={signInLoaderDone} onHidden={hideSignInLoader} />
      ) : null}
    </>
  );
}
