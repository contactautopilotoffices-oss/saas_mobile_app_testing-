// @ts-nocheck
import { useMutation, type UseMutationResult } from '@tanstack/react-query';

/**
 * React Query mutation wrapper with offline-first support.
 *
 * Usage:
 *   const mutation = useServerMutation(
 *     (newTicket) => createTicket(newTicket),
 *     {
 *       onSuccess: () => {
 *         queryClient.invalidateQueries({ queryKey: ['tickets', propertyId] });
 *       }
 *     }
 *   );
 */
export function useServerMutation<TData, TVariables = void>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options?: Omit<Parameters<typeof useMutation<TData, Error, TVariables, unknown>>[0], 'mutationFn'>
): UseMutationResult<TData, Error, TVariables, unknown> {
  return useMutation<TData, Error, TVariables, unknown>({
    mutationFn,
    // Never auto-replay a write: React Query cannot tell whether a failed attempt
    // reached the server, so a retry after a timeout can duplicate the write.
    // (serverApi already refreshes the token and retries once on a 401, which is
    // safe because a 401 is rejected before the handler runs.)
    retry: 0,
    networkMode: 'offlineFirst',
    ...options,
  });
}
