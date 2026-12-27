/**
 * Rift social primitives — shared types, reaction + sticker libraries and the
 * admin check used by Rift Arena (the one public room) and Support DM.
 *
 * Ported from mobile `src/lib/spaces.ts` (the Arena section only; the mock
 * Spaces/chat seeds are not part of the web port). Keep the sticker library,
 * reaction sets and config shapes in lock-step with mobile so a handle and a
 * message look identical across web and native.
 *
 * TRUST: the server stamps every message's author identity (username / verified
 * / admin). The client only RENDERS what the server sent — a tick is never
 * computed on-device. `isAdminEmail` exists only to badge the CURRENT signed-in
 * user inside the UI (their own real session email); the authoritative check is
 * server-side.
 */

export const ADMIN_EMAILS = new Set<string>(["art68401@gmail.com"]);
export const isAdminEmail = (email?: string | null): boolean =>
  !!email && ADMIN_EMAILS.has(email.trim().toLowerCase());

/** A reaction records WHO reacted (so a tap can show the list), not just a count. */
export interface Reaction {
  emoji: string;
  users: string[];
}

export const reactionCount = (r: Reaction) => r.users.length;

/** A server-built link card (team posts only). `image` = the link is a picture. */
export interface LinkPreview {
  url: string;
  kind: "page" | "image";
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
}

export interface ArenaMsg {
  id: string;
  /** Set when this message is a reply — points at the message it answers. */
  parentId?: string;
  username: string;
  verified?: boolean;
  admin?: boolean;
  /** Serialized DiceBear config for the author's real pfp (null = seed default). */
  avatarConfig?: string | null;
  /** Plain text, or a sticker — exactly one of the two. */
  text?: string;
  sticker?: string;
  stickerLabel?: string;
  reactions: Reaction[];
  mine?: boolean;
  /** Link cards — only ever set on team (admin) posts. */
  links?: LinkPreview[];
}

/**
 * Add (or remove-then-add once) a reactor to a message's reactions. A person
 * reacts with a given emoji at most once; reacting again is a no-op here.
 */
export function addReactor(reactions: Reaction[], emoji: string, user: string): Reaction[] {
  const row = reactions.find((r) => r.emoji === emoji);
  if (!row) return [...reactions, { emoji, users: [user] }];
  if (row.users.includes(user)) return reactions;
  return reactions.map((r) => (r.emoji === emoji ? { ...r, users: [...r.users, user] } : r));
}

/** Toggle a reactor off/on for one emoji (optimistic local echo). */
export function toggleReactor(reactions: Reaction[], emoji: string, user: string): Reaction[] {
  const row = reactions.find((r) => r.emoji === emoji);
  if (!row) return [...reactions, { emoji, users: [user] }];
  if (row.users.includes(user)) {
    const users = row.users.filter((u) => u !== user);
    return users.length ? reactions.map((r) => (r.emoji === emoji ? { ...r, users } : r)) : reactions.filter((r) => r.emoji !== emoji);
  }
  return reactions.map((r) => (r.emoji === emoji ? { ...r, users: [...r.users, user] } : r));
}

/** QUICK is the row shown first; REACTIONS is the full grid. */
export const QUICK_REACTIONS = ["❤️", "🔥", "😂", "😮", "😭", "🙏", "💯", "👏"];
export const REACTIONS = [
  "❤️", "🔥", "😂", "😮", "😭", "🙏", "💯", "👏",
  "🫡", "🤑", "💸", "🧢", "👀", "🥶", "💀", "🎉",
  "🚀", "🤝", "🫶", "😤", "🥳", "💅", "⚡", "✨",
  "👑", "🐐", "🏆", "📈", "🙌", "🫠", "🤌", "🙂‍↔️",
];

export interface Sticker {
  id: string;
  emoji: string;
  label?: string;
  keywords: string[];
}

/**
 * Built-in searchable sticker library. Curated and fully offline — each sticker
 * is a big emoji, some with a meme caption, tagged with keywords so the
 * composer's search can find them. Mirror of mobile.
 */
