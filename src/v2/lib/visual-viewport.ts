/**
 * Keep sheets and inputs above the on-screen keyboard on phones.
 *
 * iOS Safari (and Chrome without `interactive-widget=resizes-content`) does
 * not shrink the layout viewport when the keyboard opens, so a
 * `bottom: 0` sheet sits under it. window.visualViewport is the part the
 * user can actually see; this mirrors it into two CSS variables the sheets
 * use:
 *   --vv-height  height of the visible viewport (px)
 *   --kb-inset   how much of the layout viewport the keyboard covers (px)
 * and scrolls a focused field to the middle of what is visible.
 */

export function keyboardInset(innerHeight: number, vv: { height: number; offsetTop: number } | null | undefined): number {
  if (!vv) return 0;
  return Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
}

const EDITABLE = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]), textarea, [contenteditable="true"]';

/** Center a field in what is visible, once the keyboard has had time to open. */
export function scrollFieldIntoView(el: Element, delayMs = 250) {
  window.setTimeout(() => {
    if (document.activeElement !== el) return;
    const vv = window.visualViewport;
    const r = el.getBoundingClientRect();
    const top = vv ? vv.offsetTop : 0;
    const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    if (r.top >= top && r.bottom <= bottom) return;
    // Center it in the VISIBLE part (scrollIntoView centers in the layout
    // viewport, which on iOS still includes the area under the keyboard).
    const delta = r.top + r.height / 2 - (top + (bottom - top) / 2);
    const parent = scrollParent(el);
    if (parent) parent.scrollBy({ top: delta });
    else window.scrollBy({ top: delta });
  }, delayMs);
}

function scrollParent(el: Element): Element | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

let installed = false;

export function installVisualViewport() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const root = document.documentElement;
  const vv = window.visualViewport;
  const update = () => {
    const h = vv ? vv.height : window.innerHeight;
    root.style.setProperty("--vv-height", `${Math.round(h)}px`);
    root.style.setProperty("--kb-inset", `${keyboardInset(window.innerHeight, vv)}px`);
  };
  update();
  vv?.addEventListener("resize", update);
  vv?.addEventListener("scroll", update);
  window.addEventListener("resize", update);
  document.addEventListener("focusin", (e) => {
    const t = e.target as Element | null;
    if (t && t.matches?.(EDITABLE)) scrollFieldIntoView(t);
  });
}
