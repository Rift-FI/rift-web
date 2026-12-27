import { Home, Inbox, Layers, Link2, ListOrdered, MessagesSquare, Settings, TrendingUp, type LucideIcon } from "lucide-react";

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
 * Event markets, in beta. Not in the base nav: the account is a key held
 * on the device, so the tab appears only once the beta gate is open.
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
  { id: "arena", label: "Rift Chat", to: "/app/arena", icon: MessagesSquare, match: ["/app/arena"] },
  { id: "settings", label: "Settings", to: "/app/settings", icon: Settings, match: ["/app/settings", "/app/profile", "/app/support", "/app/dm"] },
];

/** Mobile tab bar. Markets joins the row only when unlocked. */
export const MOBILE_TABS = ["home", "activity", "advanced", "arena", "settings"];

/**
 * The nav for this user.
 *
 * `events` is true only with the beta gate open. It lands directly after
 * Home, because it is a destination people return to rather than a tool
 * they reach for once.
 */
export function navItemsFor(events = false): NavItem[] {
  if (!events) return NAV_ITEMS;
  const out = [...NAV_ITEMS];
  out.splice(1, 0, EVENTS_NAV_ITEM);
  return out;
}

/** The mobile tabs for this user, in the same order as the sidebar. */
export function mobileTabsFor(events = false): string[] {
  if (!events) return MOBILE_TABS;
  const out = [...MOBILE_TABS];
  out.splice(1, 0, "events");
  return out;
}

const HOME_FLOWS = ["/app/send", "/app/pay", "/app/withdraw", "/app/add-funds", "/app/request"];

export function isActive(item: NavItem, pathname: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  if (item.id === "home") return path === "/app" || HOME_FLOWS.some((m) => path === m || path.startsWith(`${m}/`));
  if (item.exact) return path === item.to;
  return item.match.some((m) => path === m || path.startsWith(`${m}/`));
}
