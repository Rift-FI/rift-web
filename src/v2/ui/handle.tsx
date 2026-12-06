/**
 * How a Rift person is drawn, everywhere: send, history, the public pay page.
 *
 * One component on purpose. A handle is an identity, and an identity that
 * renders differently per screen reads as a different person.
 */
import { Check, User } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Deterministic colour from the handle, so the same person is always the same
 * colour. Not random: a colour that changes between screens is worse than no
 * colour, because it quietly suggests you are paying somebody else.
 */
const TONES = [
  "bg-teal-100 text-teal-800",
  "bg-amber-100 text-amber-800",
  "bg-sky-100 text-sky-800",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
  "bg-emerald-100 text-emerald-800",
];
function toneFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 1021;
  return TONES[h % TONES.length];
}

const initials = (displayName: string | null | undefined, username: string): string => {
  const name = (displayName || "").trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "")).toUpperCase();
  }
  return username.slice(0, 2).toUpperCase();
};

export function HandleAvatar({
  username,
  displayName,
  size = "md",
}: {
  username: string;
  displayName?: string | null;
  size?: "sm" | "md" | "lg";
}) {
  const dim = size === "sm" ? "h-8 w-8 text-[12px]" : size === "lg" ? "h-14 w-14 text-[18px]" : "h-11 w-11 text-[14px]";
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex flex-shrink-0 items-center justify-center rounded-full font-semibold", dim, toneFor(username))}
    >
      {initials(displayName, username)}
    </span>
  );
}

/**
 * The confirmation card shown once a handle resolves. This is the last thing
 * a sender reads before money moves, so the handle is the prominent line: a
 * display name is chosen by its owner and two people can share one, while the
 * handle is the unique thing they actually typed.
 */
export function HandleCard({
  username,
  displayName,
  className,
  note,
}: {
  username: string;
  displayName?: string | null;
  className?: string;
  note?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3 rounded-lg border border-hairline bg-surface-subtle p-3", className)}>
      <HandleAvatar username={username} displayName={displayName} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold text-ink">@{username}</p>
        {displayName ? <p className="truncate text-[13px] text-ink-3">{displayName}</p> : null}
        {note ? <p className="truncate text-[12.5px] text-ink-3">{note}</p> : null}
      </div>
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-800">
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
      <span className="sr-only">On Rift</span>
    </div>
  );
}

/** Inline "@name" used in dense lists such as activity rows. */
export function HandleInline({ username, className }: { username: string; className?: string }) {
  return <span className={cn("font-semibold text-ink", className)}>@{username}</span>;
}

/** Placeholder while a handle is being looked up or none is typed yet. */
export function HandleEmpty({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-dashed border-hairline-strong p-3">
      <span className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-surface-subtle text-ink-3">
        <User className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="text-[13.5px] text-ink-3">{text}</p>
    </div>
  );
}
