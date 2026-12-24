/**
 * Show an email or phone number without spelling it out:
 *   alice@gmail.com → a•••@gmail.com
 *   +254712345123   → +254 7•• ••• 123
 *
 * Same file in the mobile app (src/lib/maskContact.ts): keep them identical.
 */
const DOT = "•";

// ITU country calling codes that are one or two digits long; the rest are three.
const CC1 = new Set(["1", "7"]);
const CC2 = new Set([
  "20", "27", "30", "31", "32", "33", "34", "36", "39", "40", "41", "43", "44", "45", "46", "47", "48", "49",
  "51", "52", "53", "54", "55", "56", "57", "58", "60", "61", "62", "63", "64", "65", "66",
  "81", "82", "84", "86", "90", "91", "92", "93", "94", "95", "98",
]);

export function maskEmail(email: string): string {
  const e = email.trim();
  const at = e.lastIndexOf("@");
  if (at < 1) return DOT.repeat(3);
  return `${e[0]}${DOT.repeat(3)}${e.slice(at)}`;
}

export function maskPhone(phone: string): string {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return `${DOT.repeat(3)}${digits.slice(-2)}`;
  let cc = "";
  let rest = digits;
  if (raw.startsWith("+")) {
    const n = CC1.has(digits[0]) ? 1 : CC2.has(digits.slice(0, 2)) ? 2 : 3;
    cc = `+${digits.slice(0, n)} `;
    rest = digits.slice(n);
  }
  const hidden = Math.max(rest.length - 4, 0);
  const first = Math.min(2, hidden);
  const masked = DOT.repeat(first) + (hidden > first ? ` ${DOT.repeat(hidden - first)}` : "");
  return `${cc}${rest[0]}${masked} ${rest.slice(-3)}`;
}

/** Email if there is one, else the phone number. */
export function maskContact(to: { email: string } | { phoneNumber: string } | { phone: string }): string {
  if ("email" in to) return maskEmail(to.email);
  return maskPhone("phoneNumber" in to ? to.phoneNumber : to.phone);
}
