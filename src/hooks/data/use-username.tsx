/**
 * Handle hooks. Two rules shape these:
 *
 *  - Availability is debounced, because the claim screen checks as you type
 *    and the endpoint is rate limited.
 *  - A resolved handle is cached only briefly. It maps to an address money is
 *    about to be sent to, and the UI should re-read it rather than pay from a
 *    stale answer.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Availability, type ResolvedHandle, checkHandle, claimHandle, getMyHandle, handleShapeProblem, normalizeHandle, resolveHandle } from "@/lib/username";

/** The signed-in user's own handle, plus suggestions when they have none. */
export function useMyHandle() {
  return useQuery({
    queryKey: ["my-handle"],
    queryFn: getMyHandle,
    staleTime: 60_000,
  });
}

export function useClaimHandle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: claimHandle,
    onSuccess: (username) => {
      qc.setQueryData(["my-handle"], { username, suggestions: [] });
      qc.invalidateQueries({ queryKey: ["my-handle"] });
    },
  });
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * Live availability for the claim screen. A locally invalid shape is answered
 * without a request at all, so the common case costs nothing.
 */
export function useHandleAvailability(raw: string): {
  checking: boolean;
  result: Availability | null;
  error: Error | null;
} {
  const typed = normalizeHandle(raw);
  const debounced = useDebounced(typed, 350);
  const shape = handleShapeProblem(typed);
  const settled = debounced === typed;

  const q = useQuery({
    queryKey: ["handle-availability", debounced],
    queryFn: () => checkHandle(debounced),
    enabled: !!debounced && !handleShapeProblem(debounced),
    staleTime: 15_000,
    retry: false,
  });

  if (!typed) return { checking: false, result: null, error: null };
  if (shape) return { checking: false, result: { username: typed, available: false, reason: shape }, error: null };
  // Still waiting for the debounce to catch up, or for the request itself.
  if (!settled || q.isFetching) return { checking: true, result: null, error: null };
  // A failed check is NOT "unavailable". Swallowing it here is what left the
  // claim button disabled with a neutral hint when the request 401'd - no
  // answer, no error, nothing to act on. The caller surfaces it and lets the
  // claim go through: the server re-checks and owns the real rejection.
  if (q.error) return { checking: false, result: null, error: q.error as Error };
  return { checking: false, result: q.data ?? null, error: null };
}

/** Resolve a handle to pay. Debounced; `null` data means nobody payable. */
export function useResolvedHandle(raw: string): {
  looking: boolean;
  person: ResolvedHandle | null;
  notFound: boolean;
  error: Error | null;
} {
  const typed = normalizeHandle(raw);
  const debounced = useDebounced(typed, 350);
  const shape = handleShapeProblem(typed);
  const settled = debounced === typed;

  const q = useQuery({
    queryKey: ["resolve-handle", debounced],
    queryFn: () => resolveHandle(debounced),
    enabled: !!debounced && !handleShapeProblem(debounced),
    staleTime: 10_000,
    retry: false,
  });

  if (!typed || shape) return { looking: false, person: null, notFound: false, error: null };
  if (!settled || q.isFetching) return { looking: true, person: null, notFound: false, error: null };
  if (q.error) return { looking: false, person: null, notFound: false, error: q.error as Error };
  return { looking: false, person: q.data ?? null, notFound: q.data === null, error: null };
}
