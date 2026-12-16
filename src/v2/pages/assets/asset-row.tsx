import { useState } from "react";
import { useNavigate } from "react-router";
import { ArrowUpRight, ArrowLeftRight, AlertTriangle } from "lucide-react";
import useChain from "@/hooks/data/use-chain";
import useGeckoPrice from "@/hooks/data/use-gecko-price";
import useTokenBalance from "@/hooks/data/use-token-balance";
import { WalletToken } from "@/lib/entities";
import { formatFloatNumber, formatNumberUsd } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Button, Row, Rows } from "@/v2/ui";
import { MicroLabel, TYPE } from "@/v2/ui/brand";
import { BrandLineChart, CHART_RANGES, type ChartRange } from "@/v2/ui/chart";

// Chains that support cross-chain convert (Lisk + Celo not supported here)
const CHAIN_NAME_MAP: Record<string, string> = {
  "42161": "ARBITRUM",
  "8453": "BASE",
  "137": "POLYGON",
  "1": "ETHEREUM",
};

// Convert-supported tokens
const CONVERT_TOKENS = ["USDC", "USDT"];

// Chains where every form of transfer (on-chain send, convert, withdraw,
// cross-border pay) is unsupported. Lisk's bridging/relaying isn't wired up,
// so funds there are stuck until the issuing chain provides a path back.
const FULLY_UNSUPPORTED_CHAINS = new Set(["1135"]); // Lisk

const CHAIN_LABEL: Record<string, string> = {
  "1135": "Lisk",
};

interface AssetRowProps {
  token: WalletToken;
}

