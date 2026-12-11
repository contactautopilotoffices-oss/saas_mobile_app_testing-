import { perfMark } from '@/lib/perf';
import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import { AppState, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { mmkvAsyncStorage as AsyncStorage } from '@/utils/storage';
import { User, Session } from '@supabase/supabase-js';

import { createClient } from '@/utils/supabase/client';
import { serverApi } from '@/lib/serverApi';
import { UserMembership, PropertyInfo } from '@/types/membership';
import { clearToken } from '@/services/cassandra/cassandraAuthService';
import { queryClient } from '@/utils/queryClient';
import { prefetchCriticalOnLogin } from '@/services/prefetchService';
import { useDashboardStore } from '@/stores/dashboardStore';
import { fetchApprovalStatus } from '@/services/userService';
import { useSessionGuardStore } from '@/hooks/useSessionGuard';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Extended user type that includes common metadata fields. */
export type AuthUser = User & {
  name?: string;
  avatar?: string;
  full_name?: string;
};

export interface AuthContextType {
  user: AuthUser | null;
  session: Session | null;
  isLoading: boolean;
  membership: UserMembership | null;
  isMembershipLoading: boolean;
  // Auth actions
  signIn: (email: string, password: string) => Promise<{ data: { user: AuthUser | null; session: Session | null }; error: string | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ user: AuthUser | null; session: Session | null; error: string | null }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  // Cache helpers
  refreshMembership: () => Promise<void>;
  triggerPrefetch: (propertyId: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function enrichUser(u: User | null | undefined): AuthUser | null {
  if (!u) return null;
  const meta = u.user_metadata as Record<string, string> | undefined;
  return {
    ...u,
    name: meta?.full_name ?? meta?.name ?? undefined,
    avatar: meta?.avatar_url ?? undefined,
    full_name: meta?.full_name ?? undefined,
  };
}

// ---------------------------------------------------------------------------
// Membership cache (AsyncStorage-backed, 5-minute TTL)
// ---------------------------------------------------------------------------

const MEMBERSHIP_CACHE_PREFIX = '@autopilot_membership:';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours — mobile apps should cache aggressively

async function loadCachedMembership(
  userId: string,
  ignoreExpiry = true
): Promise<UserMembership | null> {
  try {
    const raw = await AsyncStorage.getItem(`${MEMBERSHIP_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const { data, timestamp } = JSON.parse(raw) as {
      data: UserMembership;
      timestamp: number;
    };
    // If within TTL or ignoring expiry for offline resilience, return data
    if (ignoreExpiry || (Date.now() - timestamp < CACHE_TTL_MS)) return data;
    return data || null;
  } catch {
    // Corrupt cache entry — treat as miss
  }
  return null;
}

async function persistMembershipCache(
  userId: string,
  data: UserMembership
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      `${MEMBERSHIP_CACHE_PREFIX}${userId}`,
      JSON.stringify({ data, timestamp: Date.now() })
    );
  } catch {
    // Storage error — non-fatal
  }
}

async function clearMembershipCache(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(`${MEMBERSHIP_CACHE_PREFIX}${userId}`);
  } catch {
    // Non-fatal
  }
}

/**
 * Minimum gap between two background membership re-validations for the same
 * user. Foregrounding the app and the hourly TOKEN_REFRESHED event both used to
 * trigger a full re-fetch (up to four queries) every time. Explicit callers
 * (sign-in, sign-up, refreshMembership) pass `force` and are never throttled.
 */
const MEMBERSHIP_REFRESH_MIN_INTERVAL_MS = 5 * 60 * 1000;

const ORG_ADMIN_ROLES = ['org_super_admin', 'org_admin', 'owner'];

/** Cheap structural equality for the small, JSON-shaped membership object. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** Fields of the auth user that UI actually depends on. */
function userSignature(u: AuthUser | null): string {
  if (!u) return '';
  try {
    return JSON.stringify([u.id, u.email, u.updated_at, u.user_metadata, u.app_metadata]);
  } catch {
    return `${u.id}:${u.updated_at}`;
  }
}

/** supabase-js default storage key: sb-<project ref>-auth-token. */
const SUPABASE_STORAGE_KEY = (() => {
  try {
    const host = new URL(process.env.EXPO_PUBLIC_SUPABASE_URL || '').hostname;
    const ref = host.split('.')[0];
    return ref ? `sb-${ref}-auth-token` : null;
  } catch {
    return null;
  }
})();

/**
 * Read the persisted session straight from storage, WITHOUT going through
 * supabase.auth.getSession(). getSession() awaits a network token refresh when
 * the stored access token has expired (most cold starts), which used to hold the
 * whole UI on the splash. The value read here is only used to paint the cached
 * UI optimistically; getSession() still runs right after and is authoritative —
 * on any failure the optimistic state is cleared again.
 */
async function readStoredSession(): Promise<Session | null> {
  if (!SUPABASE_STORAGE_KEY) return null;
  try {
    let raw: string | null = null;
    if (Platform.OS === 'web') {
      raw = typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(SUPABASE_STORAGE_KEY)
        : null;
    } else {
      raw = await AsyncStorage.getItem(SUPABASE_STORAGE_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const s = parsed?.currentSession ?? parsed; // tolerate the old wrapped shape
    if (s && typeof s.access_token === 'string' && typeof s.refresh_token === 'string' && s.user?.id) {
      return s as Session;
    }
  } catch {
    // Unreadable — fall back to the authoritative path.
  }
  return null;
}

function isInvalidRefreshTokenError(message: string | undefined): boolean {
  if (!message) return false;
  return message.includes('refresh_token_not_found') || message.includes('Invalid Refresh Token');
}

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [membership, setMembershipState] = useState<UserMembership | null>(null);
  const [isMembershipLoading, setIsMembershipLoading] = useState(false);

  // Mirrors of the state above, readable synchronously inside async callbacks.
  const userRef = useRef<AuthUser | null>(null);
  const membershipRef = useRef<{ userId: string; data: UserMembership } | null>(null);

  // Prevents duplicate parallel membership fetches within the same render pass
  const fetchingRef = useRef(false);
  // A FORCED fetch requested while one is in flight (e.g. refreshMembership right after approval)
  // is re-run once the current one settles instead of being dropped, so the caller sees fresh state.
  const queuedFetchRef = useRef<{ userId: string; force: boolean } | null>(null);
  const fetchMembershipRef = useRef<((userId: string, force?: boolean) => Promise<void>) | null>(null);
  // Last successful network membership fetch, for throttling background re-validation.
  const lastMembershipFetchRef = useRef<{ userId: string; at: number } | null>(null);

  const supabase = useMemo(() => createClient(), []);

  /**
   * Set the user, keeping the previous object when nothing UI-relevant changed.
   * TOKEN_REFRESHED hands us a brand-new user object every hour; replacing it
   * re-ran every effect keyed on `user` (including the property access check).
   */
  const setUser = useCallback((next: AuthUser | null) => {
    const prev = userRef.current;
    if (prev && next && userSignature(prev) === userSignature(next)) return;
    userRef.current = next;
    setUserState(next);
  }, []);

  /** Set membership, keeping object identity when the content is unchanged. */
  const setMembership = useCallback((userId: string | null, next: UserMembership | null) => {
    const prev = membershipRef.current;
    if (next === null || userId === null) {
      membershipRef.current = null;
      setMembershipState(null);
      return;
    }
    if (prev && prev.userId === userId && sameJson(prev.data, next)) return;
    membershipRef.current = { userId, data: next };
    setMembershipState(next);
  }, []);

  /** Keep dashboardStore's selected property inside the user's property list. */
  const reconcileSelectedProperty = useCallback((m: UserMembership) => {
    if (!m.properties || m.properties.length === 0) return;
    const currentPropId = useDashboardStore.getState().selectedPropertyId;
    const hasAccess = m.properties.some((p) => p.id === currentPropId);
    if (!hasAccess) {
      useDashboardStore.getState().setSelectedPropertyId(m.properties[0].id);
    }
  }, []);

  /**
   * Paint from the on-disk membership cache (no network). Only used when there
   * is no in-memory membership for this user yet.
   */
  const hydrateCachedMembership = useCallback(
    async (userId: string): Promise<UserMembership | null> => {
      const inMemory = membershipRef.current;
      if (inMemory && inMemory.userId === userId) return inMemory.data;
      const cached = await loadCachedMembership(userId);
      if (cached) {
        // Validate selected property immediately from cache to prevent 403s on stale data
        reconcileSelectedProperty(cached);
        setMembership(userId, cached);
      }
      return cached;
    },
    [reconcileSelectedProperty, setMembership]
  );

  // ---------------------------------------------------------------------------
  // fetchMembership — queries org + property memberships, caches result
  // ---------------------------------------------------------------------------
  const fetchMembership = useCallback(
    async (userId: string, force = false): Promise<void> => {
      // Throttle background re-validation (foreground, hourly token refresh).
      const last = lastMembershipFetchRef.current;
      if (
        !force &&
        last &&
        last.userId === userId &&
        Date.now() - last.at < MEMBERSHIP_REFRESH_MIN_INTERVAL_MS &&
        membershipRef.current?.userId === userId
      ) {
        return;
      }

      if (fetchingRef.current) {
        // A non-forced request is satisfied by the fetch already in flight; a
        // forced one is re-run once it settles so the caller gets fresh state.
        if (force) queuedFetchRef.current = { userId, force: true };
        return;
      }
      fetchingRef.current = true;

      // Fast path: paint from memory / disk without a loading state flash.
      const cached = await hydrateCachedMembership(userId);
      setIsMembershipLoading(!cached);

      const ORG_PROPS_SELECT = 'id, name, code, image_url';
      const fetchOrgProperties = (orgId: string) =>
        serverApi.query<any[]>({
          table: 'properties',
          action: 'select',
          select: ORG_PROPS_SELECT,
          filters: [{ op: 'eq', column: 'organization_id', value: orgId }],
        });

      // Speculative: if the cached membership says this user is an org admin, the
      // org's property list is fetched in the SAME wave as the membership rows
      // instead of after them. The result is only used if the fresh org membership
      // confirms the same org and an admin role; otherwise it is discarded and the
      // normal sequential path runs. The server scope check applies either way.
      const speculativeOrgId =
        cached?.org_id && cached.org_role && ORG_ADMIN_ROLES.includes(cached.org_role)
          ? cached.org_id
          : null;

      try {
        // Org membership and property memberships are independent lookups, so they
        // run concurrently. They used to be awaited one after the other, and the
        // splash screen is held until this whole chain resolves, so every
        // serialised hop here was added directly to cold-start time.
        const [
          { data: orgData, error: orgError },
          { data: propData, error: propError },
          approval,
          speculativeOrgProps,
        ] = await Promise.all([
          serverApi.query<any>({
            table: 'organization_memberships',
            action: 'select',
            select: `
              role,
              organization:organizations (
                id,
                name
              )
            `,
            filters: [
              { op: 'eq', column: 'user_id', value: userId },
              { op: 'or', expression: 'is_active.eq.true,is_active.is.null' },
            ],
            limit: 1,
            maybeSingle: true,
          }),
          serverApi.query<any[]>({
            table: 'property_memberships',
            action: 'select',
            // organization_id rides along on the join so a property-only user's org
            // no longer needs a second, sequential lookup.
            select: `
              role,
              property:properties (
                id,
                name,
                code,
                image_url,
                organization_id
              )
            `,
            filters: [
              { op: 'eq', column: 'user_id', value: userId },
              { op: 'or', expression: 'is_active.eq.true,is_active.is.null' },
            ],
          }),
          // Caller's own approval state (web AuthContext reads users.is_approved / approval_status).
          // A failed read must not fail the membership fetch; the cached state is kept instead.
          fetchApprovalStatus().catch(() => null),
          speculativeOrgId
            ? fetchOrgProperties(speculativeOrgId).catch(() => null)
            : Promise.resolve(null),
        ]);

        if (orgError) {
          console.error('[AuthContext] org membership fetch error:', orgError);
          // If it's a real network/server error, throw to use fallback cache
          throw new Error(`Failed to fetch org membership: ${orgError.message || 'Unknown error'}`);
        }

        // Safely extract org from join result — guard against null/undefined join
        const orgFromJoin = (orgData as any)?.organization;
        const fetchedOrgId = typeof orgFromJoin?.id === 'string' ? orgFromJoin.id : null;

        if (propError) {
          console.error('[AuthContext] property membership fetch error:', propError);
          // Throw to prevent caching an empty array during network failures
          throw new Error(`Failed to fetch properties: ${propError.message || 'Unknown error'}`);
        }

        let firstPropertyOrgId: string | null = null;
        let builtProperties: PropertyInfo[] = (propData ?? []).reduce<PropertyInfo[]>(
          (acc, p: any) => {
            const prop = p.property as any;
            if (!prop?.id) return acc;

            if (acc.length === 0 && typeof prop.organization_id === 'string') {
              firstPropertyOrgId = prop.organization_id;
            }
            acc.push({
              id: prop.id as string,
              name: (prop.name as string) ?? '',
              code: (prop.code as string) ?? '',
              role: (p.role as string) ?? 'tenant',
              image_url: (prop.image_url as string) ?? '',
            });
            return acc;
          },
          []
        );

        const fetchedOrgRole = (orgData as any)?.role;

        if (fetchedOrgId && fetchedOrgRole && ORG_ADMIN_ROLES.includes(fetchedOrgRole)) {
          const useSpeculative =
            speculativeOrgId === fetchedOrgId && speculativeOrgProps && !speculativeOrgProps.error;
          const { data: orgPropsData } = useSpeculative
            ? speculativeOrgProps!
            : await fetchOrgProperties(fetchedOrgId);

          if (orgPropsData) {
            const existingIds = new Set(builtProperties.map(p => p.id));
            const additionalProps = orgPropsData
              .filter(p => !existingIds.has(p.id))
              .map(p => ({
                id: p.id,
                name: p.name || '',
                code: p.code || '',
                role: fetchedOrgRole, // Inherit org role
                image_url: p.image_url || null,
              }));

            builtProperties = [...builtProperties, ...additionalProps];
          }
        }


        // PERMANENT FIX: Derive org_id from properties if no org membership exists.
        // This handles property-only users who lack an organization_memberships row.
        // The first property's organization_id now comes back on the membership join;
        // the extra lookup only runs if the join did not carry it.
        let resolvedOrgId = fetchedOrgId;
        if (!resolvedOrgId && builtProperties.length > 0) {
          resolvedOrgId = firstPropertyOrgId;
          if (!resolvedOrgId) {
            const firstPropId = builtProperties[0].id;
            const { data: propOrgData } = await serverApi.query<any>({
              table: 'properties',
              action: 'select',
              select: 'organization_id',
              filters: [{ op: 'eq', column: 'id', value: firstPropId }],
              single: true,
            });
            resolvedOrgId = (propOrgData as any)?.organization_id ?? null;
          }
        }

        const membershipData: UserMembership = {
          org_id: resolvedOrgId,
          org_name: orgFromJoin?.name ?? null,
          org_role: (orgData as any)?.role ?? null,
          properties: builtProperties,
          ...(approval
            ? {
                is_master_admin: approval.is_master_admin,
                is_approved: approval.is_approved,
                approval_status: approval.approval_status,
                rejection_reason: approval.rejection_reason,
                onboarding_completed: approval.onboarding_completed,
              }
            : cached
              ? {
                  is_master_admin: cached.is_master_admin,
                  is_approved: cached.is_approved,
                  approval_status: cached.approval_status,
                  rejection_reason: cached.rejection_reason,
                  onboarding_completed: cached.onboarding_completed,
                }
              : {}),
        };

        // A sign-out (or account switch) may have happened while the queries ran.
        if (userRef.current?.id !== userId) return;

        // Validate or initialize dashboardStore selectedPropertyId
        // This overrides any stale persisted propertyId from a previous session,
        // but preserves it if the user still has access.
        reconcileSelectedProperty(membershipData);

        // Always persisted (also refreshes the timestamp; refreshMembership may have
        // cleared the disk copy even when the content is unchanged).
        await persistMembershipCache(userId, membershipData);
        // Identity is kept when unchanged, so dependents do not re-run.
        setMembership(userId, membershipData);
        perfMark('membership from server');
        lastMembershipFetchRef.current = { userId, at: Date.now() };
      } catch (err) {
        console.error('[AuthContext] fetchMembership error:', err);
        // FALLBACK: if network fetch fails but we have stale cached data,
        // keep using it rather than leaving membership null.
        if (cached && userRef.current?.id === userId) {
          console.log('[AuthContext] Using stale cached membership as fallback');
          setMembership(userId, cached);
        }
      } finally {
        fetchingRef.current = false;
        setIsMembershipLoading(false);
        const queued = queuedFetchRef.current;
        queuedFetchRef.current = null;
        if (queued) {
          // Only for the still-signed-in user: a sign-out may have happened meanwhile.
          supabase.auth.getSession().then(({ data }) => {
            if (data.session?.user?.id === queued.userId) {
              fetchMembershipRef.current?.(queued.userId, queued.force);
            }
          }).catch(() => {});
        }
      }
    },
    [supabase, hydrateCachedMembership, reconcileSelectedProperty, setMembership]
  );
  fetchMembershipRef.current = fetchMembership;

  // ---------------------------------------------------------------------------
  // refreshMembership — clears cache and re-fetches
  // ---------------------------------------------------------------------------
  const refreshMembership = useCallback(async () => {
    if (user?.id) {
      await clearMembershipCache(user.id);
      await fetchMembership(user.id, true);
    }
  }, [user?.id, fetchMembership]);

  // ---------------------------------------------------------------------------
  // Foreground re-validation — critical security fix for 24h cache gap
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (nextAppState === 'active' && user?.id) {
        // Re-fetch membership in background (throttled to once per
        // MEMBERSHIP_REFRESH_MIN_INTERVAL_MS); if the user was removed,
        // this will clear membership and trigger UI logout gates.
        fetchMembership(user.id);
      }
    });
    return () => subscription.remove();
  }, [user?.id, fetchMembership]);

  // ---------------------------------------------------------------------------
  // Auth state initialisation + onAuthStateChange subscription
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    // True once the UI was painted from the stored session + cached membership.
    let optimistic = false;

    const clearAuthState = () => {
      setSession(null);
      setUser(null);
      setMembership(null, null);
    };

    const init = async () => {
      // 1. Optimistic paint: stored session + cached membership, no network.
      //    Only when BOTH exist; otherwise the original gate (wait for the
      //    authoritative session and a fresh membership) is kept.
      try {
        const stored = await readStoredSession();
        if (!cancelled && stored?.user?.id) {
          const cached = await loadCachedMembership(stored.user.id);
          if (!cancelled && cached) {
            optimistic = true;
            setSession(stored);
            setUser(enrichUser(stored.user));
            reconcileSelectedProperty(cached);
            setMembership(stored.user.id, cached);
            perfMark('membership from cache');
            setIsLoading(false);
          }
        }
      } catch {
        // Fall through to the authoritative path.
      }

      // 2. Authoritative session. supabase-js refreshes an expired token inside
      //    getSession(); that network wait no longer blocks the first paint when
      //    step 1 succeeded.
      let initialSession: Session | null = null;
      try {
        const { data, error } = await supabase.auth.getSession();
        if (cancelled) return;
        if (error) {
          console.error('[AuthContext] getSession error:', error.message);
          if (isInvalidRefreshTokenError(error.message)) {
            // The session was revoked on the server: sign out for real.
            supabase.auth.signOut().catch(() => {});
            clearAuthState();
          } else if (!optimistic) {
            // Nothing cached to show: signed-out UI, as before.
            clearAuthState();
          }
          // Low network 2026-11-24: a failed token refresh at start-up (no / flaky connection) signed the user out.
          // With a cached session the user stays signed in; supabase-js retries the refresh on the next request,
          // the same rule the background refresh below already follows.
          setIsLoading(false);
          return;
        }
        initialSession = data.session;
      } catch (err) {
        console.error('[AuthContext] getSession exception:', err);
        if (cancelled) return;
        // A network exception keeps a cached session (low network 2026-11-24; this used to clear exactly the
        // signed-in users). Without a cache there is nothing to clear.
        if (!optimistic) clearAuthState();
        setIsLoading(false);
        return;
      }

      if (!initialSession) {
        clearAuthState();
        setIsLoading(false);
        return;
      }

      setSession(initialSession);
      setUser(enrichUser(initialSession.user ?? null));
      setIsLoading(false);

      if (initialSession.user) {
        fetchMembership(initialSession.user.id);
      }

      // Token close to expiry: refresh in the background instead of blocking boot.
      // API calls refresh on demand anyway (getSupabaseToken), and supabase-js
      // de-duplicates concurrent refreshes.
      if (initialSession.expires_at && initialSession.expires_at * 1000 < Date.now() + 120000) {
        supabase.auth
          .refreshSession()
          .then(async ({ error: refreshErr }) => {
            if (!refreshErr) return;
            console.warn('[AuthContext] Refresh session warning:', refreshErr.message);
            // Only sign out if the refresh token is explicitly invalidated on the server;
            // a network error keeps the user signed in, as before.
            if (isInvalidRefreshTokenError(refreshErr.message)) {
              console.error('[AuthContext] Refresh token invalid, signing out:', refreshErr.message);
              await supabase.auth.signOut().catch(() => {});
              if (!cancelled) clearAuthState();
            }
          })
          .catch((e) => console.warn('[AuthContext] Session refresh network exception:', e));
      }
    };

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (__DEV__) console.log('[AuthContext] onAuthStateChange event:', event);
      if (nextSession) {
        setSession(nextSession);
        setUser(enrichUser(nextSession.user ?? null));
      }

      if (event === 'SIGNED_IN' && nextSession?.user) {
        useSessionGuardStore.getState().markSignedIn(); // also covers Google / Zoho sign-in
        fetchMembership(nextSession.user.id);
      } else if (event === 'TOKEN_REFRESHED' && nextSession?.user) {
        // Hourly. Throttled inside fetchMembership; a token refresh does not
        // change memberships, so this only re-validates if the last fetch is old.
        fetchMembership(nextSession.user.id);
      } else if (event === 'SIGNED_OUT') {
        clearAuthState();
        lastMembershipFetchRef.current = null;
        clearToken().catch(() => {});
      }

      // INITIAL_SESSION is handled by init() above.
      if (event !== 'INITIAL_SESSION') setIsLoading(false);
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [supabase, fetchMembership, setUser, setMembership, reconcileSelectedProperty]);

  // ---------------------------------------------------------------------------
  // Auth actions
  // ---------------------------------------------------------------------------

  /** Kick off background prefetch for dashboard/tickets after login */
  const triggerPrefetch = useCallback(async (propertyId: string) => {
    try {
      // Immediately warm critical caches (dashboard counts + ticket list)
      await prefetchCriticalOnLogin(propertyId);
    } catch (err) {
      console.warn('[AuthContext] prefetch error:', err);
    }
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        return { data: { user: null, session: null }, error: error.message };
      }

      const enrichedUser = enrichUser(data.session.user);
      useSessionGuardStore.getState().markSignedIn();
      setSession(data.session);
      setUser(enrichedUser);

      // fetchMembership sets selectedPropertyId in dashboardStore
      await fetchMembership(data.session.user.id, true);

      // Trigger prefetch once we have property context
      const propId = useDashboardStore.getState().selectedPropertyId;
      if (propId) {
        triggerPrefetch(propId);
      }

      return { data: { user: enrichedUser, session: data.session }, error: null };
    },
    [supabase, fetchMembership, triggerPrefetch]
  );

  const signUp = useCallback(
    async (email: string, password: string, fullName: string) => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });
      if (error) {
        return { user: null, session: null, error: error.message };
      }

      if (data.session) {
        const enrichedUser = enrichUser(data.session.user);
        setSession(data.session);
        setUser(enrichedUser);

        // ─── Create users profile row (mirrors web app auth callback) ───
        // This must exist before onboarding tries to .update() it.
        // Server takes id/email/full_name from the verified auth user (full_name is in signUp metadata).
        await serverApi.post('/api/auth/profile');

        await fetchMembership(data.session.user.id, true);
      }

      return {
        user: enrichUser(data.user ?? null),
        session: data.session,
        error: null,
      };
    },
    [supabase, fetchMembership]
  );

  const signOut = useCallback(async () => {
    // 0. A deliberate sign-out: 401s from requests still in flight must not show "Session Expired".
    useSessionGuardStore.getState().markSignedOut();
    // 1. Instantly unmount protected components to prevent refetches
    setUser(null);
    setSession(null);
    setMembership(null, null);

    // 2. Cancel in-flight queries
    queryClient.cancelQueries();

    // 3. Clear caches
    if (user?.id) {
      await clearMembershipCache(user.id);
    }
    useDashboardStore.getState().clearUIState();
    
    // Clear Super Admin store
    const { useSuperAdminStore } = require('@/stores/superAdminStore');
    useSuperAdminStore.getState().clearCache();

    queryClient.removeQueries(); // Completely purge cache rather than just clear()
    queryClient.clear();
    
    // Clear MMKV persisted query cache
    try {
      const { MMKV } = require('react-native-mmkv');
      const mmkvStorage = new MMKV({ id: 'react-query-cache' });
      mmkvStorage.delete('autopilot-react-query-cache');
    } catch (e) {}

    const { resetAnimatedNumber } = require('@/components/ui/AnimatedNumber');
    resetAnimatedNumber();

    await supabase.auth.signOut();
  }, [supabase, user?.id]);

  const resetPassword = useCallback(
    async (email: string) => {
      const resetUrl = Linking.createURL('/reset-password');
      const response = await serverApi.post<{ success: boolean; message: string }>('/api/users/reset-password', {
        email,
        redirectTo: resetUrl,
      });

      if (response.error) {
        throw new Error(response.error.message || 'Failed to send reset email');
      }
    },
    []
  );

  // ---------------------------------------------------------------------------
  // Context value (memoised to prevent unnecessary re-renders)
  // ---------------------------------------------------------------------------
  const value = useMemo<AuthContextType>(
    () => ({
      user,
      session,
      isLoading,
      membership,
      isMembershipLoading,
      signIn,
      signUp,
      signOut,
      resetPassword,
      refreshMembership,
      triggerPrefetch,
    }),
    [
      user,
      session,
      isLoading,
      membership,
      isMembershipLoading,
      signIn,
      signUp,
      signOut,
      resetPassword,
      refreshMembership,
      triggerPrefetch,
    ]
  );

  return (
    <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
  );
}
