/**
 * The review step's backend quote: POST /v1/offramps/init runs when the
 * review opens, and its fee / total / payout are what the user sees and
 * approves. The passkey prompt only comes after, on the user's tap.
 *
 * Init is not free (a Paycrest corridor creates the provider order), so it
 * runs once per review visit, never on re-render, and an unexpired quote for
 * the same details is reused when the user steps back and returns.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { confirmOfframp, initOfframp, type OfframpFinalizeResponse, type OfframpInitParams, type OfframpInitResponse } from "@/lib/v3Offramp";
import { payoutInitProblem, quoteComplete, quoteFresh, type PayoutInitProblem } from "@/lib/payoutRules";

export interface OfframpInitState {
  status: "idle" | "loading" | "ready" | "error";
  init?: OfframpInitResponse;
  problem?: PayoutInitProblem;
  /** The previous quote expired and this one replaced it: ask for a fresh look. */
  refreshed?: boolean;
}

export function useOfframpInit(buildParams: () => OfframpInitParams | null, active: boolean) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<OfframpInitState>({ status: "idle" });
  const [approving, setApproving] = useState(false);
  const last = useRef<{ key: string; init: OfframpInitResponse } | null>(null);
  const params = useRef<OfframpInitParams | null>(null);
  const build = useRef(buildParams);
  build.current = buildParams;
  const seq = useRef(0);

  const run = useCallback(async (refreshed = false) => {
    const p = params.current;
    const id = ++seq.current;
    if (!p) {
      setState({ status: "error", problem: { kind: "other", message: "We couldn't price this payout just now. Try again." } });
      return;
    }
    setState({ status: "loading" });
    try {
      const init = await initOfframp(p);
      if (id !== seq.current) return;
      if (!quoteComplete(init)) {
        setState({ status: "error", problem: { kind: "other", message: "We couldn't get a full quote for this payout. Try again." } });
        return;
      }
      last.current = { key: JSON.stringify(p), init };
      setState({ status: "ready", init, refreshed });
    } catch (err) {
      if (id !== seq.current) return;
      setState({ status: "error", problem: payoutInitProblem(err) });
    }
  }, []);

  // Rising edge of `active`: freeze the details once, then quote them. The
  // params are not recomputed while the review is open, so a quote arriving
  // (which changes what the screen shows) can never trigger another init.
  useEffect(() => {
    if (!active) {
      seq.current++;
      params.current = null;
      setState({ status: "idle" });
      return;
    }
    const p = build.current();
    params.current = p;
    if (!p) {
      void run();
      return;
    }
    const prev = last.current;
    if (prev && prev.key === JSON.stringify(p) && quoteFresh(prev.init.expiresAtMs)) {
      setState({ status: "ready", init: prev.init });
      return;
    }
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  /**
   * Passkey + finalize for the quote on screen. Returns null (and shows a
   * fresh quote) when the shown one is about to expire, so the user always
   * approves numbers they have seen.
   */
  const approve = useCallback(async (): Promise<OfframpFinalizeResponse | null> => {
    const init = state.init;
    if (state.status !== "ready" || !init) return null;
    if (!quoteFresh(init.expiresAtMs)) {
      await run(true);
      return null;
    }
    setApproving(true);
    try {
      const res = await confirmOfframp(init);
      // This ticket is spent: never reuse it.
      last.current = null;
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["base-usdc-balance"] });
        queryClient.invalidateQueries({ queryKey: ["sailr-balances"] });
        queryClient.invalidateQueries({ queryKey: ["chains-balances"] });
        queryClient.invalidateQueries({ queryKey: ["aggregate-balance"] });
      }, 3000);
      return res;
    } catch (err) {
      // The backend dropped this ticket (expired / not found): quote again.
      // Any other failure keeps the same ticket, which the backend will not
      // submit twice, rather than creating a second order.
      const status = (err as { status?: number } | null)?.status;
      if (status === 410 || status === 404) {
        last.current = null;
        void run(true);
      }
      throw err;
    } finally {
      setApproving(false);
    }
  }, [state, run, queryClient]);

  const retry = useCallback(() => {
    // Details may have become available (rates loaded) since the review opened.
    if (!params.current) params.current = build.current();
    void run(false);
  }, [run]);

  return { ...state, approving, approve, retry };
}
