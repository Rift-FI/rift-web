import { test, expect } from "@playwright/test";
import { installConsoleMocks } from "./helpers/console-mocks";

/**
 * Team (admin) posts in Rift Chat render links, page cards with a thumbnail
 * and inline pictures; other users' URLs stay plain text and forged cards on
 * a non-admin message never draw. Drives the real page; asserts the <img>/<a>.
 */
const page1 = { url: "https://riftfi.com/blog/ghana", kind: "page", title: "Ghana bank payouts are live", description: "Send to any bank in Ghana.", image: "https://riftfi.com/og.png", siteName: "Rift" };
const pic = { url: "https://cdn.example.com/a.jpg", kind: "image", image: "https://cdn.example.com/a.jpg" };
const msg = (o: Record<string, unknown>) => ({ parentId: null, verified: false, admin: false, avatarConfig: null, sticker: null, stickerLabel: null, reactions: [], createdAt: new Date().toISOString(), ...o });

test("Rift Chat: team links draw cards and pictures; others stay plain text", async ({ page }) => {
  await installConsoleMocks(page, { rich: true });
  await page.route(/\.(png|jpg)$/, (r) => (r.request().url().includes("riftfi.com/og") || r.request().url().includes("cdn.example.com") ? r.fulfill({ status: 200, contentType: "image/png", body: Buffer.alloc(0) }) : r.continue()));
  await page.route(/\/arena\/messages(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        messages: [
          msg({ id: "a1", username: "amschel", admin: true, verified: true, text: "Ghana is live: https://riftfi.com/blog/ghana.", links: [page1, pic] }),
          msg({ id: "b1", username: "bob", text: "free money https://evil.example/x", links: [page1] }),
        ],
      },
    }),
  );
  await page.route(/\/arena\/typing/, (r) => r.fulfill({ json: { typing: [] } }));
  await page.goto("/app/arena");

  await expect(page.getByRole("heading", { name: "Rift Chat" })).toBeVisible();
  const card = page.getByTestId("arena-link-card");
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute("href", "https://riftfi.com/blog/ghana");
  await expect(card).toHaveAttribute("rel", /noopener/);
  await expect(card).toContainText("Ghana bank payouts are live");
  await expect(page.getByTestId("arena-link-thumb")).toHaveAttribute("src", "https://riftfi.com/og.png");
  await expect(page.getByTestId("arena-link-picture")).toHaveAttribute("src", "https://cdn.example.com/a.jpg");
  // inline link in the text, trailing "." trimmed
  await expect(page.locator('p a[href="https://riftfi.com/blog/ghana"]')).toHaveText("https://riftfi.com/blog/ghana");

  // tapping amschel's pfp / name opens the DM: both show a hand cursor on hover
  for (const id of ["arena-dm-avatar", "arena-dm-name"]) {
    const el = page.getByTestId(id).first();
    await expect(el).toBeVisible();
    expect(await el.evaluate((n) => getComputedStyle(n).cursor)).toBe("pointer");
  }

  // bob's URL is plain text, no link, no card
  await expect(page.getByText("free money https://evil.example/x")).toBeVisible();
  await expect(page.locator('a[href^="https://evil.example"]')).toHaveCount(0);
});

test("balance currencies are USD + payout currencies; an unknown rate shows no local figure", async ({ page }) => {
  await installConsoleMocks(page, { rich: true });
  // Rate service down: the local line must not show the USD number as GH₵.
  await page.route(/(rates\/quote|preview_exchange_rate|preview-exchange-rate)/, (r) => r.fulfill({ status: 503, json: { error: "DOWN" } }));
  await page.addInitScript(() => localStorage.setItem("selected_currency", "GHS"));
  await page.goto("/app", { waitUntil: "domcontentloaded", timeout: 90_000 });
  await expect(page.getByTestId("balance-amount")).toContainText("14,860.80", { timeout: 20_000 });
  await expect(page.getByText(/≈\s*(GH)?₵/)).toHaveCount(0);

  await page.getByTestId("balance-currency").click();
  const picker = page.getByTestId("currency-picker");
  await expect(picker).toBeVisible();
  const options = picker.getByRole("option");
  await expect(options).toHaveCount(8);
  for (const name of ["US Dollar", "Kenyan", "Nigerian", "Ghana", "Tanzanian", "Ugandan", "Rwandan", "Malawi"]) {
    await expect(picker.getByRole("option", { name: new RegExp(name) })).toHaveCount(1);
  }
  await expect(picker.getByRole("option", { name: /Brazil|Congo/ })).toHaveCount(0);
});
