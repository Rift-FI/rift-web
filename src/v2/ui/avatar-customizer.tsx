/**
 * AvatarCustomizer — the "make it yours" sheet for the DiceBear (Open Peeps) pfp.
 *
 * Tactile and deep: tabs for Hair, Face, Facial hair, Glasses, Mask and Colours,
 * each a grid of real previews (tap the one you like). "Shuffle" deals a fresh
 * random character. The result is a small config saved to the user record —
 * which is what rift→rift sends read to show a sender's avatar. No image upload.
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Shuffle } from "lucide-react";
import { Button, SideSheet } from "@/v2/ui";
import useUpdateUser from "@/hooks/data/use-update-user";
import {
  ACCESSORIES,
  BG_COLORS,
  CLOTHING_COLORS,
  EXPRESSIONS,
  FACIAL_HAIR,
  HAIR_COLORS,
  HEADS,
  MASKS,
  SKIN_COLORS,
  UserAvatar,
  randomSeed,
  resolveConfig,
  serializeConfig,
  type AvatarConfig,
} from "./avatar";

type PartField = "head" | "expression" | "facialHair" | "accessories" | "mask";

const PART_TABS: { id: PartField; label: string; list: string[]; none: boolean }[] = [
  { id: "head", label: "Hair", list: HEADS, none: false },
  { id: "expression", label: "Face", list: EXPRESSIONS, none: false },
  { id: "facialHair", label: "Beard", list: FACIAL_HAIR, none: true },
  { id: "accessories", label: "Glasses", list: ACCESSORIES, none: true },
  { id: "mask", label: "Mask", list: MASKS, none: true },
];
const TABS = [...PART_TABS.map((t) => ({ id: t.id as string, label: t.label })), { id: "colors", label: "Colours" }];

export function AvatarCustomizer({
  open,
  onClose,
  seed,
  initialConfig,
  displayName,
}: {
  open: boolean;
  onClose: () => void;
  seed: string;
  initialConfig?: AvatarConfig | null;
  displayName?: string;
}) {
  const update = useUpdateUser();
  const start = () => initialConfig ?? resolveConfig((seed || "rift").trim().toLowerCase(), 0);
  const [cfg, setCfg] = useState<AvatarConfig>(start);
  const [tab, setTab] = useState<string>("head");

  useEffect(() => {
    if (!open) return;
    setCfg(start());
    setTab("head");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const shuffle = () => setCfg(resolveConfig(randomSeed(), cfg.bg));

  const save = async () => {
    try {
      await update.mutateAsync({ avatarConfig: serializeConfig(cfg) });
      toast.success("Avatar saved");
      onClose();
    } catch {
      toast.error("Couldn't save your avatar");
    }
  };

  const activePart = PART_TABS.find((t) => t.id === tab);
  const options = useMemo(() => {
    if (!activePart) return [];
    return activePart.none ? ["", ...activePart.list] : activePart.list;
  }, [activePart]);

  return (
    <SideSheet
      open={open}
      onClose={onClose}
      title="Your avatar"
      description="Build a character — it shows when you send and get paid."
      testId="avatar-customizer"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={update.isPending}>
            {update.isPending ? "Saving…" : "Save avatar"}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 px-5 py-5">
        {/* Preview + shuffle */}
        <div className="flex items-center gap-4">
          <UserAvatar config={cfg} displayName={displayName} size={96} animated />
          <button
            type="button"
            onClick={shuffle}
            className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-subtle px-3.5 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-hairline cursor-pointer"
          >
            <Shuffle className="h-4 w-4" aria-hidden="true" />
            Shuffle
          </button>
        </div>

        {/* Tabs */}
        <div className="-mx-1 flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Avatar parts">
          {TABS.map((t) => {
            const on = tab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t.id)}
                className={
                  "flex-shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer " +
                  (on ? "border-2 border-midnight bg-accent-solid text-on-accent" : "border border-hairline text-ink-2 hover:bg-surface-subtle")
                }
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Picker body */}
        {activePart ? (
          <div className="grid max-h-[42vh] grid-cols-4 gap-2.5 overflow-y-auto sm:grid-cols-5">
            {options.map((opt) => {
              const selected = (cfg[activePart.id] ?? "") === opt;
              return (
                <button
                  key={opt || "none"}
                  type="button"
                  aria-label={opt || "None"}
                  aria-pressed={selected}
                  onClick={() => setCfg((c) => ({ ...c, [activePart.id]: opt }))}
                  className={
                    "rounded-2xl transition-transform active:scale-95 cursor-pointer " +
                    (selected ? "ring-2 ring-accent-solid ring-offset-2 ring-offset-card" : "opacity-85 hover:opacity-100")
                  }
                  title={opt || "None"}
                >
                  <UserAvatar config={{ ...cfg, [activePart.id]: opt }} size={56} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="max-h-[42vh] space-y-4 overflow-y-auto pr-1">
            <SwatchRow label="Skin" colors={SKIN_COLORS} value={cfg.skin} onPick={(hex) => setCfg((c) => ({ ...c, skin: hex }))} />
            <SwatchRow label="Hair" colors={HAIR_COLORS} value={cfg.hair} onPick={(hex) => setCfg((c) => ({ ...c, hair: hex }))} />
            <SwatchRow label="Clothes" colors={CLOTHING_COLORS} value={cfg.clothing} onPick={(hex) => setCfg((c) => ({ ...c, clothing: hex }))} />
            <SwatchRow
              label="Backdrop"
              colors={BG_COLORS}
              value={BG_COLORS[cfg.bg]}
              onPick={(hex) => setCfg((c) => ({ ...c, bg: Math.max(0, BG_COLORS.indexOf(hex)) }))}
            />
          </div>
        )}
      </div>
    </SideSheet>
  );
}

function SwatchRow({
  label,
  colors,
  value,
  onPick,
}: {
  label: string;
  colors: string[];
  value?: string;
  onPick: (hex: string) => void;
}) {
  return (
    <div>
      <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">{label}</p>
      <div className="flex flex-wrap gap-2.5">
        {colors.map((hex) => {
          const selected = value === hex;
          return (
            <button
              key={hex}
              type="button"
              aria-label={`${label} ${hex}`}
              aria-pressed={selected}
              onClick={() => onPick(hex)}
              className={
                "h-10 w-10 rounded-full border-2 border-midnight transition-transform active:scale-95 cursor-pointer " +
                (selected ? "ring-2 ring-accent-solid ring-offset-2 ring-offset-card" : "hover:scale-105")
              }
              style={{ backgroundColor: `#${hex}` }}
            />
          );
        })}
      </div>
    </div>
  );
}

export default AvatarCustomizer;
