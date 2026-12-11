import { create } from 'zustand';

interface SessionGuardState {
  isSessionExpired: boolean;
  expiredAt: number | null;
  /** The rejected request (dev builds show it on the pop-up). */
  detail: string | null;
  /** true from a deliberate sign-out until the next sign-in: 401s then are expected, not "expired". */
  signedOut: boolean;
  triggerSessionExpired: (detail?: string) => void;
  resetSessionExpired: () => void;
  markSignedOut: () => void;
  markSignedIn: () => void;
}

export const useSessionGuardStore = create<SessionGuardState>((set) => ({
  isSessionExpired: false,
  expiredAt: null,
  detail: null,
  signedOut: false,
  triggerSessionExpired: (detail?: string) =>
    set((state) => {
      // After "Sign out", requests still in flight come back 401; that is not an expired session
      // (2026-11-24: the login screen showed "Session Expired" right after a normal sign-out).
      if (state.signedOut) return state;
      // Prevent repeated triggers within 5 seconds
      if (state.isSessionExpired && state.expiredAt && Date.now() - state.expiredAt < 5000) {
        return state;
      }
      if (__DEV__) console.warn('[SessionGuard] 401 ->', detail);
      return { isSessionExpired: true, expiredAt: Date.now(), detail: detail ?? null };
    }),
  resetSessionExpired: () => set({ isSessionExpired: false, expiredAt: null }),
  markSignedOut: () => set({ signedOut: true, isSessionExpired: false, expiredAt: null }),
  markSignedIn: () => set({ signedOut: false, isSessionExpired: false, expiredAt: null }),
}));

export function useSessionGuard() {
  const isSessionExpired = useSessionGuardStore((s) => s.isSessionExpired);
  const triggerSessionExpired = useSessionGuardStore((s) => s.triggerSessionExpired);
  const resetSessionExpired = useSessionGuardStore((s) => s.resetSessionExpired);
  const detail = useSessionGuardStore((s) => s.detail);

  return {
    isSessionExpired,
    detail,
    triggerSessionExpired,
    resetSessionExpired,
  };
}
