import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Check, Loader2, Store } from "lucide-react";
import { riftRequest } from "@/lib/nonCustodial";
import { POST_LOGIN_REDIRECT_KEY } from "@/v2/pages/approvals/redirect";
import { Button, INPUT_CLASS } from "@/v2/ui";

/**
 * /link-partner — approve a Partner dashboard device-link from inside the
 * signed-in wallet.
 *
 * The dashboard at riftfi.com/partners/dashboard has no login of its own; it
 * shows a QR + 9-digit code and polls. Its QR deep-links here
 * (wallet.riftfi.com/link-partner?code=XXXXXXXXX), so scanning it with a phone
 * opens this page with the code prefilled. We POST the code to
 * /v1/partners/link/approve as THIS user, which binds the partner and releases
 * the dashboard's scoped token. Standalone (no app chrome), like /approve/:id,
 * so it works straight from the QR; also reached from Settings → Partner program.
 */

/** Partner routes live on production only (like LP). Pinned so previews still work. */
const PARTNER_API = String(import.meta.env.VITE_PARTNER_API || "https://api.riftfi.com").replace(/\/$/, "");

/** Pull a 9-digit code out of a raw string or a link-partner URL. */
function extractCode(raw: string): string {
  if (!raw) return "";
  const fromUrl = /[?&]code=([0-9]{9})\b/.exec(raw)?.[1];
  if (fromUrl) return fromUrl;
  return raw.replace(/[^0-9]/g, "").slice(0, 9);
}

export default function PartnerLink() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = (() => {
    try {
      return localStorage.getItem("token");
    } catch {
      return null;
    }
  })();
  const [code, setCode] = useState(() => extractCode(params.get("code") || ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // Not signed in: stash where we were so login comes back here with the code.
  useEffect(() => {
    if (token) return;
    const raw = params.get("code") || "";
    try {
      localStorage.setItem(POST_LOGIN_REDIRECT_KEY, `/link-partner${raw ? `?code=${encodeURIComponent(raw)}` : ""}`);
    } catch {
      /* storage blocked */
    }
    navigate("/auth", { replace: true });
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!token) return null;

  const pretty = code.replace(/(\d{3})(?=\d)/g, "$1 ").trim();
  const ready = code.length === 9;

  async function approve() {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      await riftRequest("POST", `${PARTNER_API}/v1/partners/link/approve`, { code }, token);
      setDone(true);
    } catch (e: any) {
      setError(e?.message || "Couldn't link the dashboard. Check the code and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full w-full overflow-y-auto bg-canvas">
      <header className="flex h-14 items-center justify-between border-b border-hairline bg-card px-4 sm:px-6">
        <span className="flex items-center gap-2.5">
          <img src="/rift.png" alt="" className="h-7 w-7 rounded-md" />
          <span className="text-[15px] font-semibold text-ink">Rift</span>
        </span>
        <button
          onClick={() => navigate("/app/settings")}
          className="rounded-md px-2.5 py-1.5 text-[13px] font-medium text-ink-3 hover:bg-surface-subtle hover:text-ink cursor-pointer"
        >
          Settings
        </button>
      </header>

      <main className="flex flex-col items-center px-4 py-10 sm:py-16">
        <div className="w-full max-w-md rounded-2xl border border-hairline bg-card p-6 sm:p-8">
          <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-hairline bg-surface-subtle text-accent-primary">
            {done ? <Check className="h-5 w-5" /> : <Store className="h-5 w-5" />}
          </span>

          {done ? (
            <>
              <h1 className="text-[20px] font-semibold text-ink">Dashboard linked</h1>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
                Your partner dashboard is now connected to this Rift account. Head back to the browser tab showing the
                dashboard — it's already loading your earnings.
              </p>
              <Button variant="secondary" size="lg" block className="mt-6" onClick={() => navigate("/app/settings")}>
                Done
              </Button>
            </>
          ) : (
            <>
              <h1 className="text-[20px] font-semibold text-ink">Link your partner dashboard</h1>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
                Open your dashboard at{" "}
                <span className="font-medium text-ink">riftfi.com/partners/dashboard</span>, then scan its QR with your
                phone or type the 9-digit code it shows. Approving here signs that dashboard in to this Rift account —
                only you can do it.
              </p>

              <label htmlFor="partner-code" className="mt-6 block text-[13px] font-medium text-ink-2">
                9-digit code
              </label>
              <input
                id="partner-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={pretty}
                onChange={(e) => {
                  setError(null);
                  setCode(e.target.value.replace(/[^0-9]/g, "").slice(0, 9));
                }}
                onKeyDown={(e) => e.key === "Enter" && approve()}
                placeholder="123 456 789"
                aria-label="9-digit pairing code"
                className={`${INPUT_CLASS} mt-1.5 !h-12 text-center text-[18px] tracking-[0.3em]`}
                autoFocus={!code}
              />
              <p className="mt-1.5 text-[12px] text-ink-3">The code expires a few minutes after it appears on the dashboard.</p>

              {error && (
                <p role="alert" className="mt-3 text-[13px] font-medium text-danger">
                  {error}
                </p>
              )}

              <Button size="lg" block className="mt-5" onClick={approve} disabled={!ready || busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {busy ? "Linking…" : "Link dashboard"}
              </Button>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