const RAW: [emoji: string, keywords: string, label?: string][] = [
  // money
  ["💸", "money cash sent pay broke fly send", "SENT IT"], ["🤑", "money rich greedy cash", "MONEY MOVES"],
  ["💰", "money bag rich cash", "GOT THE BAG"], ["💵", "money dollar cash"], ["🪙", "coin money crypto"],
  ["💳", "card pay bank"], ["🏦", "bank money"], ["📈", "up profit chart gains green", "UP ONLY"],
  ["📉", "down loss chart red", "BIG L"], ["🧾", "receipt bill"], ["💎", "diamond rich gem hodl hold"],
  // happy faces
  ["😀", "happy smile grin"], ["😁", "happy grin smile"], ["😂", "laugh lol funny cry", "LMAO"],
  ["🤣", "laugh rofl funny dead", "DEAD"], ["😊", "happy blush smile"], ["😇", "angel innocent halo"],
  ["🙃", "upside silly goofy"], ["😉", "wink"], ["😌", "relieved calm"], ["😍", "love heart eyes"],
  ["🥰", "love adore cute"], ["😘", "kiss love"], ["😎", "cool sunglasses swag", "TOO COOL"],
  ["🤩", "star struck wow amazing"], ["🥳", "party celebrate birthday", "LET'S GO"], ["😏", "smirk sly"],
  // sad / negative
  ["😭", "cry sad sob tears", "FR FR"], ["😢", "cry sad tear"], ["😩", "weary tired frustrated", "WHY ME"],
  ["🥺", "pleading puppy please cute"], ["😔", "sad down"], ["😤", "angry mad steam huff"], ["😠", "angry mad"],
  ["😡", "rage angry mad red"], ["🤬", "swear angry curse"], ["😳", "shock embarrassed flushed", "CAUGHT"],
  ["😬", "grimace awkward yikes"], ["🫠", "melt hot embarrassed"], ["🥶", "cold freeze ice", "ICE COLD"],
  ["🤮", "sick vomit gross"], ["🤯", "mind blown shock", "MIND BLOWN"],
  // thinking / reactions
  ["🤔", "think hmm wonder"], ["🧐", "inspect monocle"], ["🤨", "skeptical doubt"], ["🙄", "eyeroll annoyed"],
  ["😒", "unamused meh"], ["😴", "sleep tired bored"], ["🤫", "quiet shh secret"], ["🫢", "gasp shock oops"],
  ["😮", "wow shock surprise"], ["👀", "eyes look sus watching", "SUS"], ["💀", "skull dead dying lol", "I'M DEAD"],
  // hands / gestures
  ["🙏", "pray please thanks bless", "BLESS UP"], ["👏", "clap applause well done", "RESPECT"],
  ["🙌", "praise hooray celebrate", "WE UP"], ["👍", "thumbs up good yes ok"], ["👎", "thumbs down bad no"],
  ["👊", "fist bump"], ["✊", "fist power"], ["🤝", "handshake deal agree"], ["🫡", "salute respect loyal", "RESPECT"],
  ["🫶", "heart hands love"], ["🤌", "italian chef pinch perfect"], ["✌️", "peace victory"],
  ["🤞", "fingers crossed hope luck"], ["🫰", "money fingers love"], ["🤙", "call shaka hangloose"],
  ["👌", "ok perfect nice"], ["💅", "nails sassy whatever"],
  // hearts
  ["❤️", "love heart red"], ["🧡", "orange heart love"], ["💛", "yellow heart love"], ["💚", "green heart love"],
  ["💙", "blue heart love"], ["💜", "purple heart love"], ["🖤", "black heart"], ["🤍", "white heart"],
  ["💕", "hearts love"], ["💖", "sparkle heart love"], ["💔", "broken heart sad"], ["❤️‍🔥", "heart fire passion"],
  ["💯", "hundred perfect real keep it", "KEEP IT 100"],
  // fire / vibes / celebration
  ["🔥", "fire lit hot flame goated", "LIT"], ["⚡", "lightning fast power"], ["✨", "sparkle shine magic clean"],
  ["💥", "boom explode"], ["🎉", "party celebrate tada", "LET'S GO"], ["🎊", "confetti party"],
  ["🥂", "cheers toast celebrate"], ["🍾", "champagne celebrate"], ["🏆", "trophy win champion", "BIG W"],
  ["🥇", "gold medal first win"], ["👑", "crown king queen royalty", "ROYALTY"],
  ["🚀", "rocket moon up launch", "TO THE MOON"], ["🌊", "wave water rift"],
  // animals (meme)
  ["🐐", "goat greatest goated", "GOATED"], ["🦁", "lion brave king"], ["🐍", "snake sus betray"],
  ["🙈", "see no evil monkey shy"], ["🙉", "hear no evil monkey"], ["🙊", "speak no evil monkey oops"],
  ["🦄", "unicorn rare special"], ["🐝", "bee grind busy"],
  // misc / meme
  ["🎯", "target bullseye goal"], ["🧠", "brain smart", "BIG BRAIN"], ["🦾", "strong arm power"],
  ["👻", "ghost boo spooky", "GHOSTED"], ["🤖", "robot bot ai"], ["👽", "alien weird"],
  ["🤡", "clown joke fool", "CLOWN"], ["🧢", "cap lie no cap", "NO CAP"], ["💤", "sleep zzz boring"],
  ["🗿", "moai stone stoic chad", "CHAD"], ["🫵", "you pointing blame", "IT'S YOU"],
  ["✅", "check done yes verified"], ["❌", "cross no wrong"], ["⭐", "star rate"],
  ["🤷", "shrug idk whatever", "IDK"], ["🤦", "facepalm smh", "SMH"],
];

export const STICKERS: Sticker[] = RAW.map(([emoji, keywords, label], i) => ({
  id: `st_${i}`,
  emoji,
  label,
  keywords: keywords.split(" "),
}));

/** Quick category chips in the sticker picker; each just runs a search. */
export const STICKER_CATEGORIES = ["money", "happy", "sad", "love", "fire", "hands", "party", "funny", "cool", "animals"];

export function searchStickers(q: string): Sticker[] {
  const s = q.trim().toLowerCase();
  if (!s) return STICKERS;
  return STICKERS.filter(
    (st) => st.emoji === s || (st.label ?? "").toLowerCase().includes(s) || st.keywords.some((k) => k.includes(s))
  );
}
