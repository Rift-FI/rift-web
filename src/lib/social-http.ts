/**
 * Shared HTTP helper for the social surfaces (Arena, Support DM).
 *
 * Mirrors mobile `src/lib/api.ts` (base URL + `/path`, no `/v1`) and the web's
 * authed-fetch convention (see lib/requests-api): a bearer token AND x-api-key,
 * because a legacy ES256 token falls through to the project-by-API-key branch
 * and 401s without the key. These are all authed endpoints, so they all send it.
 */
import { getApiBase } from "./apiBase";

function authHeaders(json: boolean): Record<string, string> {
  const token = localStorage.getItem("token");
  const apiKey = import.meta.env.VITE_SDK_API_KEY as string | undefined;
  return {
    Accept: "application/json",
    ...(json ? { "content-type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(apiKey ? { "x-api-key": apiKey } : {}),
  };
}

export async function socialApi<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const hasBody = body !== undefined;
  const res = await fetch(`${getApiBase()}${path}`, {
    method,
    headers: authHeaders(hasBody),
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}) as any);
    throw new Error(b?.message || (typeof b?.error === "string" ? b.error : "") || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
