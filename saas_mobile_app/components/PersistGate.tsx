// @ts-nocheck
/**
 * Persistence Gate
 *
 * PURPOSE:
 * - Block children rendering until React Query cache is restored from MMKV
 * - Prevents: Splash → Loading → Empty UI → Data → Full UI
 * - Ensures: Splash → Full UI (smooth, instant)
 *
 * Flow:
 * 1. App starts, splash visible
 * 2. Wait for React Query cache to restore from MMKV
 * 3. Splash hides via onReady callback
 * 4. Children render with data already available
 */
import { Pulse } from '@/components/ui/motion';
import { AutopilotLogo } from '@/components/ui/AutopilotLogo';
import React, { useEffect, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { perfMark } from '@/lib/perf';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import {
  queryClient,
  mmkvPersister,
  shouldPersistQuery,
  PERSIST_BUSTER,
  PERSIST_MAX_AGE_MS,
} from '@/utils/queryClient';

interface PersistGateProps {
  children: React.ReactNode;
  onReady?: () => void; // Called when cache is restored
}

export function PersistGate({ children, onReady }: PersistGateProps) {
  perfMark('cache restore started');
  const [isRestored, setIsRestored] = useState(false);

  useEffect(() => {
    if (isRestored) {
      console.log('[PersistGate] Cache restored - calling onReady');
      onReady?.();
    }
  }, [isRestored, onReady]);

  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={{
        persister: mmkvPersister,
        // A cache written by a different app version is discarded, not hydrated.
        buster: PERSIST_BUSTER,
        // Default is 24 h; a week keeps the instant cold start for users who do
        // not open the app daily. Individual entries still revalidate per staleTime.
        maxAge: PERSIST_MAX_AGE_MS,
        dehydrateOptions: {
          // Allowlist, not "everything that succeeded". See shouldPersistQuery:
          // persisting the whole cache meant a multi-MB JSON.stringify on the JS
          // thread on every flush, and a big blocking parse at boot.
          shouldDehydrateQuery: shouldPersistQuery,
        },
      }}
      onSuccess={() => setIsRestored(true)}
      // A corrupt/unreadable cache is removed by the persister; render anyway
      // instead of staying on the splash forever.
      onError={() => setIsRestored(true)}
    >
      {/* Wait for cache restoration before rendering children */}
      {isRestored ? children : null}
    </PersistQueryClientProvider>
  );
}

import SkeletonLoader from '@/components/dashboard/lovable/SkeletonLoader';



// ────────────────────────────────────────────────────────────────
// Loading Screen (if needed)
// ────────────────────────────────────────────────────────────────

export function PersistLoadingScreen() {
  // Owner 2026-12-14 (loading animations): the Autopilot logo breathing instead of a spinner and "Loading...".
  return (
    <View style={styles.loading} accessibilityLabel="Loading" accessibilityRole="progressbar">
      <Pulse>
        <AutopilotLogo size={120} variant="light" />
      </Pulse>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#0B2A30', // teal night, as the splash
  },
  loadingText: {
    marginTop: 16,
    color: '#8A8A8A',
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
});

export default PersistGate;