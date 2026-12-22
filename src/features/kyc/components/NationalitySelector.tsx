import { useState, useMemo } from "react";
import { motion } from "motion/react";
import { FiChevronRight, FiSearch } from "react-icons/fi";
import { ShieldCheck } from "lucide-react";
import { COUNTRIES } from "../constants";
import { Country } from "../types";
import ActionButton from "@/components/ui/action-button";
import { MicroLabel } from "@/v2/ui/brand";
import useDesktopDetection from "@/hooks/use-desktop-detection";

interface Props {
  onSelect: (country: Country) => void;
  onBack?: () => void;
}

export default function NationalitySelector({ onSelect, onBack }: Props) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Country | null>(null);
  const isDesktop = useDesktopDetection();

  const filteredCountries = useMemo(() => {
    if (!search.trim()) return COUNTRIES;
    const q = search.toLowerCase();
    return COUNTRIES.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q)
    );
  }, [search]);

  const handleContinue = () => {
    if (selected) onSelect(selected);
  };

  // Desktop layout — centered card with proper width
  if (isDesktop) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="flex flex-col w-full h-full items-center justify-center p-8"
      >
        <div className="w-full max-w-2xl flex flex-col bg-card rounded-3xl border border-hairline shadow-modal overflow-hidden" style={{ maxHeight: "min(680px, 80vh)" }}>
          {/* Header */}
          <div className="px-8 pt-8 pb-4">
            {onBack && (
              <button
                onClick={onBack}
                className="text-[13px] font-medium text-ink-3 hover:text-ink mb-4 transition-colors cursor-pointer"
              >
                &larr; Back
              </button>
            )}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <MicroLabel className="mb-2 block">Identity · Step 1 of 3</MicroLabel>
                <h1 className="font-display text-[32px] font-bold leading-[1.02] tracking-[-0.025em] text-ink">Verify your identity</h1>
                <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">
                  Choose where your ID is from. It takes about 2 minutes and unlocks payouts and higher limits.
                </p>
              </div>
              <div className="flex h-[72px] w-[72px] flex-shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
                <ShieldCheck className="h-[30px] w-[30px]" aria-hidden="true" />
              </div>
            </div>
          </div>

          {/* Search */}
          <div className="px-8 pb-4">
            <div className="relative">
              <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-ink-3 w-5 h-5" />
              <input
                type="text"
                placeholder="Search for your country..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                autoFocus
                className="w-full pl-12 pr-4 py-3 rounded-lg border border-hairline-strong bg-surface-subtle text-ink placeholder:text-ink-3/70 focus:outline-none focus:border-accent-solid focus:ring-2 focus:ring-accent-solid text-[15px] transition-colors"
              />
            </div>
          </div>

          {/* Countries grid */}
          <div className="flex-1 overflow-y-auto px-8 pb-4 min-h-0">
            <div className="grid grid-cols-2 gap-2">
              {filteredCountries.map((country) => (
                <button
                  key={country.code}
                  onClick={() => setSelected(country)}
                  className={`flex items-center gap-3 px-4 py-3 rounded-xl border transition-all text-left cursor-pointer ${
                    selected?.code === country.code
                      ? "border-hairline-strong bg-violet-soft"
                      : "border-hairline hover:border-hairline-strong hover:bg-surface-subtle"
                  }`}
                >
                  <span className="text-2xl flex-shrink-0">{country.flag}</span>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-[14px] text-ink truncate">{country.name}</p>
                    <p className="text-[12px] text-ink-3">{country.code}</p>
                  </div>
                  {selected?.code === country.code && (
                    <div className="w-5 h-5 rounded-full bg-accent-primary flex items-center justify-center flex-shrink-0">
                      <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    </div>
                  )}
                </button>
              ))}
            </div>
            {filteredCountries.length === 0 && (
              <div className="text-center py-12 text-ink-3">
                <p className="text-[17px] mb-1">No countries found</p>
                <p className="text-[13px]">Try a different search term</p>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-8 py-5 border-t border-hairline bg-surface-subtle">
            <div className="max-w-xs mx-auto">
              <ActionButton
                onClick={handleContinue}
                disabled={!selected}
                className="w-full p-[0.625rem] rounded-full gap-1"
              >
                Continue <FiChevronRight className="text-lg" />
              </ActionButton>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  // Mobile layout
  return (
    <motion.div
      initial={{ x: 4, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.2, ease: "easeInOut" }}
      className="flex flex-col w-full h-full min-h-0 overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 pb-3">
        {onBack && (
          <button
            onClick={onBack}
            className="text-[13px] font-medium text-ink-3 hover:text-ink mb-4 cursor-pointer"
          >
            &larr; Back
          </button>
        )}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <MicroLabel className="mb-2 block">Identity · Step 1 of 3</MicroLabel>
            <h1 className="font-display text-[28px] font-bold leading-[1.02] tracking-[-0.02em] text-ink">Verify your identity</h1>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              Choose where your ID is from. Takes about 2 minutes.
            </p>
          </div>
          <div className="flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-accent-secondary">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="px-5 pb-3">
        <div className="relative">
          <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
          <input
            type="text"
            placeholder="Search country..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-3 rounded-lg border border-hairline-strong bg-surface-subtle text-ink placeholder:text-ink-3/70 focus:outline-none focus:border-accent-solid focus:ring-2 focus:ring-accent-solid"
          />
        </div>
      </div>

      {/* Countries List */}
      <div className="flex-1 overflow-y-auto px-5 min-h-0 pb-4">
        <div className="space-y-2 pb-20">
          {filteredCountries.map((country) => (
            <button
              key={country.code}
              onClick={() => setSelected(country)}
              className={`w-full flex items-center gap-3 p-4 rounded-xl border transition-all cursor-pointer ${
                selected?.code === country.code
                  ? "border-hairline-strong bg-violet-soft"
                  : "border-hairline hover:border-hairline-strong"
              }`}
            >
              <span className="text-3xl">{country.flag}</span>
              <div className="flex-1 text-left">
                <p className="font-semibold text-ink">{country.name}</p>
                <p className="text-[12px] text-ink-3">{country.code}</p>
              </div>
              {selected?.code === country.code && (
                <div className="w-5 h-5 rounded-full bg-accent-primary flex items-center justify-center">
                  <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              )}
            </button>
          ))}
          {filteredCountries.length === 0 && (
            <div className="text-center py-8 text-ink-3">
              <p>No countries found</p>
            </div>
          )}
        </div>
      </div>

      {/* Fixed Bottom Button */}
      <div className="flex-shrink-0 p-5 bg-canvas border-t border-hairline safe-area-inset-bottom">
        <ActionButton
          onClick={handleContinue}
          disabled={!selected}
          className="w-full p-[0.625rem] rounded-full gap-1"
        >
          Continue <FiChevronRight className="text-lg" />
        </ActionButton>
      </div>
    </motion.div>
  );
}
