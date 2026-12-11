import { useEffect } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { offlineMediaQueue } from '@/utils/offlineMediaQueue';
import { afterStartup } from '@/lib/startup';

export function useOfflineMediaSync() {
  useEffect(() => {
    // First pass once the app is showing (+3 s), not during start-up (speed work 2026-11-23).
    const cancelFirst = afterStartup(() => offlineMediaQueue.processQueue().catch(console.error), 3000);

    // Listen for network state changes
    const unsubscribe = NetInfo.addEventListener(state => {
      if (state.isConnected && state.isInternetReachable !== false) {
        offlineMediaQueue.processQueue().catch(console.error);
      }
    });

    // Poll every 30 seconds just in case
    const interval = setInterval(() => {
      offlineMediaQueue.processQueue().catch(console.error);
    }, 30000);

    return () => {
      cancelFirst();
      unsubscribe();
      clearInterval(interval);
    };
  }, []);
}
