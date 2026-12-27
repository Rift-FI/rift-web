import { test, expect, type Page } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * Phones: the on-screen keyboard must not hide the bank picker (its search
 * box and list) or the field being typed in. A shrinkable visualViewport
 * stands in for the keyboard; the app reads window.visualViewport.
 */

async function fakeKeyboard(page: Page) {
  await page.addInitScript(() => {
    const t = new EventTarget() as any;
    let h = window.innerHeight;
    Object.defineProperty(t, "height", { get: () => h });
    Object.defineProperty(t, "width", { get: () => window.innerWidth });
    Object.defineProperty(t, "offsetTop", { get: () => 0 });
    Object.defineProperty(t, "offsetLeft", { get: () => 0 });
    Object.defineProperty(t, "scale", { get: () => 1 });
    Object.defineProperty(window, "visualViewport", { get: () => t });
    (window as any).__keyboard = (px: number) => {
      h = window.innerHeight - px;
      t.dispatchEvent(new Event("resize"));
    };
  });
}

const GHANA = { country: "GH", currency: "GHS", name: "Ghana", phoneCode: "+233", rails: { mobile: ["MTN"], bank: true, till: false, paybill: false }, offrampActive: true, onrampActive: false, payoutProvider: "paycrest" };
const BANKS = Array.from({ length: 24 }, (_, i) => ({ name: `Bank ${String(i).padStart(2, "0")}`, code: `BK${i}` })).concat([{ name: "Zenith Bank Ghana", code: "ZEBLGHAC" }]);
const KEYBOARD = 380;

test("phone keyboard: bank picker search and the account field stay above it; account numbers take letters", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "the on-screen keyboard is a phone concern");
  await fakeKeyboard(page);
  await installConsoleMocks(page, { rich: true });
  await page.route(/\/v1\/payouts\/countries$/, (r) => r.fulfill({ json: [GHANA] }));
  await page.route(/\/v1\/rails\/GHS\/institutions/, (r) => r.fulfill({ json: { institutions: BANKS } }));

  await page.goto("/app/send?method=bank");
  await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 20_000 });
  await page.getByTestId("institution-picker").click({ timeout: 20_000 });
  const search = page.getByRole("combobox");
  await search.focus();
  await page.evaluate((px) => (window as any).__keyboard(px), KEYBOARD);
  const visibleBottom = await page.evaluate((px) => window.innerHeight - px, KEYBOARD);

  // The sheet rides on top of the keyboard: search box and results are visible.
  await expect.poll(async () => {
    const b = (await search.boundingBox())!;
    return b.y + b.height;
  }).toBeLessThanOrEqual(visibleBottom);
  await search.fill("zenith");
  const option = page.getByRole("listbox").getByRole("option", { name: /Zenith Bank Ghana/ });
  await expect(option).toBeVisible();
  const ob = (await option.boundingBox())!;
  expect(ob.y + ob.height).toBeLessThanOrEqual(visibleBottom);
  await option.click();
  await page.evaluate(() => (window as any).__keyboard(0));

  // The focused field is moved into what is visible above the keyboard.
  const acct = page.getByTestId("account-number");
  await acct.focus();
  await page.evaluate((px) => (window as any).__keyboard(px), KEYBOARD);
  await expect
    .poll(async () => {
      const b = (await acct.boundingBox())!;
      return b.y >= 0 && b.y + b.height <= visibleBottom;
    }, { timeout: 5_000 })
    .toBe(true);

  // Letters stay as typed (some banks use alphanumeric account numbers).
  await acct.fill("GH-00AB12 34");
  await expect(acct).toHaveValue("GH-00AB12 34");
  await expect(acct).toHaveAttribute("autocapitalize", "characters");
  await expect(acct).toHaveAttribute("inputmode", "text");
});
