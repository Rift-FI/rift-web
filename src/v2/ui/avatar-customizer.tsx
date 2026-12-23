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
  AVATAR_ATTRIBUTION,
  AVATAR_STYLES,
  BG_COLORS,
  CLOTHING_COLORS,
  DEFAULT_STYLE,
  EXPRESSIONS,
  FACIAL_HAIR,
  HAIR_COLORS,
  HEADS,
  MASKS,
  SKIN_COLORS,
  UserAvatar,
  normalizeStyle,
  randomSeed,
  resolveConfig,
  serializeConfig,
  useAvatarStyle,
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
  const [tab, setTab] = useState<string>("style");

  useEffect(() => {
    if (!open) return;
    setCfg(start());
    setTab("style");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // DiceBear loads on demand (see avatar.tsx). Until Open Peeps is in,
  // resolveConfig can only return the seed; once it lands, resolve the parts
  // so every picker shows a definite selection — unless the user has already
  // started editing (any pinned part or a non-default style).
  const peepsReady = useAvatarStyle(DEFAULT_STYLE);
  useEffect(() => {
    if (!peepsReady || initialConfig) return;
    setCfg((p) => (p.head === undefined && normalizeStyle(p.style) === DEFAULT_STYLE ? resolveConfig(p.seed, p.bg) : p));
  }, [peepsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only Open Peeps has per-part pickers; other styles are seed + backdrop.
  const isPeeps = normalizeStyle(cfg.style) === DEFAULT_STYLE;
  const TABS = useMemo(() => {
    const t: { id: string; label: string }[] = [{ id: "style", label: "Style" }];
    if (isPeeps) t.push(...PART_TABS.map((p) => ({ id: p.id as string, label: p.label })));
    t.push({ id: "colors", label: "Colours" });
    return t;
  }, [isPeeps]);

  // If the active tab disappears (switched to a non-Peeps style), fall back.
  useEffect(() => {
    if (!TABS.some((t) => t.id === tab)) setTab("style");
  }, [TABS, tab]);

  // Pick a style. Switching INTO Open Peeps resolves its parts from the current
  // seed so the part pickers are populated; other styles need only seed + bg.
  const pickStyle = (key: string) =>
    setCfg((p) => (normalizeStyle(key) === DEFAULT_STYLE ? { ...resolveConfig(p.seed, p.bg), style: undefined } : { ...p, style: key }));

  const shuffle = () =>
    setCfg((p) => (normalizeStyle(p.style) === DEFAULT_STYLE ? resolveConfig(randomSeed(), p.bg) : { ...p, seed: randomSeed() }));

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
        {tab === "style" ? (
          <div className="max-h-[42vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
              {AVATAR_STYLES.map((s) => {
                const selected = normalizeStyle(cfg.style) === s.key;
                return (
                  <button
                    key={s.key}
                    type="button"
                    aria-label={s.label}
                    aria-pressed={selected}
                    onClick={() => pickStyle(s.key)}
                    className="flex flex-col items-center gap-1 cursor-pointer"
                    title={s.label}
                  >
                    <span
                      className={
                        "rounded-full transition-transform active:scale-95 " +
                        (selected ? "ring-2 ring-accent-solid ring-offset-2 ring-offset-card" : "opacity-85 hover:opacity-100")
                      }
                    >
                      <UserAvatar config={{ seed: cfg.seed, bg: cfg.bg, style: s.key }} size={52} />
                    </span>
                    <span className={"text-[11px] " + (selected ? "font-bold text-ink" : "font-medium text-ink-3")}>{s.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[10.5px] leading-[15px] text-ink-3">{AVATAR_ATTRIBUTION}</p>
          </div>
        ) : activePart ? (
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
