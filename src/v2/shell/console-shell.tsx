import { ReactNode, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import posthog from "posthog-js";
import { useQuery } from "@tanstack/react-query";
import { ArrowUp, Headphones, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { fetchDmUnread } from "@/lib/dm-api";
import { isAdminEmail } from "@/lib/social";
import rift from "@/lib/rift";
import { cn } from "@/lib/utils";
import useAnalytics from "@/hooks/use-analytics";
import useUser from "@/hooks/data/use-user";
import { useMyHandle } from "@/hooks/data/use-username";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import { usePendingApprovals } from "@/hooks/data/use-approvals";
import { handleSuspension } from "@/utils/api-suspension-handler";
import { useOnboardingDemo } from "@/contexts/OnboardingDemoContext";
import NotificationEmailSetup from "@/components/ui/notification-email-setup";
import HandlePrompt from "./handle-prompt";
import PasskeySetupGate from "@/components/passkey/passkey-setup-gate";
import PendingApprovalsBanner from "@/components/passkey/pending-approvals-banner";
import { DeviceGate } from "@/v2/pages/devices/approve-panel";
import { consumePostLoginRedirect } from "@/v2/pages/approvals/redirect";
import { useTheme, type ThemePreference } from "@/v2/lib/theme";
import { isActive, mobileTabsFor, navItemsFor, type NavItem } from "./nav";
import { marketsOpen } from "@/v2/lib/hyperliquid/flag";
import { clearStorageForSignOut } from "@/v2/lib/sign-out";

export function useSignOut() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  return () => {
    logEvent("SIGN_OUT", { reason: "manual_logout" });
    posthog.reset();
    clearStorageForSignOut();
    navigate("/auth");
  };
}

/** Avatar button + menu: theme, help, sign out. */
function AccountMenu({ placement = "down" }: { placement?: "down" | "up" }) {
  const { data: user } = useUser();
  const { data: myHandle } = useMyHandle();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const signOut = useSignOut();
  const { theme, setTheme } = useTheme();
  const name = user?.displayName || user?.display_name || user?.email || user?.phoneNumber || "Account";
  const sub = user?.email || user?.phoneNumber || "";
  // Stable identity seed for the generative avatar: handle first, then the
  // wallet address, then a constant so it still renders before either loads.
  const avatarSeed = myHandle?.username || user?.address || "rift";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const themes: { value: ThemePreference; label: string; icon: ReactNode }[] = [
    { value: "light", label: "Light", icon: <Sun className="h-3.5 w-3.5" /> },
    { value: "dark", label: "Dark", icon: <Moon className="h-3.5 w-3.5" /> },
    { value: "system", label: "Auto", icon: <Monitor className="h-3.5 w-3.5" /> },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        className="flex w-full items-center gap-2.5 rounded-full p-1 hover:bg-surface-subtle lg:rounded-md lg:px-2 lg:py-1.5 cursor-pointer"
      >
        <UserAvatar
          seed={avatarSeed}
          config={parseConfig((user as any)?.avatarConfig ?? (user as any)?.avatar_config)}
          displayName={name}
          size={32}
          animated
        />
        <span className="hidden min-w-0 truncate text-left text-[13.5px] font-medium text-ink lg:block">{name}</span>
      </button>
      {open && (
        <div
          role="menu"
          className={cn(
            "absolute z-[70] w-60 overflow-hidden rounded-xl bg-card shadow-lg ring-1 ring-hairline",
            placement === "up" ? "bottom-12 left-0" : "right-0 top-11"
          )}
        >
          <div className="px-4 py-3">
            <p className="truncate text-[14px] font-semibold text-ink">{name}</p>
            {sub && sub !== name && <p className="truncate text-[12.5px] text-ink-3">{sub}</p>}
          </div>
          <div className="px-3 pb-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-surface-subtle p-1" role="group" aria-label="Theme">
              {themes.map((t) => (
                <button
                  key={t.value}
                  type="button"
                  aria-pressed={theme === t.value}
                  onClick={() => setTheme(t.value)}
                  className={cn(
                    "flex h-8 items-center justify-center gap-1 rounded-md text-[12px] font-medium cursor-pointer",
                    theme === t.value ? "bg-card text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                  )}
                >
                  {t.icon}
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="border-t border-hairline p-1">
            <Link
              to={supportPath(user?.email)}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-left text-[13.5px] font-medium text-ink-2 hover:bg-surface-subtle hover:text-ink"
            >
              <Headphones className="h-4 w-4" aria-hidden="true" />
              Chat with the Rift team
            </Link>
            <button
              type="button"
              role="menuitem"
              onClick={signOut}
              className="flex h-9 w-full items-center gap-2.5 rounded-md px-3 text-left text-[13.5px] font-medium text-danger hover:bg-tint-danger cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** amschel lands in the inbox of all threads; everyone else in their own thread (as on mobile). */
const supportPath = (email?: string | null) => (isAdminEmail(email) ? "/app/dm/inbox" : "/app/support");

/**
 * Header support button — one tap to the amschel DM, with a red unread badge
 * (mobile ui/Shell.tsx SupportButton). The unread poll is best-effort (0 on error).
 */
function SupportButton() {
  const { data: user } = useUser();
  const { data: unread = 0 } = useQuery({ queryKey: ["dm", "unread"], queryFn: fetchDmUnread, refetchInterval: 20_000, staleTime: 8_000, enabled: !!user });
  return (
    <Link
      to={supportPath(user?.email)}
      data-testid="header-support"
      aria-label={unread > 0 ? `Chat with Rift support — ${unread} unread` : "Chat with Rift support"}
      className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-subtle hover:text-ink"
    >
      <Headphones className="h-[22px] w-[22px]" aria-hidden="true" />
      {unread > 0 && (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-canvas bg-[#FF3B30] px-1 text-[11px] font-extrabold leading-none text-white"
        >
          {unread > 9 ? "9+" : unread}
        </span>
      )}
    </Link>
  );
}

function Brand() {
  return (
    <Link to="/app" className="flex items-center gap-2.5 rounded-md" aria-label="Rift home">
      <img src="/rift-mark.png" alt="Rift" className="h-7 w-7 object-contain" />
      <span className="font-display text-[22px] font-extrabold leading-none tracking-[-0.03em] text-ink">Rift</span>
    </Link>
  );
}

/**
 * Event markets are in beta behind a runtime gate, so the tab is decided
 * per device rather than per account. Read through a helper so the
 * sidebar and the tab bar can never disagree about it.
 */
function eventsVisible(): boolean {
  return marketsOpen();
}

function Sidebar({ approvals }: { approvals: number }) {
  const { pathname } = useLocation();
  // Built per user rather than imported as a constant: the markets tab is
  // gated, and a locked account never has the item in the DOM at all.
  const navItems = navItemsFor(eventsVisible());
  return (
    <aside aria-label="Sidebar" className="hidden w-[232px] flex-shrink-0 flex-col border-r border-hairline bg-canvas lg:flex">
      <div className="flex h-16 items-center justify-between pl-6 pr-4">
        <Brand />
        <SupportButton />
      </div>
      <nav aria-label="Primary" className="mt-3 flex-1 space-y-1 px-3">
        {navItems.map((item) => {
          const active = isActive(item, pathname);
          const Icon = item.icon;
          return (
            <Link
              key={item.id}
              to={item.to}
              id={`nav-${item.id}`}
              data-testid={`nav-${item.id}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group relative flex h-11 items-center gap-3 rounded-xl px-3 text-[14.5px] transition-colors duration-150",
                active ? "bg-card font-semibold text-ink ring-1 ring-hairline" : "font-medium text-ink-3 hover:bg-card/60 hover:text-ink"
              )}
            >
              <Icon className={cn("h-[18px] w-[18px] flex-shrink-0", active && "text-accent-solid")} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" />
              <span className="flex-1">{item.label}</span>
              {item.id === "approvals" && approvals > 0 && (
                <span className="min-w-5 rounded-full bg-accent-solid px-1.5 text-center text-[11px] font-semibold leading-5 text-on-accent" aria-label={`${approvals} pending`}>
                  {approvals}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="px-3 pb-4">
        <AccountMenu placement="up" />
      </div>
    </aside>
  );
}

function MobileTabs() {
  const { pathname } = useLocation();
  const events = eventsVisible();
  const ids = mobileTabsFor(events);
  const tabs = navItemsFor(events).filter((n) => ids.includes(n.id));

  // Promote a center Send action by splitting the real tab set around it.
  // The item set, routes and matchers (nav.ts) are untouched — only the
  // layout changes: half the tabs sit left of the FAB, half to its right.
  // The grid's old column count scaled with tab count; the flex row keeps
  // doing that implicitly, so the markets gate's extra tab still fits.
  const mid = Math.ceil(tabs.length / 2);
  const left = tabs.slice(0, mid);
  const right = tabs.slice(mid);

  const renderTab = (item: NavItem) => {
    const active = isActive(item, pathname);
    const Icon = item.icon;
    return (
      <Link
        key={item.id}
        to={item.to}
        id={`tab-${item.id}`}
        data-testid={`tab-${item.id}`}
        aria-current={active ? "page" : undefined}
        className="relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 py-2"
      >
        <Icon
          className={cn("h-[22px] w-[22px] transition-colors", active ? "text-accent-solid" : "text-ink-3")}
          strokeWidth={active ? 2.3 : 1.8}
          aria-hidden="true"
        />
        <span className={cn("text-[10.5px] leading-none transition-colors", active ? "font-bold text-ink" : "font-medium text-ink-3")}>
          {item.label}
        </span>
      </Link>
    );
  };

  return (
    <nav
      aria-label="Primary"
      data-testid="mobile-tabs"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 bg-gradient-to-t from-canvas via-canvas/95 to-transparent pt-6 pb-[calc(env(safe-area-inset-bottom)+12px)] lg:hidden"
    >
      {/* Floating pill bar: card surface, 36px radius, inset from edges,
          1px hairline. Depth is the hairline (+ soft shadow on light only;
          --shadow-lg is none on midnight, per brand). */}
      <div className="pointer-events-auto mx-4 flex h-16 items-center gap-1 rounded-hero border border-hairline bg-card px-2 shadow-lg">
        {left.map(renderTab)}
        {/* Promoted Send action — not a nav item; an always-present 64px cyan
            FAB (dark icon, raised) linking to the existing /app/send
            route. The card-colored ring lets it read as punched through the
            bar while it rises into the content above. */}
        <Link
          to="/app/send"
          aria-label="Send"
          data-testid="mobile-send-fab"
          className="relative -top-4 mx-0.5 flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-full bg-accent-solid text-on-accent shadow-lg ring-4 ring-card transition-transform active:scale-95"
        >
          <ArrowUp className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
        </Link>
        {right.map(renderTab)}
      </div>
    </nav>
  );
}

/**
 * Signed-in app chrome: a quiet sidebar on desktop, a top bar + tab bar on
 * mobile, plus the security gates every signed-in screen needs.
 */
export default function ConsoleShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { logEvent } = useAnalytics();
  const { checkAndStartDemo, hasCompletedDemo } = useOnboardingDemo();
  const hasCheckedDemo = useRef(false);
  const { data: user } = useUser();
  const [showEmailSetup, setShowEmailSetup] = useState(false);
  const emailCheckDone = useRef(false);
  const { data: approvalsData } = usePendingApprovals();
  const approvals = approvalsData?.length ?? 0;
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const auth_token = localStorage.getItem("token");
    // Only the token gates access — the address is hydrated by userQuery.
    if (auth_token) {
      rift.setBearerToken(auth_token);
      logEvent("APP_LAUNCH");

      // Came from an /approve/:id link before logging in — go back there.
      const resume = consumePostLoginRedirect();
      if (resume) {
        navigate(resume, { replace: true });
        return;
      }

      verifyUserStatus();

      if (!hasCheckedDemo.current) {
        hasCheckedDemo.current = true;
        checkAndStartDemo();
      }
    } else {
      navigate("/auth");
    }
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

  // Users who signed up with phone / externalId need a notification email.
  useEffect(() => {
    if (user && !emailCheckDone.current) {
      emailCheckDone.current = true;
      const hasEmail = user.notificationEmail || user.notification_email || user.email;
      if (!hasEmail) setShowEmailSetup(true);
    }
  }, [user]);

  const verifyUserStatus = async () => {
    try {
      await rift.auth.getUser();
    } catch (error: any) {
      if (error?.response?.status === 403 || error?.status === 403) {
        const errorData = error?.response?.data || error?.data || {};
        if (errorData?.message === "Account suspended") handleSuspension();
      }
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-canvas text-ink" data-testid="console-shell">
      <Sidebar approvals={approvals} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="z-40 flex h-14 flex-shrink-0 items-center justify-between bg-canvas px-4 sm:px-6 lg:hidden">
          <Brand />
          <div className="flex items-center gap-2">
            <SupportButton />
            <AccountMenu />
          </div>
        </header>
        <PasskeySetupGate />
        <PendingApprovalsBanner />
        <DeviceGate />
        <main ref={scrollRef} id="main" className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0">
          {children}
        </main>
      </div>
      <MobileTabs />
      <NotificationEmailSetup isOpen={showEmailSetup} onComplete={() => setShowEmailSetup(false)} />
      {/*
        Last in the queue, deliberately. Three things can own a brand-new
        account's first screen and all three outrank a username:

          !!user          - showEmailSetup is only decided once the user loads,
                            so without this the prompt paints first and is then
                            unmounted under the email gate, losing the draft.
          !showEmailSetup - a notification email is a security requirement.
          hasCompletedDemo- checkAndStartDemo() fires 800ms after mount for any
                            account that has not finished the tour, and the
                            tour is a z-[9999] overlay with pointerEvents:auto.
                            It would dim this modal to 20% and swallow every
                            click, and a click aimed at its spotlight hole
                            would land on our backdrop and dismiss us instead.
      */}
      <HandlePrompt enabled={!!user && !showEmailSetup && hasCompletedDemo} />
    </div>
  );
}
