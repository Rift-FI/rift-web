/**
 * Payout / onramp countries (GET /v1/payouts/countries), with the rails and
 * mobile networks each supports. Falls back to a built-in list while the
 * endpoint isn't deployed.
 */
import { useQuery } from "@tanstack/react-query";
import { riftRequest } from "@/lib/nonCustodial";
import { normalise, FALLBACK_COUNTRIES, type PayoutCountry } from "./countries-data";

export * from "./countries-data";

export function useCountries() {
  const q = useQuery({
    queryKey: ["payout-countries"],
    queryFn: async (): Promise<PayoutCountry[]> => {
      const { data } = await riftRequest<any>("GET", "/v1/payouts/countries");
      const list = Array.isArray(data) ? data : data?.countries ?? data?.data ?? [];
      const out = (Array.isArray(list) ? list : []).map(normalise).filter(Boolean) as PayoutCountry[];
      if (!out.length) throw new Error("no countries");
      return out;
    },
    retry: false,
    staleTime: 10 * 60_000,
  });
  return { countries: q.data ?? (q.isError ? FALLBACK_COUNTRIES : []), isLoading: q.isLoading };
}

/** The payout row for a currency, if the country is offered. */
export function usePayoutCountry(currency?: string) {
  const { countries } = useCountries();
  return currency ? countries.find((c) => c.currency === currency) : undefined;
}

export type Rail = "mobile" | "bank" | "till" | "paybill";

export function supportsRail(c: PayoutCountry, rail: Rail) {
  return rail === "mobile" ? c.rails.mobile.length > 0 : c.rails[rail];
}
