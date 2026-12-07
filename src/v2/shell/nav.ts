import { CandlestickChart, Home, Inbox, Layers, Link2, ListOrdered, Settings, TrendingUp, type LucideIcon } from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  /** Paths (prefixes) that light this item up. */
  match: string[];
  exact?: boolean;
}

/**
 * PREMIA trading — invite-only. It is NOT in the base nav: access depends on a
 * redeemed invite, which is only known at runtime, so the shell splices this
 * in via {@link navItemsFor}. A user who has not redeemed sees no trace of it.
 */
export const PREMIA_NAV_ITEM: NavItem = {
  id: "markets",
  label: "Markets",
  to: "/app/markets",
  icon: CandlestickChart,
  match: ["/app/markets", "/app/portfolio"],
};

/**
 * Event markets — beta. Also not in the base nav: the account is a key
 * held on the device, so the tab appears only once the beta gate is open.
 *
 * It owns the word "Markets" because that is what it is to the person
 * using it. PREMIA, which got there first in the code, is renamed to its
 * own name in the rare case both are visible — see {@link navItemsFor}.
 */
export const EVENTS_NAV_ITEM: NavItem = {
  id: "events",
  label: "Markets",
  to: "/app/events",
  icon: TrendingUp,
  match: ["/app/events"],
};

/** Desktop sidebar. Money actions live on Home, not in the nav. */
export const NAV_ITEMS: NavItem[] = [
  { id: "home", label: "Home", to: "/app", icon: Home, match: ["/app", "/app/send", "/app/pay", "/app/withdraw", "/app/add-funds", "/app/request"], exact: true },
  { id: "activity", label: "Activity", to: "/app/payments", icon: ListOrdered, match: ["/app/payments"] },
  { id: "payment-links", label: "Payment links", to: "/app/payment-links", icon: Link2, match: ["/app/payment-links", "/app/merchant"] },
  { id: "approvals", label: "Approvals", to: "/app/approvals", icon: Inbox, match: ["/app/approvals"] },
  { id: "advanced", label: "Advanced", to: "/app/advanced", icon: Layers, match: ["/app/advanced", "/app/convert", "/app/walletconnect"] },
  { id: "settings", label: "Settings", to: "/app/settings", icon: Settings, match: ["/app/settings", "/app/profile"] },
];

/** Mobile tab bar. The two Markets tabs join the row only when unlocked. */
export const MOBILE_TABS = ["home", "activity", "advanced", "settings"];

/**
 * The nav for this user.
 *
 * `premia` is true only with the flag AND a redeemed invite; `events` only
 * with the beta gate open. Both land directly after Home, because both are
 * destinations people return to rather than tools they reach for once.
 */
export function navItemsFor(premia: boolean, events = false): NavItem[] {
  if (!premia && !events) return NAV_ITEMS;
  const out = [...NAV_ITEMS];
  const extras: NavItem[] = [];
  if (events) extras.push(EVENTS_NAV_ITEM);
  // Two items called "Markets" in one sidebar is a bug, not a coincidence.
  // Events keeps the generic word; PREMIA takes its own name.
  if (premia) extras.push(events ? { ...PREMIA_NAV_ITEM, label: "Premia" } : PREMIA_NAV_ITEM);
  out.splice(1, 0, ...extras);
  return out;
}

/** The mobile tabs for this user, in the same order as the sidebar. */
export function mobileTabsFor(premia: boolean, events = false): string[] {
  const out = [...MOBILE_TABS];
  const extras: string[] = [];
  if (events) extras.push("events");
  if (premia) extras.push("markets");
  // Five tabs fit; six do not. Activity is the one that also lives on Home,
  // so it is what gives way rather than something with no other door.
  if (extras.length === 2) out.splice(out.indexOf("activity"), 1);
  out.splice(1, 0, ...extras);
  return out;
}

const HOME_FLOWS = ["/app/send", "/app/pay", "/app/withdraw", "/app/add-funds", "/app/request"];

export function isActive(item: NavItem, pathname: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  if (item.id === "home") return path === "/app" || HOME_FLOWS.some((m) => path === m || path.startsWith(`${m}/`));
  if (item.exact) return path === item.to;
  return item.match.some((m) => path === m || path.startsWith(`${m}/`));
}
