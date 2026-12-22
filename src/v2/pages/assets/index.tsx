import { useEffect } from "react";
import { useNavigate } from "react-router";
import { ChevronLeft, Coins } from "lucide-react";
import useOwnedTokens from "@/hooks/data/use-owned-tokens";
import useAnalytics from "@/hooks/use-analytics";
import { Button, Page, Skeleton } from "@/v2/ui";
import { PosterTitle } from "@/v2/ui/brand";
import AssetRow from "./asset-row";

/** Every token the wallet holds, per chain (Advanced → Assets). */
export default function Assets() {
  const navigate = useNavigate();
  const { logEvent } = useAnalytics();
  const { data: tokens, isLoading } = useOwnedTokens();

  useEffect(() => {
    logEvent("PAGE_VISIT_WALLET");
  }, []);

  return (
    <Page width="narrow">
      <header className="mb-7">
        <button
          type="button"
          onClick={() => navigate("/app/advanced")}
          className="-ml-1.5 mb-3 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[13px] font-medium text-ink-3 hover:bg-surface-subtle hover:text-ink cursor-pointer"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </button>        <PosterTitle as="h1" size="display-l">
          Assets
        </PosterTitle>
      </header>

      {isLoading ? (
        <div className="space-y-2" role="status" aria-label="Loading">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[72px] w-full rounded-3xl" />
          ))}
        </div>
      ) : tokens && tokens.length > 0 ? (
        <div className="space-y-2" data-testid="assets-list">
          {tokens.map((token) => (
            <AssetRow key={`${token.backend_id ?? token.id}-${token.chain_id}`} token={token} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center px-6 py-10 text-center">
          <div className="mb-5 flex h-[72px] w-[72px] items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
            <Coins className="h-[30px] w-[30px]" aria-hidden="true" />
          </div>
          <h3 className="font-display text-[20px] leading-6 tracking-[-0.02em] text-ink">No tokens yet</h3>
          <p className="mx-auto mt-2 max-w-xs text-[13.5px] leading-[19px] text-ink-3">
            Every token you hold, on every network, shows up here once you add funds.
          </p>
          <Button size="lg" className="mt-6" onClick={() => navigate("/app/add-funds")}>
            Add funds
          </Button>
        </div>
      )}
    </Page>
  );
}
