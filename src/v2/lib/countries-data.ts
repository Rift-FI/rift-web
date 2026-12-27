/**
 * Payout-country rows: the type, the built-in fallback list and the
 * normaliser for GET /v1/payouts/countries. Pure (no React, no fetch) so the
 * rules can be unit-tested; the hook lives in ./countries.
 */
export interface PayoutCountry {
  country: string; // ISO alpha-2, e.g. "KE"
  currency: string; // KES
  name?: string;
  phoneCode: string; // +254
  rails: { mobile: string[]; bank: boolean; till: boolean; paybill: boolean };
  offrampActive: boolean;
  onrampActive: boolean;
  /** "paycrest" | "pretium"; derived from the currency when absent. */
  onrampProvider?: string;
  /** "paused" = temporarily unavailable (Rift is short on liquidity), back soon. */
  offrampStatus?: "available" | "paused" | "unsupported";
  onrampStatus?: "available" | "paused" | "unsupported";
  /** What the onramp can deliver (Tanzania: Base USDC only). */
  onrampAssets?: { token: string; chain: string }[];
  /** Who settles payouts here right now ("paycrest" | "pretium"). */
  payoutProvider?: string;
  /**
   * When present, ONLY these token + network pairs can fund a payout to this
   * country right now (live from the provider). Absent = no restriction.
   */
  offrampAssets?: { token: string; chain: string }[];
  /** Live payout limits, in local currency. */
  limits?: { min?: number; max?: number };
}

export const FALLBACK_COUNTRIES: PayoutCountry[] = [
  { country: "KE", currency: "KES", name: "Kenya", phoneCode: "+254", rails: { mobile: ["Safaricom", "Airtel"], bank: true, till: true, paybill: true }, offrampActive: true, onrampActive: false },
  { country: "NG", currency: "NGN", name: "Nigeria", phoneCode: "+234", rails: { mobile: [], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "UG", currency: "UGX", name: "Uganda", phoneCode: "+256", rails: { mobile: ["MTN", "Airtel"], bank: false, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "TZ", currency: "TZS", name: "Tanzania", phoneCode: "+255", rails: { mobile: ["Vodacom", "Airtel Money", "Halopesa", "Tigo Pesa"], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "GH", currency: "GHS", name: "Ghana", phoneCode: "+233", rails: { mobile: ["MTN", "AirtelTigo", "Telecel"], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "RW", currency: "RWF", name: "Rwanda", phoneCode: "+250", rails: { mobile: ["MTN", "Airtel Money"], bank: false, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "MW", currency: "MWK", name: "Malawi", phoneCode: "+265", rails: { mobile: ["TNM"], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false },
  { country: "BR", currency: "BRL", name: "Brazil", phoneCode: "+55", rails: { mobile: [], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false },
];

const NAMES: Record<string, string> = { KE: "Kenya", NG: "Nigeria", UG: "Uganda", TZ: "Tanzania", GH: "Ghana", CD: "DR Congo", MW: "Malawi", BR: "Brazil", ET: "Ethiopia", ZA: "South Africa", RW: "Rwanda" };

/** Not offered in the app at all (send, buy or KYC). */
export const REMOVED_COUNTRIES = new Set(["ZM", "ET", "CD", "ZA", "MA"]);
export const REMOVED_CURRENCIES = new Set(["ZMW", "ETB", "CDF", "ZAR", "MAD", "USD"]);

const posNum = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
};

function normaliseLimits(raw: any): PayoutCountry["limits"] | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const min = posNum(raw.min);
  const max = posNum(raw.max);
  if (min === undefined && max === undefined) return undefined;
  return { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
}

const normaliseAssets = (list: any) =>
  Array.isArray(list) && list.length
    ? list.filter((a: any) => a?.token && a?.chain).map((a: any) => ({ token: String(a.token).toUpperCase(), chain: String(a.chain).toUpperCase() }))
    : undefined;

export function normalise(raw: any): PayoutCountry | null {
  if (!raw?.currency) return null;
  if (REMOVED_CURRENCIES.has(String(raw.currency).toUpperCase())) return null;
  if (REMOVED_COUNTRIES.has(String(raw.country ?? raw.countryCode ?? "").toUpperCase())) return null;
  const country = String(raw.country ?? raw.countryCode ?? "").toUpperCase();
  const r = raw.rails ?? {};
  return {
    country,
    currency: String(raw.currency).toUpperCase(),
    name: raw.name ?? NAMES[country] ?? country,
    phoneCode: raw.phoneCode ?? "",
    rails: {
      mobile: Array.isArray(r.mobile) ? r.mobile.map(String) : [],
      bank: !!r.bank,
      till: !!r.till,
      paybill: !!r.paybill,
    },
    offrampActive: raw.offrampActive !== false,
    onrampActive: !!raw.onrampActive,
    onrampProvider: raw.onrampProvider ?? raw.onramp?.provider,
    ...(raw.offrampStatus ? { offrampStatus: raw.offrampStatus } : {}),
    ...(raw.onrampStatus ? { onrampStatus: raw.onrampStatus } : {}),
    ...(Array.isArray(raw.onrampAssets) && raw.onrampAssets.length ? { onrampAssets: raw.onrampAssets.map((a: any) => ({ token: String(a.token).toUpperCase(), chain: String(a.chain).toUpperCase() })) } : {}),
    ...(raw.payoutProvider ? { payoutProvider: String(raw.payoutProvider).toLowerCase() } : {}),
    ...(normaliseAssets(raw.offrampAssets)?.length ? { offrampAssets: normaliseAssets(raw.offrampAssets) } : {}),
    ...(normaliseLimits(raw.limits) ? { limits: normaliseLimits(raw.limits) } : {}),
  };
}
