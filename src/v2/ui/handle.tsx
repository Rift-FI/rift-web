/**
 * How a Rift person is drawn, everywhere: send, history, the public pay page.
 *
 * One component on purpose. A handle is an identity, and an identity that
 * renders differently per screen reads as a different person.
 */
import { Check, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { UserAvatar, parseConfig, type AvatarConfig } from "@/v2/ui/avatar";

const SIZE_PX = { sm: 32, md: 44, lg: 56 } as const;

/**
 * A Rift person's sticker pfp, everywhere they appear. Derived from the handle
 * so the same person is always the same character (a character that changes
 * between screens is worse than none — it suggests you are paying somebody
 * else). When the person has customised their avatar, pass their stored
 * `avatarConfig` (the "bg.skin.eyes.mouth.acc" string from handle resolution)
 * and that is rendered instead of the seed-derived default.
 */
export function HandleAvatar({
  username,
  displayName,
  size = "md",
  avatarConfig,
}: {
  username: string;
  displayName?: string | null;
  size?: "sm" | "md" | "lg";
  avatarConfig?: string | AvatarConfig | null;
}) {
  const config = typeof avatarConfig === "string" ? parseConfig(avatarConfig) : avatarConfig ?? null;
  return <UserAvatar seed={username} config={config} displayName={displayName ?? undefined} size={SIZE_PX[size]} />;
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
  avatarConfig,
  className,
  note,
}: {
  username: string;
  displayName?: string | null;
  avatarConfig?: string | AvatarConfig | null;
  className?: string;
  note?: string;
}) {
  return (
    <div className={cn("flex items-center gap-3 rounded-lg border border-hairline bg-surface-subtle p-3", className)}>
      <HandleAvatar username={username} displayName={displayName} avatarConfig={avatarConfig} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold text-ink">@{username}</p>
        {displayName ? <p className="truncate text-[13px] text-ink-3">{displayName}</p> : null}
        {note ? <p className="truncate text-[12.5px] text-ink-3">{note}</p> : null}
      </div>
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border-2 border-midnight bg-accent-solid text-on-accent">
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
