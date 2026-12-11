import { useCallback } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { serverApi } from '@/lib/serverApi';
import { useAuth } from './useAuth';

export interface UserProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  user_photo_url: string | null;
  role: string | null;
  designation: string | null;
}

/** Query key for the signed-in user's profile row; invalidate after profile edits. */
export const userProfileQueryKey = (userId: string) => ['user-profile', userId] as const;

/**
 * Fetches the user's profile row from the `users` table.
 * Includes photo, name, phone, role.
 *
 * Cached under ['user-profile', userId] (persisted for cold start, 5 min stale).
 */
export function useUserProfile() {
  const { user } = useAuth();
  const userId = user?.id;

  const query = useServerQuery<UserProfile | null>(
    userProfileQueryKey(userId ?? ''),
    async () => {
      const { data, error } = await serverApi.query({
        table: 'users',
        action: 'select',
        // users has no role / designation columns (asking for them failed the whole query);
        // designation lives on employee_profiles.
        select: 'id, full_name, email, phone, user_photo_url',
        filters: [{ column: 'id', op: 'eq', value: userId }],
        maybeSingle: true,
      });

      if (error) {
        console.error('[useUserProfile] fetch error:', error);
        throw error instanceof Error ? error : new Error(String((error as any)?.message ?? error));
      }
      return (data as UserProfile) ?? null;
    },
    { enabled: !!userId, staleTime: 1000 * 60 * 5 }
  );

  const { refetch } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return {
    profile: userId ? query.data ?? null : null,
    isLoading: query.isLoading,
    refresh,
  };
}

/**
 * Get initials from a full name.
 */
export function getInitials(name: string | null | undefined): string {
  if (!name) return 'U';
  return name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}
