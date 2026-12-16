/**
 * riftfi.com/@amschel — the public page behind a handle.
 *
 * This is the only Rift screen a stranger might see first, so it answers one
 * question before anything else: who am I about to pay. The handle and name
 * come first, the amount second.
 *
 * Two modes, from the URL:
 *   /@amschel                           open   — the payer types the amount
 *   /@amschel?amount=25                 closed — the amount is already set
 *   /@amschel?amount=2000&currency=KES  closed, in the asker's own currency
 *
 * It is the SAME link either way. That is the point: a user has one permanent
 * link to share, not a fresh random code per request.
 *
 * A signed-in user is handed straight to the normal send flow with the handle
 * and amount prefilled, so there is exactly one code path that moves money.
 * Everyone else signs in first, because paying requires a passkey.
 */
import { useEffect } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowRight, Loader2 } from "lucide-react";
import { useResolvedHandle } from "@/hooks/data/use-username";
import { useRates } from "@/hooks/data/use-rates";
import { TOKEN_CURRENCY, formatApprox, formatMoney, parseCurrencyParam, toUsdc } from "@/lib/rates";
import { handleLink } from "@/lib/username";
import { Button, Card, Page } from "@/v2/ui";
import { HandleAvatar } from "@/v2/ui/handle";

/**
 * The largest ask a link may carry.
 *
 * Generous on purpose. The old cap was 1,000,000, which is about $7,750 in
 * KES and $625 in NGN - everyday sums in both - so an ordinary request for
 * "2,000,000 NGN" was refused. This is only a guard against an absurd or
 * overflowing URL; what can actually be sent is bounded by the sender's
 * balance on the send screen, not here.
 */
const MAX_ASK = 1_000_000_000;

/** A positive, sanely-bounded amount, or null. Never trusted from a URL. */
function parseAmount(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_ASK) return null;
  return Math.round(n * 1e6) / 1e6;
}

const usd = (n: number) =>
  "$" + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function PayHandle() {
  /**
   * Mounted at "/:atHandle" rather than "/@:handle": React Router has no
   * partial dynamic segments, so the "@" is matched as part of the param and
   * stripped here. Static sibling routes (/auth, /kyc, /lp) still win because
   * the router ranks static segments above dynamic ones.
   */
  const { atHandle = "" } = useParams();
  const handle = atHandle.startsWith("@") ? atHandle.slice(1) : "";
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const amount = parseAmount(params.get("amount"));
  const currency = parseCurrencyParam(params.get("currency"));
  /*
    An amount was asked for and we refused it. Worth saying: silently falling
    through to "you will choose the amount" let a mangled link look like a
    deliberate open request, and the payer had no way to know a figure had
    been dropped.
  */
  const amountDropped = !!params.get("amount") && amount === null;
  const { looking, person, notFound } = useResolvedHandle(handle);
  const signedIn = !!localStorage.getItem("token");
  // Anything in this slot that is not a handle is somebody else URL, not ours.
  const isHandleUrl = atHandle.startsWith("@") && handle.length > 0;

  /*
    The rate is read here only to show the ask in USDC as well. The conversion
    that moves money happens once, on the send screen, off the same offramp
    rate - so the figure the payer confirms is the figure that leaves. A
    currency we cannot quote still shows the number as the asker typed it.
  */
  const { data: rates } = useRates();
  const inUsdc = amount && currency ? toUsdc(amount, currency, rates) : null;

  const sendPath = (username: string) => {
    const q = new URLSearchParams({ method: "rift", to: username });
    if (amount) q.set("amount", String(amount));
    // Forwarded, not converted. Dropping it here would quietly turn an ask for
    // "2,000 KES" into 2,000 USDC on the next screen.
    if (amount && currency) q.set("currency", currency);
    return "/app/send?" + q.toString();
  };

  // Signed in: hand straight off to the real send flow, prefilled.
  useEffect(() => {
    if (signedIn && person) navigate(sendPath(person.username), { replace: true });
  }, [signedIn, person, amount, currency]);

  if (!isHandleUrl) return <Navigate to="/" replace />;

  if (looking) {
    return (
      <Page width="narrow" className="flex min-h-[100svh] max-w-[440px] flex-col justify-center py-6 lg:py-6">
        <Card className="flex items-center justify-center px-6 py-16">
          <Loader2 className="h-5 w-5 animate-spin text-ink-3" aria-label="Loading" />
        </Card>
      </Page>
    );
  }

  if (notFound || !person) {
    return (
      <Page width="narrow" className="flex min-h-[100svh] max-w-[440px] flex-col justify-center py-6 lg:py-6">
        <Card className="px-6 py-14 text-center">
          <p className="text-[17px] font-semibold text-ink">That username is not on Rift</p>
          <p className="mx-auto mt-2 max-w-sm text-[13.5px] text-ink-3">
            Nobody is using <strong className="text-ink">@{handle}</strong>. Check the link, or ask them to send you a
            new one.
          </p>
          <Button className="mt-6" onClick={() => navigate("/")}>
            Go to Rift
          </Button>
        </Card>
      </Page>
    );
  }

  return (
    <Page width="narrow" className="flex min-h-[100svh] max-w-[440px] flex-col justify-center py-6 lg:py-6">
      <Card className="px-6 py-10 text-center">
        <div className="flex flex-col items-center">
          <HandleAvatar username={person.username} displayName={person.displayName} avatarConfig={person.avatarConfig} size="lg" />
          <p className="mt-3 text-[13px] font-medium text-ink-2">Pay</p>
          <p className="text-[24px] font-semibold text-ink" data-testid="pay-handle">
            @{person.username}
          </p>
          {person.displayName ? <p className="mt-0.5 text-[14px] text-ink-3">{person.displayName}</p> : null}

          {amount ? (
            <>
              <p className="mt-5 text-[32px] font-semibold tabular-numeric text-ink" data-testid="pay-amount">
                {currency ? formatMoney(amount, currency) : usd(amount)}
              </p>
              {inUsdc ? (
                <p className="mt-1 text-[13px] text-ink-3" data-testid="pay-amount-usdc">
                  about {formatApprox(inUsdc)}
                </p>
              ) : null}
            </>
          ) : (
            <p className="mt-5 text-[13.5px] text-ink-3" data-testid="pay-amount-open">
              {amountDropped
                ? "That link's amount didn't look right, so you'll enter it on the next step."
                : "You will choose the amount on the next step."}
            </p>
          )}

          <Button
            className="mt-6"
            size="lg"
            block
            onClick={() => navigate("/auth?next=" + encodeURIComponent(sendPath(person.username)))}
          >
            Continue
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>

          <p className="mt-4 text-[12.5px] text-ink-3">
            Sign in or create a free Rift account to pay. No seed phrase.
          </p>
          <Link to="/" className="mt-3 text-[12.5px] font-medium text-accent-primary hover:underline">
            {handleLink(person.username)}
          </Link>
        </div>
      </Card>
    </Page>
  );
}
