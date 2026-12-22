/**
 * DM inbox — @amschel's view of every support thread (web port of mobile
 * `src/app/dm/inbox.tsx`). Every user who has DMed support, newest first, with
 * a preview and an unread count; a row opens that user's thread. Non-admins
 * have no inbox and are sent to their own support thread.
 */
import { Navigate, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import useUser from "@/hooks/data/use-user";
import { isAdminEmail } from "@/lib/social";
import { UserAvatar, parseConfig } from "@/v2/ui/avatar";
import { fetchDmInbox, type DmThreadSummary } from "@/lib/dm-api";
import { Tick } from "./parts";

function ago(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function DmInbox() {
  const { data: user } = useUser();
  const amAdmin = isAdminEmail(user?.email);

  const q = useQuery({
    queryKey: ["dm", "inbox"],
    queryFn: fetchDmInbox,
    refetchInterval: 5000,
    enabled: amAdmin,
    staleTime: 2000,
  });

  if (!amAdmin) return <Navigate to="/app/support" replace />;

  const threads = q.data ?? [];

  return (
    <div className="mx-auto w-full max-w-[680px] px-4 py-6 sm:px-6">
      <h1 className="mb-5 font-display text-[26px] font-extrabold tracking-[-0.02em] text-ink">Support inbox</h1>

      {q.isLoading && !q.data ? (
        <ul className="divide-y divide-hairline rounded-3xl border border-hairline bg-card" aria-label="Loading" role="status">
          {Array.from({ length: 5 }).map((_, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3.5">
              <div className="h-12 w-12 flex-shrink-0 animate-pulse rounded-full bg-surface-subtle [animation-duration:1.4s]" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-1/3 animate-pulse rounded bg-surface-subtle [animation-duration:1.4s]" />
                <div className="h-2.5 w-1/2 animate-pulse rounded bg-surface-subtle [animation-duration:1.4s]" />
              </div>
            </li>
          ))}
        </ul>
      ) : q.isError ? (
        <div className="rounded-3xl border border-hairline bg-card px-6 py-12 text-center">
          <p className="text-[14px] text-ink-3">
            Couldn{"’"}t load the inbox.{" "}
            <button type="button" onClick={() => q.refetch()} className="font-semibold text-accent-primary hover:underline cursor-pointer">
              Retry
            </button>
          </p>
        </div>
      ) : threads.length === 0 ? (
        <div className="flex flex-col items-center rounded-3xl border border-hairline bg-card px-6 py-16 text-center">
          <p className="font-display text-[20px] font-extrabold tracking-[-0.01em] text-ink">No messages yet</p>
          <p className="mt-1.5 text-[13.5px] text-ink-3">When someone DMs you, they{"’"}ll show up here.</p>
        </div>
      ) : (
        <ul className="divide-y divide-hairline overflow-hidden rounded-3xl border border-hairline bg-card">
          {threads.map((t) => (
            <InboxRow key={t.id} t={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

function InboxRow({ t }: { t: DmThreadSummary }) {
  const cfg = parseConfig(t.avatarConfig);
  return (
    <li>
      <Link
        to={`/app/dm/${t.id}`}
        aria-label={`Open conversation with @${t.username}`}
        className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-surface-subtle"
      >
        <UserAvatar seed={t.username} config={cfg} size={48} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-shrink truncate text-[15.5px] font-bold text-ink">@{t.username}</span>
            {t.verified ? <Tick size={13} /> : null}
            <span className="flex-1" />
            <span className="flex-shrink-0 text-[11.5px] text-ink-3">{ago(t.lastMessageAt)}</span>
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className={cn("min-w-0 flex-shrink truncate text-[13.5px]", t.unread > 0 ? "text-ink" : "text-ink-3")}>
              {t.preview || "—"}
            </span>
            {t.unread > 0 ? (
              <span className="inline-flex h-5 min-w-[20px] flex-shrink-0 items-center justify-center rounded-full bg-accent-solid px-1.5 text-[11px] font-bold text-on-accent">
                {t.unread > 99 ? "99+" : t.unread}
              </span>
            ) : null}
          </div>
        </div>
      </Link>
    </li>
  );
}
