import { useState, useEffect } from 'react';
import NetInfo, { NetInfoState, NetInfoStateType } from '@react-native-community/netinfo';
import { create } from 'zustand';

interface NetworkStoreState {
  isConnected: boolean;
  isInternetReachable: boolean | null;
  isOffline: boolean;
  type: NetInfoStateType;
  setNetworkState: (state: NetInfoState) => void;
}

export const useNetworkStore = create<NetworkStoreState>((set) => ({
  isConnected: true,
  isInternetReachable: true,
  isOffline: false,
  type: NetInfoStateType.other,
  setNetworkState: (state: NetInfoState) => {
    const isConn = state.isConnected ?? true;
    const isReachable = state.isInternetReachable;
    const isOff = isConn === false || isReachable === false;
    set({
      isConnected: isConn,
      isInternetReachable: isReachable,
      isOffline: isOff,
      type: state.type,
    });
  },
}));

// Initialize global listener
if (typeof NetInfo?.addEventListener === 'function') {
  NetInfo.addEventListener((state) => {
    useNetworkStore.getState().setNetworkState(state);
  });
}

/**
 * useNetworkStatus — reactive hook for network status
 */
export function useNetworkStatus() {
  const isConnected = useNetworkStore((s) => s.isConnected);
  const isInternetReachable = useNetworkStore((s) => s.isInternetReachable);
  const isOffline = useNetworkStore((s) => s.isOffline);
  const type = useNetworkStore((s) => s.type);

  return {
    isConnected,
    isInternetReachable,
    isOffline,
    type,
  };
}
