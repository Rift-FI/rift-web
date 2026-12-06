/**
 * "Your Rift link": the one permanent link that gets you paid.
 *
 * It replaces the habit of minting a fresh random payment link per request.
 * riftfi.com/@name is open (the payer types the amount); add an amount and the
 * SAME link is closed (the amount is already filled in). Nothing is created
 * here, so nothing expires and no code can collide.
 */
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { QRCodeSVG } from "qrcode.react";
import { AtSign } from "lucide-react";
import { useMyHandle } from "@/hooks/data/use-username";
import { useRates } from "@/hooks/data/use-rates";
import { TOKEN_CURRENCY, formatApprox, quotable, rateFor, toUsdc } from "@/lib/rates";
import { handleLink, handleLinkWithAmount } from "@/lib/username";
import { Button, Card, CardHeader, CopyButton, Field, INPUT_CLASS } from "@/v2/ui";
import { HandleAvatar } from "@/v2/ui/handle";

export function HandleLinkCard() {
  const navigate = useNavigate();
  const { data, isLoading } = useMyHandle();
  const [amount, setAmount] = useState("");
  const username = data?.username ?? null;
  // Asking for "2,000" in Nairobi means shillings, not two thousand dollars.
  // The link carries the currency so the payer sees the same number you typed.
  const { data: rates } = useRates();
  const [currency, setCurrency] = useState("");
  const [currencyTouched, setCurrencyTouched] = useState(false);
  useEffect(() => {
    if (currencyTouched || currency || !rates) return;
    const local = rates.defaultCurrency;
    setCurrency(local && rateFor(rates, local) ? local : TOKEN_CURRENCY);
  }, [rates, currency, currencyTouched]);
  const ccy = currency || TOKEN_CURRENCY;
  const options = useMemo(() => [TOKEN_CURRENCY, ...quotable(rates).map((c) => c.currency)], [rates]);

  const n = Number(amount);
  const closed = amount.trim() !== "" && Number.isFinite(n) && n > 0;
  const link = username ? (closed ? handleLinkWithAmount(username, amount.trim(), ccy) : handleLink(username)) : "";
  const url = link ? `https://${link}` : "";
  const inUsdc = closed && ccy !== TOKEN_CURRENCY ? toUsdc(amount.trim(), ccy, rates) : null;

  if (isLoading) {
    return (
      <Card>
        <div className="h-40 animate-pulse rounded bg-surface-subtle" />
      </Card>
    );
  }

  // No username yet: the card is the invitation to claim one.
  if (!username) {
    return (
      <Card>
        <CardHeader title="Your Rift link" description="One permanent link instead of a new code each time" />
        <div className="p-4">
          <div className="flex items-start gap-3">
            <AtSign className="mt-0.5 h-5 w-5 flex-shrink-0 text-accent-primary" aria-hidden="true" />
            <p className="text-[13.5px] text-ink-3">
              Pick a username and share <strong className="text-ink">riftfi.com/@you</strong>. It never changes, works
              with or without an amount, and anyone on Rift can pay it instantly.
            </p>
          </div>
          <Button className="mt-4" block variant="secondary" onClick={() => navigate("/app/settings")}>
            Pick your username
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader title="Your Rift link" description="One link, always yours. Add an amount to ask for a specific sum." />
      <div className="space-y-4 p-4">
        <div className="flex items-center gap-3">
          <HandleAvatar username={username} size="md" />
          <p className="truncate text-[17px] font-semibold text-ink" data-testid="links-handle">
            @{username}
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-hairline bg-surface-subtle px-3 py-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink" data-testid="handle-link">
            {link}
          </span>
          <CopyButton value={url} label="Copy your Rift link" />
        </div>

        <Field
          label="Ask for an amount (optional)"
          hint={
            closed
              ? inUsdc
                ? `They will see ${amount.trim()} ${ccy} already filled in - about ${formatApprox(inUsdc)}.`
                : "They will see the amount already filled in."
              : "Leave it empty and they choose the amount."
          }
          htmlFor="handle-link-amount"
        >
          <div className="flex items-center gap-2">
            <input
              id="handle-link-amount"
              data-testid="handle-link-amount"
              className={`${INPUT_CLASS} flex-1`}
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
              placeholder="any amount"
              inputMode="decimal"
            />
            {/* Native select: one tap on a phone, correct for free, short list. */}
            <label htmlFor="handle-link-currency" className="sr-only">
              Currency
            </label>
            <select
              id="handle-link-currency"
              data-testid="handle-link-currency"
              value={ccy}
              onChange={(e) => {
                setCurrency(e.target.value);
                setCurrencyTouched(true);
              }}
              className="cursor-pointer rounded-full bg-surface-subtle px-2.5 py-1.5 text-[12px] font-semibold text-ink ring-1 ring-hairline hover:ring-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
            >
              {options.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </Field>

        <div className="flex flex-col items-center">
          <div className="rounded-md border border-hairline bg-white p-3">
            <QRCodeSVG value={url} size={176} level="M" fgColor="#0B1620" bgColor="#ffffff" />
          </div>
          <p className="mt-2 text-[12.5px] text-ink-3">
            {closed ? `Scan to pay ${amount.trim()} ${ccy}` : "Scan to pay any amount"}
          </p>
        </div>
      </div>
    </Card>
  );
}

export default HandleLinkCard;
