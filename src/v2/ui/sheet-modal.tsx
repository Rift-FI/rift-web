import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { ChevronLeft, X } from "lucide-react";
import { cn } from "@/lib/utils";

/*
 * Bottom-sheet modal over Home: the web twin of mobile's SheetModal
 * (src/ui/SheetModal.tsx). Send, Add funds, Withdraw and More open in it: Home
 * stays on screen behind a dimmed scrim, the sheet has a grabber, a title and a
 * close (✕), and the flow's steps advance IN PLACE inside it. Tapping the scrim,
 * ✕ or Escape closes it. On desktop (≥lg) it is a centred dialog instead.
 *
 * Deliberately NOT a Radix Dialog. The flows inside open their own portaled
 * layers (Picker, SideSheet review, KYC sheet) straight on <body>; Radix would
 * treat a click in any of them as "outside" and close the whole flow mid-payment,
 * and its focus trap would pull focus out of their inputs. So the trap here only
 * acts on Tab while focus is inside this panel, and Escape is ignored while any
 * other dialog is open on top.
 *
 * The entry animation leaves no transform behind (fill-mode none), so a
 * `position: fixed` overlay a flow renders inline (PaymentAccountSetup) still
 * covers the viewport instead of being trapped in the panel.
 *
 * z-[60]: above the mobile tab bar (z-50), below SideSheet (z-80), the success
 * and picker layers (z-90/95) and toasts.
 */

/** True inside a SheetModal: lets shared step chrome (FlowSection) render one step at a time. */
const InSheetContext = createContext(false);
export const useInSheet = () => useContext(InSheetContext);

/**
 * Set by the Home layout route: whether this sheet was opened from Home in this
 * session (so closing can step back in history instead of stacking a new /app).
 */
export const SheetOriginContext = createContext<{ fromHome: boolean }>({ fromHome: false });

/** Close a route sheet: history back when we came from Home, else land on Home. */
export function useCloseSheet() {
  const navigate = useNavigate();
  const { fromHome } = useContext(SheetOriginContext);
  return () => {
    if (fromHome) navigate(-1);
    else navigate("/app", { replace: true });
  };
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function SheetModal({
  title,
  onClose,
  right,
  children,
  testId,
  onBack,
}: {
  title: ReactNode;
  onClose: () => void;
  /** Back arrow left of the title (a focused step reached from a chooser). */
  onBack?: () => void;
  /** Extra header controls left of ✕ (e.g. the Send destination chip). */
  right?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Captured during the first render: an autoFocus input inside the sheet
  // takes focus during commit, before any effect could read the opener.
  const [returnTo] = useState(() => (typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null));

  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const p = panelRef.current;
      if (!p) return;
      // Another layer (picker, review sheet, KYC) is on top: it owns Escape.
      const others = Array.from(document.querySelectorAll('[role="dialog"]')).some((d) => d !== p);
      if (others) return;
      const t = e.target as Node | null;
      if (t && t !== document.body && !p.contains(t)) return;
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (returnTo && document.contains(returnTo)) returnTo.focus?.({ preventScroll: true });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus trap: cycle Tab inside the panel. React events bubble through
  // portals, so ignore keys whose DOM target is in another layer.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const panel = panelRef.current;
    if (!panel || !panel.contains(e.target as Node)) return;
    const nodes = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (nodes.length === 0) {
      e.preventDefault();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === panel)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <InSheetContext.Provider value={true}>
      <div className="fixed inset-0 z-[60] flex items-end justify-center pb-[var(--kb-inset,0px)] lg:items-center lg:p-6">
        {/* Dimmed scrim (Home shows through); tap to close. */}
        <div
          aria-hidden="true"
          data-testid="sheet-backdrop"
          onClick={onClose}
          className="rift-fade-in absolute inset-0"
          style={{ background: "rgba(19, 20, 23, 0.6)" }}
        />
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-testid={testId}
          onKeyDown={onKeyDown}
          className={cn(
            "animate-in fade-in slide-in-from-bottom-10 duration-300 ease-out relative flex w-full flex-col overflow-hidden bg-card text-ink outline-none shadow-modal",
            "max-h-[min(92dvh,calc(var(--vv-height,100dvh)-8px))] rounded-t-[28px] border-t border-hairline",
            "lg:max-h-[88dvh] lg:max-w-[560px] lg:rounded-[28px] lg:border"
          )}
        >
          <div className="flex-shrink-0 px-5 pb-2 pt-3">
            <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ink/25 lg:hidden" />
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex min-w-0 items-center gap-1">
                {onBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    aria-label="Back"
                    data-testid="sheet-back"
                    className="-ml-1.5 inline-flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-subtle hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid cursor-pointer"
                  >
                    <ChevronLeft className="h-6 w-6" aria-hidden="true" />
                  </button>
                )}
                <h1 id={titleId} className="min-w-0 truncate font-sans text-[20px] font-bold leading-[26px] tracking-[-0.02em] text-ink">
                  {title}
                </h1>
              </div>
              <div className="flex flex-shrink-0 items-center gap-2">
                {right}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  data-testid="sheet-close"
                  className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-full bg-surface-subtle text-ink-2 transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid cursor-pointer"
                >
                  <X className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2.5">{children}</div>
        </div>
      </div>
    </InSheetContext.Provider>,
    document.body
  );
}

/** One step inside a sheet: optional back chevron + plain title (mobile WizardShell). */
export function SheetStep({ title, onBack, children, testId }: { title?: ReactNode; onBack?: () => void; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="animate-in fade-in slide-in-from-right-2 duration-200">
      {title || onBack ? (
        <div className="mb-4 flex items-center gap-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              data-testid="step-back"
              className="-ml-1.5 inline-flex h-8 w-8 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-surface-subtle hover:text-ink cursor-pointer"
            >
              <ChevronLeft className="h-6 w-6" aria-hidden="true" />
            </button>
          )}
          {title ? <h2 className="min-w-0 font-sans text-[18px] font-bold leading-[24px] tracking-[-0.01em] text-ink">{title}</h2> : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

/** A tappable chooser row: aqua icon well, title + description, chevron (mobile Row). */
export function SheetRow({
  icon,
  title,
  description,
  onClick,
  selected,
  trailing,
  testId,
}: {
  icon: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  onClick: () => void;
  selected?: boolean;
  trailing?: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid={testId}
      aria-pressed={selected === undefined ? undefined : selected}
      className={cn(
        "flex w-full items-center gap-3.5 rounded-2xl p-3.5 text-left transition-colors cursor-pointer",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid",
        selected ? "border-2 border-accent-solid bg-teal-50" : "border border-hairline bg-surface-subtle hover:bg-surface"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl",
          selected ? "bg-accent-solid text-on-accent" : "bg-teal-50 text-accent-secondary"
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15.5px] font-bold leading-5 text-ink">{title}</span>
        {description ? <span className="block text-[13px] leading-[17px] text-ink-3">{description}</span> : null}
      </span>
      {trailing}
    </button>
  );
}
