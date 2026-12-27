import { useQuery } from "@tanstack/react-query";
import { getApiBase } from "@/lib/apiBase";

export interface RailInstitution {
  name: string;
  /** What the payout recipient sends as `institution` / `bankCode`. */
  code: string;
}

/** Keep rows with both a name and a code, sorted by name. */
export function parseInstitutions(json: unknown): RailInstitution[] {
  const list = (json as { institutions?: unknown } | null)?.institutions;
  if (!Array.isArray(list)) return [];
  return list
    .filter((i): i is { name: unknown; code: unknown } => !!i && typeof i === "object")
    .map((i) => ({ name: String(i.name ?? "").trim(), code: String(i.code ?? "").trim() }))
    .filter((i) => i.name && i.code)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Banks for a payout currency (Ghana, Tanzania):
 * GET /v1/rails/{CUR}/institutions?type=bank. Public route, so no x-api-key
 * and no bearer: a key would switch the route's CORS to the project's
 * known_origins.
 */
async function fetchBanks(currency: string): Promise<RailInstitution[]> {
  const res = await fetch(`${getApiBase()}/v1/rails/${encodeURIComponent(currency)}/institutions?type=bank`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Couldn't load banks (${res.status})`);
  return parseInstitutions(await res.json());
}

export function useRailBanks(currency: string, enabled = true) {
  return useQuery({
    queryKey: ["rail-banks", currency],
    queryFn: () => fetchBanks(currency),
    enabled: enabled && !!currency,
    staleTime: 60 * 60 * 1000,
    retry: 2,
  });
}
