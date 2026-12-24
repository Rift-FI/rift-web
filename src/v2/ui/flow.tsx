import { ReactNode, useEffect, useRef } from "react";
import { Check, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./index";
import { SheetStep, useInSheet } from "./sheet-modal";

export type SectionState = "done" | "active" | "upcoming";

/**
 * One numbered section of a checkout-style money flow. Completed sections
 * collapse to a one-line summary with an Edit button, the active section
 * shows its form, upcoming sections show only their title.
 */
export function FlowSection({
  step,
  total,
  title,
  description,
  state,
  summary,
  onEdit,
  children,
  testId,
  back,
}: {
  step: number;
  /** Total number of steps, for the mono `STEP n / N` micro-label. */
  total?: number;
  title: string;
  description?: ReactNode;
  state: SectionState;
  summary?: ReactNode;
  onEdit?: () => void;
  children?: ReactNode;
  testId?: string;
  /**
   * Inside a SheetModal only: the step's back arrow (mobile WizardShell).
   * Omit for the first step, or when the previous step is skipped.
   */
  back?: () => void;
}) {
  const inSheet = useInSheet();
  const ref = useRef<HTMLElement>(null);
  const first = useRef(true);
  // Bring the newly active section into view as the user moves through the
  // flow (not on first render, so the page opens at the top).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (state === "active") ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [state]);

  // In a sheet the flow shows ONE step at a time, like mobile: no numbered
  // accordion, no step counter, done and upcoming steps are not rendered.
  // Same section/aria-label/testid, so the flow's own logic is untouched.
  if (inSheet) {
    if (state !== "active") return null;
    return (
      <section ref={ref} aria-label={title} data-testid={testId} data-state={state}>
        <SheetStep title={title} onBack={back}>
          {description ? <p className="-mt-2.5 mb-4 text-[13.5px] leading-snug text-ink-3">{description}</p> : null}
          {children}
        </SheetStep>
      </section>
    );
  }

  return (
    <section
      ref={ref}
      aria-label={title}
      data-testid={testId}
      data-state={state}
      className={cn("rounded-3xl bg-card transition-colors", state === "active" ? "border-2 border-accent-solid" : "border border-hairline")}
    >
      <div className={cn("flex items-start justify-between gap-4 px-5 py-4", state === "active" && "border-b border-hairline")}>
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className={cn(
              "mt-px flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[12px] font-semibold tabular-numeric",
              state === "done" && "bg-accent-solid text-on-accent",
              state === "active" && "border border-accent-primary text-accent-primary",
              state === "upcoming" && "border border-hairline-strong text-ink-3"
            )}
          >
            {state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : step}
          </span>
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-bold uppercase leading-[14px] tracking-[0.08em] text-ink-3">
              {`Step ${step}${total ? ` / ${total}` : ""}`}
            </p>
            <h2 className={cn("mt-0.5 text-[15px] font-semibold", state === "upcoming" ? "text-ink-3" : "text-ink")}>{title}</h2>
            {state === "done" && summary ? (
              <div className="mt-0.5 truncate text-[13.5px] text-ink-2" data-testid={testId ? `${testId}-summary` : undefined}>
                {summary}
              </div>
            ) : null}
          </div>
        </div>
        {state === "done" && onEdit && (
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`Edit ${title.toLowerCase()}`}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            Edit
          </Button>
        )}
      </div>
      {state === "active" && <div className="p-5">{children}</div>}
    </section>
  );
}

/** Footer row for a section: optional back link + primary continue button. */
export function SectionActions({
  onBack,
  backLabel = "Back",
  children,
}: {
  onBack?: () => void;
  backLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="mt-5 flex flex-col-reverse gap-2 border-t border-hairline pt-4 sm:flex-row sm:items-center sm:justify-between">
      {onBack ? (
        <Button variant="ghost" onClick={onBack}>
          {backLabel}
        </Button>
      ) : (
        <span />
      )}
      <div className="flex flex-col gap-2 sm:flex-row">{children}</div>
    </div>
  );
}

/** Small selectable tile used for providers, countries, sources. */
export function OptionTile({
  selected,
  onClick,
  children,
  className,
  ...rest
}: {
  selected?: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
} & Record<string, unknown>) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer",
        selected ? "border-accent-primary bg-teal-50 ring-1 ring-accent-primary/30" : "border-hairline bg-card hover:border-hairline-strong hover:bg-surface-subtle",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
