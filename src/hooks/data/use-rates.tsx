/**
 * Exchange rates, cached. The list barely moves and the endpoint is public,
 * so this is read once and shared by every screen that offers a currency.
 */
import { useQuery } from "@tanstack/react-query";
import { fetchRates } from "@/lib/rates";

export function useRates() {
  return useQuery({
    queryKey: ["rates"],
    queryFn: fetchRates,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

export default useRates;
