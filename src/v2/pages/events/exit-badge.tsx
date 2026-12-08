/**
 * "Can I get my money back out of this one?"
 *
 * The one thing the chance on a card never says. See liquidity.ts for
 * the measurement the threshold comes from.
 *
 * Shown as a warning, not as a rating. A market you can leave easily
 * gets no badge on a list, because a green tick on three cards in four
 * is decoration that teaches nobody anything -- it is only where a
 * person is about to commit, in the buy sheet, that the good case is
 * worth saying out loud too.
 */
import { useEffect, useRef, useState } from "react";
import { ArrowRightLeft, CalendarClock, Hourglass } from "lucide-react";
import { cn } from "@/lib/utils";
import { readExit, exitWords, type ExitRead } from "@/v2/lib/hyperliquid/liquidity";
import { useExit } from "@/v2/lib/hyperliquid/use-markets";

/**
 * True once the element has been scrolled into view, and true for good
 * afterwards: a label that un-fetches itself when a card scrolls off is
 * a label that flickers on the way back.
 */
export function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true);
      },
      // A screen of margin, so the label is there by the time the card is.
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return { ref, seen };
}

/** The read for one answer, or null while it is unknown. */
export function useExitRead(coin: string | undefined, enabled = true): ExitRead | null {
  const { data } = useExit(coin, enabled);
  return readExit(data);
}

/**
 * The glyphs follow the words. A padlock and a falling line said "this
 * is broken" and "this is losing", neither of which is the fact: the
 * fact is that two of these three states are about waiting. So both are
 * timekeeping glyphs, and the colour carries how long -- amber for a
 * market that wants patience, rose for one with no way out at all.
 */
const LOOK: Record<string, { fg: string; bg: string; Icon: typeof Hourglass }> = {
  none: { fg: "text-hue-rose", bg: "bg-hue-rose-tint", Icon: CalendarClock },
  hard: { fg: "text-hue-amber", bg: "bg-hue-amber-tint", Icon: Hourglass },
  easy: { fg: "text-hue-green", bg: "bg-hue-green-tint", Icon: ArrowRightLeft },
};

/**
 * The short form, for a row.
 *
 * `quiet` drops the easy case entirely, which is what a list wants.
 */
export function ExitBadge({
  read,
  quiet = false,
  className,
}: {
  read: ExitRead | null;
  quiet?: boolean;
  className?: string;
}) {
  if (!read) return null;
  if (quiet && read.how === "easy") return null;
  const look = LOOK[read.how];
  const { short } = exitWords(read);
  return (
    <span
      data-testid="exit-badge"
      data-exit={read.how}
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium",
        look.bg,
        look.fg,
        className,
      )}
    >
      <look.Icon className="h-3 w-3 flex-shrink-0" strokeWidth={2} aria-hidden="true" />
      {short}
    </span>
  );
}

/** The badge and its reason, for a screen with room to explain. */
export function ExitNote({ read, className }: { read: ExitRead | null; className?: string }) {
  if (!read) return null;
  const look = LOOK[read.how];
  const { short, long } = exitWords(read);
  return (
    <div
      data-testid="exit-note"
      data-exit={read.how}
      className={cn("flex items-start gap-2.5 rounded-lg px-3 py-2.5", look.bg, className)}
    >
      <look.Icon
        className={cn("mt-0.5 h-4 w-4 flex-shrink-0", look.fg)}
        strokeWidth={2}
        aria-hidden="true"
      />
      <p className="text-[12.5px] leading-relaxed text-ink-2">
        <span className={cn("font-semibold", look.fg)}>{short}.</span> {long}
      </p>
    </div>
  );
}