export default function AssetRow({ token }: AssetRowProps) {
  const navigate = useNavigate();
  const [actionOpen, setActionOpen] = useState(false);
  const [range, setRange] = useState<ChartRange>("1M");

  const { data: balance, isLoading: balanceLoading } = useTokenBalance({
    token: token.id,
    chain: token.chain_id,
    backendId: token.backend_id,
  });

  const { convertedAmount, geckoQuery } = useGeckoPrice({
    token: token.id,
    base: "usd",
    amount: balance?.amount,
    chainId: token.chain_id,
    contractAddress: token.contract_address,
  });

  const { data: chain } = useChain({ id: token.chain_id });

  const isLoading = balanceLoading || geckoQuery?.isLoading;

  const canConvert = CONVERT_TOKENS.includes(token.name) && !!CHAIN_NAME_MAP[token.chain_id];
  const isStablecoin = CONVERT_TOKENS.includes(token.name);
  // Lisk currently has no path out — block every transfer flow.
  const fullyBlocked =
    isStablecoin && FULLY_UNSUPPORTED_CHAINS.has(token.chain_id);
  const canOnchainSend = !fullyBlocked;

  const networkName = chain?.name ?? chain?.description ?? token.description;

  const handleSend = () => {
    setActionOpen(false);
    const params = new URLSearchParams({
      token: token.id,
      chain: token.chain_id,
      ...(token.backend_id && { backendId: token.backend_id }),
      tokenName: token.name,
      tokenIcon: token.icon,
    });
    navigate(`/app/send/address?${params.toString()}`);
  };

  const handleConvert = () => {
    setActionOpen(false);
    const chainName = CHAIN_NAME_MAP[token.chain_id] || "BASE";
    const params = new URLSearchParams({
      sourceChain: chainName,
      token: token.name,
    });
    navigate(`/app/convert?${params.toString()}`);
  };

  return (
    <>
      {/* List row */}
      <div
        onClick={() => setActionOpen(true)}
        className="flex items-center justify-between rounded-3xl border border-hairline bg-card p-3.5 transition-colors hover:bg-surface-subtle cursor-pointer active:scale-[0.99]"
      >
        <div className="flex items-center gap-3">
          <div className="relative">
            <img src={token.icon} alt={token.name} className="h-10 w-10 rounded-full" />
            {chain && (
              <img
                src={chain.icon}
                alt={chain.name}
                className="absolute -bottom-0.5 -right-0.5 h-[18px] w-[18px] rounded-full border-2 border-card"
              />
            )}
          </div>
          <div>
            <p className="text-[15px] font-semibold text-ink">{token.name}</p>
            <p className="text-[13px] text-ink-3">{chain?.description ?? token.description}</p>
          </div>
        </div>

        <div className="text-right">
          {isLoading ? (
            <Skeleton className="mb-1 ml-auto h-4 w-16" />
          ) : (
            <p className="text-[15px] font-semibold text-ink tabular-numeric">
              {formatFloatNumber(balance?.amount ?? 0)} {token.name}
            </p>
          )}
          {isLoading ? (
            <Skeleton className="ml-auto h-3 w-12" />
          ) : (
            <p className="text-[13px] text-ink-3 tabular-numeric">
              {formatNumberUsd(formatFloatNumber(convertedAmount ?? 0))}
            </p>
          )}
        </div>
      </div>

      {/* Asset detail */}
      <Drawer open={actionOpen} onClose={() => setActionOpen(false)} onOpenChange={(o) => !o && setActionOpen(false)}>
        <DrawerContent className="bg-card">
          <DrawerHeader className="px-5 pb-2 pt-4">
            <div className="flex items-center gap-3">
              <div className="relative">
                <img src={token.icon} alt={token.name} className="h-10 w-10 rounded-full" />
                {chain && (
                  <img
                    src={chain.icon}
                    alt={chain.name}
                    className="absolute -bottom-0.5 -right-0.5 h-[18px] w-[18px] rounded-full border-2 border-card"
                  />
                )}
              </div>
              <div className="min-w-0">
                <DrawerTitle className="text-[22px]">{token.name}</DrawerTitle>
                <p className="text-[13px] text-ink-3">{chain?.description ?? token.description}</p>
              </div>
            </div>
          </DrawerHeader>

          <div className="space-y-6 px-5 pb-6 pt-2">
            {/* Balance hero */}
            <div>
              <MicroLabel>Balance</MicroLabel>
              {isLoading ? (
                <Skeleton className="mt-2 h-12 w-48" />
              ) : (
                <div className="mt-1 flex items-baseline gap-2 overflow-hidden text-ink">
                  <span className="truncate tabular-numeric" style={TYPE["amount-xl"]}>
                    {formatFloatNumber(balance?.amount ?? 0)}
                  </span>
                  <span className="flex-shrink-0 font-sans text-[26px] font-extrabold text-ink-3">{token.name}</span>
                </div>
              )}
              <p className="mt-1 text-[14px] text-ink-3 tabular-numeric">
                {isLoading ? "" : formatNumberUsd(formatFloatNumber(convertedAmount ?? 0))}
              </p>
            </div>

            {/* Price history (one lime line; empty until history is available) */}
            <BrandLineChart
              data={[]}
              range={range}
              onRangeChange={setRange}
              ranges={CHART_RANGES}
              loading={isLoading}
              ariaLabel={`${token.name} balance over time`}
            />

            {/* Network breakdown */}
            <div>
              <MicroLabel className="mb-1 block">Networks</MicroLabel>
              <Rows>
                <Row
                  label={
                    <span className="flex items-center gap-2">
                      {chain && <img src={chain.icon} alt="" className="h-4 w-4 rounded-full" aria-hidden="true" />}
                      {networkName}
                    </span>
                  }
                >
                  {formatFloatNumber(balance?.amount ?? 0)} {token.name}
                </Row>
              </Rows>
            </div>

            {/* Lisk-only restriction notice — nothing works for it. */}
            {fullyBlocked && (
              <div className="rounded-3xl border border-warning/35 bg-tint-pending p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-tint-pending">
                    <AlertTriangle className="h-4 w-4 text-pending" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold leading-tight text-ink">
                      {token.name} on {CHAIN_LABEL[token.chain_id] || "this network"} is not transferable
                    </p>
                    <p className="mt-1 text-[12px] leading-snug text-ink-2">
                      On-chain sends, conversions, withdrawals to bank/mobile money, and cross-border
                      transfers don't work for this token. Move funds via the issuing network to access them.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            {(canOnchainSend || canConvert) && (
              <div className="flex gap-3">
                {canOnchainSend && (
                  <Button block size="lg" onClick={handleSend}>
                    <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
                    Send
                  </Button>
                )}
                {canConvert && (
                  <Button block size="lg" variant="secondary" onClick={handleConvert}>
                    <ArrowLeftRight className="h-5 w-5" aria-hidden="true" />
                    Convert
                  </Button>
                )}
              </div>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
